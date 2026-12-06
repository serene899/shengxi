/**
 * 生息（原食刻）→ LIFEOS「人生K线图」交换文件
 * 注意：来源标识 lifeos.shike 本版不切换——等 LIFEOS 负责人登记 lifeos.shengxi 别名后另行小版本切换。
 * 遵循《LIFEOS 数据交换协议 草案 v0.1.2》（/workspace/lifeos/program/03-LIFEOS数据交换协议-草案v0.1.2.md）。
 * 协议状态：草案，尚未经 camellia 批准；冻结后可能调整。写入方写 protocolVersion "0.1.2"。
 *
 * 原则：
 * - 只由用户在本机手动导出文件（transport = file），不做任何网络同步；
 * - 每条记录 sensitivity = sensitive；
 * - 主观感受放在 feeling 层（原始 1~5 自评 value），不出现 rating 字段，不转换为任何评分；
 * - 照片永远不进交换文件（连“有没有照片”都不写），照片只在生息完整备份中；
 * - 不提供 logicalDate，由人生K线图用 occurredAt + tz + 本机日界自行计算。
 */
import { db } from './db';
import type { BodyRecord, ExchangeRef, ExerciseRecord, HealthRecord, MealRecord, RecordKind, SleepRecord } from './types';
import { APP_VERSION } from './types';
import { canonicalize, sha256Hex } from './canonical';
import { deviceTz, localToUtc, nowUtc, uuid } from './time';
import { queryRecords } from './history';

export const LIFEOS_SOURCE_ID = 'lifeos.shike' as const;
export const EXCHANGE_FORMAT = 'lifeos-exchange' as const;
export const EXCHANGE_PROTOCOL_VERSION = '0.1.2' as const;

export type Layer = 'fact' | 'feeling';
export type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
type Attrs = Record<string, string | number | boolean | string[]>;

export interface FactData {
  metricKey: 'sleepMinutes' | 'x-exercise-minutes' | 'x-meal-logged';
  value: number;
  unit: 'min' | 'count';
  periodStart?: string;
  note?: string;
  attributes?: Attrs;
}
export interface FeelingData {
  aspect: 'bodyState' | 'energy' | 'fatigue' | 'sleepQuality' | 'other';
  scale: '1-5';
  value: number;
  text?: string;
}

export interface ExchangeRecord {
  sourceApp: typeof LIFEOS_SOURCE_ID;
  sourceDeviceId: string;
  sourceRecordId: string;
  sourceRecordType: string;
  sourceUpdatedAt: string;
  op: 'write' | 'void';
  occurredAt: string;
  /** v0.1.2：只记了日期、没有具体时刻时为 "date"（occurredAt = 当地 12:00:00）；有真实时刻则省略（缺省 instant） */
  timePrecision?: 'instant' | 'date';
  tz: string;
  layer: Layer;
  dimensionHint: 'health';
  sensitivity: 'sensitive';
  data?: FactData | FeelingData;
  reason?: string;
  contentHash: string;
}

export interface ExchangeFile {
  container: 'plain';
  manifest: {
    format: typeof EXCHANGE_FORMAT;
    protocolVersion: typeof EXCHANGE_PROTOCOL_VERSION;
    sourceApp: typeof LIFEOS_SOURCE_ID;
    appVersion: string;
    exportId: string;
    exportedAt: string;
    exportDeviceId: string;
    timezone: string;
    synthetic: boolean;
    scoringPolicy: 'facts-never-produce-scores';
    consent: { grantedBy: 'user'; grantedAt: string; transport: 'file'; layers: Layer[]; dateFrom: string; dateTo: string };
    counts: { records: number; writes: number; voids: number };
    checksum: { alg: 'SHA-256'; canonicalization: 'RFC8785-JCS'; value: string };
  };
  records: ExchangeRecord[];
}

/** 一条本地记录为什么没有被导出（展示给用户，不进文件） */
export interface Skipped {
  localRecordId: string;
  kind: RecordKind;
  reason: string;
}

const HASH_EXCLUDE = new Set(['contentHash', 'sourceRevision', 'sourceUpdatedAt', 'sourceDeviceId', 'ext']);

