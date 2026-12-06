import { describe, expect, it } from 'vitest';
import { db } from '../../src/lib/db';
import { buildBody, buildExercise, buildMeal, buildSleep } from '../../src/lib/records';
import {
  aggregateByMonth, aggregateByWeek, computeTrends, datesWithRecords, groupByDate, mealStats, mergedExerciseMinutes, queryRecords, recordsOfDay, summarize, sleepMoments, summarizeWeek, summarizeWeekReport, weekStartOf,
  type TrendPoint,
} from '../../src/lib/history';
import { sampleRecords } from '../../src/lib/sample';
import type { HealthDay } from '../../src/lib/types';

async function seed() {
  await db.records.bulkPut([
    buildMeal({ date: '2026-03-01', mealType: 'dinner', foodName: '面', time: '18:30' }),
    buildMeal({ date: '2026-03-01', mealType: 'breakfast', foodName: '粥', time: '07:30' }),
    buildMeal({ date: '2026-03-01', mealType: 'snack', foodName: '苹果' }),
    buildSleep({ date: '2026-03-01', bedTime: '23:00', wakeTime: '07:00' }),
    buildSleep({ date: '2026-03-01', bedTime: '13:00', wakeTime: '13:30' }),
    buildExercise({ date: '2026-03-01', exerciseType: '跑步', durationMinutes: 30 }),
    buildExercise({ date: '2026-03-01', exerciseType: '步行', durationMinutes: 20 }),
    buildBody({ date: '2026-03-01', energy: 3 }),
    buildBody({ date: '2026-03-01', energy: 4 }),
    // 03-02 没有任何记录
    buildSleep({ date: '2026-03-03', bedTime: '00:30', wakeTime: '07:30' }),
    buildMeal({ date: '2026-03-05', mealType: 'lunch', foodName: '饭' }),
    buildExercise({ date: '2026-03-05', exerciseType: '瑜伽' }), // 没有时长
  ]);
}

describe('历史查询', () => {
  it('按日期范围查询，日期倒序', async () => {
    await seed();
    const rows = await queryRecords({ from: '2026-03-01', to: '2026-03-03' });
    expect(rows).toHaveLength(10);
    expect(rows[0].date).toBe('2026-03-03');
    expect(rows.at(-1)!.date).toBe('2026-03-01');
  });
  it('按类型筛选（单类型、多类型、不筛选）', async () => {
    await seed();
    expect((await queryRecords({ kinds: ['meal'] })).every((r) => r.kind === 'meal')).toBe(true);
    expect(await queryRecords({ kinds: ['meal'] })).toHaveLength(4);
    expect(await queryRecords({ kinds: ['sleep', 'exercise'] })).toHaveLength(6);
    expect(await queryRecords({ kinds: [] })).toHaveLength(12);
    expect(await queryRecords({ from: '2026-03-04', kinds: ['sleep'] })).toHaveLength(0);
  });
  it('查看每日记录：睡眠 → 饮食（按时间）→ 运动 → 身体状态', async () => {
    await seed();
    const day = await recordsOfDay('2026-03-01');
    expect(day.map((r) => r.kind)).toEqual(['sleep', 'sleep', 'meal', 'meal', 'meal', 'exercise', 'exercise', 'body', 'body']);
    const meals = day.filter((r) => r.kind === 'meal').map((r) => (r as { foodName: string }).foodName);
    expect(meals).toEqual(['粥', '面', '苹果']);
    expect(await recordsOfDay('2026-03-02')).toEqual([]);
  });
  it('按日分组与日历标记', async () => {
    await seed();
    const g = groupByDate(await queryRecords());
    expect(g.map((x) => x.date)).toEqual(['2026-03-05', '2026-03-03', '2026-03-01']);
    const marks = await datesWithRecords('2026-03-01', '2026-03-31');
    expect([...marks.get('2026-03-01')!].sort()).toEqual(['body', 'exercise', 'meal', 'sleep']);
    expect(marks.has('2026-03-02')).toBe(false);
  });
  it('趋势：没有数据的日子为 null（不补 0、不插值），同日多条求和', async () => {
    await seed();
    const t = computeTrends(await queryRecords(), '2026-03-07', 7);
    expect(t.days).toEqual(['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07']);
    expect(t.sleepMinutes.map((p) => p.value)).toEqual([510, null, 420, null, null, null, null]);
    // 03-05 有运动但没填时长 → 仍是 null，不当作 0
    expect(t.exerciseMinutes.map((p) => p.value)).toEqual([50, null, null, null, null, null, null]);
    expect(t.energy[0].value).toBe(3.5);
    expect(t.mealCount.map((p) => p.value)).toEqual([3, null, null, null, 1, null, null]);
    expect(summarize(t.sleepMinutes)).toEqual({ daysWithData: 2, avg: 465, total: 930 });
    expect(summarize(t.energy.slice(1, 2))).toEqual({ daysWithData: 0, avg: null, total: 0 });
  });
  it('30 天趋势长度为 30，范围外数据不计入', async () => {
    await seed();
    const t = computeTrends(await queryRecords(), '2026-03-31', 30);
    expect(t.days).toHaveLength(30);
    expect(t.days[0]).toBe('2026-03-02');
    expect(t.sleepMinutes.find((p) => p.date === '2026-03-01')).toBeUndefined();
  });
  it('虚构示例数据中留空的日子确实没有任何记录', () => {
    const rows = sampleRecords('2026-03-10', 10);
    expect(rows.some((r) => r.date === '2026-03-07')).toBe(false);
    expect(rows.length).toBeGreaterThan(10);
  });
});

