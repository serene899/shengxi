import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useTodayRollover } from '../../src/lib/useTodayRollover';

describe('useTodayRollover（v0.5.0 修 O3：跨午夜日期滚动）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('定时检查发现跨天且停留在旧的今天：滚到新的一天', () => {
    vi.setSystemTime(new Date('2026-03-01T23:59:00'));
    const setDate = vi.fn();
    renderHook(() => useTodayRollover('2026-03-01', setDate));
    vi.setSystemTime(new Date('2026-03-02T00:00:30'));
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(setDate).toHaveBeenCalledTimes(1);
    expect(setDate).toHaveBeenCalledWith('2026-03-02');
  });

  it('回到前台（visibilitychange）时立即检查并滚动', () => {
    vi.setSystemTime(new Date('2026-03-01T23:59:00'));
    const setDate = vi.fn();
    renderHook(() => useTodayRollover('2026-03-01', setDate));
    vi.setSystemTime(new Date('2026-03-02T00:01:00'));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(setDate).toHaveBeenCalledWith('2026-03-02');
  });

  it('跨天但用户在翻看历史日期：不滚动', () => {
    vi.setSystemTime(new Date('2026-03-01T23:59:00'));
    const setDate = vi.fn();
    renderHook(() => useTodayRollover('2026-02-27', setDate));
    vi.setSystemTime(new Date('2026-03-02T00:00:30'));
    act(() => { vi.advanceTimersByTime(120_000); });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(setDate).not.toHaveBeenCalled();
  });

  it('没有跨天时不调用 setDate（不引发无谓重渲染）', () => {
    vi.setSystemTime(new Date('2026-03-01T12:00:00'));
    const setDate = vi.fn();
    renderHook(() => useTodayRollover('2026-03-01', setDate));
    act(() => { vi.advanceTimersByTime(5 * 60_000); });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(setDate).not.toHaveBeenCalled();
  });
});
