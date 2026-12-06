import { describe, expect, it } from 'vitest';
import { db } from '../../src/lib/db';
import { buildBody, buildExercise, saveBody, saveExercise, validateRecord } from '../../src/lib/records';
import type { BodyRecord, ExerciseRecord } from '../../src/lib/types';

describe('运动记录', () => {
  it('保存类型、时长、日期、感受', async () => {
    await saveExercise({ date: '2026-03-03', exerciseType: '跑步', durationMinutes: 30, feeling: '虚构：轻松' });
    const [r] = (await db.records.toArray()) as ExerciseRecord[];
    expect(r).toMatchObject({ kind: 'exercise', date: '2026-03-03', exerciseType: '跑步', durationMinutes: 30, feeling: '虚构：轻松' });
  });
  it('只填类型或只填时长都可以', () => {
    expect(buildExercise({ date: '2026-03-03', exerciseType: '瑜伽' }).durationMinutes).toBeUndefined();
    expect(buildExercise({ date: '2026-03-03', durationMinutes: 20 }).exerciseType).toBeUndefined();
  });
  it('时长必须是 1~1440 的整数分钟', () => {
    expect(() => buildExercise({ date: '2026-03-03', durationMinutes: 0 })).toThrow();
    expect(() => buildExercise({ date: '2026-03-03', durationMinutes: 12.5 })).toThrow('整数');
    expect(() => buildExercise({ date: '2026-03-03', durationMinutes: 2000 })).toThrow('1440');
  });
  it('全部为空被拒绝', () => {
    expect(() => buildExercise({ date: '2026-03-03' })).toThrow('至少');
  });
  it('编辑保留 id 与 createdAt，更新 updatedAt', async () => {
    const a = await saveExercise({ date: '2026-03-03', exerciseType: '步行', durationMinutes: 20 });
    await new Promise((r) => setTimeout(r, 5));
    const b = await saveExercise({ ...a, durationMinutes: 25 } as ExerciseRecord);
    expect(b.id).toBe(a.id);
    expect(b.createdAt).toBe(a.createdAt);
    expect(b.updatedAt > a.updatedAt).toBe(true);
    expect(await db.records.count()).toBe(1);
  });
});

describe('运动开始时间（v0.8.0）', () => {
  it('保存开始 / 结束时间，落库读回一致', async () => {
    await saveExercise({ date: '2026-03-03', exerciseType: '跑步', durationMinutes: 40, startTime: '19:00', endTime: '19:40' });
    const [r] = (await db.records.toArray()) as ExerciseRecord[];
    expect(r).toMatchObject({ startTime: '19:00', endTime: '19:40', durationMinutes: 40 });
  });
  it('不填开始时间时不写该键（与旧记录同形状）', () => {
    const r = buildExercise({ date: '2026-03-03', exerciseType: '步行', durationMinutes: 20, endTime: '08:30' });
    expect(r).not.toHaveProperty('startTime');
    expect(r.endTime).toBe('08:30');
  });
  it('开始时间格式非法被拒绝（与结束时间同口径）', () => {
    expect(() => buildExercise({ date: '2026-03-03', durationMinutes: 20, startTime: '25:00' })).toThrow('开始时间格式不正确');
    expect(() => buildExercise({ date: '2026-03-03', durationMinutes: 20, startTime: '7:00' })).toThrow('开始时间格式不正确');
    expect(() => buildExercise({ date: '2026-03-03', durationMinutes: 20, endTime: '24:00' })).toThrow('结束时间格式不正确');
  });
  it('开始 / 结束与时长对不上也如实保存（只记录不纠错）', () => {
    const r = buildExercise({ date: '2026-03-03', exerciseType: '跑步', durationMinutes: 40, startTime: '19:00', endTime: '19:10' });
    expect(r).toMatchObject({ startTime: '19:00', endTime: '19:10', durationMinutes: 40 });
    // 开始晚于结束（如跨午夜）同样不拦
    expect(buildExercise({ date: '2026-03-03', durationMinutes: 30, startTime: '23:30', endTime: '00:10' }))
      .toMatchObject({ startTime: '23:30', endTime: '00:10' });
  });
  it('编辑可补填 / 清除开始时间', async () => {
    const a = await saveExercise({ date: '2026-03-03', exerciseType: '步行', durationMinutes: 20 });
    const b = (await saveExercise({ ...a, startTime: '07:15' } as ExerciseRecord)) as ExerciseRecord;
    expect(b.startTime).toBe('07:15');
    const c = await saveExercise({ ...b, startTime: '' } as unknown as ExerciseRecord);
    expect(c).not.toHaveProperty('startTime');
    expect(await db.records.count()).toBe(1);
  });
  it('validateRecord：startTime 合法通过、非法报错、缺失合法', () => {
    const ok = buildExercise({ date: '2026-03-03', durationMinutes: 20, startTime: '06:30' });
    expect(validateRecord(ok)).toEqual([]);
    expect(validateRecord({ ...ok, startTime: '6:30' }).some((e) => e.includes('startTime'))).toBe(true);
    expect(validateRecord({ ...ok, startTime: 630 }).some((e) => e.includes('startTime'))).toBe(true);
    const noStart = buildExercise({ date: '2026-03-03', durationMinutes: 20 });
    expect(validateRecord(noStart)).toEqual([]);
  });
});

describe('身体状态记录（主观感受）', () => {
  it('精力、舒适、疲劳为 1~5，可只填一部分', async () => {
    await saveBody({ date: '2026-03-03', energy: 4, bodyFeeling: '虚构：肩颈紧', dailyNote: '虚构：加班' });
    const [r] = (await db.records.toArray()) as BodyRecord[];
    expect(r.energy).toBe(4);
    expect(r).not.toHaveProperty('comfort');
    expect(r).not.toHaveProperty('fatigue');
  });
  it('超出 1~5 被拒绝', () => {
    expect(() => buildBody({ date: '2026-03-03', energy: 6 as never })).toThrow('1~5');
    expect(() => buildBody({ date: '2026-03-03', fatigue: 0 as never })).toThrow();
  });
  it('全部为空被拒绝', () => {
    expect(() => buildBody({ date: '2026-03-03' })).toThrow();
  });
  it('记录中不产生任何诊断 / 评分字段', () => {
    const r = buildBody({ date: '2026-03-03', energy: 1, comfort: 1, fatigue: 5 });
    const keys = Object.keys(r);
    for (const k of ['score', 'diagnosis', 'risk', 'disease', 'healthScore']) expect(keys).not.toContain(k);
    expect(validateRecord(r)).toEqual([]);
  });
});