describe('睡眠趋势升级（v0.6.0）', () => {
  const hd = (p: Partial<HealthDay>): HealthDay => ({ date: '2026-03-01', source: 'apple-health', updatedAt: '2026-03-05T00:00:00.000Z', ...p });

  it('趋势睡眠口径与今日页统一：手记优先，无手记时用导入补位，都无则 null', () => {
    const rows = [buildSleep({ date: '2026-03-01', bedTime: '23:00', wakeTime: '07:00' })];
    const health = [hd({ date: '2026-03-01', sleepMinutes: 999 }), hd({ date: '2026-03-02', sleepMinutes: 400 })];
    const t = computeTrends(rows, '2026-03-03', 3, health);
    expect(t.sleepMinutes.map((p) => p.value)).toEqual([480, 400, null]);
    // 不传 healthDays 时保持原口径（纯手记）
    const t2 = computeTrends(rows, '2026-03-03', 3);
    expect(t2.sleepMinutes.map((p) => p.value)).toEqual([480, null, null]);
  });

  it('睡眠质量 / 起床精神状态：当日多条取平均，无自评的日子为 null', () => {
    const rows = [
      buildSleep({ date: '2026-03-01', manualMinutes: 400, sleepQuality: 4, wakeFeeling: 5 }),
      buildSleep({ date: '2026-03-01', manualMinutes: 60, sleepQuality: 2 }),
      buildSleep({ date: '2026-03-03', manualMinutes: 400, sleepQuality: 1, wakeFeeling: 2 }),
    ];
    const t = computeTrends(rows, '2026-03-03', 3);
    expect(t.sleepQuality.map((p) => p.value)).toEqual([3, null, 1]);
    expect(t.wakeFeeling.map((p) => p.value)).toEqual([5, null, 2]);
  });

  it('入睡 / 起床时刻：入睡以正午为原点归一（23:30 与 00:30 相邻）', () => {
    const rows = [
      buildSleep({ date: '2026-03-02', bedTime: '23:30', wakeTime: '07:15' }),
      buildSleep({ date: '2026-03-03', bedTime: '00:30', wakeTime: '06:30' }),
    ];
    const m = sleepMoments(rows, undefined, '2026-03-03', 2);
    expect(m.bed[0]).toMatchObject({ date: '2026-03-02', minutes: 690, label: '23:30' });
    expect(m.bed[1]).toMatchObject({ date: '2026-03-03', minutes: 750, label: '00:30' });
    expect(m.bed[1].minutes!).toBeGreaterThan(m.bed[0].minutes!);
    expect(m.wake[0]).toMatchObject({ minutes: 435, label: '07:15' });
    expect(m.wake[1]).toMatchObject({ minutes: 390, label: '06:30' });
  });

  it('时刻补位：手记没有时刻时用健康导入的 sleepStart / sleepEnd', () => {
    const health = [hd({
      date: '2026-03-03',
      sleepStart: new Date('2026-03-02T23:05:00').getTime(),
      sleepEnd: new Date('2026-03-03T06:40:00').getTime(),
    })];
    const m = sleepMoments([], health, '2026-03-03', 1);
    expect(m.bed[0]).toMatchObject({ minutes: 665, label: '23:05' });
    expect(m.wake[0]).toMatchObject({ minutes: 400, label: '06:40' });
    const none = sleepMoments([], undefined, '2026-03-03', 1);
    expect(none.bed[0]).toMatchObject({ minutes: null, label: null });
  });

  it('按周聚合（周一起始）：只对有记录日求平均，空日不拉低', () => {
    const points: TrendPoint[] = [
      { date: '2026-03-02', value: 420 }, { date: '2026-03-03', value: 480 }, { date: '2026-03-04', value: null },
      { date: '2026-03-09', value: 600 }, { date: '2026-03-10', value: null },
    ];
    const w = aggregateByWeek(points);
    expect(w).toHaveLength(2);
    expect(w[0]).toMatchObject({ from: '2026-03-02', to: '2026-03-08', daysWithData: 2, avg: 450 });
    expect(w[1]).toMatchObject({ from: '2026-03-09', to: '2026-03-15', daysWithData: 1, avg: 600 });
  });

  it('按月聚合：跨月分桶，整月无数据时 avg 为 null', () => {
    const points: TrendPoint[] = [
      { date: '2026-02-15', value: 300 }, { date: '2026-02-20', value: 360 },
      { date: '2026-03-01', value: 480 }, { date: '2026-04-01', value: null },
    ];
    const m = aggregateByMonth(points);
    expect(m.map((b) => b.label)).toEqual(['2月', '3月', '4月']);
    expect(m[0]).toMatchObject({ daysWithData: 2, avg: 330 });
    expect(m[1]).toMatchObject({ daysWithData: 1, avg: 480 });
    expect(m[2]).toMatchObject({ daysWithData: 0, avg: null });
  });
});

