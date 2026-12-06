import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  aggregateByMonth, aggregateByWeek, computeTrends, mealStats, mergedExerciseMinutes, mergedSleepMinutes, queryRecords, sleepMoments, summarize, summarizeWeekReport, weekStartOf,
  type MomentPoint, type PeriodAvg, type TrendPoint, type WeekReport,
} from '../lib/history';
import { MEAL_LABEL } from '../lib/types';
import { healthDaysInRange, healthPoints } from '../lib/health';
import { addDays, dateRange, formatMinutes, pad, today } from '../lib/time';

function BarChart({ points, color, unitFmt, max, label, mean }: {
  points: TrendPoint[]; color: string; unitFmt: (v: number) => string; max?: number; label: string; mean?: number | null;
}) {
  const W = 340;
  const H = 120;
  const vals = points.map((p) => p.value).filter((v): v is number => v !== null);
  const top = max ?? Math.max(1, ...vals, mean ?? 0);
  const bw = W / points.length;
  const meanY = mean !== null && mean !== undefined ? H - (mean / top) * (H - 14) : null;
  return (
    <svg viewBox={`0 0 ${W} ${H + 18}`} className="w-full text-ink" role="img" aria-label={label}>
      <line x1={0} y1={H} x2={W} y2={H} stroke="currentColor" strokeOpacity={0.14} />
      {points.map((p, i) => {
        if (p.value === null) return null; // 没有数据：不画，不补 0
        const h = Math.max(2, (p.value / top) * (H - 14));
        return (
          <g key={p.date}>
            <rect x={i * bw + bw * 0.18} y={H - h} width={bw * 0.64} height={h} rx={Math.min(4, bw * 0.2)} fill={color}>
              <title>{`${p.date}：${unitFmt(p.value)}`}</title>
            </rect>
            {points.length <= 7 && <text x={i * bw + bw / 2} y={H - h - 4} textAnchor="middle" fontSize="10" fill="currentColor" fillOpacity={0.55}>{unitFmt(p.value)}</text>}
          </g>
        );
      })}
      {meanY !== null && (
        <g>
          <line x1={0} y1={meanY} x2={W} y2={meanY} stroke={color} strokeOpacity={0.65} strokeDasharray="5 4" />
          <text x={W - 2} y={meanY - 4} textAnchor="end" fontSize="9" fill="currentColor" fillOpacity={0.55}>{`平均 ${unitFmt(mean!)}`}</text>
        </g>
      )}
      {points.map((p, i) => (points.length <= 7 || i % 5 === 0 || i === points.length - 1) && (
        <text key={`l${p.date}`} x={i * bw + bw / 2} y={H + 13} textAnchor="middle" fontSize="9" fill="currentColor" fillOpacity={0.45}>{p.date.slice(5).replace('-', '/')}</text>
      ))}
    </svg>
  );
}

/** 周 / 月聚合柱图：每根柱是一个周期内有记录日的平均值，虚线为所选期间的总平均 */
function PeriodChart({ buckets, color, unitFmt, label }: {
  buckets: PeriodAvg[]; color: string; unitFmt: (v: number) => string; label: string;
}) {
  const W = 340;
  const H = 120;
  const vals = buckets.map((b) => b.avg).filter((v): v is number => v !== null);
  const totalDays = buckets.reduce((a, b) => a + b.daysWithData, 0);
  const mean = totalDays ? buckets.reduce((a, b) => a + (b.avg ?? 0) * b.daysWithData, 0) / totalDays : null;
  const top = Math.max(1, ...vals, mean ?? 0);
  const bw = W / Math.max(1, buckets.length);
  const meanY = mean !== null ? H - (mean / top) * (H - 14) : null;
  return (
    <svg viewBox={`0 0 ${W} ${H + 18}`} className="w-full text-ink" role="img" aria-label={label}>
      <line x1={0} y1={H} x2={W} y2={H} stroke="currentColor" strokeOpacity={0.14} />
      {buckets.map((b, i) => {
        if (b.avg === null) return null; // 整周期无数据：不画
        const h = Math.max(2, (b.avg / top) * (H - 14));
        return (
          <g key={b.from}>
            <rect x={i * bw + bw * 0.18} y={H - h} width={bw * 0.64} height={h} rx={Math.min(4, bw * 0.2)} fill={color}>
              <title>{`${b.from} ~ ${b.to}：平均 ${unitFmt(b.avg)}（${b.daysWithData} 天有记录）`}</title>
            </rect>
            <text x={i * bw + bw / 2} y={H - h - 4} textAnchor="middle" fontSize="10" fill="currentColor" fillOpacity={0.55}>{unitFmt(b.avg)}</text>
          </g>
        );
      })}
      {meanY !== null && (
        <g>
          <line x1={0} y1={meanY} x2={W} y2={meanY} stroke={color} strokeOpacity={0.65} strokeDasharray="5 4" />
          <text x={W - 2} y={meanY - 4} textAnchor="end" fontSize="9" fill="currentColor" fillOpacity={0.55}>{`期间平均 ${unitFmt(Math.round(mean!))}`}</text>
        </g>
      )}
      {buckets.map((b, i) => (
        <text key={`l${b.from}`} x={i * bw + bw / 2} y={H + 13} textAnchor="middle" fontSize="9" fill="currentColor" fillOpacity={0.45}>{b.label}</text>
      ))}
    </svg>
  );
}

