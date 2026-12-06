import { describe, expect, it } from 'vitest';
import { db } from '../../src/lib/db';
import { loadSampleData, sampleRecords } from '../../src/lib/sample';

describe('示例数据（v0.4.4 回归：重复载入不得叠加出两份）', () => {
  it('sampleRecords 两次生成的 ID 集合完全一致（确定性 ID）', () => {
    const a = sampleRecords('2026-11-15', 10).map((r) => r.id).sort();
    const b = sampleRecords('2026-11-15', 10).map((r) => r.id).sort();
    expect(b).toEqual(a);
    expect(new Set(a).size).toBe(a.length); // 自身不重复
  });

  it('loadSampleData 连续点两次，记录数不增加', async () => {
    const n1 = await loadSampleData();
    const c1 = await db.records.count();
    const n2 = await loadSampleData();
    const c2 = await db.records.count();
    expect(n1).toBeGreaterThan(0);
    expect(n2).toBe(n1);
    expect(c2).toBe(c1);
  });
});
