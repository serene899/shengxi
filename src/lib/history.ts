import { db } from './db';
import type { BodyRecord, ExerciseRecord, HealthDay, HealthRecord, MealRecord, MealType, RecordKind, SleepRecord } from './types';
import { MEAL_TYPES } from './types';
import { aggregateFrequentFoods, type FrequentFood } from './frequent';
import { addDays, dateRange, pad } from './time';

export interface HistoryQuery {
  from?: string;
  to?: string;
  kinds?: RecordKind[];
}

const mealOrder = (r: HealthRecord) => (r.kind === 'meal' ? MEAL_TYPES.indexOf((r as MealRecord).mealType) : 0);
const kindOrder: Record<RecordKind, number> = { sleep: 0, meal: 1, exercise: 2, body: 3 };

/** 同一天内的展示顺序：睡眠 → 饮食（按时间 / 餐次）→ 运动 → 心理状态 */
export function sortDay(a: HealthRecord, b: HealthRecord): number {
  if (a.kind !== b.kind) return kindOrder[a.kind] - kindOrder[b.kind];
  if (a.kind === 'meal' && b.kind === 'meal') {
    const ta = a.time ?? '';
    const tb = b.time ?? '';
    if (ta && tb && ta !== tb) return ta < tb ? -1 : 1;
    const m = mealOrder(a) - mealOrder(b);
    if (m) return m;
  }
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
}

/** 按日期范围与类型查询，日期倒序、同日按 sortDay 排序 */
export async function queryRecords(q: HistoryQuery = {}): Promise<HealthRecord[]> {
  const from = q.from ?? '0000-01-01';
  const to = q.to ?? '9999-12-31';
  let rows = await db.records.where('date').between(from, to, true, true).toArray();
  if (q.kinds && q.kinds.length) {
    const set = new Set(q.kinds);
    rows = rows.filter((r) => set.has(r.kind));
  }
  return rows.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : sortDay(a, b)));
}

export async function recordsOfDay(date: string, kinds?: RecordKind[]): Promise<HealthRecord[]> {
  const rows = await queryRecords({ from: date, to: date, kinds });
  return rows.sort(sortDay);
}

export interface DayGroup {
  date: string;
  records: HealthRecord[];
}

export function groupByDate(rows: HealthRecord[]): DayGroup[] {
  const map = new Map<string, HealthRecord[]>();
  for (const r of rows) {
    if (!map.has(r.date)) map.set(r.date, []);
    map.get(r.date)!.push(r);
  }
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([date, records]) => ({ date, records: records.sort(sortDay) }));
}

/** 有记录的日期集合（用于日历标记） */
export async function datesWithRecords(from: string, to: string): Promise<Map<string, Set<RecordKind>>> {
  const rows = await db.records.where('date').between(from, to, true, true).toArray();
  const m = new Map<string, Set<RecordKind>>();
  for (const r of rows) {
    if (!m.has(r.date)) m.set(r.date, new Set());
    m.get(r.date)!.add(r.kind);
  }
  return m;
}

export interface TrendPoint {
  date: string;
  /** null = 当天没有该类记录（保持空白，不补 0，不插值） */
  value: number | null;
}

export interface Trends {
  days: string[];
  sleepMinutes: TrendPoint[];
  exerciseMinutes: TrendPoint[];
  /** 主观自评，仅原样展示当日平均（多条时） */
  energy: TrendPoint[];
  mealCount: TrendPoint[];
  /** 睡眠质量自评（v0.6.0）：当日平均，口径同 energy */
  sleepQuality: TrendPoint[];
  /** 起床后精神状态自评（v0.6.0）：当日平均，口径同 energy */
  wakeFeeling: TrendPoint[];
}

/**
 * 逐日睡眠时长（分钟）：手记优先 + 健康导入补位（v0.6.0 起与今日页统一口径，了结 O2）。
 * 当天手记睡眠时长合计 > 0 时用手记；否则用 healthDays 的 sleepMinutes；都没有 → null（不补 0）。
 */
