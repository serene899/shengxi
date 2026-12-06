import type { HealthRecord, MealRecord, MealType } from './types';

/**
 * 常用食物聚合（v0.5.0）：纯读现有 meal 记录按食物名统计，
 * 不新增表、不新增字段。供饮食表单「一键重记」使用。
 */
export interface FrequentFood {
  /** 食物名（已去首尾空白，与落库口径一致） */
  name: string;
  /** 历史出现次数 */
  count: number;
  /** 最近一次记录的餐次（重记时表单日期非今天的兜底） */
  lastMealType: MealType;
  /** 最近一次记录的日期 */
  lastDate: string;
}

/**
 * 按食物名聚合：同名（去空白后完全一致）合并计数；
 * 排序：次数多者优先，次数相同看最近使用日期，再相同按名称稳定排序。
 * 没有食物名（只填了备注 / 照片）的记录不参与聚合。
 */
export function aggregateFrequentFoods(rows: HealthRecord[], limit = 12): FrequentFood[] {
  const map = new Map<string, { count: number; last: MealRecord }>();
  for (const r of rows) {
    if (r.kind !== 'meal') continue;
    const name = r.foodName?.trim();
    if (!name) continue;
    const cur = map.get(name);
    if (!cur) {
      map.set(name, { count: 1, last: r });
      continue;
    }
    cur.count += 1;
    // 「最近」按记录日期、再按创建时间比较（同日多条取最后写的）
    if (r.date > cur.last.date || (r.date === cur.last.date && r.createdAt > cur.last.createdAt)) {
      cur.last = r;
    }
  }
  return [...map.entries()]
    .map(([name, v]) => ({ name, count: v.count, lastMealType: v.last.mealType, lastDate: v.last.date }))
    .sort((a, b) => b.count - a.count || (a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : 0) || (a.name < b.name ? -1 : 1))
    .slice(0, Math.max(0, limit));
}

/** 按当前时刻推断餐次（与饮食表单的默认餐次口径一致）。 */
export function inferMealType(at: Date = new Date()): MealType {
  const h = at.getHours();
  if (h >= 5 && h < 10) return 'breakfast';
  if (h >= 10 && h < 15) return 'lunch';
  if (h >= 17 && h < 21) return 'dinner';
  return 'snack';
}
