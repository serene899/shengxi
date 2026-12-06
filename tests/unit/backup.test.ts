import { describe, expect, it } from 'vitest';
import { db } from '../../src/lib/db';
import { buildBody, buildExercise, buildSleep, saveMeal, saveRecord, validateRecord } from '../../src/lib/records';
import type { ExerciseRecord, SleepRecord } from '../../src/lib/types';
import { exportBackup, restoreBackup, validateBackup, payloadChecksum } from '../../src/lib/backup';
import { blobBytes, fakePhoto } from './helpers';

async function seed() {
  const m = await saveMeal({ date: '2026-03-01', mealType: 'breakfast', foodName: '粥', note: '虚构' }, fakePhoto(9));
  await saveRecord(buildSleep({ date: '2026-03-01', bedTime: '23:00', wakeTime: '07:00', feeling: '虚构' }));
  await saveRecord(buildExercise({ date: '2026-03-01', exerciseType: '跑步', durationMinutes: 30 }));
  await saveRecord(buildBody({ date: '2026-03-01', energy: 3, dailyNote: '虚构' }));
  return m;
}

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

describe('导入导出', () => {
  it('导出包含版本、计数、校验和，照片为 base64', async () => {
    await seed();
    const b = await exportBackup();
    expect(b).toMatchObject({ format: 'shengxi-backup', formatVersion: '1', schemaVersion: '1.0', app: 'shengxi', counts: { records: 4, photos: 1 } });
    expect(b.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(b.photos[0].dataBase64).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(b.exportedAt.endsWith('Z')).toBe(true);
    expect((await validateBackup(JSON.stringify(b))).ok).toBe(true);
  });

  it('往返：导出 → 清空 → 恢复，记录与照片字节完全一致', async () => {
    const m = await seed();
    const before = await db.records.toArray();
    const json = JSON.stringify(await exportBackup());
    await db.records.clear();
    await db.photos.clear();
    const rep = await restoreBackup(json, 'replace');
    expect(rep).toMatchObject({ added: 4, photos: 1 });
    const after = await db.records.toArray();
    expect(after.sort((a, b) => a.id.localeCompare(b.id))).toEqual(before.sort((a, b) => a.id.localeCompare(b.id)));
    const p = await db.photos.get(m.photoId!);
    expect(await blobBytes(p!.blob)).toEqual(fakePhoto(9).bytes);
    // 再次导出，记录内容与校验和不变
    const again = await exportBackup();
    expect(again.checksum).toBe(JSON.parse(json).checksum);
  });

  it('合并恢复：新增缺失的、较新的覆盖、较旧的跳过；重复导入幂等', async () => {
    await seed();
    const b = clone(await exportBackup());
    const sleep = b.records.find((r) => r.kind === 'sleep')!;
    await db.records.delete(sleep.id); // 本机缺失 → 新增
    const ex = b.records.find((r) => r.kind === 'exercise')!;
    await db.records.update(ex.id, { updatedAt: '2099-01-01T00:00:00.000Z' }); // 本机较新 → 跳过
    const body = b.records.find((r) => r.kind === 'body')! as { updatedAt: string; dailyNote?: string };
    body.updatedAt = '2098-01-01T00:00:00.000Z'; // 文件较新 → 覆盖
    body.dailyNote = '文件中的新备注';
    b.checksum = await payloadChecksum(b.records, b.photos);
    const r1 = await restoreBackup(b, 'merge');
    expect(r1).toMatchObject({ added: 1, updated: 1, skipped: 2 });
    const bodyNow = (await db.records.toArray()).find((r) => r.kind === 'body') as { dailyNote: string };
    expect(bodyNow.dailyNote).toBe('文件中的新备注');
    const r2 = await restoreBackup(b, 'merge');
    expect(r2).toMatchObject({ added: 0, updated: 0, skipped: 4 });
    expect(await db.records.count()).toBe(4);
    expect(await db.photos.count()).toBe(1);
  });

  it('校验：被修改的文件（校验和不符）被拒绝', async () => {
    await seed();
    const b = clone(await exportBackup());
    (b.records[0] as { date: string }).date = '2026-03-09';
    const v = await validateBackup(b);
    expect(v.ok).toBe(false);
    expect(v.errors.join()).toContain('校验和');
  });

  it('校验：非 JSON、非生息文件、未来版本、缺失照片、计数不符、坏记录都被拒绝', async () => {
    await seed();
    const good = await exportBackup();
    expect((await validateBackup('{oops')).errors[0]).toContain('JSON');
    expect((await validateBackup({ ...clone(good), format: 'lifeos-backup' })).ok).toBe(false);
    expect((await validateBackup({ ...clone(good), formatVersion: '2' })).errors.join()).toContain('更新版本');
    expect((await validateBackup({ ...clone(good), schemaVersion: '1.1' })).errors.join()).toContain('schemaVersion');
    const noPhoto = clone(good);
    noPhoto.photos = [];
    noPhoto.counts.photos = 0;
    expect((await validateBackup(noPhoto)).errors.join()).toContain('照片不存在');
    const badCount = clone(good);
    badCount.counts.records = 99;
    expect((await validateBackup(badCount)).errors.join()).toContain('不一致');
    const badRec = clone(good);
    (badRec.records[0] as { kind: string }).kind = 'mood';
    expect((await validateBackup(badRec)).ok).toBe(false);
    const dup = clone(good);
    dup.records.push(dup.records[0]);
    dup.counts.records++;
    expect((await validateBackup(dup)).errors.join()).toContain('重复');
  });

  it('校验失败时不改动本机任何数据', async () => {
    await seed();
    const before = await db.records.count();
    await expect(restoreBackup({ format: 'x' }, 'replace')).rejects.toThrow();
    expect(await db.records.count()).toBe(before);
    expect(await db.photos.count()).toBe(1);
  });

  it('空数据库也能导出并恢复', async () => {
    const b = await exportBackup();
    expect(b.counts).toEqual({ records: 0, photos: 0 });
    await expect(restoreBackup(b, 'merge')).resolves.toMatchObject({ added: 0 });
  });
});

describe('v0.6.0 睡眠新字段：备份双向兼容', () => {
  it('旧备份（睡眠记录无新字段）在新版恢复成功，数据一致，信封版本不变', async () => {
    await saveRecord(buildSleep({ date: '2026-03-01', bedTime: '23:00', wakeTime: '07:00', feelingTag: '睡得香' }));
    const json = JSON.stringify(await exportBackup());
    const parsed = JSON.parse(json) as { schemaVersion: string; formatVersion: string; records: Record<string, unknown>[] };
    expect(parsed.formatVersion).toBe('1');
    expect(parsed.schemaVersion).toBe('1.0');
    expect(parsed.records[0]).not.toHaveProperty('nightAwakenings');
    expect(parsed.records[0]).not.toHaveProperty('sleepQuality');
    await db.records.clear();
    const rep = await restoreBackup(json, 'replace');
    expect(rep).toMatchObject({ added: 1 });
    const [r] = await db.records.toArray();
    expect(r).toMatchObject({ kind: 'sleep', feelingTag: '睡得香', durationMinutes: 480 });
  });

  it('新版备份（含新字段）往返后新字段原样保留', async () => {
    await saveRecord(buildSleep({ date: '2026-03-01', bedTime: '23:00', wakeTime: '07:00', nightAwakenings: 2, sleepQuality: 4, wakeFeeling: 3 }));
    const json = JSON.stringify(await exportBackup());
    await db.records.clear();
    await restoreBackup(json, 'replace');
    const [r] = (await db.records.toArray()) as SleepRecord[];
    expect(r).toMatchObject({ nightAwakenings: 2, sleepQuality: 4, wakeFeeling: 3 });
  });

  it('未知字段在校验下被忽略（旧版 App 恢复新版备份的兼容口径自检）', () => {
    const r = buildSleep({ date: '2026-03-01', bedTime: '23:00', wakeTime: '07:00', nightAwakenings: 1, sleepQuality: 3, wakeFeeling: 3 });
    expect(validateRecord(r)).toEqual([]);
    expect(validateRecord({ ...r, someFutureField: 'x', anotherFutureField: 42 })).toEqual([]);
  });
});

describe('v0.8.0 运动 startTime：备份双向兼容', () => {
  it('旧备份（运动记录无 startTime）在新版恢复成功，数据一致，信封版本不变', async () => {
    await saveRecord(buildExercise({ date: '2026-03-01', exerciseType: '跑步', durationMinutes: 30, endTime: '19:40' }));
    const json = JSON.stringify(await exportBackup());
    const parsed = JSON.parse(json) as { schemaVersion: string; formatVersion: string; records: Record<string, unknown>[] };
    expect(parsed.formatVersion).toBe('1');
    expect(parsed.schemaVersion).toBe('1.0');
    expect(parsed.records[0]).not.toHaveProperty('startTime');
    await db.records.clear();
    const rep = await restoreBackup(json, 'replace');
    expect(rep).toMatchObject({ added: 1 });
    const [r] = await db.records.toArray();
    expect(r).toMatchObject({ kind: 'exercise', exerciseType: '跑步', durationMinutes: 30, endTime: '19:40' });
  });

  it('新版备份（含 startTime）往返后原样保留', async () => {
    await saveRecord(buildExercise({ date: '2026-03-01', exerciseType: '跑步', durationMinutes: 40, startTime: '19:00', endTime: '19:40' }));
    const json = JSON.stringify(await exportBackup());
    await db.records.clear();
    await restoreBackup(json, 'replace');
    const [r] = (await db.records.toArray()) as ExerciseRecord[];
    expect(r).toMatchObject({ startTime: '19:00', endTime: '19:40' });
  });

  it('validateRecord 对 startTime 三态：合法通过 / 非法报错 / 缺失合法', () => {
    const withStart = buildExercise({ date: '2026-03-01', durationMinutes: 40, startTime: '19:00' });
    expect(validateRecord(withStart)).toEqual([]);
    expect(validateRecord({ ...withStart, startTime: '19:60' }).some((e) => e.includes('startTime'))).toBe(true);
    const without = buildExercise({ date: '2026-03-01', durationMinutes: 40 });
    expect(validateRecord(without)).toEqual([]);
  });
});
