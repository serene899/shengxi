/** 日期 / 时间工具。全部按设备本地墙钟时间计算。 */

export function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function toLocalDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function toLocalTime(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function today(): string {
  return toLocalDate(new Date());
}

export function nowTime(): string {
  return toLocalTime(new Date());
}

/**
 * 跨午夜日期滚动判定（v0.5.0 修 O3）：App 常驻跨过 0 点后，
 * 只有当用户正停留在「旧的今天」时才把查看日期滚到新的一天；
 * 用户主动翻看的历史 / 未来日期不动，不把人从浏览中拽走。
 * prevToday = 上次检查时认为的今天；nowToday = 此刻的今天。
 */
export function rolloverDate(viewedDate: string, prevToday: string, nowToday: string): string {
  if (nowToday === prevToday) return viewedDate;
  return viewedDate === prevToday ? nowToday : viewedDate;
}

export function nowUtc(): string {
  return new Date().toISOString();
}

export function deviceTz(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isDate(s: unknown): s is string {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isTime(s: unknown): s is string {
  return typeof s === 'string' && TIME_RE.test(s);
}

export function isLocalDateTime(s: unknown): s is string {
  if (typeof s !== 'string') return false;
  const [d, t] = s.split('T');
  return isDate(d) && isTime(t);
}

/** 纯日期加减（不受时区与夏令时影响） */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function daysBetween(from: string, to: string): number {
  // 注意 Date.UTC 的月份是 0 起：必须先把「YYYY-MM-DD」的月减 1。
  // v0.4.4 修复：旧实现把 1 起的月份直接传入，跨月时因两月天数不同而算错（同月内恰好抵消）。
  const ms = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((ms(to) - ms(from)) / 86400000);
}

export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** 墙钟分钟数（把本地日期时间当作 UTC 计算，避免夏令时产生 ±60 分钟误差） */
function wallMinutes(ldt: string): number {
  const [d, t] = ldt.split('T');
  const [y, mo, da] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  return Date.UTC(y, mo - 1, da, h, mi) / 60000;
}

export interface SleepTimes {
  bedAt: string;
  wakeAt: string;
  durationMinutes: number;
}

/**
 * 由「起床日期 + 入睡时刻 + 起床时刻」推算完整的入睡 / 起床日期时间和睡眠时长。
 * 入睡时刻晚于或等于起床时刻 → 视为前一天入睡（跨过午夜）。
 * 相等时视为无法判断，返回 null（不猜测 0 或 24 小时）。
 */
export function computeSleep(wakeDate: string, bedTime: string, wakeTime: string): SleepTimes | null {
  if (!isDate(wakeDate) || !isTime(bedTime) || !isTime(wakeTime)) return null;
  if (bedTime === wakeTime) return null;
  const crossesMidnight = bedTime > wakeTime;
  const bedDate = crossesMidnight ? addDays(wakeDate, -1) : wakeDate;
  const bedAt = `${bedDate}T${bedTime}`;
  const wakeAt = `${wakeDate}T${wakeTime}`;
  return { bedAt, wakeAt, durationMinutes: wallMinutes(wakeAt) - wallMinutes(bedAt) };
}

/** 由完整的入睡、起床日期时间计算时长；起床不晚于入睡时返回 null。 */
export function durationBetween(bedAt: string, wakeAt: string): number | null {
  if (!isLocalDateTime(bedAt) || !isLocalDateTime(wakeAt)) return null;
  const m = wallMinutes(wakeAt) - wallMinutes(bedAt);
  return m > 0 ? m : null;
}

export function formatMinutes(m: number | undefined | null): string {
  if (m === undefined || m === null || !Number.isFinite(m)) return '';
  const h = Math.floor(m / 60);
  const r = Math.round(m % 60);
  if (h === 0) return `${r} 分钟`;
  if (r === 0) return `${h} 小时`;
  return `${h} 小时 ${r} 分`;
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
export function formatDateCn(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${m}月${d}日 周${WEEK[w]}`;
}

export function uuid(): string {
  const c = globalThis.crypto as Crypto & { randomUUID?: () => string };
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  // 兜底（iOS 15.4 以前没有 randomUUID）
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 某 UTC 时刻在指定 IANA 时区的偏移（分钟，东八区 = +480） */
export function tzOffsetMinutes(utcMs: number, tz: string): number {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(utcMs))) if (x.type !== 'literal') p[x.type] = Number(x.value);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

/** 把某时区的本地墙钟时间（YYYY-MM-DDTHH:mm）换算成 UTC（YYYY-MM-DDTHH:mm:ssZ） */
export function localToUtc(ldt: string, tz: string): string {
  const [d, t] = ldt.split('T');
  const [y, mo, da] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, da, h, mi);
  let off = tzOffsetMinutes(guess, tz);
  let ms = guess - off * 60000;
  const off2 = tzOffsetMinutes(ms, tz);
  if (off2 !== off) { off = off2; ms = guess - off * 60000; }
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function isIanaTz(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