export function mergedSleepMinutes(rows: HealthRecord[], healthDays: HealthDay[] | undefined, days: string[]): TrendPoint[] {
  const healthByDate = new Map((healthDays ?? []).map((d) => [d.date, d]));
  return days.map((date) => {
    const manual = rows
      .filter((r) => r.kind === 'sleep' && r.date === date)
      .reduce((a, r) => a + ((r as SleepRecord).durationMinutes ?? 0), 0);
    if (manual > 0) return { date, value: manual };
    const imported = healthByDate.get(date)?.sleepMinutes;
    return { date, value: imported ? imported : null };
  });
}

/**
 * 逐日运动时长（分钟）：手记优先 + 健康导入补位（v0.8.0 起与今日页统一口径，D7 运动半）。
 * 当天手记运动时长合计 > 0 时用手记；否则用 healthDays 当天 workouts 的分钟合计
 * （含快捷指令文本行导入形成的「体能训练」条目，与今日页导入分钟口径一致）；都没有 → null（不补 0）。
 * 与今日页概览卡的区别：概览卡是手记 + 导入相加并注明构成，趋势与近 7 日迷你图同为手记优先、同一天不重复计。
 */
export function mergedExerciseMinutes(rows: HealthRecord[], healthDays: HealthDay[] | undefined, days: string[]): TrendPoint[] {
  const healthByDate = new Map((healthDays ?? []).map((d) => [d.date, d]));
  return days.map((date) => {
    const manual = rows
      .filter((r) => r.kind === 'exercise' && r.date === date)
      .reduce((a, r) => a + ((r as ExerciseRecord).durationMinutes ?? 0), 0);
    if (manual > 0) return { date, value: manual };
    const imported = healthByDate.get(date)?.workouts?.reduce((a, w) => a + w.minutes, 0) ?? 0;
    return { date, value: imported > 0 ? imported : null };
  });
}

/** 计算最近 n 天（含 end 当天）的趋势。没有数据的日期 value 为 null。传入 healthDays 时睡眠与运动走统一口径（手记优先 + 导入补位）。 */
export function computeTrends(rows: HealthRecord[], end: string, n: number, healthDays?: HealthDay[]): Trends {
  const start = addDays(end, -(n - 1));
  const days = dateRange(start, end);
  const inRange = rows.filter((r) => r.date >= start && r.date <= end);
  const sum = (kind: 'sleep' | 'exercise') => days.map((date) => {
    const vals = inRange
      .filter((r) => r.kind === kind && r.date === date)
      .map((r) => (r as { durationMinutes?: number }).durationMinutes)
      .filter((v): v is number => typeof v === 'number');
    return { date, value: vals.length ? vals.reduce((a, b) => a + b, 0) : null };
  });
  const avgOf = (pick: (r: HealthRecord) => number | undefined) => days.map((date) => {
    const vals = inRange
      .filter((r) => r.date === date)
      .map(pick)
      .filter((v): v is number => typeof v === 'number');
    return { date, value: vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null };
  });
  const energy = avgOf((r) => (r.kind === 'body' ? (r as BodyRecord).energy : undefined));
  const sleepQuality = avgOf((r) => (r.kind === 'sleep' ? (r as SleepRecord).sleepQuality : undefined));
  const wakeFeeling = avgOf((r) => (r.kind === 'sleep' ? (r as SleepRecord).wakeFeeling : undefined));
  const mealCount = days.map((date) => {
    const c = inRange.filter((r) => r.kind === 'meal' && r.date === date).length;
    return { date, value: c ? c : null };
  });
  return {
    days,
    sleepMinutes: healthDays ? mergedSleepMinutes(inRange, healthDays, days) : sum('sleep'),
    exerciseMinutes: healthDays ? mergedExerciseMinutes(inRange, healthDays, days) : sum('exercise'),
    energy, mealCount, sleepQuality, wakeFeeling,
  };
}

export function summarize(points: TrendPoint[]) {
  const vals = points.map((p) => p.value).filter((v): v is number => v !== null);
  if (!vals.length) return { daysWithData: 0, avg: null as number | null, total: 0 };
  const total = vals.reduce((a, b) => a + b, 0);
  return { daysWithData: vals.length, avg: Math.round(total / vals.length), total };
}

/* ---------- 睡眠时刻分布（v0.6.0，借 Gadgetbridge 入睡/起床散点呈现思路） ---------- */

