import { describe, expect, it } from 'vitest';
import { aggregateFrequentFoods, inferMealType } from '../../src/lib/frequent';
import type { HealthRecord, MealRecord, MealType } from '../../src/lib/types';

let seq = 0;
const meal = (foodName: string | undefined, mealType: MealType, date: string, createdAt?: string): MealRecord => ({
  id: `m${++seq}`,
  kind: 'meal',
  date,
  mealType,
  foodName,
  createdAt: createdAt ?? `${date}T08:00:00.000Z`,
  updatedAt: createdAt ?? `${date}T08:00:00.000Z`,
  tz: 'Asia/Shanghai',
});

describe('常用食物聚合（v0.5.0）', () => {
  it('同名合并计数（首尾空白视为同名）', () => {
    const rows = [
      meal('燕麦粥', 'breakfast', '2026-03-01'),
      meal(' 燕麦粥 ', 'breakfast', '2026-03-02'),
      meal('燕麦粥', 'breakfast', '2026-03-03'),
      meal('牛肉面', 'lunch', '2026-03-03'),
    ] as HealthRecord[];
    const out = aggregateFrequentFoods(rows);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ name: '燕麦粥', count: 3, lastDate: '2026-03-03' });
    expect(out[1]).toMatchObject({ name: '牛肉面', count: 1 });
  });

  it('排序：次数优先，次数相同看最近使用日期', () => {
    const rows = [
      meal('甲餐', 'lunch', '2026-03-01'),
      meal('甲餐', 'lunch', '2026-03-02'),
      meal('乙餐', 'dinner', '2026-03-05'),
      meal('乙餐', 'dinner', '2026-03-06'),
      meal('丙餐', 'snack', '2026-03-07'),
    ] as HealthRecord[];
    const out = aggregateFrequentFoods(rows);
    expect(out.map((f) => f.name)).toEqual(['乙餐', '甲餐', '丙餐']);
  });

  it('lastMealType 取最近一次记录的餐次（同日看创建时间）', () => {
    const rows = [
      meal('鸡蛋', 'breakfast', '2026-03-01', '2026-03-01T07:00:00.000Z'),
      meal('鸡蛋', 'snack', '2026-03-01', '2026-03-01T15:00:00.000Z'),
      meal('鸡蛋', 'breakfast', '2026-02-28', '2026-02-28T07:00:00.000Z'),
    ] as HealthRecord[];
    const out = aggregateFrequentFoods(rows);
    expect(out[0].lastMealType).toBe('snack');
    expect(out[0].lastDate).toBe('2026-03-01');
  });

  it('忽略非饮食记录与没有食物名的记录', () => {
    const rows = [
      meal(undefined, 'lunch', '2026-03-01'),
      meal('   ', 'lunch', '2026-03-01'),
      { id: 's1', kind: 'sleep', date: '2026-03-01', createdAt: '2026-03-01T00:00:00.000Z', updatedAt: '2026-03-01T00:00:00.000Z', tz: 'Asia/Shanghai', durationMinutes: 400 },
      meal('面条', 'lunch', '2026-03-01'),
    ] as HealthRecord[];
    const out = aggregateFrequentFoods(rows);
    expect(out).toHaveLength(1);
    expect(out[0].name).toBe('面条');
  });

  it('空历史返回空列表；limit 生效', () => {
    expect(aggregateFrequentFoods([])).toEqual([]);
    const rows = Array.from({ length: 15 }, (_, i) => meal(`食物${i}`, 'lunch', '2026-03-01')) as HealthRecord[];
    expect(aggregateFrequentFoods(rows)).toHaveLength(12);
    expect(aggregateFrequentFoods(rows, 3)).toHaveLength(3);
  });
});

describe('按时段推断餐次（inferMealType）', () => {
  const at = (h: number) => new Date(2026, 2, 1, h, 0);
  it('各时段口径与饮食表单默认餐次一致', () => {
    expect(inferMealType(at(7))).toBe('breakfast');
    expect(inferMealType(at(9))).toBe('breakfast');
    expect(inferMealType(at(12))).toBe('lunch');
    expect(inferMealType(at(14))).toBe('lunch');
    expect(inferMealType(at(19))).toBe('dinner');
    expect(inferMealType(at(20))).toBe('dinner');
    expect(inferMealType(at(15))).toBe('snack');
    expect(inferMealType(at(22))).toBe('snack');
    expect(inferMealType(at(3))).toBe('snack');
  });
});
