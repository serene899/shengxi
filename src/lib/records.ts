import { db } from './db';
import type {
  BodyRecord, ExerciseRecord, HealthRecord, Level, MealRecord, MealType, RecordKind, SleepRecord,
} from './types';
import { MEAL_TYPES, RECORD_KINDS } from './types';
import { computeSleep, deviceTz, durationBetween, isDate, isLocalDateTime, isTime, nowUtc, uuid } from './time';

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

const MAX_TEXT = 2000;
const MAX_NAME = 100;

function cleanText(v: unknown, max = MAX_TEXT): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new ValidationError('文字内容格式不正确');
  const t = v.trim();
  if (!t) return undefined;
  if (t.length > max) throw new ValidationError(`文字不能超过 ${max} 字`);
  return t;
}

function cleanLevel(v: unknown, label: string): Level | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 5) throw new ValidationError(`${label}需为 1~5`);
  return v as Level;
}

function cleanMinutes(v: unknown, label: string, max = 1440): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v)) throw new ValidationError(`${label}需为整数分钟`);
  if (v <= 0) throw new ValidationError(`${label}需大于 0`);
  if (v > max) throw new ValidationError(`${label}不能超过 ${max} 分钟`);
  return v;
}

/** 次数类字段（如夜间醒来次数）：与 cleanMinutes 不同，0 是有效值（整夜未醒） */
function cleanCount(v: unknown, label: string, max = 20): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v)) throw new ValidationError(`${label}需为整数`);
  if (v < 0) throw new ValidationError(`${label}不能小于 0`);
  if (v > max) throw new ValidationError(`${label}不能超过 ${max}`);
  return v;
}

function requireDate(v: unknown): string {
  if (!isDate(v)) throw new ValidationError('日期格式不正确');
  return v;
}

/** 去掉值为 undefined 的键，保证「没有记录就保持空白」，不写入默认值 */
function compact<T extends object>(o: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as T;
}

type Draft<T extends HealthRecord> = Omit<T, 'id' | 'createdAt' | 'updatedAt' | 'tz' | 'kind'> & {
  id?: string;
  createdAt?: string;
  tz?: string;
};

function base(kind: RecordKind, d: { id?: string; createdAt?: string; tz?: string; date: unknown; synthetic?: boolean }) {
  const now = nowUtc();
  return {
    id: d.id ?? uuid(),
    kind,
    date: requireDate(d.date),
    createdAt: d.createdAt ?? now,
    updatedAt: now,
    tz: d.tz ?? deviceTz(),
    synthetic: d.synthetic === true ? true : undefined,
  };
}

export function buildMeal(d: Draft<MealRecord>): MealRecord {
  if (!MEAL_TYPES.includes(d.mealType as MealType)) throw new ValidationError('请选择餐次');
  if (d.time !== undefined && d.time !== '' && !isTime(d.time)) throw new ValidationError('时间格式不正确');
  const rec = compact<MealRecord>({
    ...base('meal', d),
    kind: 'meal',
    mealType: d.mealType,
    foodName: cleanText(d.foodName, MAX_NAME),
    time: d.time || undefined,
    note: cleanText(d.note),
    photoId: d.photoId || undefined,
  });
  if (!rec.foodName && !rec.note && !rec.photoId) throw new ValidationError('填写食物名称、备注或添加照片，至少一项');
  return rec;
}

export interface SleepInput {
  synthetic?: boolean;
  id?: string;
  createdAt?: string;
  tz?: string;
  /** 起床当天 */
  date: string;
  bedTime?: string;
  wakeTime?: string;
  /** 仅在没有填写入睡 / 起床时间时使用 */
  manualMinutes?: number;
  feeling?: string;
  feelingTag?: string;
  /** 夜间醒来次数（0~20，v0.6.0） */
  nightAwakenings?: number;
  /** 睡眠质量 1~5（v0.6.0） */
  sleepQuality?: Level;
  /** 起床后精神状态 1~5（v0.6.0） */
  wakeFeeling?: Level;
}

