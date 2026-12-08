export const APP_VERSION = '0.9.6';

export type RecordKind = 'meal' | 'sleep' | 'exercise' | 'body';
export const RECORD_KINDS: RecordKind[] = ['meal', 'sleep', 'exercise', 'body'];
export const KIND_LABEL: Record<RecordKind, string> = {
  meal: '饮食',
  sleep: '睡眠',
  exercise: '运动',
  body: '心理状态',
};

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export const MEAL_TYPES: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
export const MEAL_LABEL: Record<MealType, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '加餐',
};

/** 主观 1~5 自评。不是医学指标。 */
export type Level = 1 | 2 | 3 | 4 | 5;

export interface BaseRecord {
  id: string;
  kind: RecordKind;
  /** 记录归属日期（本地日期 YYYY-MM-DD）。睡眠归属起床当天。 */
  date: string;
  /** UTC 时刻，以 Z 结尾 */
  createdAt: string;
  updatedAt: string;
  /** 写入时设备的 IANA 时区 */
  tz: string;
  /** true = 虚构示例数据（「载入示例数据」生成） */
  synthetic?: boolean;
}

export interface MealRecord extends BaseRecord {
  kind: 'meal';
  mealType: MealType;
  foodName?: string;
  /** 本地时间 HH:mm */
  time?: string;
  /** 饮食感受（主观文字）。字段名沿用 note 不变；表单标签自 v0.7.0 起显性化为「饮食感受」（D5，只改文案） */
  note?: string;
  photoId?: string;
}

export interface SleepRecord extends BaseRecord {
  kind: 'sleep';
  /** 本地日期时间 YYYY-MM-DDTHH:mm */
  bedAt?: string;
  wakeAt?: string;
  /** 睡眠时长（分钟）。由入睡、起床时间计算；没有时间时可手填。 */
  durationMinutes?: number;
  durationSource?: 'computed' | 'manual';
  /** 睡眠感受（文字，主观） */
  feeling?: string;
  /** 快捷感受标签（主观） */
  feelingTag?: string;
  /** 夜间醒来次数（主观记录，0 = 整夜未醒；v0.6.0 可选加键） */
  nightAwakenings?: number;
  /** 睡眠质量（主观自评 1~5，5=很好；v0.6.0 可选加键） */
  sleepQuality?: Level;
  /** 起床后精神状态（主观自评 1~5，5=精神饱满；v0.6.0 可选加键） */
  wakeFeeling?: Level;
}

export interface ExerciseRecord extends BaseRecord {
  kind: 'exercise';
  exerciseType?: string;
  durationMinutes?: number;
  /** 运动开始时间 HH:mm（可选，v0.8.0 可选加键；与 endTime 对称，只如实记录、不与时长互相推导） */
  startTime?: string;
  /** 运动结束时间 HH:mm（可选） */
  endTime?: string;
  feeling?: string;
}

export interface BodyRecord extends BaseRecord {
  kind: 'body';
  /** 精力（主观自评 1~5，5=精力充沛） */
  energy?: Level;
  /** 身体舒适程度（主观自评 1~5，5=很舒适） */
  comfort?: Level;
  /** 疲劳感（主观自评 1~5，5=非常疲劳） */
  fatigue?: Level;
  bodyFeeling?: string;
  dailyNote?: string;
}

export type HealthRecord = MealRecord | SleepRecord | ExerciseRecord | BodyRecord;

/** 导入的一次体能训练（来自苹果健康，按天聚合在 HealthDay 里） */
export interface HealthWorkout {
  type: string;
  minutes: number;
  kcal?: number;
}

export type HealthDaySource = 'apple-health' | 'manual';

/**
 * 按天聚合的健康数据（v0.4.0）：一行一天，主键 date。
 * 来源：iOS 快捷指令从苹果健康导出 JSON 后手动导入（source='apple-health'），
 * 或体重在 App 内手动录入（source='manual'）。
 * 与 records 表相互独立：导入永不修改 / 删除手动 records；
 * 本表也不进入 LIFEOS 交换导出（协议协调未做）。
 */
export interface HealthDay {
  /** 本地日期 YYYY-MM-DD */
  date: string;
  steps?: number;
  sleepMinutes?: number;
  /** 入睡 / 起床时刻（epoch 毫秒，可选） */
  sleepStart?: number;
  sleepEnd?: number;
  workouts?: HealthWorkout[];
  weightKg?: number;
  restingHeartRate?: number;
  source: HealthDaySource;
  /** UTC 时刻，以 Z 结尾 */
  updatedAt: string;
}

export interface PhotoRow {
  id: string;
  blob: Blob;
  mime: string;
  width?: number;
  height?: number;
  createdAt: string;
}

/** 交换文件中的一条记录引用（用于之后生成撤回 void） */
export interface ExchangeRef {
  sourceRecordId: string;
  localRecordId: string;
  sourceRecordType: string;
  layer: 'fact' | 'feeling';
  occurredAt: string;
  tz: string;
  op: 'write' | 'void';
  contentHash: string;
}

export interface SyncLogRow {
  /** = exportId */
  id: string;
  at: string;
  recordIds: string[];
  from: string;
  to: string;
  kinds: RecordKind[];
  refs?: ExchangeRef[];
  /** 导出顺序（递增） */
  seq?: number;
}

export const EXERCISE_PRESETS = ['步行', '跑步', '骑行', '游泳', '力量训练', '瑜伽', '拉伸', '球类', '爬楼梯', '家务劳动'];
export const SLEEP_TAGS = ['睡得香', '一般', '多梦', '易醒', '没睡好'];

export const LEVEL_TEXT: Record<'energy' | 'comfort' | 'fatigue', [string, string]> = {
  energy: ['很没精神', '精力充沛'],
  comfort: ['很不舒服', '很舒适'],
  fatigue: ['不累', '非常累'],
};