function DotChart({ points, color, label }: { points: TrendPoint[]; color: string; label: string }) {
  const W = 340;
  const H = 90;
  const bw = W / points.length;
  const y = (v: number) => H - ((v - 1) / 4) * (H - 16) - 8;
  return (
    <svg viewBox={`0 0 ${W} ${H + 18}`} className="w-full text-ink" role="img" aria-label={label}>
      {[1, 3, 5].map((v) => (
        <g key={v}><line x1={14} x2={W} y1={y(v)} y2={y(v)} stroke="currentColor" strokeOpacity={0.08} /><text x={0} y={y(v) + 3} fontSize="9" fill="currentColor" fillOpacity={0.4}>{v}</text></g>
      ))}
      {points.map((p, i) => p.value !== null && (
        <circle key={p.date} cx={i * bw + bw / 2} cy={y(p.value)} r={Math.min(5, bw * 0.35)} fill={color}><title>{`${p.date}：${p.value}`}</title></circle>
      ))}
      {points.map((p, i) => (points.length <= 7 || i % 5 === 0 || i === points.length - 1) && (
        <text key={`l${p.date}`} x={i * bw + bw / 2} y={H + 13} textAnchor="middle" fontSize="9" fill="currentColor" fillOpacity={0.45}>{p.date.slice(5).replace('-', '/')}</text>
      ))}
    </svg>
  );
}

/** 时刻散点（v0.6.0）：把每天的入睡 / 起床时刻画成点，看作息分布；无数据的日子留空 */
function ScatterChart({ points, color, label, fmtAxis }: {
  points: MomentPoint[]; color: string; label: string; fmtAxis: (minutes: number) => string;
}) {
  const W = 340;
  const H = 100;
  const bw = W / points.length;
  const vals = points.map((p) => p.minutes).filter((v): v is number => v !== null);
  if (!vals.length) return null;
  let lo = Math.min(...vals) - 45;
  let hi = Math.max(...vals) + 45;
  if (hi - lo < 180) { const mid = (hi + lo) / 2; lo = mid - 90; hi = mid + 90; }
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * (H - 16) - 8;
  return (
    <svg viewBox={`0 0 ${W} ${H + 18}`} className="w-full text-ink" role="img" aria-label={label}>
      <line x1={26} x2={W} y1={y(hi)} y2={y(hi)} stroke="currentColor" strokeOpacity={0.08} />
      <line x1={26} x2={W} y1={y(lo)} y2={y(lo)} stroke="currentColor" strokeOpacity={0.08} />
      <text x={0} y={y(hi) + 3} fontSize="9" fill="currentColor" fillOpacity={0.4}>{fmtAxis(hi)}</text>
      <text x={0} y={y(lo) + 3} fontSize="9" fill="currentColor" fillOpacity={0.4}>{fmtAxis(lo)}</text>
      {points.map((p, i) => p.minutes !== null && (
        <circle key={p.date} cx={26 + i * bw + bw / 2} cy={y(p.minutes)} r={Math.min(4.5, bw * 0.32)} fill={color} fillOpacity={0.85}>
          <title>{`${p.date}：${p.label}`}</title>
        </circle>
      ))}
      {points.map((p, i) => (points.length <= 7 || i % 5 === 0 || i === points.length - 1) && (
        <text key={`l${p.date}`} x={26 + i * bw + bw / 2} y={H + 13} textAnchor="middle" fontSize="9" fill="currentColor" fillOpacity={0.45}>{p.date.slice(5).replace('-', '/')}</text>
      ))}
    </svg>
  );
}

