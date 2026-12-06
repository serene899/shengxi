import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
const NAV_PAD = 6; // 底栏 p-1.5
const NAV_GAP = 4; // 底栏 gap-1
const DRAG_THRESHOLD = 6; // px：超过才算拖动（小于此值走普通点按 click；对齐阅迹）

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
  // 今日页大标题折叠进度（0=展开 1=收起）：只驱动紧凑标题的 opacity/transform，
  // 顶栏底色用近不透明玻璃（.glass-bar），避免钱在哪 v0.9.x 出现过的透出与闪烁。
  const [collapse, setCollapse] = useState(0);
  const rafRef = useRef(0);
  useEffect(() => {
    const onScroll = () => {
      if (rafRef.current) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = 0;
        const p = Math.min(1, Math.max(0, window.scrollY / 56));
        setCollapse((prev) => (Math.abs(prev - p) > 0.02 ? p : prev));
      });
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); if (rafRef.current) window.cancelAnimationFrame(rafRef.current); };
  }, []);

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
  // ---- 底栏 3D 液态玻璃滑动选择（v0.4.4）：机制沿用钱在哪（指针拖动跟随、松手就近吸附、拖后吞 click），
  // 指示块在此之上叠液体变形：横向位移越大拉伸越明显、速度越快倾斜越明显，松手由弹簧曲线回弹归位 ----
  const barRef = useRef<HTMLDivElement>(null);
  const [segW, setSegW] = useState(0);
  const [drag, setDragState] = useState<{ x: number; stretch: number; skew: number } | null>(null);
  const dragRef = useRef<{ x: number; stretch: number; skew: number } | null>(null);
  const [pressed, setPressed] = useState(false);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const suppressClickAt = useRef(0);

  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const measure = () => setSegW(Math.max(0, (el.clientWidth - NAV_PAD * 2 - NAV_GAP * (TABS.length - 1)) / TABS.length));
    measure();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    // 无 ResizeObserver 的环境（如测试 jsdom / 极老浏览器）：退回窗口尺寸变化时重测
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const step = segW + NAV_GAP;
  // sync 页没有自己的标签，高亮归「我的」
  const activeIdx = tab === 'sync' ? TABS.findIndex((t) => t.id === 'me') : TABS.findIndex((t) => t.id === tab);
  const dragging = drag !== null;
  const pillX = drag ? drag.x : activeIdx * step;
  const pillStretch = drag ? drag.stretch : 1;
  const pillSkew = drag ? drag.skew : 0;

  function setDrag(v: { x: number; stretch: number; skew: number } | null) {
    dragRef.current = v;
    setDragState(v);
  }

  function onNavPointerDown(e: React.PointerEvent) {
    if (!segW || e.button > 0) return;
    setPressed(true);
    const idx = tabRef.current === 'sync' ? TABS.findIndex((t) => t.id === 'me') : TABS.findIndex((t) => t.id === tabRef.current);
    const d = { startX: e.clientX, baseX: idx * step, moved: false, lastX: e.clientX, lastT: performance.now(), skew: 0 };
    const maxX = (TABS.length - 1) * step;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - d.startX;
      if (Math.abs(dx) > DRAG_THRESHOLD) d.moved = true;
      const now = performance.now();
      const vel = (ev.clientX - d.lastX) / Math.max(1, now - d.lastT); // px/ms
      d.lastX = ev.clientX;
      d.lastT = now;
      // 倾斜跟随速度（平滑后限幅 ±7°）；拉伸跟随已拖距离（每拖过一段宽 +13%，上限 +20%）
      d.skew = d.skew * 0.55 + Math.min(7, Math.max(-7, vel * 5)) * 0.45;
      const stretch = 1 + Math.min(1.5, Math.abs(dx) / step) * 0.13;
      setDrag({ x: Math.min(Math.max(d.baseX + dx, 0), maxX), stretch, skew: d.skew });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setPressed(false);
      const cur = dragRef.current;
      setDrag(null);
      if (d.moved && cur && step > 0) {
        // 拖动过：吞掉紧随其后的 click，就近吸附切换
        suppressClickAt.current = Date.now();
        const target = Math.min(TABS.length - 1, Math.max(0, Math.round(cur.x / step)));
        if (TABS[target].id !== tabRef.current) setTab(TABS[target].id);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  function onTabClick(id: Tab) {
    if (Date.now() - suppressClickAt.current < 350) return; // 刚拖动过，这次 click 是拖动的尾巴
    setTab(id);
  }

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
    <div className="mx-auto flex min-h-full max-w-lg flex-col pl-safe pr-safe">
      <header className="glass-bar sticky top-0 z-20 pt-safe">
        <div className="flex min-h-[48px] items-center justify-between px-5 py-2">
          {tab === 'today' ? (
            <span aria-hidden className="text-[17px] font-semibold" style={{ opacity: collapse, transform: `translateY(${(1 - collapse) * 5}px)` }}>生息</span>
          ) : (
            <h1 className="text-[17px] font-semibold">{TITLE[tab]}</h1>
          )}
          {!online && <span className="rounded-full bg-ink/5 px-2 py-0.5 text-xs text-ink/60">离线 · 照常记录</span>}
        </div>
        {migration?.status === 'failed' && (
          <p className="mx-4 mb-3 rounded-xl bg-red-500/10 px-3 py-2 text-xs leading-relaxed text-red-700 dark:text-red-400" role="alert">
            旧版数据迁移未完成，已暂时使用旧版（食刻）数据继续记录，不会丢数据。请先在「我的」导出一份完整备份，再联系处理。{migration.error ? `（${migration.error}）` : ''}
          </p>
        )}
      </header>
      <main key={tab} className="screen-in flex-1 px-4 pb-36">
        {tab === 'today' && <TodayScreen date={date} setDate={setDate} onAdd={(k) => setSheet({ kind: k, date })} onEdit={onEdit} onDelete={onDelete} onToast={toast} />}
        {tab === 'history' && <HistoryScreen onEdit={onEdit} onDelete={onDelete} onAdd={(k, d) => setSheet({ kind: k, date: d })} focusDate={focusDate} />}
        {tab === 'trends' && <TrendsScreen />}
        {tab === 'me' && <MeScreen toast={toast} openSync={() => setTab('sync')} />}
        {tab === 'sync' && <SyncScreen toast={toast} onBack={() => setTab('me')} />}
      </main>
      <nav
        className="fixed inset-x-0 z-40"
        style={{ bottom: 'calc(env(safe-area-inset-bottom) + 12px)' }}
        aria-label="主导航"
      >
        <div className="mx-auto max-w-lg px-4">
          <div
            ref={barRef}
            className="glass-pill glass-nav relative flex gap-1 rounded-[999px] p-1.5"
            style={{ touchAction: 'none' }}
            onPointerDown={onNavPointerDown}
          >
            {/* 3D 液态玻璃指示块：跟随手指（含拉伸/倾斜的液体变形），松手弹簧回弹吸附 */}
            <div
              aria-hidden
              data-testid="nav-pill"
              className="nav-pill-3d pointer-events-none absolute bottom-1.5 left-1.5 top-1.5 rounded-[999px]"
              style={{
                width: segW ? segW : undefined,
                opacity: segW ? 1 : 0,
                transform: `translateX(${pillX}px) scaleX(${dragging ? pillStretch : pressed ? 1.05 : 1}) scaleY(${dragging ? 1 - (pillStretch - 1) * 0.35 : pressed ? 1.03 : 1}) skewX(${pillSkew}deg)`,
                filter: dragging || pressed ? 'brightness(1.08)' : undefined,
                transition: dragging
                  ? 'none'
                  : pressed
                    ? 'transform 0.18s ease-out, filter 0.18s ease-out'
                    : 'transform 0.38s cubic-bezier(0.32, 0.72, 0.24, 1), filter 0.65s ease-out',
              }}
            >
              <span className="nav-pill-gloss" />
              <span className="nav-pill-caustic" />
            </div>
            {TABS.map((t) => {
            const active = tab === t.id || (t.id === 'me' && tab === 'sync');
            return (
              <button key={t.id} type="button" className={`relative z-10 flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-[999px] text-[11.5px] transition-colors ${active ? 'font-semibold text-sage-700' : 'text-ink/62'}`} onClick={() => onTabClick(t.id)} aria-current={active ? 'page' : undefined}>
                <span className="text-[19px] leading-none" aria-hidden>{t.icon}</span>
                <span>{t.label}</span>
              </button>
            );
          })}
          </div>
        </div>
      </nav>
      {sheet && <RecordSheet kind={sheet.kind} date={sheet.date} initial={sheet.initial} onClose={closeSheet} onSaved={onSaved} />}
      <Toast text={toastText} />
    </div>
  );
}