export interface MomentPoint {
  date: string;
  /** 归一化分钟数，null = 当天无时刻数据。入睡以正午为原点（晚间与凌晨相邻），起床以午夜为原点。 */
  minutes: number | null;
  /** 原始 HH:mm（展示用） */
  label: string | null;
}

const hmToMinutes = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
/** 入睡时刻归一：以 12:00 为 0 点，23:30 → 690、00:30 → 750，跨午夜在同一坐标系里相邻 */
const bedMinutes = (hm: string) => (hmToMinutes(hm) - 720 + 1440) % 1440;
const epochHm = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * 最近 n 天的入睡 / 起床时刻。手记优先：取当天最后一条带时刻的睡眠记录；
 * 手记没有时用健康导入的 sleepStart / sleepEnd 补位（与时长同一口径）。都没有 → null。
 */
export function sleepMoments(rows: HealthRecord[], healthDays: HealthDay[] | undefined, end: string, n: number): { bed: MomentPoint[]; wake: MomentPoint[] } {
  const days = dateRange(addDays(end, -(n - 1)), end);
  const healthByDate = new Map((healthDays ?? []).map((d) => [d.date, d]));
  const bed: MomentPoint[] = [];
  const wake: MomentPoint[] = [];
  for (const date of days) {
    const sleeps = rows.filter((r): r is SleepRecord => r.kind === 'sleep' && r.date === date && (!!r.bedAt || !!r.wakeAt));
    const s = sleeps[sleeps.length - 1];
    const hd = healthByDate.get(date);
    const bedHm = s?.bedAt ? s.bedAt.slice(11) : hd?.sleepStart ? epochHm(hd.sleepStart) : null;
    const wakeHm = s?.wakeAt ? s.wakeAt.slice(11) : hd?.sleepEnd ? epochHm(hd.sleepEnd) : null;
    bed.push({ date, minutes: bedHm ? bedMinutes(bedHm) : null, label: bedHm });
    wake.push({ date, minutes: wakeHm ? hmToMinutes(wakeHm) : null, label: wakeHm });
  }
  return { bed, wake };
}

/* ---------- 周 / 月聚合（v0.6.0）：只对有数据的日子求平均，不补 0、不插值 ---------- */

export interface PeriodAvg {
  /** 周期起始日 YYYY-MM-DD */
  from: string;
  /** 周期结束日 YYYY-MM-DD */
  to: string;
  /** 短标签（图下轴用） */
  label: string;
  daysWithData: number;
  /** 有数据日的日均值（分钟等原始单位）；整周期无数据 → null */
  avg: number | null;
}

function aggregate(points: TrendPoint[], keyOf: (date: string) => { from: string; to: string; label: string }): PeriodAvg[] {
  const buckets = new Map<string, { meta: { from: string; to: string; label: string }; vals: number[] }>();
  for (const p of points) {
    const meta = keyOf(p.date);
    if (!buckets.has(meta.from)) buckets.set(meta.from, { meta, vals: [] });
    if (p.value !== null) buckets.get(meta.from)!.vals.push(p.value);
  }
  return [...buckets.values()]
    .sort((a, b) => (a.meta.from < b.meta.from ? -1 : 1))
    .map(({ meta, vals }) => ({
      ...meta,
      daysWithData: vals.length,
      avg: vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null,
    }));
}

/** 某日期所在周的周一（周一起始，与 aggregateByWeek 同口径） */
export function weekStartOf(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=周日
  return addDays(date, -((dow + 6) % 7));
}

/** 按周聚合（周一起始） */
export function aggregateByWeek(points: TrendPoint[]): PeriodAvg[] {
  return aggregate(points, (date) => {
    const from = weekStartOf(date);
    return { from, to: addDays(from, 6), label: from.slice(5).replace('-', '/') };
  });
}

/** 按月聚合 */
export function aggregateByMonth(points: TrendPoint[]): PeriodAvg[] {
  return aggregate(points, (date) => {
    const ym = date.slice(0, 7);
    const [y, m] = ym.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { from: `${ym}-01`, to: `${ym}-${pad(lastDay)}`, label: `${m}月` };
  });
}