/** 体重曲线：只画有数据的日子（点图），无数据日留空、不连线推算（沿用全站口径） */
function WeightChart({ points, label }: { points: TrendPoint[]; label: string }) {
  const W = 340;
  const H = 90;
  const bw = W / points.length;
  const vals = points.map((p) => p.value).filter((v): v is number => v !== null);
  if (!vals.length) return null;
  const lo = Math.min(...vals) - 1;
  const hi = Math.max(...vals) + 1;
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * (H - 16) - 8;
  return (
    <svg viewBox={`0 0 ${W} ${H + 18}`} className="w-full text-ink" role="img" aria-label={label}>
      <line x1={0} y1={H} x2={W} y2={H} stroke="currentColor" strokeOpacity={0.14} />
      {points.map((p, i) => p.value !== null && (
        <g key={p.date}>
          <circle cx={i * bw + bw / 2} cy={y(p.value)} r={Math.min(5, bw * 0.35)} fill="#0a84ff">
            <title>{`${p.date}：${p.value} 公斤`}</title>
          </circle>
          {points.length <= 7 && <text x={i * bw + bw / 2} y={y(p.value) - 8} textAnchor="middle" fontSize="10" fill="currentColor" fillOpacity={0.55}>{p.value}</text>}
        </g>
      ))}
      {points.map((p, i) => (points.length <= 7 || i % 5 === 0 || i === points.length - 1) && (
        <text key={`l${p.date}`} x={i * bw + bw / 2} y={H + 13} textAnchor="middle" fontSize="9" fill="currentColor" fillOpacity={0.45}>{p.date.slice(5).replace('-', '/')}</text>
      ))}
    </svg>
  );
}

function Panel({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <section className="glass-card p-4">
      <h3 className="font-semibold">{title}</h3>
      <p className="mb-2 text-xs text-ink/45">{note}</p>
      {children}
    </section>
  );
}

/* ---------- 每周健康报告（v0.9.0，D6：趋势页内小节，不新开页面） ----------
 * 版面借 mhabit 周统计三段式：量 → 连续性 → 分布。
 * 只报事实：每项呈现本周值 · 上周值 · 差值；不打分、不贴健康标签、不给建议。
 * 本周无数据的项整项不渲染；上周无数据时上周位置写「无记录」、不显示差值。 */

const fmtMinDiff = (diff: number) => (diff === 0 ? '与上周相同' : diff > 0 ? `+${formatMinutes(diff)}` : `-${formatMinutes(-diff)}`);
const fmtLevelDiff = (diff: number) => (diff === 0 ? '与上周相同' : `${diff > 0 ? '+' : ''}${diff.toFixed(1)}`);
const fmtCountDiff = (unit: string) => (diff: number) => (diff === 0 ? '与上周相同' : `${diff > 0 ? '+' : ''}${diff} ${unit}`);
const fmtLevel = (v: number) => `${v.toFixed(1)} 分`;

/** 周报里的一行事实对照：名称 / 本周值（+ 上周值或「上周无记录」）/ 差值 */
function DiffRow({ label, cur, prev, prevMissing, diff, fmtDiff }: {
  label: string;
  cur: string;
  /** 上周值（已格式化）；prevMissing 时忽略 */
  prev: string | null;
  /** 上周该项完全没记录：显示「上周无记录」且不显示差值 */
  prevMissing?: boolean;
  diff: number | null;
  fmtDiff: (diff: number) => string;
}) {
  return (
    <div className="py-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm text-ink/60">{label}</span>
        {!prevMissing && diff !== null && <span className="shrink-0 text-xs text-ink/50">{fmtDiff(diff)}</span>}
      </div>
      <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
        <span className="text-base font-medium">{cur}</span>
        <span className="text-xs text-ink/45">{prevMissing ? '上周无记录' : prev !== null ? `上周 ${prev}` : ''}</span>
      </div>
    </div>
  );
}

function WeekGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-3">
      <p className="mb-0.5 text-xs font-medium text-ink/45">{title}</p>
      <div className="divide-y divide-ink/5">{children}</div>
    </div>
  );
}