describe('运动趋势升级（v0.8.0）', () => {
  const hd = (p: Partial<HealthDay>): HealthDay => ({ date: '2026-03-01', source: 'apple-health', updatedAt: '2026-03-05T00:00:00.000Z', ...p });

  it('趋势运动口径与今日页统一：手记优先，无手记时用导入 workouts 合计补位，都无则 null', () => {
    const rows = [buildExercise({ date: '2026-03-01', exerciseType: '跑步', durationMinutes: 30 })];
    const health = [
      hd({ date: '2026-03-01', workouts: [{ type: '体能训练', minutes: 999 }] }), // 手记优先：不叠加、不覆盖
      hd({ date: '2026-03-02', workouts: [{ type: '跑步', minutes: 25 }, { type: '体能训练', minutes: 15 }] }), // 导入补位：当天 workouts 逐条合计（含文本行导入的「体能训练」）
    ];
    const t = computeTrends(rows, '2026-03-03', 3, health);
    expect(t.exerciseMinutes.map((p) => p.value)).toEqual([30, 40, null]);
    // 不传 healthDays 时保持原口径（纯手记）
    const t2 = computeTrends(rows, '2026-03-03', 3);
    expect(t2.exerciseMinutes.map((p) => p.value)).toEqual([30, null, null]);
  });

  it('手记有记录但没填时长时导入补位（手记合计为 0 不挡导入，与迷你图同口径）', () => {
    const rows = [buildExercise({ date: '2026-03-01', exerciseType: '瑜伽' })];
    const health = [hd({ date: '2026-03-01', workouts: [{ type: '体能训练', minutes: 20 }] })];
    const t = computeTrends(rows, '2026-03-01', 1, health);
    expect(t.exerciseMinutes.map((p) => p.value)).toEqual([20]);
  });

  it('导入 workouts 为空数组 / 无 workouts 字段时不算有数据', () => {
    const health = [hd({ date: '2026-03-01', workouts: [] }), hd({ date: '2026-03-02' })];
    const t = computeTrends([], '2026-03-02', 2, health);
    expect(t.exerciseMinutes.map((p) => p.value)).toEqual([null, null]);
  });

  it('统一口径逐日序列可直接喂周 / 月聚合（复用 aggregateByWeek / aggregateByMonth）', () => {
    const rows = [
      buildExercise({ date: '2026-03-02', exerciseType: '跑步', durationMinutes: 30 }),
      buildExercise({ date: '2026-03-04', exerciseType: '步行', durationMinutes: 50 }),
    ];
    const health = [hd({ date: '2026-03-09', workouts: [{ type: '体能训练', minutes: 60 }] })];
    const days = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09'];
    const daily = mergedExerciseMinutes(rows, health, days);
    expect(daily.map((p) => p.value)).toEqual([30, null, 50, null, null, null, null, 60]);
    const w = aggregateByWeek(daily);
    expect(w).toHaveLength(2);
    expect(w[0]).toMatchObject({ from: '2026-03-02', daysWithData: 2, avg: 40 });
    expect(w[1]).toMatchObject({ from: '2026-03-09', daysWithData: 1, avg: 60 });
    const m = aggregateByMonth(daily);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ daysWithData: 3, avg: 46.7 });
  });
});

