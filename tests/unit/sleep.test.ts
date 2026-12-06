import { describe, expect, it } from 'vitest';
import { db } from '../../src/lib/db';
import { buildSleep, saveSleep, validateRecord } from '../../src/lib/records';
import { computeSleep, formatMinutes } from '../../src/lib/time';
import type { SleepRecord } from '../../src/lib/types';

describe('睡眠记录', () => {
  it('跨过午夜：23:30 入睡、07:15 起床 = 465 分钟，入睡日期为前一天', () => {
    expect(computeSleep('2026-03-02', '23:30', '07:15')).toEqual({ bedAt: '2026-03-01T23:30', wakeAt: '2026-03-02T07:15', durationMinutes: 465 });
  });
  it('午夜后入睡：00:40 → 07:00 = 380 分钟，同一天', () => {
    expect(computeSleep('2026-03-02', '00:40', '07:00')).toEqual({ bedAt: '2026-03-02T00:40', wakeAt: '2026-03-02T07:00', durationMinutes: 380 });
  });
  it('白天小睡：13:00 → 13:40 = 40 分钟', () => {
    expect(computeSleep('2026-03-02', '13:00', '13:40')?.durationMinutes).toBe(40);
  });
  it('跨月、跨年', () => {
    expect(computeSleep('2026-03-01', '22:00', '06:00')?.bedAt).toBe('2026-02-28T22:00');
    expect(computeSleep('2026-01-01', '23:00', '07:00')?.bedAt).toBe('2025-12-31T23:00');
  });
  it('按墙钟计算，不受夏令时影响（8 小时就是 480 分钟）', () => {
    expect(computeSleep('2026-03-08', '23:00', '07:00')?.durationMinutes).toBe(480);
  });
  it('入睡与起床时间相同：拒绝，不猜测 0 或 24 小时', () => {
    expect(computeSleep('2026-03-02', '07:00', '07:00')).toBeNull();
    expect(() => buildSleep({ date: '2026-03-02', bedTime: '07:00', wakeTime: '07:00' })).toThrow('无法计算');
  });
  it('保存后时长自动计算并标记 computed', async () => {
    await saveSleep({ date: '2026-03-02', bedTime: '23:10', wakeTime: '06:50', feelingTag: '睡得香', feeling: '虚构：中途醒一次' });
    const [r] = (await db.records.toArray()) as SleepRecord[];
    expect(r.durationMinutes).toBe(460);
    expect(r.durationSource).toBe('computed');
    expect(r.feelingTag).toBe('睡得香');
    expect(r.date).toBe('2026-03-02');
  });
  it('只填一个时间：如实保存该时间，不推算时长', () => {
    const r = buildSleep({ date: '2026-03-02', wakeTime: '07:00' });
    expect(r.wakeAt).toBe('2026-03-02T07:00');
    expect(r.durationMinutes).toBeUndefined();
    expect(r.bedAt).toBeUndefined();
  });
  it('没有时间时可手填时长；超出 24 小时或非法被拒绝', () => {
    expect(buildSleep({ date: '2026-03-02', manualMinutes: 450 })).toMatchObject({ durationMinutes: 450, durationSource: 'manual' });
    expect(() => buildSleep({ date: '2026-03-02', manualMinutes: 1500 })).toThrow('1440');
    expect(() => buildSleep({ date: '2026-03-02', manualMinutes: NaN })).toThrow();
    expect(() => buildSleep({ date: '2026-03-02', manualMinutes: -5 })).toThrow();
  });
  it('只记感受也可以；全部为空被拒绝', () => {
    expect(buildSleep({ date: '2026-03-02', feeling: '多梦' }).feeling).toBe('多梦');
    expect(() => buildSleep({ date: '2026-03-02' })).toThrow('至少');
  });
  it('导入校验能发现时长与时间不一致的记录', () => {
    const r = buildSleep({ date: '2026-03-02', bedTime: '23:00', wakeTime: '07:00' });
    expect(validateRecord(r)).toEqual([]);
    expect(validateRecord({ ...r, durationMinutes: 999 }).join()).toContain('不一致');
  });
  it('时长显示', () => {
    expect(formatMinutes(465)).toBe('7 小时 45 分');
    expect(formatMinutes(480)).toBe('8 小时');
    expect(formatMinutes(40)).toBe('40 分钟');
  });
});

describe('睡眠新字段（v0.6.0：夜间醒来次数 / 睡眠质量 / 起床精神状态）', () => {
  it('三个新字段随记录保存；不填则不写键（可选加键）', () => {
    const r = buildSleep({ date: '2026-03-02', bedTime: '23:00', wakeTime: '07:00', nightAwakenings: 2, sleepQuality: 4, wakeFeeling: 3 });
    expect(r).toMatchObject({ nightAwakenings: 2, sleepQuality: 4, wakeFeeling: 3 });
    const bare = buildSleep({ date: '2026-03-02', bedTime: '23:00', wakeTime: '07:00' });
    expect('nightAwakenings' in bare).toBe(false);
    expect('sleepQuality' in bare).toBe(false);
    expect('wakeFeeling' in bare).toBe(false);
  });
  it('夜间醒来 0 次是有效值（整夜未醒），可单独成条', () => {
    const r = buildSleep({ date: '2026-03-02', nightAwakenings: 0 });
    expect(r.nightAwakenings).toBe(0);
  });
  it('新字段越界 / 非法被拒绝', () => {
    expect(() => buildSleep({ date: '2026-03-02', nightAwakenings: -1 })).toThrow();
    expect(() => buildSleep({ date: '2026-03-02', nightAwakenings: 21 })).toThrow('20');
    expect(() => buildSleep({ date: '2026-03-02', nightAwakenings: 1.5 })).toThrow('整数');
    expect(() => buildSleep({ date: '2026-03-02', sleepQuality: 0 as never })).toThrow('1~5');
    expect(() => buildSleep({ date: '2026-03-02', wakeFeeling: 6 as never })).toThrow('1~5');
  });
  it('validateRecord：新字段合法通过、非法报错、缺失不报错', () => {
    const ok = buildSleep({ date: '2026-03-02', bedTime: '23:00', wakeTime: '07:00', nightAwakenings: 0, sleepQuality: 5, wakeFeeling: 1 });
    expect(validateRecord(ok)).toEqual([]);
    expect(validateRecord({ ...ok, nightAwakenings: 99 }).join()).toContain('nightAwakenings');
    expect(validateRecord({ ...ok, nightAwakenings: -1 }).join()).toContain('nightAwakenings');
    expect(validateRecord({ ...ok, nightAwakenings: 0.5 }).join()).toContain('nightAwakenings');
    expect(validateRecord({ ...ok, sleepQuality: 7 }).join()).toContain('sleepQuality');
    expect(validateRecord({ ...ok, wakeFeeling: 2.5 }).join()).toContain('wakeFeeling');
    const bare = buildSleep({ date: '2026-03-02', bedTime: '23:00', wakeTime: '07:00' });
    expect(validateRecord(bare)).toEqual([]);
  });
  it('保存后从库里读回，新字段原样保留', async () => {
    await saveSleep({ date: '2026-03-02', bedTime: '23:00', wakeTime: '07:00', nightAwakenings: 1, sleepQuality: 2, wakeFeeling: 4 });
    const [r] = (await db.records.toArray()) as SleepRecord[];
    expect(r).toMatchObject({ nightAwakenings: 1, sleepQuality: 2, wakeFeeling: 4 });
  });
});
