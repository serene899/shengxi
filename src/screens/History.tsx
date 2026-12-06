import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { HealthRecord, RecordKind } from '../lib/types';
import { KIND_LABEL, RECORD_KINDS } from '../lib/types';
import { datesWithRecords, groupByDate, queryRecords } from '../lib/history';
import { addDays, formatDateCn, pad, today } from '../lib/time';
import { KindDot, RecordCard } from '../components/RecordCard';
import { DateNav, DayRecords } from './Today';
import { Empty } from '../components/ui';

function KindFilter({ kinds, setKinds }: { kinds: RecordKind[]; setKinds: (k: RecordKind[]) => void }) {
  const all = kinds.length === 0;
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="按类型筛选">
      <button type="button" className={all ? 'chip-on' : 'chip'} onClick={() => setKinds([])}>全部</button>
      {RECORD_KINDS.map((k) => {
        const on = kinds.includes(k);
        return (
          <button type="button" key={k} className={on ? 'chip-on' : 'chip'} aria-pressed={on} onClick={() => setKinds(on ? kinds.filter((x) => x !== k) : [...kinds, k])}>
            {KIND_LABEL[k]}
          </button>
        );
      })}
    </div>
  );
}

function MonthCalendar({ month, setMonth, onPick, selected }: { month: string; setMonth: (m: string) => void; onPick: (d: string) => void; selected: string }) {
  const [y, m] = month.split('-').map(Number);
  const first = `${y}-${pad(m)}-01`;
  const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = `${y}-${pad(m)}-${pad(daysIn)}`;
  const offset = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // 周一开始
  const marks = useLiveQuery(() => datesWithRecords(first, last), [first, last]);
  const t = today();
  const shift = (n: number) => {
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setMonth(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`);
  };
  return (
    <div className="glass-card p-3">
      <div className="mb-2 flex items-center justify-between">
        <button type="button" className="btn-ghost px-3" onClick={() => shift(-1)} aria-label="上个月">‹</button>
        <span className="font-semibold">{y}年{m}月</span>
        <button type="button" className="btn-ghost px-3" onClick={() => shift(1)} aria-label="下个月">›</button>
      </div>
      <div className="grid grid-cols-7 text-center text-xs text-ink/40">{['一', '二', '三', '四', '五', '六', '日'].map((w) => <div key={w}>{w}</div>)}</div>
      <div className="mt-1 grid grid-cols-7 gap-y-1 text-center">
        {Array.from({ length: offset }).map((_, i) => <div key={`e${i}`} />)}
        {Array.from({ length: daysIn }).map((_, i) => {
          const d = `${y}-${pad(m)}-${pad(i + 1)}`;
          const ks = marks?.get(d);
          const sel = d === selected;
          const dots = ks ? RECORD_KINDS.filter((k) => ks.has(k)) : [];
          return (
            <button type="button" key={d} onClick={() => onPick(d)} className={`mx-auto flex h-11 w-11 flex-col items-center justify-center rounded-xl text-sm ${sel ? 'bg-sage-600 text-white' : d === t ? 'bg-sage-100 dark:bg-sage-600/40' : ''}`} aria-label={`${d}${ks ? ' 有记录' : ''}`}>
              {i + 1}
              <span className="mt-0.5 flex h-1.5 max-w-full items-center justify-center gap-0.5 overflow-hidden">
                {dots.map((k) => <KindDot key={k} kind={k} size="sm" />)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function HistoryScreen({ onEdit, onDelete, onAdd, focusDate }: {
  onEdit: (r: HealthRecord) => void;
  onDelete: (r: HealthRecord) => void;
  onAdd: (k: RecordKind, date: string) => void;
  focusDate?: string;
}) {
  const [mode, setMode] = useState<'day' | 'list'>('day');
  const [date, setDate] = useState(today());
  const [month, setMonth] = useState(today().slice(0, 7));
  const [kinds, setKinds] = useState<RecordKind[]>([]);
  const [range, setRange] = useState<7 | 30 | 0>(30);
  const from = range ? addDays(today(), -(range - 1)) : undefined;
  const rows = useLiveQuery(() => (mode === 'list' ? queryRecords({ from, kinds }) : Promise.resolve([] as HealthRecord[])), [mode, from, kinds.join(',')]);

  useEffect(() => {
    if (!focusDate) return;
    setDate(focusDate);
    setMonth(focusDate.slice(0, 7));
  }, [focusDate]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 rounded-2xl bg-ink/5 p-1" role="tablist">
        <button type="button" role="tab" aria-selected={mode === 'day'} className={`rounded-xl min-h-[44px] text-sm ${mode === 'day' ? 'seg-lens font-medium' : ''}`} onClick={() => setMode('day')}>按日期</button>
        <button type="button" role="tab" aria-selected={mode === 'list'} className={`rounded-xl min-h-[44px] text-sm ${mode === 'list' ? 'seg-lens font-medium' : ''}`} onClick={() => setMode('list')}>按类型筛选</button>
      </div>
      {mode === 'day' ? (
        <>
          <MonthCalendar month={month} setMonth={setMonth} selected={date} onPick={setDate} />
          <DateNav date={date} setDate={(d) => { setDate(d); setMonth(d.slice(0, 7)); }} />
          <DayRecords date={date} onEdit={onEdit} onDelete={onDelete} onAdd={(k) => onAdd(k, date)} />
        </>
      ) : (
        <>
          <KindFilter kinds={kinds} setKinds={setKinds} />
          <div className="flex flex-wrap gap-2">
            {([7, 30, 0] as const).map((r) => <button type="button" key={r} className={range === r ? 'chip-on' : 'chip'} onClick={() => setRange(r)}>{r ? `近 ${r} 天` : '全部'}</button>)}
          </div>
          {rows && rows.length === 0 && <Empty>这段时间没有符合条件的记录</Empty>}
          {rows && groupByDate(rows).map((g) => (
            <section key={g.date} className="card px-4 py-2">
              <h3 className="pt-1 text-sm font-semibold text-ink/60">{formatDateCn(g.date)} <span className="font-normal text-ink/35">{g.date}</span></h3>
              <div className="divide-y divide-ink/5">
                {g.records.map((r) => <RecordCard key={r.id} r={r} showKind onEdit={() => onEdit(r)} onDelete={() => onDelete(r)} />)}
              </div>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
