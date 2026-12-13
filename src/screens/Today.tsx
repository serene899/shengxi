import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import type { BodyRecord, HealthDay, HealthRecord, Level, MealRecord, MealType, RecordKind } from '../lib/types';
import { KIND_LABEL, LEVEL_TEXT, MEAL_LABEL, MEAL_TYPES } from '../lib/types';
import { db } from '../lib/db';
import { queryRecords, recordsOfDay } from '../lib/history';
import { deleteRecord, saveBody } from '../lib/records';
import { healthDaysInRange, latestWeight, saveManualWeight } from '../lib/health';
import { addDays, formatDateCn, formatMinutes, isDate, today } from '../lib/time';
import { KindTile, RecordCard } from '../components/RecordCard';
import { Empty, Field, Sheet } from '../components/ui';

export function DateNav({ date, setDate }: { date: string; setDate: (d: string) => void }) {
  const isToday = date === today();
  return (
    <div className="flex items-center justify-between gap-1">
      <button type="button" className="btn-ghost shrink-0 px-3" onClick={() => setDate(addDays(date, -1))} aria-label="前一天">‹</button>
      <div className="relative flex min-w-0 min-h-11 flex-1 items-center justify-center text-center">
        <span className="text-base font-semibold">{formatDateCn(date)}</span>
        {isToday && <span className="ml-1 text-sm font-normal text-sage-600">今天</span>}
        <input type="date" aria-label="选择日期" className="absolute inset-0 cursor-pointer opacity-0" value={date} onChange={(e) => isDate(e.target.value) && setDate(e.target.value)} />
      </div>
      {!isToday && (
        <button type="button" className="shrink-0 px-2 text-sm font-medium text-sage-700 min-h-[44px]" onClick={() => setDate(today())}>
          今天
        </button>
      )}
      <button type="button" className="btn-ghost shrink-0 px-3" onClick={() => setDate(addDays(date, 1))} aria-label="后一天">›</button>
    </div>
  );
}

/* ---------- 今日概览 ----------
 * 指标卡数值：睡眠 / 运动 / 饮食由手动 records 计算；
 * v0.4.0 起传入 health 上下文（当天 healthDays + 最近体重）后追加「步数」「体重」卡，
 * 并让睡眠 / 运动在手动缺失时用导入值补位（手动永远优先，导入值标注「自动」）。
 * 不传 health 时保持三卡行为（既有单测口径）。 */
export interface MetricTileData {
  key: string;
  kind?: RecordKind;
  /** 没有对应记录类别的卡（步数 / 体重）用自带图标与底色 */
  hex?: string;
  icon?: string;
  label: string;
  value: string;
  unit?: string;
  /** 标签下方的小字（如「自动」「11月10日」） */
  sub?: string;
}

export interface DayHealthContext {
  /** 正在查看的日期 */
  date: string;
  /** 当天的 healthDays 行（没有则 null） */
  day?: HealthDay | null;
  /** 该日（含）之前最近一次体重 */
  latestWeight?: { kg: number; date: string } | null;
}