/** contentHash = SHA-256(JCS(记录去掉 contentHash、sourceRevision、sourceUpdatedAt、sourceDeviceId、ext)) */
export async function contentHashOf(r: Omit<ExchangeRecord, 'contentHash'> | ExchangeRecord): Promise<string> {
  const c: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) if (!HASH_EXCLUDE.has(k)) c[k] = v;
  return sha256Hex(canonicalize(c));
}

/** 本机安装 ID（exportDeviceId / sourceDeviceId）。首次使用时生成，保存在本机。 */
export async function getDeviceId(): Promise<string> {
  const row = await db.meta.get('deviceId');
  if (row && typeof row.value === 'string') return row.value;
  const id = uuid();
  await db.meta.put({ key: 'deviceId', value: id });
  return id;
}

/** 截断到 n 个字符（按 Unicode 码点） */
function clip(s: string | undefined, n: number): string | undefined {
  if (!s) return undefined;
  const cps = [...s];
  return cps.length <= n ? s : cps.slice(0, n).join('');
}

/** 没有具体时刻时，用当天本地 12:00:00 作为 occurredAt，并在记录上标 timePrecision = "date"（协议 v0.1.2 / X14） */
function occurred(date: string, time: string | undefined, tz: string): { occurredAt: string; precise: boolean } {
  return time ? { occurredAt: localToUtc(`${date}T${time}`, tz), precise: true } : { occurredAt: localToUtc(`${date}T12:00`, tz), precise: false };
}

const RECORD_TYPE: Record<RecordKind, string> = { sleep: 'sleepLog', exercise: 'exerciseLog', meal: 'mealLog', body: 'bodyState' };

interface Draft {
  localRecordId: string;
  sourceRecordId: string;
  sourceRecordType: string;
  occurredAt: string;
  tz: string;
  layer: Layer;
  sourceUpdatedAt: string;
  data: FactData | FeelingData;
  timePrecision?: 'date';
}

export interface MapOptions {
  /** 是否包含文字（饮食备注 → note，身体感受 / 每日备注 → feeling.text） */
  includeText: boolean;
  layers: Layer[];
}

