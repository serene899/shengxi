// LIFEOS 交换协议 草案 v0.1.2 的参考校验工具（不是应用代码）
import { createHash } from 'node:crypto';
export function jcs(v) { // RFC 8785：键按 UTF-16 排序；数字用 ECMAScript 序列化
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(jcs).join(',') + ']';
  return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + jcs(v[k])).join(',') + '}';
}
export const sha = o => createHash('sha256').update(jcs(o), 'utf8').digest('hex');
const HASH_EXCLUDE = ['contentHash', 'sourceRevision', 'sourceUpdatedAt', 'sourceDeviceId', 'ext'];
export function contentHash(r) { const c = {}; for (const k of Object.keys(r)) if (!HASH_EXCLUDE.includes(k)) c[k] = r[k]; return sha(c); }
export function finalize(doc) {
  for (const r of doc.records) r.contentHash = contentHash(r);
  doc.manifest.counts = { records: doc.records.length, writes: doc.records.filter(r => r.op === 'write').length, voids: doc.records.filter(r => r.op === 'void').length };
  doc.manifest.checksum.value = sha(doc.records);
  return doc;
}
const TZ = new Set(Intl.supportedValuesOf('timeZone')); TZ.add('UTC');
const CUR = new Set(Intl.supportedValuesOf('currency'));
const PHOTO = /photo|image|img|picture|base64|blob/i;
function localHM(iso, tz) { const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }); return f.format(new Date(iso)); }
export const V1 = new Set(['sleepMinutes', 'studyMinutes', 'workMinutes', 'spendAmount']);
// 语义层：Schema 表达不了的跨字段规则。返回错误码列表。
export function semantic(doc) {
  const e = [];
  if (doc.container !== 'plain') return e;
  const m = doc.manifest, R = doc.records;
  if (m.checksum.value !== sha(R)) e.push('X1 checksum 不符');
  const c = { records: R.length, writes: R.filter(r => r.op === 'write').length, voids: R.filter(r => r.op === 'void').length };
  if (jcs(c) !== jcs(m.counts)) e.push('X2 counts 不符');
  if (!TZ.has(m.timezone)) e.push('X3 manifest.timezone 不是 IANA 时区');
  const seen = new Set();
  for (const r of R) {
    const id = r.sourceRecordId;
    if (r.sourceApp !== m.sourceApp) e.push(`X4 ${id} sourceApp 与 manifest 不一致`);
    if (r.contentHash !== contentHash(r)) e.push(`X5 ${id} contentHash 不符`);
    if (!TZ.has(r.tz)) e.push(`X3 ${id} tz 不是 IANA 时区`);
    if (seen.has(id)) e.push(`X6 ${id} 同一文件内重复 sourceRecordId`); seen.add(id);
    if (!m.consent.layers.includes(r.layer)) e.push(`X7 ${id} layer=${r.layer} 不在用户授权范围内`);
    if (r.timePrecision === 'date' && TZ.has(r.tz) && localHM(r.occurredAt, r.tz) !== '12:00:00') e.push(`X14 ${id} timePrecision=date 时 occurredAt 必须是当地 12:00:00（实际 ${localHM(r.occurredAt, r.tz)}）`);
    if (r.op === 'write' && r.layer === 'fact' && r.data && r.data.isFinal === false && !r.data.periodStart) e.push(`X15 ${id} isFinal=false 只用于时段汇总，必须带 periodStart`);
    const d = r.data;
    if (d?.currency && !CUR.has(d.currency)) e.push(`X8 ${id} 货币 ${d.currency} 不是 ISO 4217`);
    const attrs = d?.attributes ?? {};
    for (const k of Object.keys(attrs)) if (PHOTO.test(k)) e.push(`X9 ${id} 交换文件不得包含照片（${k}）`);
    if (d?.periodStart && d.periodStart >= r.occurredAt) e.push(`X10 ${id} periodStart 必须早于 occurredAt`);
    if (d?.unit === 'currency') { const dp = d.assetCode ? 8 : 2, f = 10 ** dp;
      if (Math.round(d.value * f) / f !== d.value) e.push(`X12 ${id} 金额最多 ${dp} 位小数（${d.assetCode ? '资产代码' : '法定货币'}）`); }
    if (d?.direction !== undefined && ((d.value === 0) !== (d.direction === 'none'))) e.push(`X13 ${id} value=0 时 direction 必须为 none，value>0 时不能为 none`);
    if (d?.startDate && d?.endDate && d.endDate < d.startDate) e.push(`X11 ${id} endDate 早于 startDate`);
  }
  return e;
}