function WeekReportView({ report, offset, onShift }: { report: WeekReport; offset: number; onShift: (delta: number) => void }) {
  const { week, prevWeek, diff } = report;
  const rangeLabel = `${week.from.slice(5).replace('-', '/')} – ${week.to.slice(5).replace('-', '/')}`;
  const tag = offset === 0 ? '本周' : offset === -1 ? '上周' : `${-offset} 周前`;
  const nav = (
    <div className="mb-1 flex items-center gap-2">
      <button className="chip" onClick={() => onShift(-1)}>‹ 上一周</button>
      <span className="flex-1 text-center text-sm text-ink/60">{rangeLabel}（{tag}）</span>
      <button className="chip disabled:opacity-40" disabled={offset >= 0} onClick={() => onShift(1)}>下一周 ›</button>
    </div>
  );
  if (!week.hasAnyData) {
    return (
      <Panel title="每周报告" note="只汇总记录下来的数据；没有记录的日子不补算、不推测">
        {nav}
        <p className="py-3 text-sm text-ink/40">这一周还没有记录</p>
      </Panel>
    );
  }
  const mealParts = (s: WeekReport['week']['meals']) => s.byMealType
    .filter((x) => x.count > 0)
    .map((x) => `${MEAL_LABEL[x.mealType]} ${x.count}`)
    .join(' · ');
  const hasAmount = week.sleep.avgMinutes !== null || week.exercise.daysWithData > 0
    || week.steps.daysWithData > 0 || week.meals.totalMeals > 0;
  const hasDist = week.meals.totalMeals > 0 || week.sleep.qualityAvg !== null || week.sleep.wakeAvg !== null
    || week.body.energyAvg !== null || week.body.comfortAvg !== null || week.body.fatigueAvg !== null;
  return (
    <Panel title="每周报告" note="只汇总记录下来的数据；没有记录的日子不补算、不推测；主观自评是你自己的感受，不是医学指标">
      {nav}
      {hasAmount && (
      <WeekGroup title="量">
        {week.sleep.avgMinutes !== null && (
          <DiffRow label="平均睡眠（有记录日）" cur={formatMinutes(week.sleep.avgMinutes)}
            prev={prevWeek.sleep.avgMinutes !== null ? formatMinutes(prevWeek.sleep.avgMinutes) : null}
            prevMissing={prevWeek.sleep.avgMinutes === null}
            diff={diff.sleepAvgMinutes} fmtDiff={fmtMinDiff} />
        )}
        {week.exercise.daysWithData > 0 && (
          <DiffRow label="运动总时长" cur={formatMinutes(week.exercise.totalMinutes)}
            prev={prevWeek.exercise.daysWithData > 0 ? formatMinutes(prevWeek.exercise.totalMinutes) : null}
            prevMissing={prevWeek.exercise.daysWithData === 0}
            diff={diff.exerciseTotalMinutes} fmtDiff={fmtMinDiff} />
        )}
        {week.steps.daysWithData > 0 && (
          <DiffRow label="步数总计（苹果健康导入）" cur={`${week.steps.totalSteps} 步 · 日均 ${week.steps.avgPerDay} 步`}
            prev={prevWeek.steps.daysWithData > 0 ? `${prevWeek.steps.totalSteps} 步 · 日均 ${prevWeek.steps.avgPerDay} 步` : null}
            prevMissing={prevWeek.steps.daysWithData === 0}
            diff={diff.stepsTotal} fmtDiff={fmtCountDiff('步')} />
        )}
        {week.meals.totalMeals > 0 && (
          <DiffRow label="饮食总条数" cur={`${week.meals.totalMeals} 条`}
            prev={prevWeek.meals.totalMeals > 0 ? `${prevWeek.meals.totalMeals} 条` : null}
            prevMissing={prevWeek.meals.totalMeals === 0}
            diff={diff.mealTotal} fmtDiff={fmtCountDiff('条')} />
        )}
      </WeekGroup>
      )}
      <WeekGroup title="连续性">
        <DiffRow label="有记录的天数" cur={`${week.daysWithAnyData} 天`}
          prev={prevWeek.daysWithAnyData > 0 ? `${prevWeek.daysWithAnyData} 天` : null}
          prevMissing={prevWeek.daysWithAnyData === 0}
          diff={diff.recordedDays} fmtDiff={fmtCountDiff('天')} />
        {week.sleep.daysWithData > 0 && (
          <DiffRow label="睡眠记录天数" cur={`${week.sleep.daysWithData} 天`}
            prev={prevWeek.sleep.daysWithData > 0 ? `${prevWeek.sleep.daysWithData} 天` : null}
            prevMissing={prevWeek.sleep.daysWithData === 0}
            diff={diff.sleepDays} fmtDiff={fmtCountDiff('天')} />
        )}
        {week.exercise.daysWithData > 0 && (
          <DiffRow label="运动天数" cur={`${week.exercise.daysWithData} 天`}
            prev={prevWeek.exercise.daysWithData > 0 ? `${prevWeek.exercise.daysWithData} 天` : null}
            prevMissing={prevWeek.exercise.daysWithData === 0}
            diff={diff.exerciseDays} fmtDiff={fmtCountDiff('天')} />
        )}
        {week.meals.totalMeals > 0 && (
          <>
            <DiffRow label="饮食记录天数" cur={`${week.meals.daysWithMeals} 天`}
              prev={prevWeek.meals.totalMeals > 0 ? `${prevWeek.meals.daysWithMeals} 天` : null}
              prevMissing={prevWeek.meals.totalMeals === 0}
              diff={diff.mealDays} fmtDiff={fmtCountDiff('天')} />
            <DiffRow label="饮食连续记录天数" cur={`最长 ${week.meals.longestStreak} 天`}
              prev={prevWeek.meals.totalMeals > 0 ? `最长 ${prevWeek.meals.longestStreak} 天` : null}
              prevMissing={prevWeek.meals.totalMeals === 0}
              diff={diff.mealStreak} fmtDiff={fmtCountDiff('天')} />
          </>
        )}
      </WeekGroup>
      {hasDist && (
        <WeekGroup title="分布">
          {week.meals.totalMeals > 0 && (
            <div className="py-1.5">
              <p className="text-sm text-ink/60">餐次构成</p>
              <p className="mt-0.5 text-sm">本周 {mealParts(week.meals)}</p>
              <p className="text-xs text-ink/45">{prevWeek.meals.totalMeals > 0 ? `上周 ${mealParts(prevWeek.meals)}` : '上周无记录'}</p>
            </div>
          )}
          {week.sleep.qualityAvg !== null && (
            <DiffRow label="睡眠质量周平均（主观自评）" cur={fmtLevel(week.sleep.qualityAvg)}
              prev={prevWeek.sleep.qualityAvg !== null ? fmtLevel(prevWeek.sleep.qualityAvg) : null}
              prevMissing={prevWeek.sleep.qualityAvg === null}
              diff={diff.sleepQualityAvg} fmtDiff={fmtLevelDiff} />
          )}
          {week.sleep.wakeAvg !== null && (
            <DiffRow label="起床后精神状态周平均（主观自评）" cur={fmtLevel(week.sleep.wakeAvg)}
              prev={prevWeek.sleep.wakeAvg !== null ? fmtLevel(prevWeek.sleep.wakeAvg) : null}
              prevMissing={prevWeek.sleep.wakeAvg === null}
              diff={diff.wakeFeelingAvg} fmtDiff={fmtLevelDiff} />
          )}
          {week.body.energyAvg !== null && (
            <DiffRow label="精力周平均（主观自评）" cur={fmtLevel(week.body.energyAvg)}
              prev={prevWeek.body.energyAvg !== null ? fmtLevel(prevWeek.body.energyAvg) : null}
              prevMissing={prevWeek.body.energyAvg === null}
              diff={diff.energyAvg} fmtDiff={fmtLevelDiff} />
          )}
          {week.body.comfortAvg !== null && (
            <DiffRow label="身体舒适周平均（主观自评）" cur={fmtLevel(week.body.comfortAvg)}
              prev={prevWeek.body.comfortAvg !== null ? fmtLevel(prevWeek.body.comfortAvg) : null}
              prevMissing={prevWeek.body.comfortAvg === null}
              diff={diff.comfortAvg} fmtDiff={fmtLevelDiff} />
          )}
          {week.body.fatigueAvg !== null && (
            <DiffRow label="疲劳感周平均（主观自评）" cur={fmtLevel(week.body.fatigueAvg)}
              prev={prevWeek.body.fatigueAvg !== null ? fmtLevel(prevWeek.body.fatigueAvg) : null}
              prevMissing={prevWeek.body.fatigueAvg === null}
              diff={diff.fatigueAvg} fmtDiff={fmtLevelDiff} />
          )}
        </WeekGroup>
      )}
    </Panel>
  );
}