/** 把一条本地记录映射成 0~N 条交换记录。不能如实表达的内容不导出，并给出原因。 */
export function mapRecord(r: HealthRecord, o: MapOptions): { drafts: Draft[]; skipped: Skipped[] } {
  const drafts: Draft[] = [];
  const skipped: Skipped[] = [];
  const common = { localRecordId: r.id, sourceRecordType: RECORD_TYPE[r.kind], tz: r.tz, sourceUpdatedAt: r.updatedAt };
  const skip = (reason: string) => skipped.push({ localRecordId: r.id, kind: r.kind, reason });
  const wantFact = o.layers.includes('fact');
  const wantFeeling = o.layers.includes('feeling');

  if (r.kind === 'sleep') {
    const s = r as SleepRecord;
    if (!wantFact) return { drafts, skipped };
    if (s.durationMinutes === undefined) { skip('没有睡眠时长'); return { drafts, skipped }; }
    const attributes: Attrs = { durationSource: s.durationSource ?? 'computed' };
    let occurredAt: string;
    let periodStart: string | undefined;
    if (s.wakeAt) {
      occurredAt = localToUtc(s.wakeAt, s.tz);
      attributes.wakeAtLocal = s.wakeAt;
      if (s.bedAt) {
        const ps = localToUtc(s.bedAt, s.tz);
        if (ps < occurredAt) periodStart = ps;
        attributes.bedAtLocal = s.bedAt;
        attributes.crossesMidnight = s.bedAt.slice(0, 10) !== s.wakeAt.slice(0, 10);
      }
    } else {
      occurredAt = occurred(s.date, undefined, s.tz).occurredAt;
    }
    attributes.localDate = s.date;
    const data: FactData = { metricKey: 'sleepMinutes', value: s.durationMinutes, unit: 'min', attributes };
    if (periodStart) data.periodStart = periodStart;
    drafts.push({ ...common, sourceRecordId: s.id, occurredAt, layer: 'fact', data, timePrecision: s.wakeAt ? undefined : 'date' });
    if (s.feeling || s.feelingTag) skip('睡眠感受是文字 / 标签，协议 v0.1.2 的感受层只接受 1~5 数值，未导出');
  } else if (r.kind === 'exercise') {
    const e = r as ExerciseRecord;
    if (!wantFact) return { drafts, skipped };
    if (e.durationMinutes === undefined) { skip('没有运动时长'); return { drafts, skipped }; }
    const { occurredAt, precise } = occurred(e.date, e.endTime, e.tz);
    const attributes: Attrs = { localDate: e.date };
    if (e.exerciseType) attributes.exerciseType = clip(e.exerciseType, 200)!;
    const data: FactData = { metricKey: 'x-exercise-minutes', value: e.durationMinutes, unit: 'min', attributes };
    if (precise) {
      const ps = new Date(Date.parse(occurredAt) - e.durationMinutes * 60000).toISOString().replace(/\.\d{3}Z$/, 'Z');
      data.periodStart = ps;
    }
    drafts.push({ ...common, sourceRecordId: e.id, occurredAt, layer: 'fact', data, timePrecision: precise ? undefined : 'date' });
    if (e.feeling) skip('运动感受是文字，协议 v0.1.2 的感受层只接受 1~5 数值，未导出');
  } else if (r.kind === 'meal') {
    const m = r as MealRecord;
    if (!wantFact) return { drafts, skipped };
    const { occurredAt, precise } = occurred(m.date, m.time, m.tz);
    const attributes: Attrs = { slot: m.mealType, localDate: m.date };
    if (m.foodName) {
      const foods = m.foodName.split(/[、,，;；]/).map((x) => x.trim()).filter(Boolean).slice(0, 20).map((x) => clip(x, 100)!);
      if (foods.length) attributes.foods = foods;
    }
    const data: FactData = { metricKey: 'x-meal-logged', value: 1, unit: 'count', attributes };
    if (o.includeText && m.note) data.note = clip(m.note, 200);
    drafts.push({ ...common, sourceRecordId: m.id, occurredAt, layer: 'fact', data, timePrecision: precise ? undefined : 'date' });
    // 照片：无论如何都不导出，也不写“有照片”标记
  } else {
    const b = r as BodyRecord;
    if (!wantFeeling) return { drafts, skipped };
    const { occurredAt } = occurred(b.date, undefined, b.tz);
    const text = o.includeText ? clip([b.bodyFeeling, b.dailyNote ? `备注：${b.dailyNote}` : ''].filter(Boolean).join('\n'), 500) : undefined;
    // comfort（身体舒适程度）→ bodyState；energy → energy；fatigue → fatigue
    const aspects: [FeelingData['aspect'], number | undefined][] = [['bodyState', b.comfort], ['energy', b.energy], ['fatigue', b.fatigue]];
    let textUsed = false;
    for (const [aspect, value] of aspects) {
      if (value === undefined) continue;
      const data: FeelingData = { aspect, scale: '1-5', value };
      if (text && !textUsed) { data.text = text; textUsed = true; }
      drafts.push({ ...common, sourceRecordId: `${b.id}:${aspect}`, occurredAt, layer: 'feeling', data, timePrecision: 'date' });
    }
    if (!drafts.length) skip('只有文字、没有 1~5 自评，协议 v0.1.2 的感受层需要数值，未导出');
  }
  return { drafts, skipped };
}

export interface BuildOptions {
  from: string;
  to: string;
  kinds: RecordKind[];
  /** 用户逐条勾选的记录 ID；不传 = 范围内全部 */
  recordIds?: string[];
  includeText?: boolean;
  /** 为之前导出过、现在已删除（或已不能导出）的记录生成撤回 void。默认 true */
  includeVoids?: boolean;
  /** 授权时刻（用户点击“生成”的时刻），默认现在 */
  grantedAt?: string;
}

export interface BuildResult {
  file: ExchangeFile;
  skipped: Skipped[];
  /** 本次包含的本地记录 ID */
  localRecordIds: string[];
}

