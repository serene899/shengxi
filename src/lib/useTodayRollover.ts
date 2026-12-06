import { useEffect, useRef } from 'react';
import { rolloverDate, today } from './time';

/**
 * 跨午夜今日滚动（v0.5.0 修 O3）：App 打开状态下跨过 0 点时，
 * 若用户正停留在「旧的今天」，把查看日期自动滚到新的一天。
 * 触发时机：回到前台（visibilitychange）+ 每分钟轻量比对一次。
 * 比对只读当前日期字符串，不触发任何状态更新，除非真的跨了天且需要滚动，
 * 因此不会带来频繁重渲染。
 */
export function useTodayRollover(viewedDate: string, setDate: (d: string) => void): void {
  const viewedRef = useRef(viewedDate);
  viewedRef.current = viewedDate;
  const lastTodayRef = useRef(today());

  useEffect(() => {
    const check = () => {
      const now = today();
      const prev = lastTodayRef.current;
      if (now === prev) return;
      lastTodayRef.current = now;
      const next = rolloverDate(viewedRef.current, prev, now);
      if (next !== viewedRef.current) setDate(next);
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVis);
    const id = window.setInterval(check, 60_000);
    check();
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(id);
    };
  }, [setDate]);
}
