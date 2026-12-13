import { useCallback, useEffect, useState } from 'react';
import type { HealthRecord, RecordKind } from './lib/types';
import { KIND_LABEL } from './lib/types';
import { deleteRecord } from './lib/records';
import { formatDateCn, today } from './lib/time';
import { useTodayRollover } from './lib/useTodayRollover';
import { RecordSheet } from './components/forms';
import { Toast } from './components/ui';
import { ensureMigrated, type MigrationResult } from './lib/migrate';
import { switchDatabase, LEGACY_DB_NAME } from './lib/db';
import { TodayScreen } from './screens/Today';
import { HistoryScreen } from './screens/History';
import { TrendsScreen } from './screens/Trends';
import { MeScreen } from './screens/Me';
import { SyncScreen } from './screens/Sync';

type Tab = 'today' | 'history' | 'trends' | 'me' | 'sync';
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'today', label: '今日', icon: '☀' },
  { id: 'history', label: '历史', icon: '▦' },
  { id: 'trends', label: '趋势', icon: '📊' }, // 原 '◔' 是细线字体字形，深色模式下几乎看不清（v0.4.1 自查修复）
  { id: 'me', label: '我的', icon: '☺' },
];
const TITLE: Record<Tab, string> = { today: '生息', history: '历史记录', trends: '简单趋势', me: '我的', sync: '导出给人生K线图' };
export default function App() {
  const [tab, setTab] = useState<Tab>('today');
  const [date, setDate] = useState(today());
  // 跨午夜自动滚动到今天（v0.5.0 修 O3）：停留在「旧的今天」时才滚，翻看历史日期不打扰
  useTodayRollover(date, setDate);
  const [focusDate, setFocusDate] = useState<string>();
  const [sheet, setSheet] = useState<{ kind: RecordKind; initial?: HealthRecord; date: string } | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const [migration, setMigration] = useState<MigrationResult | null>(null);
  // 首次启动：把旧版（食刻）数据库迁移到新库（生息）。失败则不切换、回退到旧库继续用。
  useEffect(() => {
    let alive = true;
    ensureMigrated().then((r) => {
      if (!alive) return;
      if (r.status === 'failed') {
        switchDatabase(LEGACY_DB_NAME);
      }
      setMigration(r);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  const toast = useCallback((m: string) => {
    setToastText(m);
    window.setTimeout(() => setToastText((t) => (t === m ? null : t)), 2200);
  }, []);

  const onEdit = (r: HealthRecord) => setSheet({ kind: r.kind, initial: r, date: r.date });
  const onDelete = async (r: HealthRecord) => {
    if (window.confirm(`删除这条${KIND_LABEL[r.kind]}记录？`)) {
      await deleteRecord(r.id);
      toast('已删除');
    }
  };
  const closeSheet = useCallback(() => setSheet(null), []);
  const onSaved = (m: string, savedDate?: string) => {
    if (savedDate) {
      setFocusDate(savedDate);
      if (savedDate !== date) {
        setDate(savedDate);
        toast(`已保存到 ${formatDateCn(savedDate)}`);
        return;
      }
    }
    toast(m);
  };

  return (
    <div className="native-shell">
      <main key={tab} className="native-content">
        <div className="mx-auto max-w-lg px-4 py-6 screen-in">
          <header>
            {tab !== 'today' && <h1 className="large-title mb-4">{TITLE[tab]}</h1>}
            {!online && <span className="rounded-full bg-ink/5 px-2 py-0.5 text-xs text-ink/60">离线 · 照常记录</span>}
            {migration?.status === 'failed' && (
              <p className="mx-4 mb-3 rounded-xl bg-red-500/10 px-3 py-2 text-xs leading-relaxed text-red-700 dark:text-red-400" role="alert">
                旧版数据迁移未完成，已暂时使用旧版（食刻）数据继续记录，不会丢数据。请先在「我的」导出一份完整备份，再联系处理。{migration.error ? `（${migration.error}）` : ''}
              </p>
            )}
          </header>
          {tab === 'today' && <TodayScreen date={date} setDate={setDate} onAdd={(k) => setSheet({ kind: k, date })} onEdit={onEdit} onDelete={onDelete} onToast={toast} />}
          {tab === 'history' && <HistoryScreen onEdit={onEdit} onDelete={onDelete} onAdd={(k, d) => setSheet({ kind: k, date: d })} focusDate={focusDate} />}
          {tab === 'trends' && <TrendsScreen />}
          {tab === 'me' && <MeScreen toast={toast} openSync={() => setTab('sync')} />}
          {tab === 'sync' && <SyncScreen toast={toast} onBack={() => setTab('me')} />}
        </div>
      </main>
      <nav className="native-bar" aria-label="主导航">
        {TABS.map(t => {
          const active = tab === t.id || (t.id === 'me' && tab === 'sync');
          return (
            <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-current={active ? 'page' : undefined}>
              <span className="text-[22px] leading-none" aria-hidden>{t.icon}</span>
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>
      {sheet && <RecordSheet kind={sheet.kind} date={sheet.date} initial={sheet.initial} onClose={closeSheet} onSaved={onSaved} />}
      <Toast text={toastText} />
    </div>
  );
}
