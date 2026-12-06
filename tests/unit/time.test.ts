import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, rolloverDate } from '../../src/lib/time';

describe('daysBetween（v0.4.4 回归：跨月曾因月份口径错误算错）', () => {
  it('同月内', () => {
    expect(daysBetween('2026-03-01', '2026-03-10')).toBe(9);
    expect(daysBetween('2026-03-10', '2026-03-01')).toBe(-9);
    expect(daysBetween('2026-03-05', '2026-03-05')).toBe(0);
  });
  it('跨月：按真实日历天数', () => {
    expect(daysBetween('2026-01-15', '2026-02-15')).toBe(31);
    expect(daysBetween('2026-01-31', '2026-02-01')).toBe(1);
    expect(daysBetween('2026-02-28', '2026-03-01')).toBe(1); // 2026 非闰年
    expect(daysBetween('2024-02-28', '2024-03-01')).toBe(2); // 2024 闰年
    expect(daysBetween('2026-04-30', '2026-05-01')).toBe(1);
  });
  it('跨年', () => {
    expect(daysBetween('2025-12-31', '2026-01-01')).toBe(1);
    expect(daysBetween('2025-01-01', '2026-01-01')).toBe(365);
  });
  it('与 addDays 互逆', () => {
    for (const [from, n] of [['2026-01-30', 3], ['2026-02-27', 5], ['2026-12-30', 4]] as const) {
      expect(daysBetween(from, addDays(from, n))).toBe(n);
    }
  });
});

describe('rolloverDate（v0.5.0 跨午夜滚动判定）', () => {
  it('没跨天：查看日期不变', () => {
    expect(rolloverDate('2026-03-01', '2026-03-01', '2026-03-01')).toBe('2026-03-01');
    expect(rolloverDate('2026-02-20', '2026-03-01', '2026-03-01')).toBe('2026-02-20');
  });
  it('跨天且正停留在旧的今天：滚到新的一天', () => {
    expect(rolloverDate('2026-03-01', '2026-03-01', '2026-03-02')).toBe('2026-03-02');
  });
  it('跨天但在翻看历史 / 未来日期：不打扰', () => {
    expect(rolloverDate('2026-02-27', '2026-03-01', '2026-03-02')).toBe('2026-02-27');
    expect(rolloverDate('2026-03-05', '2026-03-01', '2026-03-02')).toBe('2026-03-05');
  });
});