type PeriodView = 'day' | 'week' | 'month';
/** 周聚合取近 12 周、月聚合取近 6 个月，向前多查一段保证首个周期完整 */
const AGG_DAYS = 200;

const fmtClockFromNoon = (mins: number) => {
  const t = (Math.round(mins) + 720) % 1440;
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
};
const fmtClockFromMidnight = (mins: number) => {
  const t = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
};

export function TrendsScreen() {
  const [n, setN] = useState<7 | 30>(7);
  const [sleepView, setSleepView] = useState<PeriodView>('day');
  const [exView, setExView] = useState<PeriodView>('day');
  const [weekOffset, setWeekOffset] = useState(0);
  const end = today();
  const rows = useLiveQuery(() => queryRecords({ from: addDays(end, -(n - 1)), to: end }), [n, end]);
  const health = useLiveQuery(() => healthDaysInRange(addDays(end, -(n - 1)), end), [n, end]);
  // 每周报告（v0.9.0）：所看周 + 上周共 14 天，独立于近 7/30 天范围
  const reportStart = addDays(weekStartOf(end), weekOffset * 7);
  const reportFrom = addDays(reportStart, -7);
  const reportTo = addDays(reportStart, 6);
  const reportRows = useLiveQuery(() => queryRecords({ from: reportFrom, to: reportTo }), [reportFrom, reportTo]);
  const reportHealth = useLiveQuery(() => healthDaysInRange(reportFrom, reportTo), [reportFrom, reportTo]);
  const aggFrom = addDays(end, -(AGG_DAYS - 1));
  const sleepRowsWide = useLiveQuery(() => queryRecords({ from: aggFrom, to: end, kinds: ['sleep'] }), [end]);
  const exRowsWide = useLiveQuery(() => queryRecords({ from: aggFrom, to: end, kinds: ['exercise'] }), [end]);
  const healthWide = useLiveQuery(() => healthDaysInRange(aggFrom, end), [end]);
  if (!rows || !health || !sleepRowsWide || !exRowsWide || !healthWide || !reportRows || !reportHealth) return null;
  const weekReport = summarizeWeekReport(reportRows, reportHealth, reportStart);
  const t = computeTrends(rows, end, n, health);
  const s = summarize(t.sleepMinutes);
  const e = summarize(t.exerciseMinutes);
  const en = t.energy.filter((p) => p.value !== null).length;
  const mstats = mealStats(rows, addDays(end, -(n - 1)), end);
  const weightPoints = healthPoints(health, end, n, (d) => d.weightKg);
  const wp = summarize(weightPoints);
  const wVals = weightPoints.map((p) => p.value).filter((v): v is number => v !== null);
  const stepsPoints = healthPoints(health, end, n, (d) => d.steps);
  const sp = summarize(stepsPoints);
  // 睡眠周 / 月聚合：宽窗口逐日（统一口径）→ 分周期求有记录日平均
  const dailyWide = mergedSleepMinutes(sleepRowsWide, healthWide, dateRange(aggFrom, end));
  const weekBuckets = aggregateByWeek(dailyWide).slice(-12);
  const monthBuckets = aggregateByMonth(dailyWide).slice(-6);
  const weekHas = weekBuckets.some((b) => b.avg !== null);
  const monthHas = monthBuckets.some((b) => b.avg !== null);
  // 运动周 / 月聚合（v0.8.0）：宽窗口逐日（统一口径：手记优先 + 导入补位）→ 分周期求有记录日平均，与睡眠同款
  const exDailyWide = mergedExerciseMinutes(exRowsWide, healthWide, dateRange(aggFrom, end));
  const exWeekBuckets = aggregateByWeek(exDailyWide).slice(-12);
  const exMonthBuckets = aggregateByMonth(exDailyWide).slice(-6);
  const exWeekHas = exWeekBuckets.some((b) => b.avg !== null);
  const exMonthHas = exMonthBuckets.some((b) => b.avg !== null);
  const exNote = exView === 'day'
    ? (e.daysWithData ? `${n} 天中 ${e.daysWithData} 天有记录 · 合计 ${e.total} 分钟（手记优先，无手记时用苹果健康导入补位）` : '这段时间没有运动时长记录')
    : exView === 'week'
      ? '近 12 周 · 每根柱是该周有记录日的平均时长，虚线是期间总平均（手记优先，导入补位）'
      : '近 6 个月 · 每根柱是该月有记录日的平均时长，虚线是期间总平均（手记优先，导入补位）';
  const qualityDays = t.sleepQuality.filter((p) => p.value !== null).length;
  const wakeDays = t.wakeFeeling.filter((p) => p.value !== null).length;
  const moments = sleepMoments(rows, health, end, n);
  const momentDays = moments.bed.filter((p) => p.minutes !== null).length + moments.wake.filter((p) => p.minutes !== null).length;
  const sleepNote = sleepView === 'day'
    ? (s.daysWithData ? `${n} 天中 ${s.daysWithData} 天有记录 · 有记录日平均 ${formatMinutes(s.avg)}（手记优先，无手记时用苹果健康导入补位）` : '这段时间没有睡眠时长记录')
    : sleepView === 'week'
      ? '近 12 周 · 每根柱是该周有记录日的平均时长，虚线是期间总平均（手记优先，导入补位）'
      : '近 6 个月 · 每根柱是该月有记录日的平均时长，虚线是期间总平均（手记优先，导入补位）';
  return (
    <div className="space-y-4">
      <WeekReportView report={weekReport} offset={weekOffset} onShift={(delta) => setWeekOffset((o) => Math.min(0, o + delta))} />
      <div className="flex gap-2">
        {([7, 30] as const).map((x) => <button key={x} className={n === x ? 'chip-on' : 'chip'} onClick={() => setN(x)}>近 {x} 天</button>)}
      </div>
      <Panel title="睡眠时长" note={sleepNote}>
        <div className="mb-2 flex gap-2">
          {([['day', '逐日'], ['week', '按周'], ['month', '按月']] as [PeriodView, string][]).map(([v, label]) => (
            <button key={v} className={sleepView === v ? 'chip-on' : 'chip'} onClick={() => setSleepView(v)} aria-pressed={sleepView === v}>{label}</button>
          ))}
        </div>
        {sleepView === 'day' && <BarChart points={t.sleepMinutes} color="#5856d6" unitFmt={(v) => `${(v / 60).toFixed(1)}h`} label="睡眠时长趋势" mean={s.avg} />}
        {sleepView === 'week' && (weekHas
          ? <PeriodChart buckets={weekBuckets} color="#5856d6" unitFmt={(v) => `${(v / 60).toFixed(1)}h`} label="睡眠时长周平均" />
          : <p className="py-3 text-sm text-ink/40">近 12 周没有睡眠时长记录</p>)}
        {sleepView === 'month' && (monthHas
          ? <PeriodChart buckets={monthBuckets} color="#5856d6" unitFmt={(v) => `${(v / 60).toFixed(1)}h`} label="睡眠时长月平均" />
          : <p className="py-3 text-sm text-ink/40">近 6 个月没有睡眠时长记录</p>)}
      </Panel>
      {qualityDays > 0 && (
        <Panel title="睡眠质量（主观自评）" note={`${qualityDays} 天有自评 · 1~5 分是你自己的感受，不是医学指标`}>
          <DotChart points={t.sleepQuality} color="#5856d6" label="睡眠质量自评趋势" />
        </Panel>
      )}
      {wakeDays > 0 && (
        <Panel title="起床后精神状态（主观自评）" note={`${wakeDays} 天有自评 · 1~5 分是你自己的感受，不是医学指标`}>
          <DotChart points={t.wakeFeeling} color="#64d2ff" label="起床后精神状态自评趋势" />
        </Panel>
      )}
      {momentDays > 0 && (
        <Panel title="入睡 / 起床时刻" note={`近 ${n} 天的时刻分布 · 手记优先，无手记时用苹果健康导入补位`}>
          <p className="mb-1 text-xs text-ink/45">入睡时刻</p>
          <ScatterChart points={moments.bed} color="#5856d6" label="入睡时刻分布" fmtAxis={fmtClockFromNoon} />
          <p className="mb-1 mt-2 text-xs text-ink/45">起床时刻</p>
          <ScatterChart points={moments.wake} color="#ff9500" label="起床时刻分布" fmtAxis={fmtClockFromMidnight} />
        </Panel>
      )}
      <Panel title="运动时长" note={exNote}>
        <div className="mb-2 flex gap-2">
          {([['day', '逐日'], ['week', '按周'], ['month', '按月']] as [PeriodView, string][]).map(([v, label]) => (
            <button key={v} className={exView === v ? 'chip-on' : 'chip'} onClick={() => setExView(v)} aria-pressed={exView === v}>{label}</button>
          ))}
        </div>
        {exView === 'day' && <BarChart points={t.exerciseMinutes} color="#34c759" unitFmt={(v) => `${v}′`} label="运动时长趋势" />}
        {exView === 'week' && (exWeekHas
          ? <PeriodChart buckets={exWeekBuckets} color="#34c759" unitFmt={(v) => `${Math.round(v)}′`} label="运动时长周平均" />
          : <p className="py-3 text-sm text-ink/40">近 12 周没有运动时长记录</p>)}
        {exView === 'month' && (exMonthHas
          ? <PeriodChart buckets={exMonthBuckets} color="#34c759" unitFmt={(v) => `${Math.round(v)}′`} label="运动时长月平均" />
          : <p className="py-3 text-sm text-ink/40">近 6 个月没有运动时长记录</p>)}
      </Panel>
      <Panel title="体重" note={wp.daysWithData ? `${n} 天中 ${wp.daysWithData} 天有数据 · 最近 ${wVals[wVals.length - 1]} 公斤（来自手动记录或苹果健康导入）` : '这段时间没有体重数据（可在今日页点体重卡记录，或导入苹果健康数据）'}>
        <WeightChart points={weightPoints} label="体重趋势" />
      </Panel>
      {sp.daysWithData > 0 && (
        <Panel title="步数" note={`${n} 天中 ${sp.daysWithData} 天有数据 · 有数据日平均 ${sp.avg} 步（来自苹果健康导入）`}>
          <BarChart points={stepsPoints} color="#ff9500" unitFmt={(v) => `${v}`} label="步数趋势" />
        </Panel>
      )}
      <Panel title="精力（主观自评）" note={en ? `${en} 天有自评 · 1~5 分是你自己的感受，不是医学指标` : '这段时间没有精力自评'}>
        <DotChart points={t.energy} color="#ff9500" label="精力自评趋势" />
      </Panel>
      <Panel title="饮食记录" note={mstats.totalMeals ? `${n} 天中 ${mstats.daysWithMeals} 天有记录 · 共 ${mstats.totalMeals} 条 · 最长连续记录 ${mstats.longestStreak} 天（只统计记录本身，不估算热量和营养）` : '这段时间没有饮食记录'}>
        <BarChart points={t.mealCount} color="#ff3b30" unitFmt={(v) => `${v}`} label="饮食记录条数" />
        {mstats.totalMeals > 0 && (
          <>
            <p className="mb-1.5 mt-3 text-xs text-ink/45">餐次分布</p>
            <div className="space-y-1.5">
              {mstats.byMealType.map((s) => (
                <div key={s.mealType} className="flex items-center gap-2 text-sm">
                  <span className="w-8 shrink-0 text-ink/60">{MEAL_LABEL[s.mealType]}</span>
                  <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-ink/10">
                    <div className="h-full rounded-full" style={{ width: `${Math.round(s.ratio * 100)}%`, background: '#ff3b30' }} />
                  </div>
                  <span className="w-[5.5rem] shrink-0 text-right text-ink/60">{s.count} 条 · {Math.round(s.ratio * 100)}%</span>
                </div>
              ))}
            </div>
            {mstats.topFoods.length > 0 && (
              <>
                <p className="mb-1.5 mt-3 text-xs text-ink/45">常吃的食物（按记录次数统计，与营养无关）</p>
                <div className="flex flex-wrap gap-1.5">
                  {mstats.topFoods.map((f) => (
                    <span key={f.name} className="rounded-full bg-ink/5 px-2.5 py-1 text-sm">{f.name}<span className="ml-1 text-ink/40">×{f.count}</span></span>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </Panel>
      <p className="px-2 text-center text-xs text-ink/40">没有记录的日子保持空白，不补数据、不连线推算。</p>
    </div>
  );
}
