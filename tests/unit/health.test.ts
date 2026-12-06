import { describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { db, switchDatabase } from '../../src/lib/db';
import {
  importHealthDays, latestWeight, previewHealthImport, saveManualWeight,
  validateHealthDay, validateHealthImport, type HealthDayData,
} from '../../src/lib/health';
import { exportBackup, payloadChecksum, restoreBackup, validateBackup } from '../../src/lib/backup';
import { buildExercise, buildSleep, saveRecord } from '../../src/lib/records';
import { dayMetrics } from '../../src/screens/Today';
import type { HealthDay } from '../../src/lib/types';

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const stripTime = (rows: HealthDay[]) => rows.map(({ updatedAt: _u, ...rest }) => rest);

const DAY1: HealthDayData = { date: '2026-11-10', steps: 5000, sleepMinutes: 430, weightKg: 63.5, restingHeartRate: 61 };
const DAY2: HealthDayData = { date: '2026-11-11', steps: 8000, workouts: [{ type: '跑步', minutes: 30, kcal: 220 }] };

describe('shengxi-health 导入格式校验', () => {
  const goodFile = () => ({ format: 'shengxi-health', version: 1, exportedAt: '2026-11-14T13:30:00.000Z', days: [clone(DAY1)] });

  it('合法文件通过，同日多条先在文件内合并', () => {
    const f = goodFile();
    f.days.push({ date: '2026-11-10', steps: undefined as never, sleepMinutes: 440 } as HealthDayData);
    const v = validateHealthImport(f);
    expect(v.ok).toBe(true);
    expect(v.file!.days).toHaveLength(1);
    expect(v.file!.days[0]).toMatchObject({ date: '2026-11-10', steps: 5000, sleepMinutes: 440, weightKg: 63.5 });
  });

  it('指南附带的虚构示例 JSON 与校验器兼容', () => {
    const text = readFileSync(resolve(process.cwd(), 'tests/fixtures/health-import-example.json'), 'utf8');
    const v = validateHealthImport(text);
    expect(v.ok).toBe(true);
    expect(v.file!.days).toHaveLength(7);
    expect(v.file!.days[0].date).toBe('2026-11-08');
    expect(v.file!.days[6].date).toBe('2026-11-14');
  });

  it('拒绝：非 JSON、format 不符、未来版本、缺 exportedAt、空 days', () => {
    expect(validateHealthImport('{oops').errors[0]).toContain('JSON');
    expect(validateHealthImport({ ...goodFile(), format: 'shengxi-backup' }).ok).toBe(false);
    expect(validateHealthImport({ ...goodFile(), version: 2 }).errors.join()).toContain('更新版本');
    const noExp = goodFile() as Record<string, unknown>;
    delete noExp.exportedAt;
    expect(validateHealthImport(noExp).ok).toBe(false);
    expect(validateHealthImport({ ...goodFile(), days: [] }).errors.join()).toContain('没有健康数据');
  });

  it('拒绝：数值越界（steps / sleepMinutes / weightKg / 静息心率）与坏 workouts', () => {
    const bad = (patch: Record<string, unknown>) => validateHealthImport({ ...goodFile(), days: [{ ...clone(DAY1), ...patch }] });
    expect(bad({ steps: 200001 }).ok).toBe(false);
    expect(bad({ steps: -1 }).ok).toBe(false);
    expect(bad({ steps: 1.5 }).ok).toBe(false);
    expect(bad({ sleepMinutes: 1441 }).ok).toBe(false);
    expect(bad({ weightKg: 19 }).ok).toBe(false);
    expect(bad({ weightKg: 401 }).ok).toBe(false);
    expect(bad({ restingHeartRate: 300 }).ok).toBe(false);
    expect(bad({ workouts: [{ type: '跑步', minutes: 0 }] }).ok).toBe(false);
    expect(bad({ workouts: [{ type: '', minutes: 30 }] }).ok).toBe(false);
    expect(bad({ workouts: [{ type: '跑步', minutes: 30, kcal: -5 }] }).ok).toBe(false);
    expect(bad({ steps: 5000 }).ok).toBe(true); // 合法对照
  });

  it('拒绝：未知字段、无数据字段的一天、sleepEnd 不晚于 sleepStart、非法日期', () => {
    const bad = (day: unknown) => validateHealthImport({ ...goodFile(), days: [day] });
    expect(bad({ ...clone(DAY1), mood: 3 }).errors.join()).toContain('未知字段');
    // v0.4.3 起：只有日期的一天在导入时被跳过；整份文件无其他数据 → 以「没有健康数据」拒绝。
    // 校验器本身（validateHealthDay）的严格口径不变，仍报「没有任何数据字段」。
    expect(bad({ date: '2026-11-10' }).errors.join()).toContain('没有健康数据');
    expect(validateHealthDay({ date: '2026-11-10' })).toContain('没有任何数据字段');
    expect(bad({ date: '2026-11-10', sleepStart: 1762876800000, sleepEnd: 1762876800000 }).ok).toBe(false);
    expect(bad({ date: '2026-02-30', steps: 100 }).ok).toBe(false);
    expect(validateHealthDay({ date: '2026-11-10', steps: 100, source: 'apple-health', updatedAt: '2026-11-14T00:00:00.000Z' }, true)).toEqual([]);
  });

  it('校验失败后本机 healthDays 零改动', async () => {
    await importHealthDays([clone(DAY1)]);
    const before = await db.healthDays.count();
    const v = validateHealthImport({ format: 'shengxi-health', version: 1, exportedAt: '2026-11-14T00:00:00.000Z', days: [{ date: '2026-11-12', steps: 999999 }] });
    expect(v.ok).toBe(false);
    expect(await db.healthDays.count()).toBe(before);
  });
});

describe('导入合并（幂等 + 逐字段）', () => {
  it('同一文件导入两次：行数不变、数据深比对一致（仅 updatedAt 刷新）', async () => {
    const r1 = await importHealthDays([clone(DAY1), clone(DAY2)]);
    expect(r1).toMatchObject({ written: 2, added: 2, updated: 0 });
    const first = stripTime(await db.healthDays.toArray());
    const r2 = await importHealthDays([clone(DAY1), clone(DAY2)]);
    expect(r2).toMatchObject({ written: 2, added: 0, updated: 2 });
    expect(await db.healthDays.count()).toBe(2);
    expect(stripTime(await db.healthDays.toArray())).toEqual(first);
  });

  it('逐字段合并：后导入只覆盖带来的字段，其余保留；workouts 整体替换', async () => {
    await importHealthDays([clone(DAY1)]);
    await importHealthDays([{ date: '2026-11-10', steps: 6000 }]); // 只带 steps
    let row = await db.healthDays.get('2026-11-10');
    expect(row).toMatchObject({ steps: 6000, sleepMinutes: 430, weightKg: 63.5, source: 'apple-health' });
    await importHealthDays([{ date: '2026-11-10', workouts: [{ type: '游泳', minutes: 40 }] }]);
    await importHealthDays([{ date: '2026-11-10', workouts: [{ type: '瑜伽', minutes: 15 }] }]);
    row = await db.healthDays.get('2026-11-10');
    expect(row!.workouts).toEqual([{ type: '瑜伽', minutes: 15 }]);
    expect(row!.steps).toBe(6000);
  });

  it('预览：天数、范围、各类型条数、新增 / 更新分开统计', async () => {
    await importHealthDays([clone(DAY1)]);
    const p = await previewHealthImport([clone(DAY1), clone(DAY2)]);
    expect(p).toMatchObject({ days: 2, from: '2026-11-10', to: '2026-11-11', added: 1, updated: 1 });
    expect(p.counts).toEqual({ steps: 2, sleep: 1, workouts: 1, weight: 1, restingHeartRate: 1 });
  });

  it('导入永不触碰手动 records', async () => {
    await saveRecord(buildSleep({ date: '2026-11-10', bedTime: '23:00', wakeTime: '07:00' }));
    await importHealthDays([clone(DAY1), clone(DAY2)]);
    expect(await db.records.count()).toBe(1);
    const rec = (await db.records.toArray())[0];
    expect(rec.kind).toBe('sleep');
  });
});

describe('手动记体重', () => {
  it('写入当天 healthDays，source=manual；latestWeight 取最近一次', async () => {
    const row = await saveManualWeight('2026-11-10', 63.46);
    expect(row.weightKg).toBe(63.5); // 存一位小数
    expect(row.source).toBe('manual');
    await saveManualWeight('2026-11-12', 63.1);
    expect(await latestWeight('2026-11-11')).toEqual({ kg: 63.5, date: '2026-11-10' });
    expect(await latestWeight('2026-11-12')).toEqual({ kg: 63.1, date: '2026-11-12' });
    expect(await latestWeight('2026-11-01')).toBeNull();
  });

  it('与导入共存：手动体重不冲掉导入字段；后导入的同日体重覆盖手动值', async () => {
    await importHealthDays([{ date: '2026-11-10', steps: 7000 }]);
    const manual = await saveManualWeight('2026-11-10', 64.2);
    expect(manual).toMatchObject({ steps: 7000, weightKg: 64.2, source: 'apple-health' }); // 已有导入行保持来源标记
    await importHealthDays([{ date: '2026-11-10', weightKg: 64.0 }]); // 导入体重非空 → 覆盖手动
    const row = await db.healthDays.get('2026-11-10');
    expect(row).toMatchObject({ steps: 7000, weightKg: 64.0 });
  });

  it('越界体重被拒绝', async () => {
    await expect(saveManualWeight('2026-11-10', 10)).rejects.toThrow('20~400');
    await expect(saveManualWeight('2026-11-10', 500)).rejects.toThrow('20~400');
    expect(await db.healthDays.count()).toBe(0);
  });
});

describe('概览瓷砖的健康数据逻辑（dayMetrics）', () => {
  const ctxDay: HealthDay = {
    date: '2026-11-10', steps: 8432, sleepMinutes: 452,
    workouts: [{ type: '跑步', minutes: 25 }], weightKg: 63.5,
    source: 'apple-health', updatedAt: '2026-11-10T14:00:00.000Z',
  };

  it('无手动睡眠时用导入值并标注「自动」；步数 / 体重瓷砖出现', () => {
    const tiles = dayMetrics([], { date: '2026-11-10', day: ctxDay, latestWeight: { kg: 63.5, date: '2026-11-10' } });
    expect(tiles.map((t) => t.key)).toEqual(['sleep', 'exercise', 'meal', 'steps', 'weight']);
    expect(tiles[0]).toMatchObject({ value: '7 小时 32 分', sub: '自动' });
    expect(tiles[1]).toMatchObject({ value: '25', unit: '分钟', sub: '自动' });
    expect(tiles[3].value).toBe('8,432');
    expect(tiles[4]).toMatchObject({ value: '63.5', unit: 'kg' });
    expect(tiles[4].sub).toBeUndefined(); // 体重就是当天，不加日期小字
  });

  it('有手动睡眠时手动优先，不标自动；运动为手动 + 自动合计并注明构成', () => {
    const rows = [
      buildSleep({ date: '2026-11-10', bedTime: '23:00', wakeTime: '07:00' }), // 480 分钟
      buildExercise({ date: '2026-11-10', exerciseType: '散步', durationMinutes: 20 }),
    ];
    const tiles = dayMetrics(rows, { date: '2026-11-10', day: ctxDay, latestWeight: { kg: 63.2, date: '2026-11-08' } });
    expect(tiles[0].value).toBe('8 小时');
    // v0.5.0 口径修订：手记睡眠的小字改显入睡—起床时间段（原断言为「不标自动」即 sub 为空）；
    // 「手动优先、不标自动」仍成立——sub 不是「自动」，导入值未被采用（值仍为手记 8 小时）。
    expect(tiles[0].sub).toBe('23:00 入睡 · 07:00 起床');
    expect(tiles[1]).toMatchObject({ value: '45', sub: '手动 20 + 自动 25' });
    expect(tiles[4].sub).toBe('11月8日'); // 体重不是当天 → 小字标日期
  });

  it('没有体重时瓷砖显示 — 与「点按记录」', () => {
    const tiles = dayMetrics([], { date: '2026-11-10', day: null, latestWeight: null });
    expect(tiles[3].value).toBe('—');
    expect(tiles[4]).toMatchObject({ value: '—', sub: '点按记录' });
  });
});

describe('备份包含 healthDays', () => {
  it('往返：导出 → 清空 → 恢复，healthDays 深比对一致且校验和稳定', async () => {
    await saveRecord(buildSleep({ date: '2026-11-10', bedTime: '23:00', wakeTime: '07:00' }));
    await importHealthDays([clone(DAY1), clone(DAY2)]);
    const before = await db.healthDays.toArray();
    const b = await exportBackup();
    expect(b.counts.healthDays).toBe(2);
    expect(b.healthDays).toHaveLength(2);
    await db.records.clear();
    await db.healthDays.clear();
    const rep = await restoreBackup(JSON.stringify(b), 'replace');
    expect(rep.healthDays).toBe(2);
    expect(await db.healthDays.toArray()).toEqual(before);
    const again = await exportBackup();
    expect(again.checksum).toBe(b.checksum);
  });

  it('旧备份（无 healthDays 段、旧口径校验和）仍可恢复，健康数据为空', async () => {
    await saveRecord(buildSleep({ date: '2026-11-10', bedTime: '23:00', wakeTime: '07:00' }));
    await importHealthDays([clone(DAY1)]);
    const b = clone(await exportBackup()) as unknown as Record<string, unknown>;
    delete b.healthDays; // 模拟 v0.3.0 导出的备份：没有这一段
    const counts = b.counts as Record<string, unknown>;
    delete counts.healthDays;
    b.checksum = await payloadChecksum(b.records as unknown[], b.photos as unknown[]); // 旧口径
    const v = await validateBackup(b);
    expect(v.ok).toBe(true);
    await db.healthDays.clear();
    await db.records.clear();
    const rep = await restoreBackup(b, 'replace');
    expect(rep.healthDays).toBe(0);
    expect(await db.records.count()).toBe(1);
    expect(await db.healthDays.count()).toBe(0);
  });

  it('篡改 healthDays 会被校验和拒绝', async () => {
    await importHealthDays([clone(DAY1)]);
    const b = clone(await exportBackup());
    b.healthDays![0].steps = 1;
    const v = await validateBackup(b);
    expect(v.ok).toBe(false);
    expect(v.errors.join()).toContain('校验和');
  });
});

describe('Dexie 升版（v1 → v2）', () => {
  it('旧库升级后记录不丢、healthDays 可用', async () => {
    const name = `shengxi-upgrade-${process.pid}-${Date.now()}`;
    const v1 = new Dexie(name);
    v1.version(1).stores({
      records: 'id, kind, date, [kind+date], updatedAt',
      photos: 'id',
      syncLog: 'id, at',
      meta: 'key',
    });
    await v1.open();
    const rec = buildSleep({ date: '2026-11-01', bedTime: '23:00', wakeTime: '07:00' });
    await v1.table('records').put(rec);
    await v1.table('meta').put({ key: 'deviceId', value: 'dev-test-1' });
    v1.close();

    const upgraded = switchDatabase(name);
    expect(upgraded.verno).toBe(2);
    expect(await upgraded.records.count()).toBe(1);
    expect((await upgraded.records.toArray())[0].id).toBe(rec.id);
    expect((await upgraded.meta.get('deviceId'))?.value).toBe('dev-test-1');
    await upgraded.healthDays.put({ date: '2026-11-01', steps: 100, source: 'apple-health', updatedAt: '2026-11-01T00:00:00.000Z' });
    expect((await upgraded.healthDays.get('2026-11-01'))?.steps).toBe(100);
  });
});

describe('v0.4.3 回归：JSON 空数据天跳过', () => {
  const fileWith = (days: unknown[]) => ({
    format: 'shengxi-health', version: 1, exportedAt: '2026-11-14T13:30:00.000Z', days,
  });

  it('只有日期的一天混在正常天里被跳过，其余正常导入', () => {
    const v = validateHealthImport(fileWith([clone(DAY1), { date: '2026-11-12' }]));
    expect(v.ok).toBe(true);
    expect(v.file!.days).toHaveLength(1);
    expect(v.file!.days[0].date).toBe('2026-11-10');
  });

  it('全字段为 null 的一天被跳过', () => {
    const v = validateHealthImport(fileWith([
      clone(DAY1),
      { date: '2026-11-12', steps: null, sleepMinutes: null, sleepStart: null, sleepEnd: null, workouts: null, weightKg: null, restingHeartRate: null },
    ]));
    expect(v.ok).toBe(true);
    expect(v.file!.days).toHaveLength(1);
  });

  it('整份文件只有空数据天 → 没有健康数据', () => {
    const v = validateHealthImport(fileWith([{ date: '2026-11-12' }]));
    expect(v.ok).toBe(false);
    expect(v.errors.join()).toContain('没有健康数据');
  });

  it('空天判定不放宽：带未知字段或日期非法的「空天」仍拒绝', () => {
    expect(validateHealthImport(fileWith([{ date: '2026-11-12', mood: null }])).ok).toBe(false);
    expect(validateHealthImport(fileWith([{ date: '2026-02-30', steps: null }])).ok).toBe(false);
    expect(validateHealthImport(fileWith([{ date: '2026-11-12', steps: null, sleepMinutes: 450 }])).ok).toBe(false); // 半空半有数据仍严格
  });
});