describe('饮食统计（v0.7.0）', () => {
  // 区间 2026-03-01 ~ 03-07：03-01 四餐齐、03-02 两条、03-03 一条、03-05 两条；另有区间外与非饮食记录混入
  const rows = () => [
    buildMeal({ date: '2026-03-01', mealType: 'breakfast', foodName: '粥' }),
    buildMeal({ date: '2026-03-01', mealType: 'lunch', foodName: '面' }),
    buildMeal({ date: '2026-03-01', mealType: 'dinner', foodName: '饭' }),
    buildMeal({ date: '2026-03-01', mealType: 'snack', foodName: '苹果' }),
    buildMeal({ date: '2026-03-02', mealType: 'breakfast', foodName: '粥' }),
    buildMeal({ date: '2026-03-02', mealType: 'lunch', foodName: '面' }),
    buildMeal({ date: '2026-03-03', mealType: 'breakfast', foodName: '粥' }),
    buildMeal({ date: '2026-03-05', mealType: 'dinner', foodName: '饭' }),
    buildMeal({ date: '2026-03-05', mealType: 'snack', foodName: '橙子' }),
    buildMeal({ date: '2026-02-28', mealType: 'lunch', foodName: '面' }), // 区间外
    buildMeal({ date: '2026-03-08', mealType: 'breakfast', foodName: '粥' }), // 区间外
    buildSleep({ date: '2026-03-04', manualMinutes: 420 }), // 非饮食，不计入
  ];

  it('记录天数与总条数：同日多条只算一天，区间外与非饮食不计入', () => {
    const s = mealStats(rows(), '2026-03-01', '2026-03-07');
    expect(s.totalMeals).toBe(9);
    expect(s.daysWithMeals).toBe(4);
  });

  it('餐次分布：四餐次固定顺序（含加餐），条数与占比对得上', () => {
    const s = mealStats(rows(), '2026-03-01', '2026-03-07');
    expect(s.byMealType.map((x) => x.mealType)).toEqual(['breakfast', 'lunch', 'dinner', 'snack']);
    expect(s.byMealType.map((x) => x.count)).toEqual([3, 2, 2, 2]);
    expect(s.byMealType[0].ratio).toBeCloseTo(3 / 9);
    expect(s.byMealType.reduce((a, x) => a + x.ratio, 0)).toBeCloseTo(1);
  });

  it('区间边界：from / to 当天计入，前后一天不计入', () => {
    expect(mealStats(rows(), '2026-03-01', '2026-03-01').totalMeals).toBe(4);
    expect(mealStats(rows(), '2026-03-02', '2026-03-02').totalMeals).toBe(2);
    expect(mealStats(rows(), '2026-03-04', '2026-03-04').totalMeals).toBe(0); // 只有睡眠记录
  });

  it('最长连续记录天数：断档重新计数，跨月不断链', () => {
    expect(mealStats(rows(), '2026-03-01', '2026-03-07').longestStreak).toBe(3); // 03-01~03-03
    const cross = [
      buildMeal({ date: '2026-02-27', mealType: 'lunch', foodName: '面' }),
      buildMeal({ date: '2026-02-28', mealType: 'lunch', foodName: '面' }),
      buildMeal({ date: '2026-03-01', mealType: 'lunch', foodName: '面' }),
    ];
    expect(mealStats(cross, '2026-02-25', '2026-03-02').longestStreak).toBe(3);
    const gapped = [cross[0], cross[2]];
    expect(mealStats(gapped, '2026-02-25', '2026-03-02').longestStreak).toBe(1);
  });

  it('常吃食物 Top：同名合并、次数优先、同次数最近优先；只记感受（无食物名）不进 Top 但计条数', () => {
    const s = mealStats(rows(), '2026-03-01', '2026-03-07');
    expect(s.topFoods.map((f) => f.name)).toEqual(['粥', '饭', '面', '橙子', '苹果']);
    expect(s.topFoods.map((f) => f.count)).toEqual([3, 2, 2, 1, 1]);
    const withNoteOnly = [...rows(), buildMeal({ date: '2026-03-06', mealType: 'lunch', note: '吃完有点撑' })];
    const s2 = mealStats(withNoteOnly, '2026-03-01', '2026-03-07');
    expect(s2.totalMeals).toBe(10);
    expect(s2.topFoods.map((f) => f.name)).toEqual(['粥', '饭', '面', '橙子', '苹果']);
  });

  it('Top 数量上限：默认 5，可指定', () => {
    const many = ['甲', '乙', '丙', '丁', '戊', '己'].map((foodName, i) =>
      buildMeal({ date: `2026-03-0${i + 1}`, mealType: 'lunch', foodName }));
    expect(mealStats(many, '2026-03-01', '2026-03-07').topFoods).toHaveLength(5);
    expect(mealStats(many, '2026-03-01', '2026-03-07', 2).topFoods).toHaveLength(2);
  });

  it('空数据：全部为 0，四餐次齐列、Top 为空', () => {
    const s = mealStats([], '2026-03-01', '2026-03-07');
    expect(s).toMatchObject({ daysWithMeals: 0, totalMeals: 0, longestStreak: 0, topFoods: [] });
    expect(s.byMealType.map((x) => [x.count, x.ratio])).toEqual([[0, 0], [0, 0], [0, 0], [0, 0]]);
    const onlySleep = mealStats([buildSleep({ date: '2026-03-02', manualMinutes: 400 })], '2026-03-01', '2026-03-07');
    expect(onlySleep.totalMeals).toBe(0);
  });
});

