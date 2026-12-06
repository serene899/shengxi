import { db } from './db';
import type { HealthDay, HealthWorkout } from './types';
import type { TrendPoint } from './history';
import { addDays, dateRange, isDate, nowUtc, today } from './time';

/**
 * 健康数据导入（v0.4.0）。
 *
 * 平台事实：网页 / PWA 无法直读苹果健康（HealthKit 仅限原生 App），因此走文件桥：
 * 小米手环 → 小米运动健康写入苹果健康 → iOS 快捷指令按日汇总导出 JSON → 在生息里导入本文件。
 * 数据按天聚合存在 healthDays 表；导入只 upsert healthDays，永不修改 / 删除手动 records。
 * 合并规则（幂等）：按 date 逐字段合并，导入值非空才覆盖；同一文件重复导入结果一致。
 */

export const HEALTH_FORMAT = 'shengxi-health';
export const HEALTH_FORMAT_VERSION = 1;
export const HEALTH_SOURCE = 'apple-health' as const;

/** 校验通过后的一天数据（不含 source / updatedAt，那是落库时补的） */
export type HealthDayData = Omit<HealthDay, 'source' | 'updatedAt'>;

export interface HealthImportFile {
  format: typeof HEALTH_FORMAT;
  version: typeof HEALTH_FORMAT_VERSION;
  exportedAt: string;
  days: HealthDayData[];
}

const MAX_DAYS = 3660; // 约 10 年，防止异常大文件
const DAY_KEYS = ['date', 'steps', 'sleepMinutes', 'sleepStart', 'sleepEnd', 'workouts', 'weightKg', 'restingHeartRate'] as const;
const FILE_KEYS = ['format', 'version', 'exportedAt', 'days'] as const;
const WORKOUT_KEYS = ['type', 'minutes', 'kcal'] as const;
// epoch 毫秒的合理范围（2000-01-01 ~ 2100-01-01 UTC）
const EPOCH_MIN = Date.UTC(2000, 0, 1);
const EPOCH_MAX = Date.UTC(2100, 0, 1);

const isIntIn = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const isNumIn = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

function checkWorkout(w: unknown): string[] {
  if (!w || typeof w !== 'object' || Array.isArray(w)) return ['不是对象'];
  const o = w as Record<string, unknown>;
  const errs: string[] = [];
  for (const k of Object.keys(o)) if (!(WORKOUT_KEYS as readonly string[]).includes(k)) errs.push(`含未知字段 ${k}`);
  if (typeof o.type !== 'string' || !o.type.trim() || o.type.length > 50) errs.push('type 无效');
  if (!isIntIn(o.minutes, 1, 1440)) errs.push('minutes 无效（需为 1~1440 的整数）');
  if (o.kcal !== undefined && !isNumIn(o.kcal, 0, 10000)) errs.push('kcal 无效');
  return errs;
}

/**
 * 校验一天的数据字段（导入文件与备份中的 healthDays 共用）。
 * allowMeta=true 时允许 source / updatedAt（备份行带这两个字段）。
 * 返回错误信息，空数组表示通过。
 */