export async function selectRecords(o: Pick<BuildOptions, 'from' | 'to' | 'kinds'>): Promise<HealthRecord[]> {
  if (!o.kinds.length) return [];
  return queryRecords({ from: o.from, to: o.to, kinds: o.kinds });
}

/** 每个曾导出过的 sourceRecordId 的最后状态 */
async function lastExported(): Promise<Map<string, ExchangeRef>> {
  const rows = (await db.syncLog.toArray()).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || (a.at < b.at ? -1 : 1));
  const m = new Map<string, ExchangeRef>();
  for (const r of rows) for (const ref of r.refs ?? []) m.set(ref.sourceRecordId, ref);
  return m;
}

function layersFor(kinds: RecordKind[]): Layer[] {
  const l: Layer[] = [];
  if (kinds.some((k) => k !== 'body')) l.push('fact');
  if (kinds.includes('body')) l.push('feeling');
  return l;
}

export async function buildExchangeFile(o: BuildOptions): Promise<BuildResult> {
  if (o.from > o.to) throw new Error('开始日期不能晚于结束日期');
  if (!o.kinds.length) throw new Error('请至少选择一种记录类型');
  let rows = await selectRecords(o);
  if (o.recordIds) {
    const set = new Set(o.recordIds);
    rows = rows.filter((r) => set.has(r.id));
  }
  rows.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1));
  const layers = layersFor(o.kinds);
  const includeText = o.includeText ?? true;
  const sourceDeviceId = await getDeviceId();
  const records: ExchangeRecord[] = [];
  const skipped: Skipped[] = [];
  const written = new Set<string>();
  for (const r of rows) {
    const m = mapRecord(r, { includeText, layers });
    skipped.push(...m.skipped);
    for (const d of m.drafts) {
      const base: Omit<ExchangeRecord, 'contentHash'> = {
        sourceApp: LIFEOS_SOURCE_ID,
        sourceDeviceId,
        sourceRecordId: d.sourceRecordId,
        sourceRecordType: d.sourceRecordType,
        sourceUpdatedAt: d.sourceUpdatedAt,
        op: 'write',
        occurredAt: d.occurredAt,
        tz: d.tz,
        layer: d.layer,
        dimensionHint: 'health',
        sensitivity: 'sensitive',
        data: d.data,
      };
      if (d.timePrecision) base.timePrecision = d.timePrecision;
      records.push({ ...base, contentHash: await contentHashOf(base) });
      written.add(d.sourceRecordId);
    }
  }

  // 撤回：之前导出过（最后状态为 write）、现在本机已删除或已不能导出的记录。
  // 用户只是没勾选的记录不会被撤回（“文件里没有出现”≠ 删除）。
  if (o.includeVoids ?? true) {
    const last = await lastExported();
    const kindsSet = new Set(o.kinds);
    const typeToKind: Record<string, RecordKind> = { sleepLog: 'sleep', exerciseLog: 'exercise', mealLog: 'meal', bodyState: 'body' };
    for (const ref of last.values()) {
      if (ref.op !== 'write' || written.has(ref.sourceRecordId)) continue;
      if (!kindsSet.has(typeToKind[ref.sourceRecordType]) || !layers.includes(ref.layer)) continue;
      const local = await db.records.get(ref.localRecordId);
      let gone = !local;
      if (local) {
        if (local.date < o.from || local.date > o.to) continue;
        if (o.recordIds && !o.recordIds.includes(local.id)) continue;
        const still = mapRecord(local, { includeText, layers }).drafts.some((d) => d.sourceRecordId === ref.sourceRecordId);
        gone = !still;
      }
      if (!gone) continue;
      const base: Omit<ExchangeRecord, 'contentHash'> = {
        sourceApp: LIFEOS_SOURCE_ID,
        sourceDeviceId,
        sourceRecordId: ref.sourceRecordId,
        sourceRecordType: ref.sourceRecordType,
        sourceUpdatedAt: nowUtc(),
        op: 'void',
        occurredAt: ref.occurredAt,
        tz: ref.tz,
        layer: ref.layer,
        dimensionHint: 'health',
        sensitivity: 'sensitive',
        reason: local ? '来源记录已修改，该项不再存在' : '来源记录已在生息中删除',
      };
      records.push({ ...base, contentHash: await contentHashOf(base) });
    }
  }

  const exportedAt = nowUtc().replace(/\.\d{3}Z$/, 'Z');
  const synthetic = rows.length > 0 && rows.every((r) => r.synthetic === true);
  const file: ExchangeFile = {
    container: 'plain',
    manifest: {
      format: EXCHANGE_FORMAT,
      protocolVersion: EXCHANGE_PROTOCOL_VERSION,
      sourceApp: LIFEOS_SOURCE_ID,
      appVersion: APP_VERSION,
      exportId: uuid(),
      exportedAt,
      exportDeviceId: sourceDeviceId,
      timezone: deviceTz(),
      synthetic,
      scoringPolicy: 'facts-never-produce-scores',
      consent: { grantedBy: 'user', grantedAt: (o.grantedAt ?? exportedAt).replace(/\.\d{3}Z$/, 'Z'), transport: 'file', layers, dateFrom: o.from, dateTo: o.to },
      counts: { records: records.length, writes: records.filter((r) => r.op === 'write').length, voids: records.filter((r) => r.op === 'void').length },
      checksum: { alg: 'SHA-256', canonicalization: 'RFC8785-JCS', value: await sha256Hex(canonicalize(records)) },
    },
    records,
  };
  return { file, skipped, localRecordIds: rows.map((r) => r.id) };
}

