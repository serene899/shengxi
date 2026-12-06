import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { RecordKind } from '../lib/types';
import { KIND_LABEL, RECORD_KINDS } from '../lib/types';
import { buildExchangeFile, exchangeFileName, logExport, selectRecords, syncedRecordIds, type BuildResult } from '../lib/lifeos';
import { addDays, formatDateCn, isDate, today } from '../lib/time';
import { saveTextFile } from '../lib/share';
import { RecordCard } from '../components/RecordCard';
import { Empty } from '../components/ui';

/**
 * 人生K线图导出页：只在本机生成文件，由用户自己保存 / 分享给人生K线图。
 * 本页不发起任何网络请求（见 tests/unit/no-network.test.ts）。
 */
export function SyncScreen({ toast, onBack }: { toast: (m: string) => void; onBack: () => void }) {
  const [from, setFrom] = useState(addDays(today(), -6));
  const [to, setTo] = useState(today());
  const [kinds, setKinds] = useState<RecordKind[]>(['sleep', 'exercise', 'meal', 'body']);
  const [includeText, setIncludeText] = useState(false);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<BuildResult>();
  const rows = useLiveQuery(() => (from <= to ? selectRecords({ from, to, kinds }) : Promise.resolve([])), [from, to, kinds.join(',')]);
  const synced = useLiveQuery(() => syncedRecordIds(), [result]);
  useEffect(() => setResult(undefined), [from, to, kinds, includeText, excluded]);
  const selected = useMemo(() => (rows ?? []).filter((r) => !excluded.has(r.id)), [rows, excluded]);

  const toggle = (id: string) => {
    const s = new Set(excluded);
    if (s.has(id)) s.delete(id); else s.add(id);
    setExcluded(s);
  };

  const generate = async () => {
    try {
      setResult(await buildExchangeFile({ from, to, kinds, recordIds: selected.map((r) => r.id), includeText }));
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const save = async () => {
    if (!result) return;
    const r = await saveTextFile(exchangeFileName(result.file, today()), JSON.stringify(result.file, null, 1));
    if (r !== 'cancelled') { await logExport(result, { from, to, kinds }); toast('导出文件已生成'); }
  };

  const f = result?.file;
  const facts = f?.records.filter((r) => r.op === 'write' && r.layer === 'fact').length ?? 0;
  const feelings = f?.records.filter((r) => r.op === 'write' && r.layer === 'feeling').length ?? 0;

  return (
    <div className="space-y-4">
      <button className="btn-ghost min-h-[36px] px-3 text-sm" onClick={onBack}>‹ 返回</button>
      <section className="card p-4">
        <h3 className="font-semibold">导出给人生K线图 · 健康维度</h3>
        <p className="mt-1 text-xs leading-relaxed text-ink/55">
          在本机生成一个交换文件，由你自己保存（分享 → 存储到“文件”），再到人生K线图里导入。生息<b>不会联网发送</b>任何数据。
          文件只包含你勾选的记录：睡眠时长、运动时长、饮食记录、心理状态自评，全部标记为敏感信息；<b>不含照片</b>，<b>不会转换成K线评分</b>，也不会改变你自己打的健康分。
        </p>
        <p className="mt-1 text-[11px] text-ink/40">格式：LIFEOS 数据交换协议 草案 v0.1.2（尚未经 camellia 批准，正式版可能调整）</p>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <label><span className="label">开始日期</span><input type="date" className="field" value={from} onChange={(e) => isDate(e.target.value) && setFrom(e.target.value)} aria-label="开始日期" /></label>
          <label><span className="label">结束日期</span><input type="date" className="field" value={to} onChange={(e) => isDate(e.target.value) && setTo(e.target.value)} aria-label="结束日期" /></label>
        </div>
        {from > to && <p className="mt-2 text-sm text-red-700 dark:text-red-400">开始日期不能晚于结束日期</p>}
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="导出类型">
          {RECORD_KINDS.map((k) => {
            const on = kinds.includes(k);
            return <button key={k} className={on ? 'chip-on' : 'chip'} aria-pressed={on} onClick={() => setKinds(on ? kinds.filter((x) => x !== k) : [...kinds, k])}>{KIND_LABEL[k]}</button>;
          })}
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={includeText} onChange={(e) => setIncludeText(e.target.checked)} />
          同时导出饮食备注和身体感受文字
        </label>
      </section>

      <section className="card px-4 py-2">
        <div className="flex items-center justify-between pt-1">
          <h3 className="font-semibold">选择记录（{selected.length}/{rows?.length ?? 0}）</h3>
          <div className="flex gap-1">
            <button className="btn-ghost min-h-[32px] px-2 text-xs" onClick={() => setExcluded(new Set())}>全选</button>
            <button className="btn-ghost min-h-[32px] px-2 text-xs" onClick={() => setExcluded(new Set((rows ?? []).map((r) => r.id)))}>全不选</button>
          </div>
        </div>
        {rows && rows.length === 0 && <Empty>这段时间没有符合条件的记录</Empty>}
        <div className="divide-y divide-ink/5">
          {rows?.map((r) => (
            <label key={r.id} className="flex items-start gap-3">
              <input type="checkbox" className="mt-4 h-5 w-5 shrink-0" checked={!excluded.has(r.id)} onChange={() => toggle(r.id)} aria-label={`导出 ${r.date} ${KIND_LABEL[r.kind]}`} />
              <div className="min-w-0 flex-1">
                <div className="pt-2 text-xs text-ink/40">{formatDateCn(r.date)}{synced?.has(r.id) && <span className="ml-2 rounded bg-sage-100 px-1 text-sage-700 dark:bg-sage-600/30 dark:text-sage-100">已导出过</span>}</div>
                <RecordCard r={r} showKind />
              </div>
            </label>
          ))}
        </div>
      </section>

      <button className="btn-primary w-full" disabled={!selected.length || !kinds.length} onClick={generate}>生成导出文件（{selected.length} 条记录）</button>

      {f && result && (
        <section className="card p-4" data-testid="lifeos-preview">
          <h3 className="font-semibold">预览</h3>
          <ul className="mt-1 space-y-0.5 text-sm text-ink/70">
            <li>事实 {facts} 条 · 感受 {feelings} 条 · 撤回 {f.manifest.counts.voids} 条</li>
            <li>来源：{f.manifest.sourceApp} · 全部为敏感信息 · 传输方式：文件</li>
            <li>{f.manifest.synthetic ? '全部是虚构示例数据' : '包含你的真实记录，请妥善保管文件'}</li>
          </ul>
          {result.skipped.length > 0 && (
            <details className="mt-2 text-xs text-ink/55">
              <summary>{result.skipped.length} 项未导出（点开看原因）</summary>
              <ul className="mt-1 list-disc pl-4">{result.skipped.map((s, i) => <li key={i}>{KIND_LABEL[s.kind]}：{s.reason}</li>)}</ul>
            </details>
          )}
          <button className="btn-primary mt-3 w-full" onClick={save} disabled={!f.records.length}>保存 / 分享文件</button>
        </section>
      )}
    </div>
  );
}