export function validateHealthDay(input: unknown, allowMeta = false): string[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['不是对象'];
  const o = input as Record<string, unknown>;
  const errs: string[] = [];
  const allowed = new Set<string>([...DAY_KEYS, ...(allowMeta ? ['source', 'updatedAt'] : [])]);
  for (const k of Object.keys(o)) if (!allowed.has(k)) errs.push(`含未知字段 ${k}`);
  if (!isDate(o.date)) errs.push('date 无效');
  if (o.steps !== undefined && !isIntIn(o.steps, 0, 200000)) errs.push('steps 无效（需为 0~200000 的整数）');
  if (o.sleepMinutes !== undefined && !isIntIn(o.sleepMinutes, 0, 1440)) errs.push('sleepMinutes 无效（需为 0~1440 的整数）');
  const epochOk = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= EPOCH_MIN && v < EPOCH_MAX;
  if (o.sleepStart !== undefined && !epochOk(o.sleepStart)) errs.push('sleepStart 无效');
  if (o.sleepEnd !== undefined && !epochOk(o.sleepEnd)) errs.push('sleepEnd 无效');
  if (epochOk(o.sleepStart) && epochOk(o.sleepEnd) && (o.sleepEnd as number) <= (o.sleepStart as number)) {
    errs.push('sleepEnd 需晚于 sleepStart');
  }
  if (o.workouts !== undefined) {
    if (!Array.isArray(o.workouts)) errs.push('workouts 不是数组');
    else {
      if (o.workouts.length > 50) errs.push('workouts 条数过多');
      o.workouts.forEach((w, i) => {
        const e = checkWorkout(w);
        if (e.length) errs.push(`workouts 第 ${i + 1} 条：${e.join('，')}`);
      });
    }
  }
  if (o.weightKg !== undefined && !isNumIn(o.weightKg, 20, 400)) errs.push('weightKg 无效（需为 20~400）');
  if (o.restingHeartRate !== undefined && !isIntIn(o.restingHeartRate, 20, 250)) errs.push('restingHeartRate 无效（需为 20~250 的整数）');
  if (allowMeta) {
    if (o.source !== undefined && o.source !== 'apple-health' && o.source !== 'manual') errs.push('source 无效');
    if (o.updatedAt !== undefined && (typeof o.updatedAt !== 'string' || Number.isNaN(Date.parse(o.updatedAt)))) errs.push('updatedAt 无效');
  }
  if (!errs.length) {
    const hasData = DAY_KEYS.some((k) => k !== 'date' && o[k] !== undefined);
    if (!hasData) errs.push('没有任何数据字段');
  }
  return errs;
}

/** 把校验通过的对象收成干净的 HealthDayData（去掉 undefined、复制 workouts） */
function toDayData(o: Record<string, unknown>): HealthDayData {
  const d: HealthDayData = { date: o.date as string };
  if (o.steps !== undefined) d.steps = o.steps as number;
  if (o.sleepMinutes !== undefined) d.sleepMinutes = o.sleepMinutes as number;
  if (o.sleepStart !== undefined) d.sleepStart = o.sleepStart as number;
  if (o.sleepEnd !== undefined) d.sleepEnd = o.sleepEnd as number;
  if (o.workouts !== undefined) {
    d.workouts = (o.workouts as HealthWorkout[]).map((w) => {
      const x: HealthWorkout = { type: w.type, minutes: w.minutes };
      if (w.kcal !== undefined) x.kcal = w.kcal;
      return x;
    });
  }
  if (o.weightKg !== undefined) d.weightKg = o.weightKg as number;
  if (o.restingHeartRate !== undefined) d.restingHeartRate = o.restingHeartRate as number;
  return d;
}

/**
 * 逐字段合并（导入的核心规则）：incoming 中非空（!== undefined）的字段覆盖 base，
 * 未提供的字段保留 base。workouts 视为一个字段：导入带了就整体替换。
 * 同一规则用于同文件内同日多条、导入对已有行、备份合并恢复。
 */
export function mergeHealthDayData<T extends HealthDayData>(base: T | undefined, incoming: HealthDayData): HealthDayData {
  const out: HealthDayData = base ? { ...base } : { date: incoming.date };
  out.date = incoming.date;
  if (incoming.steps !== undefined) out.steps = incoming.steps;
  if (incoming.sleepMinutes !== undefined) out.sleepMinutes = incoming.sleepMinutes;
  if (incoming.sleepStart !== undefined) out.sleepStart = incoming.sleepStart;
  if (incoming.sleepEnd !== undefined) out.sleepEnd = incoming.sleepEnd;
  if (incoming.workouts !== undefined) out.workouts = incoming.workouts.map((w) => ({ ...w }));
  if (incoming.weightKg !== undefined) out.weightKg = incoming.weightKg;
  if (incoming.restingHeartRate !== undefined) out.restingHeartRate = incoming.restingHeartRate;
  return out;
}

export interface HealthValidation {
  ok: boolean;
  errors: string[];
  file?: HealthImportFile;
  /** 识别出的输入格式（校验通过时给出），供预览界面标注 */
  sourceFormat?: 'json' | 'lines';
}

/**
 * 「空数据天」判定（v0.4.3）：对象只有合法日期，其余数据字段全部缺失或为 null。
 * 这类天（如导出时当天尚无任何数据）在导入时跳过，不算错误；
 * 含未知字段、日期非法、或任一字段带实际值的对象不算空天，照常走严格校验。
 */