/* ---------- 饮食统计（v0.7.0）：只数记录本身——天数、餐次、食物名次数；不做任何热量 / 营养估算 ---------- */

export interface MealTypeStat {
  mealType: MealType;
  count: number;
  /** 占周期内饮食总条数的比例（0~1）；无记录时为 0 */
  ratio: number;
}

export interface MealStats {
  from: string;
  to: string;
  /** 周期内有饮食记录的天数 */
  daysWithMeals: number;
  /** 周期内饮食记录总条数 */
  totalMeals: number;
  /** 四餐次分布（固定早 / 午 / 晚 / 加餐顺序，0 条的餐次也列出） */
  byMealType: MealTypeStat[];
  /** 周期内最长连续记录天数（连续有饮食记录的日子，跨月不断链） */
  longestStreak: number;
  /** 常吃食物 Top（复用 aggregateFrequentFoods 口径：同名合并、次数优先；只是名称计数，与营养无关） */
  topFoods: FrequentFood[];
}

/**
 * 区间 [from, to]（含两端）的饮食统计。纯聚合：只统计记录条数 / 天数 / 名称次数，
 * 不读取食物名以外的任何推测信息，不估算热量与营养。
 */
export function mealStats(rows: HealthRecord[], from: string, to: string, topLimit = 5): MealStats {
  const meals = rows.filter((r): r is MealRecord => r.kind === 'meal' && r.date >= from && r.date <= to);
  const totalMeals = meals.length;
  const byMealType = MEAL_TYPES.map((mealType) => {
    const count = meals.filter((r) => r.mealType === mealType).length;
    return { mealType, count, ratio: totalMeals ? count / totalMeals : 0 };
  });
  // 最长连续：有记录的日期排序后逐日推进（用 addDays 判断相邻，跨月 / 跨年不断链）
  const daySet = new Set(meals.map((r) => r.date));
  let longestStreak = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of [...daySet].sort()) {
    run = prev !== null && addDays(prev, 1) === d ? run + 1 : 1;
    if (run > longestStreak) longestStreak = run;
    prev = d;
  }
  return {
    from, to,
    daysWithMeals: daySet.size,
    totalMeals,
    byMealType,
    longestStreak,
    topFoods: aggregateFrequentFoods(meals, topLimit),
  };
}

/* ---------- 每周健康报告（v0.9.0）：一周事实汇总 + 与上周的客观差值 ----------
 * 红线：只汇总记录本身，只报数字与差值；不打分、不贴健康标签、不给医学判断。
 * 缺数据如实缺：平均类指标无数据 → null（不补 0、不插值），差值任一侧缺 → null。
 * 口径全部复用既有聚合：睡眠 / 运动走 merged*（手记优先 + 导入补位，与趋势页一致），
 * 饮食走 mealStats，主观自评走「按日平均 → 对有数据的日子取平均」（同 computeTrends 的 avgOf）。 */

export interface WeekSleepSummary {
  /** 有睡眠时长数据的天数（统一口径） */
  daysWithData: number;
  /** 有数据日的平均时长（分钟）；无数据 → null */
  avgMinutes: number | null;
  /** 睡眠质量周平均（主观自评 1~5，保留 1 位小数）；无自评 → null */
  qualityAvg: number | null;
  qualityDays: number;
  /** 起床后精神状态周平均（主观自评 1~5）；无自评 → null */
  wakeAvg: number | null;
  wakeDays: number;
}

export interface WeekExerciseSummary {
  /** 有运动时长数据的天数（统一口径） */
  daysWithData: number;
  /** 周内运动总时长（分钟） */
  totalMinutes: number;
}

export interface WeekBodySummary {
  energyAvg: number | null;
  energyDays: number;
  comfortAvg: number | null;
  comfortDays: number;
  fatigueAvg: number | null;
  fatigueDays: number;
}

export interface WeekStepsSummary {
  /** 有步数导入数据的天数 */
  daysWithData: number;
  /** 周总步数（来自苹果健康导入） */
  totalSteps: number;
  /** 有数据日的日均步数；无数据 → null */
  avgPerDay: number | null;
}