describe('每周健康报告（v0.9.0）', () => {
  const hd = (p: Partial<HealthDay>): HealthDay => ({ date: '2026-03-01', source: 'apple-health', updatedAt: '2026-03-05T00:00:00.000Z', ...p });

  it('weekStartOf：周一起始（周三 / 周日归本周一，周一归自身，3 月 1 日周日归 2 月 23 日）', () => {
    expect(weekStartOf('2026-03-04')).toBe('2026-03-02'); // 周三
    expect(weekStartOf('2026-03-08')).toBe('2026-03-02'); // 周日
    expect(weekStartOf('2026-03-02')).toBe('2026-03-02'); // 周一
    expect(weekStartOf('2026-03-01')).toBe('2026-02-23'); // 周日，属于以 2 月 23 日周一开头的那周
    // 与 aggregateByWeek 的分桶口径一致
    const w = aggregateByWeek([{ date: '2026-03-05', value: 10 }]);
    expect(w[0].from).toBe(weekStartOf('2026-03-05'));
  });

  // 本周 = 2026-03-02（周一）~ 03-08（周日）；上周 = 02-23 ~ 03-01
  const rows = () => [
    buildSleep({ date: '2026-03-02', manualMinutes: 480, sleepQuality: 4, wakeFeeling: 5 }),
    buildSleep({ date: '2026-03-03', manualMinutes: 420, sleepQuality: 2, wakeFeeling: 3 }),
    buildMeal({ date: '2026-03-02', mealType: 'lunch', foodName: '面' }),
    buildMeal({ date: '2026-03-03', mealType: 'lunch', foodName: '面' }),
    buildMeal({ date: '2026-03-03', mealType: 'dinner', foodName: '饭' }),
    buildExercise({ date: '2026-03-02', exerciseType: '跑步', durationMinutes: 30 }),
    buildBody({ date: '2026-03-02', energy: 4, comfort: 3, fatigue: 2 }),
    buildBody({ date: '2026-03-04', energy: 5 }),
    buildSleep({ date: '2026-02-24', manualMinutes: 360 }),
    buildMeal({ date: '2026-02-24', mealType: 'lunch', foodName: '饭' }),
    buildExercise({ date: '2026-02-25', exerciseType: '步行', durationMinutes: 20 }),
    buildBody({ date: '2026-02-24', energy: 3 }),
  ];
  const health = () => [
    hd({ date: '2026-03-02', sleepMinutes: 999, steps: 1000 }), // 睡眠手记优先（999 不叠加）；步数计入
    hd({ date: '2026-03-05', steps: 3000 }),
    hd({ date: '2026-03-06', workouts: [{ type: '体能训练', minutes: 40 }] }), // 运动导入补位
    hd({ date: '2026-02-24', steps: 500 }),
  ];

  it('本周汇总：睡眠 / 饮食 / 运动 / 心理 / 步数各指标与口径', () => {
    const w = summarizeWeek(rows(), health(), '2026-03-02');
    expect(w).toMatchObject({ from: '2026-03-02', to: '2026-03-08', hasAnyData: true });
    // 睡眠：手记两天 480 / 420 → 平均 450；导入 999 被手记优先挡住
    expect(w.sleep).toMatchObject({ daysWithData: 2, avgMinutes: 450, qualityAvg: 3, qualityDays: 2, wakeAvg: 4, wakeDays: 2 });
    // 饮食：复用 mealStats（2 天 3 条，午餐 2 + 晚餐 1，最长连续 2 天）
    expect(w.meals).toMatchObject({ daysWithMeals: 2, totalMeals: 3, longestStreak: 2 });
    expect(w.meals.byMealType.map((x) => x.count)).toEqual([0, 2, 1, 0]);
    // 运动：手记 30 + 导入补位 40（不同日）→ 2 天共 70 分钟
    expect(w.exercise).toEqual({ daysWithData: 2, totalMinutes: 70 });
    // 心理：精力按日 [4, 5] → 4.5；舒适 / 疲劳各只有 03-02 一天
    expect(w.body).toMatchObject({ energyAvg: 4.5, energyDays: 2, comfortAvg: 3, comfortDays: 1, fatigueAvg: 2, fatigueDays: 1 });
    // 步数：1000 + 3000 → 2 天共 4000，日均 2000
    expect(w.steps).toEqual({ daysWithData: 2, totalSteps: 4000, avgPerDay: 2000 });
    // 有记录天数：手记 03-02 / 03 / 04 + 导入 03-05（步数）/ 03-06（训练）= 5 天
    expect(w.daysWithAnyData).toBe(5);
  });

  it('与上周对照：差值逐项正确；上周缺的自评项差值为 null（不拿 0 凑）', () => {
    const r = summarizeWeekReport(rows(), health(), '2026-03-02');
    expect(r.prevWeek).toMatchObject({ from: '2026-02-23', to: '2026-03-01' });
    expect(r.prevWeek.sleep).toMatchObject({ daysWithData: 1, avgMinutes: 360, qualityAvg: null, wakeAvg: null });
    expect(r.prevWeek.steps).toEqual({ daysWithData: 1, totalSteps: 500, avgPerDay: 500 });
    expect(r.diff).toMatchObject({
      recordedDays: 3, // 5 − 2
      sleepAvgMinutes: 90, sleepDays: 1,
      sleepQualityAvg: null, wakeFeelingAvg: null, // 上周无自评
      mealDays: 1, mealTotal: 2, mealStreak: 1,
      exerciseTotalMinutes: 50, exerciseDays: 1,
      energyAvg: 1.5, comfortAvg: null, fatigueAvg: null, // 上周无舒适 / 疲劳自评
      stepsTotal: 3500, stepsAvgPerDay: 1500,
    });
  });

  it('口径一致性抽查：周报睡眠 / 运动与 computeTrends 同 7 天汇总完全一致', () => {
    const all = rows();
    const hdAll = health();
    const w = summarizeWeek(all, hdAll, '2026-03-02');
    const t = computeTrends(all, '2026-03-08', 7, hdAll);
    expect(w.sleep.avgMinutes).toBe(summarize(t.sleepMinutes).avg);
    expect(w.sleep.daysWithData).toBe(summarize(t.sleepMinutes).daysWithData);
    expect(w.exercise.totalMinutes).toBe(summarize(t.exerciseMinutes).total);
    expect(w.exercise.daysWithData).toBe(summarize(t.exerciseMinutes).daysWithData);
  });

  it('自评周平均先按日平均再按天平均（同日多条不放大权重）', () => {
    const rs = [
      buildSleep({ date: '2026-03-02', manualMinutes: 400, sleepQuality: 4 }),
      buildSleep({ date: '2026-03-02', manualMinutes: 60, sleepQuality: 2 }), // 同日：先平均为 3
      buildSleep({ date: '2026-03-03', manualMinutes: 400, sleepQuality: 5 }),
    ];
    const w = summarizeWeek(rs, undefined, '2026-03-02');
    expect(w.sleep.qualityAvg).toBe(4); // (3 + 5) / 2，而不是 (4 + 2 + 5) / 3
    expect(w.sleep.qualityDays).toBe(2);
  });

  it('纯导入睡眠也计入（无手记时导入补位，与趋势同口径）', () => {
    const w = summarizeWeek([], [hd({ date: '2026-03-02', sleepMinutes: 300 })], '2026-03-02');
    expect(w.sleep).toMatchObject({ daysWithData: 1, avgMinutes: 300 });
    expect(w.hasAnyData).toBe(true);
    expect(w.daysWithAnyData).toBe(1);
  });

  it('空周：hasAnyData 为 false，各平均为 null、计数为 0', () => {
    const w = summarizeWeek([], undefined, '2026-03-02');
    expect(w.hasAnyData).toBe(false);
    expect(w.daysWithAnyData).toBe(0);
    expect(w.sleep).toMatchObject({ daysWithData: 0, avgMinutes: null, qualityAvg: null, wakeAvg: null });
    expect(w.meals.totalMeals).toBe(0);
    expect(w.exercise).toEqual({ daysWithData: 0, totalMinutes: 0 });
    expect(w.body).toMatchObject({ energyAvg: null, comfortAvg: null, fatigueAvg: null });
    expect(w.steps).toEqual({ daysWithData: 0, totalSteps: 0, avgPerDay: null });
  });

  it('本周空、上周有数据：差值全为 null（本周缺就不比）', () => {
    const prevOnly = [buildSleep({ date: '2026-02-24', manualMinutes: 360, sleepQuality: 4 })];
    const r = summarizeWeekReport(prevOnly, undefined, '2026-03-02');
    expect(r.week.hasAnyData).toBe(false);
    expect(r.prevWeek.hasAnyData).toBe(true);
    expect(r.diff.sleepAvgMinutes).toBeNull();
    expect(r.diff.sleepQualityAvg).toBeNull();
  });

  it('上周整周无数据：本周有数据时计数类差值也为 null（没记录 ≠ 0）', () => {
    const thisWeekOnly = [
      buildMeal({ date: '2026-03-02', mealType: 'lunch', foodName: '面' }),
      buildExercise({ date: '2026-03-02', exerciseType: '跑步', durationMinutes: 30 }),
    ];
    const r = summarizeWeekReport(thisWeekOnly, undefined, '2026-03-02');
    expect(r.week.meals.totalMeals).toBe(1);
    expect(r.diff.mealTotal).toBeNull();
    expect(r.diff.mealDays).toBeNull();
    expect(r.diff.exerciseTotalMinutes).toBeNull();
    expect(r.diff.recordedDays).toBeNull();
  });

  it('跨月周：3 月 30 日（周一）~ 4 月 5 日（周日），两月数据都计入、周界外不计入', () => {
    const rs = [
      buildMeal({ date: '2026-03-29', mealType: 'lunch', foodName: '界外（上周日）' }),
      buildMeal({ date: '2026-03-31', mealType: 'lunch', foodName: '面' }),
      buildMeal({ date: '2026-04-02', mealType: 'dinner', foodName: '饭' }),
      buildMeal({ date: '2026-04-06', mealType: 'lunch', foodName: '界外（下周一）' }),
    ];
    const r = summarizeWeekReport(rs, undefined, '2026-03-30');
    expect(r.week).toMatchObject({ from: '2026-03-30', to: '2026-04-05' });
    expect(r.week.meals).toMatchObject({ daysWithMeals: 2, totalMeals: 2 });
    expect(r.prevWeek.meals.totalMeals).toBe(1); // 03-29 落在上周
    expect(r.diff.mealTotal).toBe(1);
  });
});