function isEmptyHealthDay(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const o = raw as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!(DAY_KEYS as readonly string[]).includes(k)) return false;
  if (!isDate(o.date)) return false;
  return DAY_KEYS.every((k) => k === 'date' || o[k] === undefined || o[k] === null);
}

/** 严格校验 shengxi-health 导入文件。任何一处不合法 → 整体拒绝，调用方不得落库。 */
export function validateHealthImport(input: unknown): HealthValidation {
  const errors: string[] = [];
  let obj = input;
  if (typeof input === 'string') {
    try {
      obj = JSON.parse(input);
    } catch {
      return { ok: false, errors: ['文件不是有效的 JSON'] };
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, errors: ['文件内容不是健康数据对象'] };
  const o = obj as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!(FILE_KEYS as readonly string[]).includes(k)) errors.push(`文件含未知字段 ${k}`);
  if (o.format !== HEALTH_FORMAT) errors.push('不是生息健康数据文件（format 不符）');
  if (o.version !== HEALTH_FORMAT_VERSION) {
    const n = Number(o.version);
    errors.push(Number.isFinite(n) && n > HEALTH_FORMAT_VERSION
      ? `健康数据来自更新版本（version ${String(o.version)}），请先更新生息`
      : '健康数据版本不受支持');
  }
  if (typeof o.exportedAt !== 'string' || Number.isNaN(Date.parse(o.exportedAt))) errors.push('exportedAt 缺失或格式异常');
  if (!Array.isArray(o.days)) errors.push('缺少 days');
  else if (o.days.length === 0) errors.push('文件中没有健康数据');
  else if (o.days.length > MAX_DAYS) errors.push(`天数过多（最多 ${MAX_DAYS} 天）`);
  if (errors.length) return { ok: false, errors };

  const byDate = new Map<string, HealthDayData>();
  (o.days as unknown[]).forEach((raw, i) => {
    if (isEmptyHealthDay(raw)) return; // 空数据天（只有日期）：跳过，不报错、不落库（v0.4.3，与文本行全空行同口径）
    const e = validateHealthDay(raw);
    if (e.length) {
      errors.push(`第 ${i + 1} 天：${e.join('，')}`);
      return;
    }
    const d = toDayData(raw as Record<string, unknown>);
    // 同一文件里同一天出现多次：按同一逐字段规则先在文件内合并，保证结果确定、重导一致
    byDate.set(d.date, mergeHealthDayData(byDate.get(d.date), d));
  });
  if (!errors.length && byDate.size === 0) errors.push('文件中没有健康数据');
  if (errors.length) return { ok: false, errors };
  const days = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  return { ok: true, errors, sourceFormat: 'json', file: { format: HEALTH_FORMAT, version: HEALTH_FORMAT_VERSION, exportedAt: o.exportedAt as string, days } };
}

/* ------------------------------------------------------------------ */
/* 简易文本行格式（v0.4.2）：给手搭快捷指令用，拼一行文本比拼词典 JSON 容易得多。
 * 首行固定为标识行，其后每行一天：
 *   date|steps|sleepMinutes|workoutMinutes|weightKg|restingHeartRate
 * 尾部空段可省略，中间空段表示无此项。解析成 HealthDayData 后，
 * 与 JSON 格式走完全相同的预览 / 逐字段合并 / 落库路径（validateHealthDay 同一套校验口径）。
 */

export const HEALTH_LINES_HEADER = 'shengxi-health-lines v1';

/** 按首个非空行判别输入格式：等于文本标识行 → lines，否则按 JSON 处理 */
export function detectHealthTextFormat(text: string): 'json' | 'lines' {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    return line === HEALTH_LINES_HEADER ? 'lines' : 'json';
  }
  return 'json';
}

/** 统一入口：按内容自动判别 JSON / 文本行格式并校验 */
export function parseHealthImportText(text: string): HealthValidation {
  return detectHealthTextFormat(text) === 'lines' ? validateHealthLines(text) : validateHealthImport(text);
}

function parseLineNumber(seg: string, label: string): { v?: number; err?: string } {
  if (seg === '') return {};
  const n = Number(seg);
  if (!Number.isFinite(n)) return { err: `${label}不是数字（${seg}）` };
  return { v: n };
}

