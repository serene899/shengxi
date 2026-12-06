import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildBody, buildExercise, buildSleep, deleteRecord, saveBody, saveMeal, saveRecord } from '../../src/lib/records';
import { buildExchangeFile, contentHashOf, exchangeFileName, logExport, syncedRecordIds, verifyExchangeFile } from '../../src/lib/lifeos';
import { localToUtc } from '../../src/lib/time';
import { contentHash as refContentHash, sha as refSha } from '../fixtures/lifeos-exchange-v0.1.2/exlib.mjs';
import { APP_VERSION } from '../../src/lib/types';
import { check } from './exchange';
import { fakePhoto } from './helpers';

const TZ = 'Asia/Shanghai';
const all = ['meal', 'sleep', 'exercise', 'body'] as const;

async function seed() {
  const meal = await saveMeal({ tz: TZ, synthetic: true, date: '2030-01-08', mealType: 'lunch', foodName: '米饭、番茄炒蛋、青菜', time: '12:20', note: '虚构备注' }, fakePhoto(1));
  const s1 = await saveRecord(buildSleep({ tz: TZ, synthetic: true, date: '2030-01-08', bedTime: '23:45', wakeTime: '07:10', feelingTag: '易醒' }));
  const s2 = await saveRecord(buildSleep({ tz: TZ, synthetic: true, date: '2030-01-08', bedTime: '13:00', wakeTime: '13:30' }));
  const s3 = await saveRecord(buildSleep({ tz: TZ, synthetic: true, date: '2030-01-07', feeling: '只记了感受' }));
  const ex = await saveRecord(buildExercise({ tz: TZ, synthetic: true, date: '2030-01-08', exerciseType: '快走', durationMinutes: 30, endTime: '19:00', feeling: '虚构' }));
  const ex2 = await saveRecord(buildExercise({ tz: TZ, synthetic: true, date: '2030-01-07', exerciseType: '瑜伽', durationMinutes: 20 }));
  const body = await saveRecord(buildBody({ tz: TZ, synthetic: true, date: '2030-01-08', energy: 2, comfort: 4, fatigue: 3, bodyFeeling: '下午有点困', dailyNote: '虚构' }));
  const bodyTextOnly = await saveRecord(buildBody({ tz: TZ, synthetic: true, date: '2030-01-08', bodyFeeling: '只有文字' }));
  return { meal, s1, s2, s3, ex, ex2, body, bodyTextOnly };
}
const range = { from: '2030-01-01', to: '2030-01-31' };