export interface WeekSummary {
  /** 周一 */
  from: string;
  /** 周日 */
  to: string;
  /** 一周内留下过任何记录（手记任意一类，或导入有步数 / 睡眠 / 训练）的天数 */
  daysWithAnyData: number;
  sleep: WeekSleepSummary;
  /** 饮食统计（直接复用 mealStats，含餐次分布与最长连续） */
  meals: MealStats;
  exercise: WeekExerciseSummary;
  body: WeekBodySummary;
  steps: WeekStepsSummary;
  /** 任一指标有数据才为 true；整周全无数据 → false（界面显示轻量空态） */
  hasAnyData: boolean;
}

/** 主观自评周平均：先按日平均（同日多条取平均），再对有数据的日子取平均，保留 1 位小数 */
function levelWeekAvg(rows: HealthRecord[], days: string[], pick: (r: HealthRecord) => number | undefined): { avg: number | null; days: number } {
  const daily: number[] = [];
  for (const date of days) {
    const vals = rows
      .filter((r) => r.date === date)
      .map(pick)
      .filter((v): v is number => typeof v === 'number');
    if (vals.length) daily.push(vals.reduce((a, b) => a + b, 0) / vals.length);
  }
  if (!daily.length) return { avg: null, days: 0 };
  return { avg: Math.round((daily.reduce((a, b) => a + b, 0) / daily.length) * 10) / 10, days: daily.length };
}

/** 汇总 [weekStart, weekStart+6] 一周（weekStart 应为周一，用 weekStartOf 取得）。纯函数，不读数据库。 */
export function summarizeWeek(rows: HealthRecord[], healthDays: HealthDay[] | undefined, weekStart: string): WeekSummary {
  const from = weekStart;
  const to = addDays(weekStart, 6);
  const days = dateRange(from, to);
  const inWeek = rows.filter((r) => r.date >= from && r.date <= to);

  const sleepDaily = mergedSleepMinutes(inWeek, healthDays, days);
  const sleepSum = summarize(sleepDaily);
  const quality = levelWeekAvg(inWeek, days, (r) => (r.kind === 'sleep' ? (r as SleepRecord).sleepQuality : undefined));
  const wake = levelWeekAvg(inWeek, days, (r) => (r.kind === 'sleep' ? (r as SleepRecord).wakeFeeling : undefined));

  const exSum = summarize(mergedExerciseMinutes(inWeek, healthDays, days));

  const energy = levelWeekAvg(inWeek, days, (r) => (r.kind === 'body' ? (r as BodyRecord).energy : undefined));
  const comfort = levelWeekAvg(inWeek, days, (r) => (r.kind === 'body' ? (r as BodyRecord).comfort : undefined));
  const fatigue = levelWeekAvg(inWeek, days, (r) => (r.kind === 'body' ? (r as BodyRecord).fatigue : undefined));

  const healthByDate = new Map((healthDays ?? []).map((d) => [d.date, d]));
  const stepVals = days
    .map((date) => healthByDate.get(date)?.steps)
    .filter((v): v is number => typeof v === 'number');
  const totalSteps = stepVals.reduce((a, b) => a + b, 0);

  const anyDates = new Set<string>(inWeek.map((r) => r.date));
  for (const date of days) {
    const hd = healthByDate.get(date);
    if (hd && (typeof hd.steps === 'number' || typeof hd.sleepMinutes === 'number' || (hd.workouts?.length ?? 0) > 0)) anyDates.add(date);
  }

  const meals = mealStats(inWeek, from, to);
  const sleep: WeekSleepSummary = {
    daysWithData: sleepSum.daysWithData,
    avgMinutes: sleepSum.avg,
    qualityAvg: quality.avg,
    qualityDays: quality.days,
    wakeAvg: wake.avg,
    wakeDays: wake.days,
  };
  const body: WeekBodySummary = {
    energyAvg: energy.avg, energyDays: energy.days,
    comfortAvg: comfort.avg, comfortDays: comfort.days,
    fatigueAvg: fatigue.avg, fatigueDays: fatigue.days,
  };
  const steps: WeekStepsSummary = {
    daysWithData: stepVals.length,
    totalSteps,
    avgPerDay: stepVals.length ? Math.round(totalSteps / stepVals.length) : null,
  };
  const exercise: WeekExerciseSummary = { daysWithData: exSum.daysWithData, totalMinutes: exSum.total };
  const hasAnyData = sleep.daysWithData > 0 || quality.days > 0 || wake.days > 0
    || meals.totalMeals > 0 || exercise.daysWithData > 0
    || body.energyDays > 0 || body.comfortDays > 0 || body.fatigueDays > 0
    || steps.daysWithData > 0;
  return { from, to, daysWithAnyData: anyDates.size, sleep, meals, exercise, body, steps, hasAnyData };
}