/** 严格校验文本行格式。任一行不合法 → 整体拒绝，错误指明物理行号（含标识行与空行在内计数）。 */
export function validateHealthLines(text: string): HealthValidation {
  const errors: string[] = [];
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rawLines = body.split('\n');
  const maxDate = addDays(today(), 1);
  const byDate = new Map<string, HealthDayData>();
  let headerSeen = false;
  let dataLines = 0;

  rawLines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const line = raw.trim();
    if (!line) return; // 空行忽略
    if (!headerSeen) {
      if (line !== HEALTH_LINES_HEADER) errors.push(`第 ${lineNo} 行：缺少文件标识（首行应为 ${HEALTH_LINES_HEADER}）`);
      headerSeen = true;
      return;
    }
    const segs = line.split('|').map((s) => s.trim());
    if (segs.length > 6) {
      errors.push(`第 ${lineNo} 行：字段过多（每行应为 6 段：日期|步数|睡眠分钟|运动分钟|体重|静息心率）`);
      return;
    }
    const [dateSeg = '', stepsSeg = '', sleepSeg = '', workoutSeg = '', weightSeg = '', hrSeg = ''] = segs;
    const steps = parseLineNumber(stepsSeg, '步数');
    const sleep = parseLineNumber(sleepSeg, '睡眠分钟');
    const workout = parseLineNumber(workoutSeg, '运动分钟');
    const weight = parseLineNumber(weightSeg, '体重');
    const hr = parseLineNumber(hrSeg, '静息心率');
    const parseErr = [steps, sleep, workout, weight, hr].find((r) => r.err)?.err;
    if (parseErr) {
      errors.push(`第 ${lineNo} 行：${parseErr}`);
      return;
    }
    if (workout.v !== undefined && (!Number.isInteger(workout.v) || workout.v < 0 || workout.v > 1440)) {
      errors.push(`第 ${lineNo} 行：运动分钟无效（需为 0~1440 的整数）`);
      return;
    }
    const o: Record<string, unknown> = { date: dateSeg };
    if (steps.v !== undefined) o.steps = steps.v;
    if (sleep.v !== undefined) o.sleepMinutes = sleep.v;
    // 运动分钟 > 0 才生成一条训练；0 或空表示当天没有训练
    if (workout.v !== undefined && workout.v > 0) o.workouts = [{ type: '体能训练', minutes: workout.v }];
    if (weight.v !== undefined) o.weightKg = weight.v;
    if (hr.v !== undefined) o.restingHeartRate = hr.v;
    const dayErrs = validateHealthDay(o);
    // v0.4.3：日期合法但全字段为空（如今天凌晨还没产生数据，快捷指令照样导出一行）→ 跳过，
    // 不报错、不建行、不计入天数。validateHealthDay 在没有其他错误时以「没有任何数据字段」
    // 标记这种情况；日期非法等其他错误仍照常整文件拒绝。
    const onlyNoData = dayErrs.length === 1 && dayErrs[0] === '没有任何数据字段';
    if (dayErrs.length && !onlyNoData) {
      errors.push(`第 ${lineNo} 行：${dayErrs.join('，')}`);
      return;
    }
    const d = toDayData(o);
    if (d.date > maxDate) {
      errors.push(`第 ${lineNo} 行：日期 ${d.date} 晚于明天`);
      return;
    }
    if (onlyNoData) return; // 全空行跳过
    dataLines++;
    // 同一文件里同一天出现多次：与 JSON 路径相同，后行非空字段覆盖先行
    byDate.set(d.date, mergeHealthDayData(byDate.get(d.date), d));
  });

  if (!headerSeen) errors.push(`缺少文件标识（首行应为 ${HEALTH_LINES_HEADER}）`);
  if (!errors.length && dataLines === 0) errors.push('文件中没有健康数据');
  if (!errors.length && dataLines > MAX_DAYS) errors.push(`天数过多（最多 ${MAX_DAYS} 天）`);
  if (errors.length) return { ok: false, errors };
  const days = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  return { ok: true, errors, sourceFormat: 'lines', file: { format: HEALTH_FORMAT, version: HEALTH_FORMAT_VERSION, exportedAt: nowUtc(), days } };
}

export interface HealthImportPreview {
  /** 文件中的天数（同日已在文件内合并） */
  days: number;
  from: string;
  to: string;
  counts: { steps: number; sleep: number; workouts: number; weight: number; restingHeartRate: number };
  /** 本机还没有的天数（将新增） */
  added: number;
  /** 本机已有的天数（将按逐字段规则合并更新） */
  updated: number;
}

