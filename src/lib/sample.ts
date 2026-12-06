/** 虚构示例数据（不含任何真实健康信息），用于演示与测试。 */
import { db } from './db';
import { buildBody, buildExercise, buildMeal, buildSleep } from './records';
import type { HealthRecord } from './types';
import { addDays, today } from './time';

export function sampleRecords(end = today(), days = 10): HealthRecord[] {
  const foods = [['燕麦粥', '番茄炒蛋盖饭', '清蒸鱼、青菜'], ['豆浆油条', '牛肉面', '杂粮饭、豆腐汤'], ['全麦面包', '鸡胸肉沙拉', '饺子']];
  const out: HealthRecord[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(end, -i);
    if (i % 4 === 3) continue; // 留空的日子：没有记录就保持空白
    const f = foods[i % 3];
    // v0.4.4 修复：示例记录用确定性 ID（sample-<日期>-<当日序号>，生成顺序固定所以稳定）。
    // 旧实现每次生成随机 UUID，「载入示例数据」点两次就会叠出两份一模一样的示例记录；
    // 确定性 ID 下重复载入是同 ID 覆盖（bulkPut），记录数不再增加。
    let seq = 0;
    const nid = () => `sample-${date}-${++seq}`;
    out.push(buildMeal({ id: nid(), synthetic: true, date, mealType: 'breakfast', foodName: f[0], time: '07:40' }));
    if (i % 2 === 0) out.push(buildMeal({ id: nid(), synthetic: true, date, mealType: 'lunch', foodName: f[1], time: '12:10', note: '示例数据' }));
    if (i % 3 !== 1) out.push(buildMeal({ id: nid(), synthetic: true, date, mealType: 'dinner', foodName: f[2], time: '18:50' }));
    if (i % 5 === 0) out.push(buildMeal({ id: nid(), synthetic: true, date, mealType: 'snack', foodName: '苹果', time: '15:30' }));
    out.push(buildSleep({ id: nid(), synthetic: true, date, bedTime: ['23:10', '23:45', '00:20', '22:50'][i % 4], wakeTime: ['07:00', '07:15', '07:30'][i % 3], feelingTag: ['睡得香', '一般', '易醒'][i % 3] }));
    if (i % 2 === 1) out.push(buildExercise({ id: nid(), synthetic: true, date, exerciseType: ['跑步', '瑜伽', '步行'][i % 3], durationMinutes: [30, 45, 25][i % 3], endTime: ['07:00', '19:30', '20:10'][i % 3], feeling: '示例：微微出汗' }));
    if (i % 3 === 0) out.push(buildBody({ id: nid(), synthetic: true, date, energy: ((i % 5) + 1) as 1, comfort: 4, fatigue: 2, bodyFeeling: '示例：肩颈有点紧' }));
  }
  return out;
}

export async function loadSampleData(): Promise<number> {
  const rows = sampleRecords();
  await db.records.bulkPut(rows);
  return rows.length;
}