export interface WeekDiff {
  recordedDays: number | null;
  sleepAvgMinutes: number | null;
  sleepDays: number | null;
  sleepQualityAvg: number | null;
  wakeFeelingAvg: number | null;
  mealDays: number | null;
  mealTotal: number | null;
  mealStreak: number | null;
  exerciseTotalMinutes: number | null;
  exerciseDays: number | null;
  energyAvg: number | null;
  comfortAvg: number | null;
  fatigueAvg: number | null;
  stepsTotal: number | null;
  stepsAvgPerDay: number | null;
}

export interface WeekReport {
  week: WeekSummary;
  prevWeek: WeekSummary;
  /** 本周 − 上周；任一侧缺数据 → null（界面不显示差值，不拿 0 凑） */
  diff: WeekDiff;
}

/** 一周汇总 + 上周汇总 + 逐项差值。weekStart 为所看那周的周一。 */
export function summarizeWeekReport(rows: HealthRecord[], healthDays: HealthDay[] | undefined, weekStart: string): WeekReport {
  const week = summarizeWeek(rows, healthDays, weekStart);
  const prevWeek = summarizeWeek(rows, healthDays, addDays(weekStart, -7));
  const d = (cur: number | null, prev: number | null): number | null =>
    (cur === null || prev === null ? null : Math.round((cur - prev) * 10) / 10);
  // 计数类同理：上周该项完全没记录时差值为 null——「没记录」不等于 0，不拿 0 凑差值
  const dc = (cur: number, prev: number, prevHas: boolean): number | null => (prevHas ? cur - prev : null);
  return {
    week,
    prevWeek,
    diff: {
      recordedDays: dc(week.daysWithAnyData, prevWeek.daysWithAnyData, prevWeek.daysWithAnyData > 0),
      sleepAvgMinutes: d(week.sleep.avgMinutes, prevWeek.sleep.avgMinutes),
      sleepDays: dc(week.sleep.daysWithData, prevWeek.sleep.daysWithData, prevWeek.sleep.daysWithData > 0),
      sleepQualityAvg: d(week.sleep.qualityAvg, prevWeek.sleep.qualityAvg),
      wakeFeelingAvg: d(week.sleep.wakeAvg, prevWeek.sleep.wakeAvg),
      mealDays: dc(week.meals.daysWithMeals, prevWeek.meals.daysWithMeals, prevWeek.meals.totalMeals > 0),
      mealTotal: dc(week.meals.totalMeals, prevWeek.meals.totalMeals, prevWeek.meals.totalMeals > 0),
      mealStreak: dc(week.meals.longestStreak, prevWeek.meals.longestStreak, prevWeek.meals.totalMeals > 0),
      exerciseTotalMinutes: dc(week.exercise.totalMinutes, prevWeek.exercise.totalMinutes, prevWeek.exercise.daysWithData > 0),
      exerciseDays: dc(week.exercise.daysWithData, prevWeek.exercise.daysWithData, prevWeek.exercise.daysWithData > 0),
      energyAvg: d(week.body.energyAvg, prevWeek.body.energyAvg),
      comfortAvg: d(week.body.comfortAvg, prevWeek.body.comfortAvg),
      fatigueAvg: d(week.body.fatigueAvg, prevWeek.body.fatigueAvg),
      stepsTotal: dc(week.steps.totalSteps, prevWeek.steps.totalSteps, prevWeek.steps.daysWithData > 0),
      stepsAvgPerDay: d(week.steps.avgPerDay, prevWeek.steps.avgPerDay),
    },
  };
}