describe('LIFEOS 交换文件（协议草案 v0.1.2）', () => {
  it('通过协议 Schema（Ajv strict）与语义层 X1–X12 校验', async () => {
    await seed();
    const { file } = await buildExchangeFile({ ...range, kinds: [...all], includeText: true });
    const r = check(file);
    expect(r.schemaErrors).toEqual([]);
    expect(r.semanticErrors).toEqual([]);
    expect(await verifyExchangeFile(file)).toEqual([]);
  });

  it('信封：lifeos.shike、协议 0.1.2、文件传输、不评分、虚构标记', async () => {
    await seed();
    const { file } = await buildExchangeFile({ ...range, kinds: [...all] });
    expect(file.manifest).toMatchObject({
      format: 'lifeos-exchange', protocolVersion: '0.1.2', sourceApp: 'lifeos.shike', appVersion: APP_VERSION,
      scoringPolicy: 'facts-never-produce-scores', synthetic: true,
      consent: { grantedBy: 'user', transport: 'file', layers: ['fact', 'feeling'], dateFrom: '2030-01-01', dateTo: '2030-01-31' },
    });
    expect(file.container).toBe('plain');
    expect(exchangeFileName(file, '2030-01-08')).toMatch(/^lifeos-exchange_lifeos\.shike_2030-01-08_[0-9a-f]{8}\.json$/);
  });

  it('每条记录都是 sensitive、dimensionHint=health、sourceApp=lifeos.shike，没有 logicalDate', async () => {
    await seed();
    const { file } = await buildExchangeFile({ ...range, kinds: [...all] });
    expect(file.records.length).toBeGreaterThan(0);
    for (const r of file.records) {
      expect(r.sensitivity).toBe('sensitive');
      expect(r.dimensionHint).toBe('health');
      expect(r.sourceApp).toBe('lifeos.shike');
      expect(r).not.toHaveProperty('logicalDate');
      expect(r.occurredAt).toMatch(/Z$/);
    }
  });

  it('睡眠 → sleepMinutes（V1 指标），occurredAt=起床，periodStart=入睡，原始时间在 attributes', async () => {
    const s = await seed();
    const { file, skipped } = await buildExchangeFile({ ...range, kinds: ['sleep'] });
    const r = file.records.find((x) => x.sourceRecordId === s.s1.id)!;
    expect(r).toMatchObject({ layer: 'fact', sourceRecordType: 'sleepLog', occurredAt: '2030-01-07T23:10:00Z' });
    expect(r.data).toEqual({
      metricKey: 'sleepMinutes', value: 445, unit: 'min', periodStart: '2030-01-07T15:45:00Z',
      attributes: { durationSource: 'computed', wakeAtLocal: '2030-01-08T07:10', bedAtLocal: '2030-01-07T23:45', crossesMidnight: true, localDate: '2030-01-08' },
    });
    // 没有时长的睡眠不导出（不补数据）；文字 / 标签感受不伪装成数值
    expect(file.records.find((x) => x.sourceRecordId === s.s3.id)).toBeUndefined();
    expect(skipped.map((k) => k.reason).join()).toContain('没有睡眠时长');
    expect(JSON.stringify(file)).not.toContain('易醒');
  });

  it('运动 → x-exercise-minutes（候选指标）；没有结束时间时 occurredAt=当天 12:00 并标 timePrecision=date（记录级字段，X14）', async () => {
    const s = await seed();
    const { file } = await buildExchangeFile({ ...range, kinds: ['exercise'] });
    const a = file.records.find((x) => x.sourceRecordId === s.ex.id)!;
    expect(a.occurredAt).toBe('2030-01-08T11:00:00Z');
    expect(a.data).toEqual({ metricKey: 'x-exercise-minutes', value: 30, unit: 'min', periodStart: '2030-01-08T10:30:00Z', attributes: { localDate: '2030-01-08', exerciseType: '快走' } });
    const b = file.records.find((x) => x.sourceRecordId === s.ex2.id)!;
    expect(b.occurredAt).toBe('2030-01-07T04:00:00Z'); // 当地 12:00
    expect(b.timePrecision).toBe('date');
    expect(b.data).not.toHaveProperty('periodStart');
    expect(JSON.stringify(b.data)).not.toContain('timePrecision');
  });

  it('饮食 → x-meal-logged，foods 拆分，照片绝不出现（连照片 ID / 标记都没有）', async () => {
    const s = await seed();
    const { file } = await buildExchangeFile({ ...range, kinds: ['meal'], includeText: true });
    const r = file.records[0];
    expect(r.data).toEqual({ metricKey: 'x-meal-logged', value: 1, unit: 'count', note: '虚构备注', attributes: { slot: 'lunch', localDate: '2030-01-08', foods: ['米饭', '番茄炒蛋', '青菜'] } });
    const text = JSON.stringify(file);
    expect(s.meal.photoId).toBeTruthy();
    expect(text).not.toContain(s.meal.photoId!);
    expect(text).not.toMatch(/photo|image|base64|blob/i);
  });

  it('身体状态 → feeling 层（原始 1~5 自评），没有 rating 字段', async () => {
    const s = await seed();
    const { file, skipped } = await buildExchangeFile({ ...range, kinds: ['body'], includeText: true });
    expect(file.manifest.consent.layers).toEqual(['feeling']);
    expect(file.records.map((r) => [r.sourceRecordId, (r.data as { aspect: string }).aspect, (r.data as { value: number }).value])).toEqual([
      [`${s.body.id}:bodyState`, 'bodyState', 4], [`${s.body.id}:energy`, 'energy', 2], [`${s.body.id}:fatigue`, 'fatigue', 3],
    ]);
    expect(file.records.every((r) => r.timePrecision === 'date')).toBe(true);
    expect(file.records[0].data).toMatchObject({ scale: '1-5', text: '下午有点困\n备注：虚构' });
    expect(JSON.stringify(file)).not.toMatch(/"rating"|"score"/);
    expect(skipped.some((k) => k.localRecordId === s.bodyTextOnly.id)).toBe(true);
    expect(check(file).schemaErrors).toEqual([]);
  });

  it('默认不导出文字（备注 / 感受描述）', async () => {
    await seed();
    const { file } = await buildExchangeFile({ ...range, kinds: [...all], includeText: false });
    const t = JSON.stringify(file);
    expect(t).not.toContain('虚构备注');
    expect(t).not.toContain('下午有点困');
    expect(t).toContain('番茄炒蛋'); // 食物名称属于饮食事实
  });

  it('用户选择：日期范围、类型、逐条勾选', async () => {
    const s = await seed();
    const a = await buildExchangeFile({ from: '2030-01-07', to: '2030-01-07', kinds: [...all] });
    expect(a.file.records.map((r) => r.sourceRecordId)).toEqual([s.ex2.id]);
    const b = await buildExchangeFile({ ...range, kinds: [...all], recordIds: [s.s1.id] });
    expect(b.file.records.map((r) => r.sourceRecordId)).toEqual([s.s1.id]);
    expect(b.file.manifest.consent.layers).toEqual(['fact', 'feeling']);
    await expect(buildExchangeFile({ ...range, kinds: [] })).rejects.toThrow();
    await expect(buildExchangeFile({ from: '2030-02-01', to: '2030-01-01', kinds: [...all] })).rejects.toThrow('开始日期');
  });

  it('contentHash 与 checksum 和协议参考实现（exlib.mjs）逐字节一致', async () => {
    await seed();
    const { file } = await buildExchangeFile({ ...range, kinds: [...all], includeText: true });
    for (const r of file.records) expect(r.contentHash).toBe(refContentHash(r));
    expect(file.manifest.checksum.value).toBe(refSha(file.records));
  });

  it('同一记录未修改时 contentHash 稳定（去重幂等）；修改后变化', async () => {
    const s = await seed();
    const a = await buildExchangeFile({ ...range, kinds: ['exercise'] });
    const b = await buildExchangeFile({ ...range, kinds: ['exercise'] });
    expect(a.file.records.map((r) => r.contentHash)).toEqual(b.file.records.map((r) => r.contentHash));
    await saveRecord(buildExercise({ ...s.ex, durationMinutes: 35 }));
    const c = await buildExchangeFile({ ...range, kinds: ['exercise'] });
    expect(c.file.records.find((r) => r.sourceRecordId === s.ex.id)!.contentHash).not.toBe(a.file.records.find((r) => r.sourceRecordId === s.ex.id)!.contentHash);
  });

  it('撤回：导出过的记录被删除 → 下次导出 op=void；未勾选的不撤回；撤回只发一次', async () => {
    const s = await seed();
    const first = await buildExchangeFile({ ...range, kinds: [...all] });
    await logExport(first, { ...range, kinds: [...all] });
    expect((await syncedRecordIds()).has(s.ex.id)).toBe(true);
    await deleteRecord(s.ex.id);
    await saveBody({ ...s.body, energy: undefined }); // energy 被删掉
    const second = await buildExchangeFile({ ...range, kinds: [...all], recordIds: [s.s1.id, s.body.id] });
    const voids = second.file.records.filter((r) => r.op === 'void');
    expect(voids.map((v) => v.sourceRecordId).sort()).toEqual([s.ex.id, `${s.body.id}:energy`].sort());
    expect(voids.every((v) => !('data' in v) && v.reason)).toBe(true);
    // 没勾选的 s2、meal 不被撤回
    expect(second.file.records.some((r) => r.sourceRecordId === s.s2.id)).toBe(false);
    expect(check(second.file).schemaErrors).toEqual([]);
    expect(check(second.file).semanticErrors).toEqual([]);
    await logExport(second, { ...range, kinds: [...all] });
    const third = await buildExchangeFile({ ...range, kinds: [...all] });
    expect(third.file.records.filter((r) => r.op === 'void')).toEqual([]);
  });

  it('包含真实（非示例）记录时 synthetic=false', async () => {
    await saveRecord(buildSleep({ tz: TZ, date: '2030-01-08', bedTime: '23:00', wakeTime: '07:00' }));
    const { file } = await buildExchangeFile({ ...range, kinds: ['sleep'] });
    expect(file.manifest.synthetic).toBe(false);
  });

  it('篡改后本机自检与参考语义层都能发现', async () => {
    await seed();
    const { file } = await buildExchangeFile({ ...range, kinds: [...all] });
    (file.records[0].data as { value: number }).value = 999;
    expect((await verifyExchangeFile(file)).join()).toMatch(/X1.*X5/);
    expect(check(file).semanticErrors.join()).toMatch(/X1/);
    // 自己算的哈希与参考实现一致
    expect(await contentHashOf(file.records[0])).toBe(refContentHash(file.records[0]));
  });

  it('时区换算：本地墙钟 → UTC', () => {
    expect(localToUtc('2030-01-08T07:10', 'Asia/Shanghai')).toBe('2030-01-07T23:10:00Z');
    expect(localToUtc('2026-03-08T03:30', 'America/New_York')).toBe('2026-03-08T07:30:00Z'); // 夏令时开始后
    expect(localToUtc('2026-03-07T03:30', 'America/New_York')).toBe('2026-03-07T08:30:00Z');
    expect(localToUtc('2030-06-01T12:00', 'UTC')).toBe('2030-06-01T12:00:00Z');
  });

  it('协议自带的示例与反例（fixtures 为协议原件，含旧标识 shike）：本测试使用的校验器判断与协议报告一致', () => {
    const read = (f: string) => JSON.parse(readFileSync(resolve(process.cwd(), 'tests/fixtures/lifeos-exchange-v0.1.2', f), 'utf8'));
    expect(check(read('example-04-shike.json'))).toMatchObject({ schemaOk: true, semanticErrors: [] });
    expect(check(read('schema-feeling-has-rating.json')).schemaOk).toBe(false);
    expect(check(read('schema-shike-not-sensitive.json')).schemaOk).toBe(false);
    expect(check(read('semantic-photo-attribute.json')).semanticErrors.join()).toContain('X9');
  });
});
