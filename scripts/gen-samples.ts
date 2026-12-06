/**
 * 用虚构示例数据生成 LIFEOS 交换文件样本（docs/samples/）。
 * 用法：npx vite-node scripts/gen-samples.ts
 * 只在 Node 里用 fake-indexeddb 运行，不读取任何真实数据。
 */
import 'fake-indexeddb/auto';
import { writeFileSync, mkdirSync } from 'node:fs';
import { db } from '../src/lib/db';
import { buildBody, buildExercise, buildMeal, buildSleep, deleteRecord, saveMeal } from '../src/lib/records';
import { buildExchangeFile, exchangeFileName, logExport } from '../src/lib/lifeos';
import { sampleRecords } from '../src/lib/sample';

const TZ = 'Asia/Shanghai';
const out = 'docs/samples';
mkdirSync(out, { recursive: true });

async function main() {
  await db.delete();
  await db.open();
  // 1) 示例数据：10 天（与 App「载入示例数据」相同的生成器），固定结束日期以便复现
  const rows = sampleRecords('2030-01-10', 10).map((r) => ({ ...r, tz: TZ }));
  await db.records.bulkPut(rows);
  // 加一餐带（虚构）照片的记录，验证照片不会进入交换文件
  await saveMeal({ tz: TZ, synthetic: true, date: '2030-01-10', mealType: 'snack', foodName: '酸奶、蓝莓', time: '16:00', note: '虚构：带照片' },
    { blob: new Blob([new Uint8Array([255, 216, 255, 224, 1, 2, 3])], { type: 'image/jpeg' }), mime: 'image/jpeg', width: 1, height: 1 });
  await db.records.bulkPut([
    buildSleep({ tz: TZ, synthetic: true, date: '2030-01-10', bedTime: '13:10', wakeTime: '13:40' }),
    buildExercise({ tz: TZ, synthetic: true, date: '2030-01-10', exerciseType: '快走', durationMinutes: 30, endTime: '19:00' }),
    buildBody({ tz: TZ, synthetic: true, date: '2030-01-10', energy: 4, comfort: 4, fatigue: 2, bodyFeeling: '虚构：状态不错' }),
    buildMeal({ tz: TZ, synthetic: true, date: '2030-01-10', mealType: 'dinner', foodName: '番茄牛腩、米饭' }),
  ]);

  const a = await buildExchangeFile({ from: '2030-01-01', to: '2030-01-10', kinds: ['meal', 'sleep', 'exercise', 'body'], includeText: false, grantedAt: '2030-01-10T13:00:00Z' });
  writeFileSync(`${out}/sample-a-all-types.json`, JSON.stringify(a.file, null, 2));
  await logExport(a, { from: '2030-01-01', to: '2030-01-10', kinds: ['meal', 'sleep', 'exercise', 'body'] });

  const b = await buildExchangeFile({ from: '2030-01-10', to: '2030-01-10', kinds: ['sleep', 'body'], includeText: true });
  writeFileSync(`${out}/sample-b-sleep-body-with-text.json`, JSON.stringify(b.file, null, 2));

  // 3) 删除一条已导出的运动记录 → 下一次导出带 op=void
  const ex = (await db.records.where('kind').equals('exercise').toArray())[0];
  await deleteRecord(ex.id);
  const c = await buildExchangeFile({ from: '2030-01-01', to: '2030-01-10', kinds: ['exercise'] });
  writeFileSync(`${out}/sample-c-exercise-with-void.json`, JSON.stringify(c.file, null, 2));

  for (const [n, r] of [['a', a], ['b', b], ['c', c]] as const) {
    console.log(`sample-${n}: records=${r.file.records.length} writes=${r.file.manifest.counts.writes} voids=${r.file.manifest.counts.voids} skipped=${r.skipped.length} synthetic=${r.file.manifest.synthetic} 建议文件名=${exchangeFileName(r.file, '2030-01-10')}`);
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
