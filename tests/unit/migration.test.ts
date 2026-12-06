import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db, ShengxiDB, switchDatabase, LEGACY_DB_NAME, DB_NAME } from '../../src/lib/db';
import { buildBody, buildExercise, buildSleep } from '../../src/lib/records';
import { MIGRATION_META_KEY, runMigrationForTest, type MigrationMarker } from '../../src/lib/migrate';
import { blobBytes, fakePhoto } from './helpers';

// 迁移测试使用真实库名 shike（旧）→ shengxi（新），与生产路径完全一致。
// 全局 setup 已为每个用例切换到独立测试库；本文件在 beforeEach 里再切到真名并清场。
async function wipe() {
  try { db.close(); } catch { /* 未打开时忽略 */ }
  await Dexie.delete(DB_NAME).catch(() => undefined);
  await Dexie.delete(LEGACY_DB_NAME).catch(() => undefined);
}

beforeEach(async () => {
  await wipe();
  switchDatabase(DB_NAME);
});
afterEach(async () => {
  await wipe();
});

async function seedLegacy(withBadPhoto = false) {
  const legacy = new ShengxiDB(LEGACY_DB_NAME);
  const photo = fakePhoto(3);
  await legacy.photos.put({ id: 'photo-good', blob: photo.blob, mime: 'image/jpeg', width: 16, height: 16, createdAt: '2026-02-01T00:00:00.000Z' });
  const badId = 'photo-bad';
  if (withBadPhoto) {
    const svg = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], { type: 'image/svg+xml' });
    await legacy.photos.put({ id: badId, blob: svg, mime: 'image/svg+xml', createdAt: '2026-02-01T00:00:00.000Z' });
  }
  const meal = { ...(await import('../../src/lib/records')).buildMeal({ id: 'meal-1', date: '2026-02-01', mealType: 'lunch', foodName: '虚构面条', photoId: 'photo-good', createdAt: '2026-02-01T04:00:00.000Z', tz: 'Asia/Shanghai' }), updatedAt: '2026-02-01T05:00:00.000Z' };
  await legacy.records.put(meal);
  if (withBadPhoto) {
    const meal2 = (await import('../../src/lib/records')).buildMeal({ id: 'meal-2', date: '2026-02-01', mealType: 'dinner', foodName: '虚构晚餐', photoId: badId, createdAt: '2026-02-01T10:00:00.000Z', tz: 'Asia/Shanghai' });
    await legacy.records.put(meal2);
  }
  await legacy.records.put(buildSleep({ id: 'sleep-1', date: '2026-02-01', bedTime: '23:00', wakeTime: '07:00', createdAt: '2026-02-01T00:30:00.000Z', tz: 'Asia/Shanghai' }));
  await legacy.records.put(buildExercise({ id: 'ex-1', date: '2026-02-01', exerciseType: '步行', durationMinutes: 20, createdAt: '2026-02-01T08:00:00.000Z', tz: 'Asia/Shanghai' }));
  await legacy.records.put(buildBody({ id: 'body-1', date: '2026-02-01', energy: 3, createdAt: '2026-02-01T09:00:00.000Z', tz: 'Asia/Shanghai' }));
  await legacy.syncLog.put({ id: 'exp-1', at: '2026-02-02T00:00:00.000Z', recordIds: ['meal-1'], from: '2026-02-01', to: '2026-02-01', kinds: ['meal'] });
  await legacy.meta.put({ key: 'deviceId', value: 'device-legacy-001' });
  await legacy.meta.put({ key: 'lastBackupAt', value: '2026-02-02T00:00:00.000Z' });
  legacy.close();
  return { photoBytes: photo.bytes };
}

describe('数据库改名迁移 shike → shengxi', () => {
  it('旧库数据整表搬到新库：记录/照片/台账/deviceId 一致，标记存在，旧库仍在', async () => {
    const { photoBytes } = await seedLegacy();
    const r = await runMigrationForTest();
    expect(r.status).toBe('done');
    expect(r.marker).toMatchObject({ from: 'shike', droppedPhotos: 0, counts: { records: 4, photos: 1, syncLog: 1 } });
    expect(await db.records.count()).toBe(4);
    expect((await db.records.get('meal-1'))?.kind).toBe('meal');
    const p = await db.photos.get('photo-good');
    expect(await blobBytes(p!.blob)).toEqual(photoBytes);
    expect(await db.syncLog.count()).toBe(1);
    expect((await db.meta.get('deviceId'))?.value).toBe('device-legacy-001');
    const marker = (await db.meta.get(MIGRATION_META_KEY))?.value as MigrationMarker;
    expect(marker.from).toBe('shike');
    // 旧库数据仍在（永不自动删除）
    const legacy = new ShengxiDB(LEGACY_DB_NAME);
    expect(await legacy.records.count()).toBe(4);
    expect(await legacy.photos.count()).toBe(1);
    legacy.close();
  });

  it('重复启动不重复搬（幂等）', async () => {
    await seedLegacy();
    const r1 = await runMigrationForTest();
    expect(r1.status).toBe('done');
    const r2 = await runMigrationForTest();
    expect(r2.status).toBe('already');
    expect(await db.records.count()).toBe(4);
    expect(await db.photos.count()).toBe(1);
  });

  it('没有旧库时直接标记完成（新用户路径）', async () => {
    const r = await runMigrationForTest();
    expect(r.status).toBe('no-legacy');
    expect(await db.records.count()).toBe(0);
    const marker = (await db.meta.get(MIGRATION_META_KEY))?.value as MigrationMarker;
    expect(marker.from).toBe('none');
  });

  it('迁移时坏照片（svg）被跳过并计数，引用它的记录保留、好照片照常搬', async () => {
    await seedLegacy(true);
    const r = await runMigrationForTest();
    expect(r.status).toBe('done');
    expect(r.marker?.droppedPhotos).toBe(1);
    expect(r.marker?.counts.photos).toBe(1);
    expect(await db.photos.get('photo-bad')).toBeUndefined();
    expect(await db.photos.get('photo-good')).toBeDefined();
    expect(await db.records.get('meal-2')).toBeDefined();
    expect(await db.records.count()).toBe(5);
  });

  it('双库都有数据时按 updatedAt 较新者合并，不丢新库数据', async () => {
    await seedLegacy();
    // 新库先有一条自己的记录 + 一条与旧库同 id 但更新的记录
    const { buildMeal } = await import('../../src/lib/records');
    await db.records.put(buildMeal({ id: 'meal-new', date: '2026-02-03', mealType: 'breakfast', foodName: '新库早餐', createdAt: '2026-02-03T00:00:00.000Z', tz: 'Asia/Shanghai' }));
    const newer = buildMeal({ id: 'meal-1', date: '2026-02-01', mealType: 'lunch', foodName: '新库改过的午餐', createdAt: '2026-02-01T04:00:00.000Z', tz: 'Asia/Shanghai' });
    await db.records.put({ ...newer, updatedAt: '2026-02-05T00:00:00.000Z' }); // 明确晚于旧库 meal-1 的 updatedAt（2026-02-01T05:00）
    const r = await runMigrationForTest();
    expect(r.status).toBe('done');
    expect(r.marker?.merged).toBe(true);
    expect(await db.records.count()).toBe(5); // 旧 4 条 + 新库独有 1 条，同 id 不重复
    expect(((await db.records.get('meal-1')) as { foodName?: string })?.foodName).toBe('新库改过的午餐');
    expect(await db.records.get('meal-new')).toBeDefined();
    expect((await db.meta.get('deviceId'))?.value).toBe('device-legacy-001');
  });
});