export function buildSleep(d: SleepInput): SleepRecord {
  const b = base('sleep', d);
  let bedAt: string | undefined;
  let wakeAt: string | undefined;
  let durationMinutes: number | undefined;
  let durationSource: SleepRecord['durationSource'];
  const hasBed = !!d.bedTime;
  const hasWake = !!d.wakeTime;
  if (hasBed && !isTime(d.bedTime)) throw new ValidationError('入睡时间格式不正确');
  if (hasWake && !isTime(d.wakeTime)) throw new ValidationError('起床时间格式不正确');
  if (hasBed && hasWake) {
    const s = computeSleep(b.date, d.bedTime!, d.wakeTime!);
    if (!s) throw new ValidationError('入睡和起床时间相同，无法计算时长');
    bedAt = s.bedAt;
    wakeAt = s.wakeAt;
    durationMinutes = s.durationMinutes;
    durationSource = 'computed';
  } else {
    // 只填了一个时间：如实保存，不推算时长
    if (hasWake) wakeAt = `${b.date}T${d.wakeTime}`;
    if (hasBed) bedAt = `${b.date}T${d.bedTime}`;
    const manual = cleanMinutes(d.manualMinutes, '睡眠时长');
    if (manual !== undefined) {
      durationMinutes = manual;
      durationSource = 'manual';
    }
  }
  const rec = compact<SleepRecord>({
    ...b,
    kind: 'sleep',
    bedAt,
    wakeAt,
    durationMinutes,
    durationSource,
    feeling: cleanText(d.feeling),
    feelingTag: cleanText(d.feelingTag, 20),
    nightAwakenings: cleanCount(d.nightAwakenings, '夜间醒来次数'),
    sleepQuality: cleanLevel(d.sleepQuality, '睡眠质量'),
    wakeFeeling: cleanLevel(d.wakeFeeling, '起床后精神状态'),
  });
  if (!rec.bedAt && !rec.wakeAt && rec.durationMinutes === undefined && !rec.feeling && !rec.feelingTag
    && rec.nightAwakenings === undefined && rec.sleepQuality === undefined && rec.wakeFeeling === undefined) {
    throw new ValidationError('填写入睡 / 起床时间、时长或感受，至少一项');
  }
  return rec;
}

export function buildExercise(d: Draft<ExerciseRecord>): ExerciseRecord {
  // 开始 / 结束时间只校验格式（与 endTime 对称）；两者与时长不一致时也如实保存，不推导、不纠错（v0.8.0）
  if (d.startTime && !isTime(d.startTime)) throw new ValidationError('开始时间格式不正确');
  if (d.endTime && !isTime(d.endTime)) throw new ValidationError('结束时间格式不正确');
  const rec = compact<ExerciseRecord>({
    ...base('exercise', d),
    kind: 'exercise',
    exerciseType: cleanText(d.exerciseType, MAX_NAME),
    durationMinutes: cleanMinutes(d.durationMinutes, '运动时长'),
    startTime: d.startTime || undefined,
    endTime: d.endTime || undefined,
    feeling: cleanText(d.feeling),
  });
  if (!rec.exerciseType && rec.durationMinutes === undefined && !rec.feeling) {
    throw new ValidationError('填写运动类型、时长或感受，至少一项');
  }
  return rec;
}

export function buildBody(d: Draft<BodyRecord>): BodyRecord {
  const rec = compact<BodyRecord>({
    ...base('body', d),
    kind: 'body',
    energy: cleanLevel(d.energy, '精力'),
    comfort: cleanLevel(d.comfort, '身体舒适程度'),
    fatigue: cleanLevel(d.fatigue, '疲劳感'),
    bodyFeeling: cleanText(d.bodyFeeling),
    dailyNote: cleanText(d.dailyNote),
  });
  if (!rec.energy && !rec.comfort && !rec.fatigue && !rec.bodyFeeling && !rec.dailyNote) {
    throw new ValidationError('至少填写一项');
  }
  return rec;
}

export async function saveRecord(rec: HealthRecord): Promise<HealthRecord> {
  await db.records.put(rec);
  return rec;
}

export async function saveMeal(d: Draft<MealRecord>, photo?: { blob: Blob; mime: string; width?: number; height?: number }) {
  return db.transaction('rw', db.records, db.photos, async () => {
    let photoId = d.photoId;
    if (photo) {
      photoId = uuid();
      await db.photos.put({ id: photoId, ...photo, createdAt: nowUtc() });
    }
    const prev = d.id ? ((await db.records.get(d.id)) as MealRecord | undefined) : undefined;
    const rec = buildMeal({ ...d, photoId });
    if (prev?.photoId && prev.photoId !== rec.photoId) await db.photos.delete(prev.photoId);
    await db.records.put(rec);
    return rec;
  });
}

