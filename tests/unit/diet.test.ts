import { describe, expect, it } from 'vitest';
import { db } from '../../src/lib/db';
import { buildMeal, deleteRecord, saveMeal, ValidationError } from '../../src/lib/records';
import type { MealRecord } from '../../src/lib/types';
import { blobBytes, fakePhoto } from './helpers';

describe('饮食记录', () => {
  it('四种餐次都能保存，字段原样保留', async () => {
    for (const mealType of ['breakfast', 'lunch', 'dinner', 'snack'] as const) {
      await saveMeal({ date: '2026-03-02', mealType, foodName: ` 燕麦粥 `, time: '07:30', note: '虚构备注' });
    }
    const rows = (await db.records.toArray()) as MealRecord[];
    expect(rows.map((r) => r.mealType).sort()).toEqual(['breakfast', 'dinner', 'lunch', 'snack']);
    expect(rows[0].foodName).toBe('燕麦粥');
    expect(rows[0].time).toBe('07:30');
    expect(rows[0].note).toBe('虚构备注');
    expect(rows[0].createdAt.endsWith('Z')).toBe(true);
    expect(rows[0].tz.length).toBeGreaterThan(0);
  });

  it('只填食物名称即可，未填写的字段保持空白（不写默认值）', () => {
    const r = buildMeal({ date: '2026-03-02', mealType: 'lunch', foodName: '牛肉面' });
    expect(r).not.toHaveProperty('time');
    expect(r).not.toHaveProperty('note');
    expect(r).not.toHaveProperty('photoId');
  });

  it('完全空白的饮食记录被拒绝', () => {
    expect(() => buildMeal({ date: '2026-03-02', mealType: 'lunch', foodName: '  ' })).toThrow(ValidationError);
  });

  it('非法餐次、时间、日期被拒绝', () => {
    expect(() => buildMeal({ date: '2026-03-02', mealType: 'brunch' as never, foodName: 'x' })).toThrow('餐次');
    expect(() => buildMeal({ date: '2026-03-02', mealType: 'lunch', foodName: 'x', time: '25:00' })).toThrow('时间');
    expect(() => buildMeal({ date: '2026-02-30', mealType: 'lunch', foodName: 'x' })).toThrow('日期');
  });

  it('可选照片以 Blob 存入 IndexedDB，字节不变', async () => {
    const p = fakePhoto(7);
    const rec = await saveMeal({ date: '2026-03-02', mealType: 'dinner' }, p);
    expect(rec.photoId).toBeTruthy();
    const row = await db.photos.get(rec.photoId!);
    expect(row?.mime).toBe('image/jpeg');
    expect(await blobBytes(row!.blob)).toEqual(p.bytes);
  });

  it('编辑时更换照片会删除旧照片；删除记录会删除照片', async () => {
    const r1 = await saveMeal({ date: '2026-03-02', mealType: 'dinner', foodName: '饺子' }, fakePhoto(1));
    const r2 = await saveMeal({ ...r1, foodName: '饺子（改）' }, fakePhoto(2));
    expect(r2.id).toBe(r1.id);
    expect(r2.createdAt).toBe(r1.createdAt);
    expect(r2.photoId).not.toBe(r1.photoId);
    expect(await db.photos.get(r1.photoId!)).toBeUndefined();
    expect(await db.photos.count()).toBe(1);
    await deleteRecord(r2.id);
    expect(await db.records.count()).toBe(0);
    expect(await db.photos.count()).toBe(0);
  });

  it('编辑时移除照片', async () => {
    const r1 = await saveMeal({ date: '2026-03-02', mealType: 'snack', foodName: '苹果' }, fakePhoto(3));
    const r2 = await saveMeal({ ...r1, photoId: undefined });
    expect(r2.photoId).toBeUndefined();
    expect(await db.photos.count()).toBe(0);
  });
});