/** 导入预览：只读统计，不写库。 */
export async function previewHealthImport(days: HealthDayData[]): Promise<HealthImportPreview> {
  const counts = { steps: 0, sleep: 0, workouts: 0, weight: 0, restingHeartRate: 0 };
  let added = 0;
  let updated = 0;
  for (const d of days) {
    if (d.steps !== undefined) counts.steps++;
    if (d.sleepMinutes !== undefined) counts.sleep++;
    if (d.workouts !== undefined) counts.workouts += d.workouts.length;
    if (d.weightKg !== undefined) counts.weight++;
    if (d.restingHeartRate !== undefined) counts.restingHeartRate++;
    if (await db.healthDays.get(d.date)) updated++;
    else added++;
  }
  const sorted = [...days].sort((a, b) => (a.date < b.date ? -1 : 1));
  return { days: days.length, from: sorted[0]?.date ?? '', to: sorted[sorted.length - 1]?.date ?? '', counts, added, updated };
}

export interface HealthImportReport {
  /** 实际写入的天数 */
  written: number;
  added: number;
  updated: number;
}

/**
 * 正式导入：在一个事务中按 date upsert + 逐字段合并。
 * 导入贡献了数据的行 source 记 'apple-health'（即使该行原是手动体重行）。
 * records 表完全不触碰。
 */
export async function importHealthDays(days: HealthDayData[]): Promise<HealthImportReport> {
  const report: HealthImportReport = { written: 0, added: 0, updated: 0 };
  await db.transaction('rw', db.healthDays, async () => {
    for (const d of days) {
      const cur = await db.healthDays.get(d.date);
      const merged = mergeHealthDayData(cur, d);
      const row: HealthDay = { ...merged, source: HEALTH_SOURCE, updatedAt: nowUtc() };
      await db.healthDays.put(row);
      report.written++;
      if (cur) report.updated++;
      else report.added++;
    }
  });
  return report;
}

/**
 * 手动记体重：写入当天 healthDays.weightKg（保留当天已有导入字段）。
 * 优先级：手动录入即时生效；之后再导入的同日体重非空则会覆盖它（导入=苹果健康的新数据）。
 * source：新行记 'manual'；已有导入行保持 'apple-health'（该行主体仍是导入数据）。
 */
export async function saveManualWeight(date: string, kg: number): Promise<HealthDay> {
  if (!isDate(date)) throw new Error('日期格式不正确');
  if (!isNumIn(kg, 20, 400)) throw new Error('体重需在 20~400 公斤之间');
  const weightKg = Math.round(kg * 10) / 10;
  const cur = await db.healthDays.get(date);
  const row: HealthDay = {
    ...(cur ?? { date }),
    date,
    weightKg,
    source: cur?.source ?? 'manual',
    updatedAt: nowUtc(),
  };
  await db.healthDays.put(row);
  return row;
}

export async function healthDayOf(date: string): Promise<HealthDay | undefined> {
  return db.healthDays.get(date);
}

export async function healthDaysInRange(from: string, to: string): Promise<HealthDay[]> {
  return db.healthDays.where('date').between(from, to, true, true).toArray();
}

/** 某日（含）之前最近一次体重；没有返回 null */
export async function latestWeight(upToDate: string): Promise<{ kg: number; date: string } | null> {
  const rows = await db.healthDays.where('date').belowOrEqual(upToDate).toArray();
  for (let i = rows.length - 1; i >= 0; i--) {
    const w = rows[i].weightKg;
    if (w !== undefined) return { kg: w, date: rows[i].date };
  }
  return null;
}

/** 把 healthDays 折成趋势点（沿用全站口径：无数据日为 null，不补 0、不插值） */
export function healthPoints(days: HealthDay[], end: string, n: number, pick: (d: HealthDay) => number | undefined): TrendPoint[] {
  const start = addDays(end, -(n - 1));
  const byDate = new Map(days.map((d) => [d.date, d]));
  return dateRange(start, end).map((date) => {
    const d = byDate.get(date);
    const v = d ? pick(d) : undefined;
    return { date, value: typeof v === 'number' ? v : null };
  });
}