const fmtSteps = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const fmtKg = (kg: number) => String(Math.round(kg * 10) / 10);
const fmtMonthDay = (date: string) => `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;

export function dayMetrics(rows: HealthRecord[], health?: DayHealthContext): MetricTileData[] {
  const sum = (kind: RecordKind) => rows
    .filter((r) => r.kind === kind)
    .reduce((a, r) => a + ((r as { durationMinutes?: number }).durationMinutes ?? 0), 0);
  const sleepMin = sum('sleep');
  const exMin = sum('exercise');
  const mealCount = rows.filter((r) => r.kind === 'meal').length;
  const sleepTile: MetricTileData = { key: 'sleep', kind: 'sleep', label: '睡眠', value: sleepMin > 0 ? formatMinutes(sleepMin) : '—' };
  // 手记睡眠若填了入睡 / 起床时间，小字补上时间段，卡片信息更完整（v0.5.0）
  if (sleepMin > 0) {
    const withTimes = rows.filter((r) => r.kind === 'sleep' && r.bedAt && r.wakeAt);
    const s = withTimes[withTimes.length - 1];
    if (s && s.kind === 'sleep' && s.bedAt && s.wakeAt) {
      sleepTile.sub = `${s.bedAt.slice(11)} 入睡 · ${s.wakeAt.slice(11)} 起床`;
    }
  }
  const exTile: MetricTileData = { key: 'exercise', kind: 'exercise', label: '运动', value: exMin > 0 ? String(exMin) : '—', unit: exMin > 0 ? '分钟' : undefined };
  const tiles: MetricTileData[] = [
    sleepTile,
    exTile,
    { key: 'meal', kind: 'meal', label: '饮食', value: mealCount > 0 ? String(mealCount) : '—', unit: mealCount > 0 ? '条' : undefined },
  ];
  if (!health) return tiles;
  const d = health.day ?? undefined;
  // 睡眠：当天没有手动睡眠记录而导入有值时用导入值，标注「自动」
  if (sleepMin === 0 && d?.sleepMinutes) {
    sleepTile.value = formatMinutes(d.sleepMinutes);
    sleepTile.sub = '自动';
  }
  // 运动：手动分钟 + 导入 workouts 分钟合计；两者都有时小字注明构成
  const importedMin = d?.workouts?.reduce((a, w) => a + w.minutes, 0) ?? 0;
  if (importedMin > 0) {
    exTile.value = String(exMin + importedMin);
    exTile.unit = '分钟';
    exTile.sub = exMin > 0 ? `手动 ${exMin} + 自动 ${importedMin}` : '自动';
  }
  tiles.push({ key: 'steps', label: '步数', value: d?.steps !== undefined ? fmtSteps(d.steps) : '—', hex: '#ff9500', icon: '👣' });
  const w = health.latestWeight;
  tiles.push({
    key: 'weight', label: '体重',
    value: w ? fmtKg(w.kg) : '—',
    unit: w ? 'kg' : undefined,
    sub: w ? (w.date !== health.date ? fmtMonthDay(w.date) : undefined) : '点按记录',
    hex: '#64d2ff', icon: '⚖️',
  });
  return tiles;
}

/* ---------- 饮食按餐次分组（v0.5.0 摘要 → v0.6.0 并入饮食区） ----------
 * v0.5.0 曾在概览下方单设一条「今日饮食」摘要条，与下方饮食记录区功能重复，
 * 所有者真机反馈两处饮食并存造成困惑。v0.6.0 起撤掉独立摘要条，
 * 改由当日记录流的饮食区内部按餐次（早 / 午 / 晚 / 加餐）分组呈现，今日页只留一个饮食区块。
 * 本函数只负责分组与排序：同餐次内保持记录流原有顺序（时间优先）。 */
export interface MealGroup {
  mealType: MealType;
  label: string;
  records: MealRecord[];
}

export function mealGroups(rows: HealthRecord[]): MealGroup[] {
  const meals = rows.filter((r): r is MealRecord => r.kind === 'meal');
  const groups: MealGroup[] = [];
  for (const mt of MEAL_TYPES) {
    const list = meals.filter((r) => r.mealType === mt);
    if (!list.length) continue;
    groups.push({ mealType: mt, label: MEAL_LABEL[mt], records: list });
  }
  return groups;
}

function TileVisual({ t, size = 26 }: { t: MetricTileData; size?: number }) {
  if (t.kind) return <KindTile kind={t.kind} size={size} />;
  return (
    <span className="flex shrink-0 items-center justify-center rounded-[12px]" style={{ width: size, height: size, background: `${t.hex}24`, fontSize: size * 0.55 }} aria-hidden>
      {t.icon}
    </span>
  );
}

/* ---------- 近 7 日迷你图数据 ----------
 * 口径与趋势页一致：睡眠 / 运动优先手动记录、无手动时用 healthDays 导入值；
 * 饮食为记录条数；步数 / 体重取 healthDays。没有数据的一天为 null（图上留空，不补 0）。 */
export interface MiniDayInput {
  records: HealthRecord[];
  health?: HealthDay | null;
}

export interface MiniSeries {
  sleep: (number | null)[];
  exercise: (number | null)[];
  meals: (number | null)[];
  steps: (number | null)[];
  weight: (number | null)[];
}

export function miniSeries(days: MiniDayInput[]): MiniSeries {
  const sumKind = (rows: HealthRecord[], kind: RecordKind) => rows
    .filter((r) => r.kind === kind)
    .reduce((a, r) => a + ((r as { durationMinutes?: number }).durationMinutes ?? 0), 0);
  const pick = (fn: (d: MiniDayInput) => number | null) => days.map(fn);
  return {
    sleep: pick((d) => {
      const m = sumKind(d.records, 'sleep');
      return m > 0 ? m : (d.health?.sleepMinutes ? d.health.sleepMinutes : null);
    }),
    exercise: pick((d) => {
      const m = sumKind(d.records, 'exercise');
      if (m > 0) return m;
      const imp = d.health?.workouts?.reduce((a, w) => a + w.minutes, 0) ?? 0;
      return imp > 0 ? imp : null;
    }),
    meals: pick((d) => {
      const c = d.records.filter((r) => r.kind === 'meal').length;
      return c > 0 ? c : null;
    }),
    steps: pick((d) => (d.health?.steps !== undefined ? d.health.steps : null)),
    weight: pick((d) => (d.health?.weightKg !== undefined ? d.health.weightKg : null)),
  };
}

/** 迷你柱状图（纯展示）：无数据日只占位不画柱 */
function MiniBars({ values, color }: { values: (number | null)[]; color: string }) {
  const max = Math.max(1, ...values.filter((v): v is number => v !== null));
  return (
    <div className="flex h-9 items-end gap-1" aria-hidden>
      {values.map((v, i) => (
        <div key={i} className="flex h-full min-w-0 flex-1 items-end">
          {v !== null && <div className="w-full rounded-[3px]" style={{ height: `${Math.max(14, (v / max) * 100)}%`, background: color }} />}
        </div>
      ))}
    </div>
  );
}

/** 体重迷你点线（纯展示）：相邻两天都有数据才连线，缺数据的日子留空 */
function MiniDots({ values, color }: { values: (number | null)[]; color: string }) {
  const present = values
    .map((v, i) => ({ v, i }))
    .filter((x): x is { v: number; i: number } => x.v !== null);
  if (!present.length) return <div className="h-9" aria-hidden />;
  const vs = present.map((x) => x.v);
  const min = Math.min(...vs);
  const max = Math.max(...vs);
  const bottomPct = (v: number) => (max === min ? 50 : 18 + ((v - min) / (max - min)) * 64);
  const xPct = (i: number) => ((i + 0.5) / values.length) * 100;
  const runs: { v: number; i: number }[][] = [];
  for (const p of present) {
    const last = runs[runs.length - 1];
    if (last && p.i === last[last.length - 1].i + 1) last.push(p);
    else runs.push([p]);
  }
  return (
    <div className="relative h-9" aria-hidden>
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
        {runs.filter((r) => r.length > 1).map((r, ri) => (
          <polyline
            key={ri}
            points={r.map((p) => `${xPct(p.i)},${100 - bottomPct(p.v)}`).join(' ')}
            fill="none"
            stroke={color}
            strokeWidth={1.5}
          />
        ))}
      </svg>
      {present.map((p) => (
        <span
          key={p.i}
          className="absolute h-[7px] w-[7px] rounded-full"
          style={{ left: `${xPct(p.i)}%`, bottom: `${bottomPct(p.v)}%`, transform: 'translate(-50%, 50%)', background: color }}
        />
      ))}
    </div>
  );
}

/** 图表用色，类别名由系统外观单独配色 */
const CARD_COLOR: Record<string, { color: string; text: string }> = {
  sleep: { color: '#5856d6', text: '#5856d6' },
  exercise: { color: '#34c759', text: '#34c759' },
  meal: { color: '#ff3b30', text: '#ff3b30' },
  steps: { color: '#ff9500', text: '#ff9500' },
  weight: { color: '#64d2ff', text: '#0099d8' },
};

/** 苹果健康「摘要」式指标卡：类别行（彩色图标 + 类别色名 + 可点提示）+ 大数值 + 近 7 日迷你图。
 * 高度固定，数值为空（—）时版式不塌陷；迷你图纯展示、不可点、无图例。 */
function MetricCard({ t, values, onTap }: { t: MetricTileData; values: (number | null)[]; onTap?: () => void }) {
  const c = CARD_COLOR[t.key] ?? { color: '#8e8e93', text: '#8e8e93' };
  const inner = (
    <>
      <div className="flex items-center gap-2">
        <TileVisual t={t} />
        <span className="text-[15px] font-semibold" data-metric={t.key}>{t.label}</span>
        {onTap && (
          <span aria-hidden className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink/5 text-[15px] font-medium leading-none text-ink/40">+</span>
        )}
      </div>
      <div className="mt-1.5 whitespace-nowrap text-[25px] font-bold leading-8 tracking-tight">
        {t.value}
        {t.unit && <span className="ml-0.5 text-[13px] font-medium text-ink/50">{t.unit}</span>}
      </div>
      <div className="h-4 text-[11px] leading-4 text-ink/40">{t.sub ?? ''}</div>
      <div className="mt-auto pt-1">
        {t.key === 'weight' ? <MiniDots values={values} color={c.text} /> : <MiniBars values={values} color={c.color} />}
      </div>
    </>
  );
  const cls = 'card flex h-[148px] flex-col p-3.5';
  if (!onTap) {
    return <div data-testid={`metric-${t.key}`} className={cls}>{inner}</div>;
  }
  return (
    <button
      type="button"
      data-testid={`metric-${t.key}`}
      className={`${cls} w-full text-left transition active:scale-[0.98]`}
      aria-label={t.key === 'weight' ? '记录体重' : `记录${t.kind ? KIND_LABEL[t.kind] : t.label}`}
      onClick={onTap}
    >
      {inner}
    </button>
  );
}

/** 轻量体重录入：一屏完成（数字输入 + 保存），写入当天 healthDays.weightKg */
function WeightSheet({ date, current, onClose, onSaved }: {
  date: string; current?: number; onClose: () => void; onSaved: () => void;
}) {
  const [val, setVal] = useState(current !== undefined ? String(current) : '');
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const kg = Number(val);
    if (!val.trim() || !Number.isFinite(kg)) { setErr('请输入体重数字'); return; }
    setBusy(true);
    try {
      await saveManualWeight(date, kg);
      onSaved();
    } catch (e) {
      setErr((e as Error).message || '保存失败');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title="记录体重" onClose={onClose}>
      <Field label={`体重（公斤）· ${formatDateCn(date)}`} hint="保存后显示在今日概览里。之后导入苹果健康数据时，同日体重以导入的为准。">
        <input type="number" inputMode="decimal" step="0.1" min="20" max="400" className="field" value={val} onChange={(e) => setVal(e.target.value)} placeholder="例如 62.5" aria-label="体重（公斤）" />
      </Field>
      {err && <p className="mb-3 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400" role="alert">{err}</p>}
      <button type="button" className="btn-primary w-full" disabled={busy} onClick={() => void save()}>保存</button>
    </Sheet>
  );
}

export function OverviewCard({ date, onToast, onAdd }: {
  date: string;
  onToast?: (m: string) => void;
  /** 点睡眠 / 运动 / 饮食卡打开对应记录表单（v0.4.1：记录入口并入概览卡，替代原快速添加行） */
  onAdd: (k: RecordKind) => void;
}) {
  const rows = useLiveQuery(() => recordsOfDay(date), [date]);
  const day = useLiveQuery(async () => (await db.healthDays.get(date)) ?? null, [date]);
  const weight = useLiveQuery(() => latestWeight(date), [date]);
  const from = addDays(date, -6);
  const rangeRows = useLiveQuery(() => queryRecords({ from, to: date }), [from, date]);
  const rangeHealth = useLiveQuery(() => healthDaysInRange(from, date), [from, date]);
  const [weightOpen, setWeightOpen] = useState(false);
  if (!rows || day === undefined || weight === undefined || !rangeRows || !rangeHealth) return null;
  const tiles = dayMetrics(rows, { date, day, latestWeight: weight });
  const days: MiniDayInput[] = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(from, i);
    days.push({
      records: rangeRows.filter((r) => r.date === d),
      health: rangeHealth.find((h) => h.date === d) ?? null,
    });
  }
  const series = miniSeries(days);
  const seriesOf = (key: string): (number | null)[] => (key === 'meal' ? series.meals : series[key as keyof MiniSeries]);
  return (
    <section aria-label="今日概览" data-testid="overview">
      {/* 两列等宽等高网格：睡眠卡整行宽（旗舰指标），其余四卡两列排布（对齐要求由此结构保证） */}
      <div className="grid grid-cols-2 gap-3">
        {tiles.map((t, i) => (
          <div key={t.key} className={i === 0 ? 'col-span-2' : undefined}>
            <MetricCard
              t={t}
              values={seriesOf(t.key)}
              onTap={t.key === 'steps' ? undefined : t.key === 'weight' ? () => setWeightOpen(true) : () => onAdd(t.kind!)}
            />
          </div>
        ))}
      </div>
      {/* Sheet 用 position:fixed，必须经 portal 挂到 body：
          玻璃 / 卡片祖先的 backdrop-filter、transform 会成为 fixed 的包含块，直接渲染会把弹窗困在卡片内 */}
      {weightOpen && createPortal(
        <WeightSheet
          date={date}
          current={day?.weightKg}
          onClose={() => setWeightOpen(false)}
          onSaved={() => { setWeightOpen(false); onToast?.('体重已保存'); }}
        />,
        document.body,
      )}
    </section>
  );
}

/* ---------- 心理状态（原「身体打卡」，v0.4.1 起改显示名；内部 kind 仍为 'body'） ----------
 * 精力 / 舒适 / 疲劳三行快点：点按即通过现有 saveBody 保存（3 次点按完成当日打卡）。
 * 当日已有记录时回显其分值并在其上修改（保留文字字段）；需要填文字时走「详细」打开完整表单。 */
const CHECKIN_DIMS: { key: 'energy' | 'comfort' | 'fatigue'; label: string }[] = [
  { key: 'energy', label: '精力' },
  { key: 'comfort', label: '舒适' },
  { key: 'fatigue', label: '疲劳' },
];

type LevelVals = { energy?: Level; comfort?: Level; fatigue?: Level };

export function BodyCheckin({ date, onOpenForm }: { date: string; onOpenForm: () => void }) {
  const rows = useLiveQuery(() => recordsOfDay(date, ['body']), [date]);
  const current = rows && rows.length ? (rows[rows.length - 1] as BodyRecord) : undefined;
  const [local, setLocal] = useState<LevelVals | null>(null);
  const [err, setErr] = useState<string>();
  const idRef = useRef<string | undefined>(undefined);
  const chainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => { setLocal(null); idRef.current = undefined; }, [date]);
  useEffect(() => { setLocal(null); }, [current?.id, current?.updatedAt]);

  const vals: LevelVals = local ?? { energy: current?.energy, comfort: current?.comfort, fatigue: current?.fatigue };

  // 保存串行化：每次落库前重新读当天最新记录作为合并基底，
  // 保证连续快速点按也只更新同一条记录，不会各建一条。
  const persist = (next: LevelVals) => {
    chainRef.current = chainRef.current.then(async () => {
      try {
        const fresh = await recordsOfDay(date, ['body']);
        const base = (fresh.length ? (fresh[fresh.length - 1] as BodyRecord) : undefined) ?? (idRef.current ? ({ id: idRef.current } as BodyRecord) : undefined);
        const hasAny = next.energy || next.comfort || next.fatigue;
        if (!hasAny && !base?.bodyFeeling && !base?.dailyNote) {
          if (base?.id) { await deleteRecord(base.id); idRef.current = undefined; }
          return;
        }
        const rec = await saveBody({
          id: base?.id, createdAt: base?.createdAt, tz: base?.tz, date,
          energy: next.energy, comfort: next.comfort, fatigue: next.fatigue,
          bodyFeeling: base?.bodyFeeling, dailyNote: base?.dailyNote,
        });
        idRef.current = rec.id;
      } catch (e) {
        setErr((e as Error).message || '保存失败');
      }
    });
  };

  const tap = (key: keyof LevelVals, n: Level) => {
    setErr(undefined);
    const next = { ...vals, [key]: vals[key] === n ? undefined : n };
    setLocal(next);
    void persist(next);
  };

  if (!rows) return null;
  return (
    <section className="card p-4" aria-label="心理状态">
      <div className="flex items-center gap-2.5">
        <KindTile kind="body" size={34} />
        <h3 className="min-w-0 flex-1 font-semibold leading-tight">心理状态</h3>
        <button type="button" className="min-h-[44px] shrink-0 px-2 text-sm font-medium text-sage-700" onClick={onOpenForm} aria-label="心理状态详细记录">
          详细 ›
        </button>
      </div>
      <p className="mt-1 text-xs text-ink/50">主观自评 1~5 分，点按即保存 · 不是医学指标</p>
      <div className="mt-2 space-y-1">
        {CHECKIN_DIMS.map((dim) => (
          <div key={dim.key} className="check-row flex items-center gap-2">
            <span className="w-10 shrink-0 text-sm text-ink/70">{dim.label}</span>
            <div className="flex flex-1 gap-1.5" role="group" aria-label={`${dim.label}打卡`}>
              {([1, 2, 3, 4, 5] as Level[]).map((n) => {
                const on = vals[dim.key] === n;
                return (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={on}
                    aria-label={`${dim.label} ${n} 分`}
                    onClick={() => tap(dim.key, n)}
                    className={`min-h-[44px] flex-1 rounded-full border text-[15px] transition active:scale-95 ${on ? 'border-body bg-body font-semibold text-white' : 'border-ink/10 bg-[rgb(var(--c-card))] text-ink/70 dark:border-white/15'}`}
                  >
                    {n}
                  </button>
                );
              })}
            </div>
            <span className="hidden w-16 shrink-0 text-right text-[11px] leading-tight text-ink/40 min-[420px]:block">
              {LEVEL_TEXT[dim.key][0]}~{LEVEL_TEXT[dim.key][1]}
            </span>
          </div>
        ))}
      </div>
      {err && <p className="mt-2 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400" role="alert">{err}</p>}
    </section>
  );
}

/* ---------- 当日记录流（今日页与历史页共用） ---------- */
export function DayRecords({ date, onEdit, onDelete, onAdd, onImportedHint }: {
  date: string;
  onEdit: (r: HealthRecord) => void;
  onDelete: (r: HealthRecord) => void;
  onAdd?: (k: RecordKind) => void;
  /** 点击导入的训练条目时的提示（不传则在本区内显示一行小字） */
  onImportedHint?: () => void;
}) {
  const rows = useLiveQuery(() => recordsOfDay(date), [date]);
  const health = useLiveQuery(async () => (await db.healthDays.get(date)) ?? null, [date]);
  const [hint, setHint] = useState<string>();
  if (!rows) return null;
  const importedWorkouts = health?.workouts ?? [];
  const importedClick = () => {
    if (onImportedHint) onImportedHint();
    else setHint('这条运动来自苹果健康，在生息里只能查看，不能编辑');
  };
  const sleepTotal = rows.filter((r) => r.kind === 'sleep').reduce((a, r) => a + ((r as { durationMinutes?: number }).durationMinutes ?? 0), 0);
  const exTotal = rows.filter((r) => r.kind === 'exercise').reduce((a, r) => a + ((r as { durationMinutes?: number }).durationMinutes ?? 0), 0);
  return (
    <div className="space-y-3">
      {(['sleep', 'meal', 'exercise', 'body'] as RecordKind[]).map((k) => {
        const list = rows.filter((r) => r.kind === k);
        const imported = k === 'exercise' ? importedWorkouts : [];
        const importedMin = imported.reduce((a, w) => a + w.minutes, 0);
        const summary = k === 'sleep' && sleepTotal > 0
          ? formatMinutes(sleepTotal)
          : k === 'exercise' && exTotal + importedMin > 0
            ? `${exTotal + importedMin} 分钟`
            : k === 'meal' && list.length > 0
              ? `${list.length} 条`
              : '';
        return (
          <section key={k} className="glass-card px-4 py-2" aria-label={KIND_LABEL[k]}>
            <div className="flex items-center gap-2 pt-1.5">
              <KindTile kind={k} size={28} />
              <h3 className="font-semibold">{KIND_LABEL[k]}</h3>
              {summary && <span className="text-sm text-ink/45">{summary}</span>}
              {onAdd && (
                <button type="button" className="ml-auto min-h-[44px] px-2 text-sm font-medium text-sage-700" onClick={() => onAdd(k)} aria-label={`添加${KIND_LABEL[k]}`}>
                  添加
                </button>
              )}
            </div>
            {list.length || imported.length ? (
              k === 'meal' ? (
                /* 饮食区按餐次分组（v0.6.0 合并）：原 v0.5.0 独立摘要条撤除后，
                   「今天吃了什么」直接在本区内按早 / 午 / 晚 / 加餐分组列出，点条目仍可编辑 */
                <div data-testid="meal-groups">
                  {mealGroups(list).map((g) => (
                    <div key={g.mealType}>
                      <div className="pt-2.5 text-xs font-medium text-ink/45">{g.label}</div>
                      <div className="divide-y divide-ink/5">
                        {g.records.map((r) => <RecordCard key={r.id} r={r} onEdit={() => onEdit(r)} onDelete={() => onDelete(r)} />)}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="divide-y divide-ink/5">
                  {list.map((r) => <RecordCard key={r.id} r={r} onEdit={() => onEdit(r)} onDelete={() => onDelete(r)} />)}
                  {imported.map((w, i) => (
                    <button key={`imp-${i}`} type="button" className="flex w-full items-start gap-3 py-3 text-left" onClick={importedClick} data-testid="record-imported-workout" aria-label={`${w.type} · ${w.minutes} 分钟（来自苹果健康）`}>
                      <div className="pt-0.5"><KindTile kind="exercise" /></div>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium break-words">{w.type} · {w.minutes} 分钟</div>
                        <div className="text-sm text-ink/55">来自苹果健康{w.kcal !== undefined ? ` · ${w.kcal} 千卡` : ''}</div>
                      </div>
                    </button>
                  ))}
                </div>
              )
            ) : <Empty>没有记录</Empty>}
            {k === 'exercise' && hint && <p className="py-2 text-sm text-ink/55" role="status">{hint}</p>}
          </section>
        );
      })}
    </div>
  );
}

export function TodayScreen({ date, setDate, onAdd, onEdit, onDelete, onToast }: {
  date: string;
  setDate: (d: string) => void;
  onAdd: (k: RecordKind) => void;
  onEdit: (r: HealthRecord) => void;
  onDelete: (r: HealthRecord) => void;
  onToast?: (m: string) => void;
}) {
  const openBodyForm = async () => {
    const rows = await recordsOfDay(date, ['body']);
    const cur = rows.length ? rows[rows.length - 1] : undefined;
    if (cur) onEdit(cur); else onAdd('body');
  };
  return (
    <div className="space-y-4">
      <div className="px-1 pt-1">
        <h1 className="text-[34px] font-bold leading-tight tracking-tight">生息</h1>
        <div className="mt-1">
          <DateNav date={date} setDate={setDate} />
        </div>
      </div>
      <OverviewCard date={date} onToast={onToast} onAdd={onAdd} />
      <BodyCheckin date={date} onOpenForm={() => void openBodyForm()} />
      <DayRecords date={date} onEdit={onEdit} onDelete={onDelete} onAdd={onAdd} onImportedHint={onToast ? () => onToast('这条运动来自苹果健康，在生息里只能查看') : undefined} />
      <p className="px-2 text-center text-xs leading-relaxed text-ink/40">
        想记什么就记什么，不用每天填满。生息只记录，不做医疗诊断。
      </p>
    </div>
  );
}