export const saveSleep = (d: SleepInput) => saveRecord(buildSleep(d));
export const saveExercise = (d: Draft<ExerciseRecord>) => saveRecord(buildExercise(d));
export const saveBody = (d: Draft<BodyRecord>) => saveRecord(buildBody(d));

export async function deleteRecord(id: string): Promise<void> {
  await db.transaction('rw', db.records, db.photos, async () => {
    const r = await db.records.get(id);
    if (r && r.kind === 'meal' && r.photoId) await db.photos.delete(r.photoId);
    await db.records.delete(id);
  });
}

/** 结构校验（导入、恢复用）。返回错误信息，空数组表示通过。 */
export function validateRecord(r: unknown): string[] {
  const errs: string[] = [];
  if (!r || typeof r !== 'object') return ['不是对象'];
  const o = r as Record<string, unknown>;
  const need = (k: string, ok: boolean) => { if (!ok) errs.push(`${k} 无效`); };
  need('id', typeof o.id === 'string' && o.id.length > 0 && o.id.length <= 64);
  need('kind', RECORD_KINDS.includes(o.kind as RecordKind));
  need('date', isDate(o.date));
  need('createdAt', typeof o.createdAt === 'string' && !Number.isNaN(Date.parse(o.createdAt)));
  need('updatedAt', typeof o.updatedAt === 'string' && !Number.isNaN(Date.parse(o.updatedAt)));
  need('tz', typeof o.tz === 'string' && o.tz.length > 0 && o.tz.length <= 64);
  if (o.synthetic !== undefined) need('synthetic', o.synthetic === true);
  const optStr = (k: string, max = MAX_TEXT) => {
    if (o[k] !== undefined) need(k, typeof o[k] === 'string' && (o[k] as string).length <= max);
  };
  const optLevel = (k: string) => {
    if (o[k] !== undefined) need(k, Number.isInteger(o[k]) && (o[k] as number) >= 1 && (o[k] as number) <= 5);
  };
  const optMin = (k: string) => {
    if (o[k] !== undefined) need(k, Number.isInteger(o[k]) && (o[k] as number) > 0 && (o[k] as number) <= 1440);
  };
  switch (o.kind) {
    case 'meal':
      need('mealType', MEAL_TYPES.includes(o.mealType as MealType));
      optStr('foodName', MAX_NAME); optStr('note');
      if (o.time !== undefined) need('time', isTime(o.time));
      if (o.photoId !== undefined) need('photoId', typeof o.photoId === 'string');
      break;
    case 'sleep':
      if (o.bedAt !== undefined) need('bedAt', isLocalDateTime(o.bedAt));
      if (o.wakeAt !== undefined) need('wakeAt', isLocalDateTime(o.wakeAt));
      optMin('durationMinutes');
      if (o.durationSource !== undefined) need('durationSource', o.durationSource === 'computed' || o.durationSource === 'manual');
      if (o.durationSource === 'computed' && typeof o.bedAt === 'string' && typeof o.wakeAt === 'string') {
        need('durationMinutes（与入睡/起床时间不一致）', durationBetween(o.bedAt, o.wakeAt) === o.durationMinutes);
      }
      optStr('feeling'); optStr('feelingTag', 20);
      // v0.6.0 新字段：有才校验（整数 0~20 / Level 1~5），缺失合法（旧记录无此键）
      if (o.nightAwakenings !== undefined) need('nightAwakenings', Number.isInteger(o.nightAwakenings) && (o.nightAwakenings as number) >= 0 && (o.nightAwakenings as number) <= 20);
      optLevel('sleepQuality'); optLevel('wakeFeeling');
      break;
    case 'exercise':
      optStr('exerciseType', MAX_NAME); optMin('durationMinutes'); optStr('feeling');
      // v0.8.0 新字段：有才校验（HH:mm 格式），缺失合法（旧记录无此键）
      if (o.startTime !== undefined) need('startTime', isTime(o.startTime));
      if (o.endTime !== undefined) need('endTime', isTime(o.endTime));
      break;
    case 'body':
      optLevel('energy'); optLevel('comfort'); optLevel('fatigue'); optStr('bodyFeeling'); optStr('dailyNote');
      break;
  }
  return errs;
}