/** 本机自检：checksum、counts、contentHash、sourceApp（对应协议 X1/X2/X4/X5） */
export async function verifyExchangeFile(f: ExchangeFile): Promise<string[]> {
  const e: string[] = [];
  if ((await sha256Hex(canonicalize(f.records))) !== f.manifest.checksum.value) e.push('X1 checksum 不符');
  const c = f.manifest.counts;
  if (c.records !== f.records.length || c.writes !== f.records.filter((r) => r.op === 'write').length || c.voids !== f.records.filter((r) => r.op === 'void').length) e.push('X2 counts 不符');
  const seen = new Set<string>();
  for (const r of f.records) {
    if (r.sourceApp !== f.manifest.sourceApp) e.push(`X4 ${r.sourceRecordId}`);
    if ((await contentHashOf(r)) !== r.contentHash) e.push(`X5 ${r.sourceRecordId}`);
    if (seen.has(r.sourceRecordId)) e.push(`X6 ${r.sourceRecordId}`);
    seen.add(r.sourceRecordId);
  }
  return e;
}

/** 用户保存文件后调用：记下本次导出的内容，用于“已同步过”标记和以后的撤回 */
export async function logExport(res: BuildResult, o: Pick<BuildOptions, 'from' | 'to' | 'kinds'>): Promise<void> {
  const refs: ExchangeRef[] = res.file.records.map((r) => ({
    sourceRecordId: r.sourceRecordId,
    localRecordId: r.sourceRecordId.split(':')[0],
    sourceRecordType: r.sourceRecordType,
    layer: r.layer,
    occurredAt: r.occurredAt,
    tz: r.tz,
    op: r.op,
    contentHash: r.contentHash,
  }));
  const seq = (await db.syncLog.toArray()).reduce((m, r) => Math.max(m, r.seq ?? 0), 0) + 1;
  await db.syncLog.put({
    seq,
    id: res.file.manifest.exportId,
    at: res.file.manifest.exportedAt,
    recordIds: [...new Set(refs.filter((r) => r.op === 'write').map((r) => r.localRecordId))],
    from: o.from,
    to: o.to,
    kinds: [...o.kinds],
    refs,
  });
}

export async function syncedRecordIds(): Promise<Set<string>> {
  const rows = await db.syncLog.toArray();
  return new Set(rows.flatMap((r) => r.recordIds));
}

/** 协议建议的文件名：lifeos-exchange_<App标识>_<导出日期>_<exportId前8位>.json */
export function exchangeFileName(f: ExchangeFile, localDate: string): string {
  return `lifeos-exchange_${LIFEOS_SOURCE_ID}_${localDate}_${f.manifest.exportId.slice(0, 8)}.json`;
}
