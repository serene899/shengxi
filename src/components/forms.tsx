import { useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { BodyRecord, ExerciseRecord, HealthRecord, Level, MealRecord, MealType, RecordKind, SleepRecord } from '../lib/types';
import { EXERCISE_PRESETS, KIND_LABEL, LEVEL_TEXT, MEAL_LABEL, MEAL_TYPES, SLEEP_TAGS } from '../lib/types';
import { saveBody, saveExercise, saveMeal, saveSleep } from '../lib/records';
import { aggregateFrequentFoods, inferMealType, type FrequentFood } from '../lib/frequent';
import { queryRecords } from '../lib/history';
import { computeSleep, formatMinutes, isDate, nowTime, today } from '../lib/time';
import { compressImage } from '../lib/image';
import { Chips, Field, LevelPicker, PhotoThumb, Sheet } from './ui';

interface Props<T> {
  date: string;
  initial?: T;
  onDone: (msg: string, savedDate?: string) => void;
}

function useSaver(onDone: (m: string, savedDate?: string) => void) {
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, savedDate?: string) => {
    setErr(undefined);
    setBusy(true);
    try {
      await fn();
      onDone('已保存', savedDate);
    } catch (e) {
      setErr((e as Error).message || '保存失败');
    } finally {
      setBusy(false);
    }
  };
  return { err, busy, run };
}

function SaveBar({ busy, err, label = '保存' }: { busy: boolean; err?: string; label?: string }) {
  return (
    <div className="sheet-savebar sticky bottom-0 z-10 -mx-5 mt-2 px-5 pt-3 pb-3">
      {err && <p className="mb-3 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-400" role="alert">{err}</p>}
      <button type="submit" className="btn-primary w-full" disabled={busy}>{busy ? '保存中…' : label}</button>
      <p className="mt-2 text-center text-xs text-ink/40">每一项都可以不填，留空就保持空白</p>
    </div>
  );
}

function defaultMealType(): MealType {
  const h = new Date().getHours();
  if (h >= 5 && h < 10) return 'breakfast';
  if (h >= 10 && h < 15) return 'lunch';
  if (h >= 17 && h < 21) return 'dinner';
  return 'snack';
}

export function MealForm({ date, initial, onDone }: Props<MealRecord>) {
  const [d, setD] = useState(initial?.date ?? date);
  const [mealType, setMealType] = useState<MealType>(initial?.mealType ?? defaultMealType());
  const [foodName, setFoodName] = useState(initial?.foodName ?? '');
  const [time, setTime] = useState(initial?.time ?? (initial ? '' : nowTime()));
  const [note, setNote] = useState(initial?.note ?? '');
  const [photoId, setPhotoId] = useState(initial?.photoId);
  const [photo, setPhoto] = useState<{ blob: Blob; mime: string; width?: number; height?: number; url: string }>();
  const [photoErr, setPhotoErr] = useState<string>();
  const fileRef = useRef<HTMLInputElement>(null);
  const { err, busy, run } = useSaver(onDone);
  // 常用食物（v0.5.0 一键重记）：纯读历史饮食记录聚合，新建记录时才出现
  const allMeals = useLiveQuery(() => queryRecords({ kinds: ['meal'] }), []);
  const frequent = useMemo(() => (allMeals ? aggregateFrequentFoods(allMeals) : []), [allMeals]);
  const quickLog = (f: FrequentFood) => {
    // 餐次：记在今天时按当前时段推断；补记别的日期时沿用这个食物上次的餐次
    const mt = d === today() ? inferMealType() : f.lastMealType;
    run(() => saveMeal({ date: d, mealType: mt, foodName: f.name, time: nowTime() }), d);
  };

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setPhotoErr(undefined);
    try {
      const c = await compressImage(f);
      setPhoto({ ...c, url: URL.createObjectURL(c.blob) });
    } catch (e) {
      setPhotoErr((e as Error).message || '这张照片无法读取，请换一张');
    }
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); run(() => saveMeal({ id: initial?.id, createdAt: initial?.createdAt, tz: initial?.tz, date: d, mealType, foodName, time, note, photoId: photo ? undefined : photoId }, photo), d); }}>
      {!initial && frequent.length > 0 && (
        <div className="mb-4">
          <span className="label">常用食物 · 点一下直接记一笔</span>
          <div className="flex flex-wrap gap-2">
            {frequent.map((f) => (
              <button key={f.name} type="button" className="chip" disabled={busy} onClick={() => quickLog(f)} aria-label={`一键重记 ${f.name}`}>
                {f.name}
                <span className="ml-1 text-ink/40">×{f.count}</span>
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-ink/40">餐次按现在的时间推断、时间为当前时刻；记错了可以在记录里改。</p>
        </div>
      )}
      <Field label="餐次">
        <Chips options={MEAL_TYPES} value={mealType} onChange={(v) => v && setMealType(v)} labels={MEAL_LABEL} />
      </Field>
      <Field label="吃了什么">
        <input className="field" value={foodName} onChange={(e) => setFoodName(e.target.value)} placeholder="例如：燕麦粥、鸡蛋" maxLength={100} enterKeyHint="done" aria-label="吃了什么" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="日期"><input type="date" className="field" value={d} onChange={(e) => isDate(e.target.value) && setD(e.target.value)} aria-label="日期" /></Field>
        <Field label="时间"><input type="time" className="field" value={time} onChange={(e) => setTime(e.target.value)} aria-label="时间" /></Field>
      </div>
      {/* 饮食感受显性化（v0.7.0，D5）：只改标签与占位提示，底层仍是 note 字段，不加字段、不结构化 */}
      <Field label="饮食感受">
        <textarea className="field min-h-[72px]" value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：吃完有点撑 / 很满足 / 胃不舒服" maxLength={2000} aria-label="饮食感受" />
      </Field>
      <div className="mb-4">
        <span className="label">照片（可选，只保存在本机）</span>
        <div className="flex flex-wrap items-center gap-3">
          {photo ? <img src={photo.url} alt="新照片" className="h-16 w-16 rounded-xl object-cover" /> : photoId ? <PhotoThumb photoId={photoId} /> : null}
          <button type="button" className="btn-ghost" onClick={() => fileRef.current?.click()}>{photo || photoId ? '更换照片' : '拍照 / 选照片'}</button>
          {(photo || photoId) && <button type="button" className="btn-ghost" onClick={() => { setPhoto(undefined); setPhotoId(undefined); }}>移除</button>}
        </div>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
        {photoErr && <p className="mt-1 text-sm text-red-700 dark:text-red-400">{photoErr}</p>}
      </div>
      <SaveBar busy={busy} err={err} />
    </form>
  );
}

function splitTime(ldt?: string) {
  return ldt ? ldt.split('T')[1] : '';
}

/** 次数步进器（v0.6.0，夜间醒来次数用）：未记录 → 点「＋」从 0 次起；0 次再点「−」回到未记录 */
function CountStepper({ label, value, onChange, max = 20 }: {
  label: string; value: number | undefined; onChange: (v: number | undefined) => void; max?: number;
}) {
  return (
    <div className="mb-4">
      <div className="label">{label} <span className="text-xs text-ink/40">（可选）</span></div>
      <div className="flex items-center gap-3">
        <button
          type="button" className="chip min-h-[44px] min-w-[44px] text-lg" aria-label={`${label}减少`}
          disabled={value === undefined}
          onClick={() => onChange(value !== undefined && value > 0 ? value - 1 : undefined)}
        >−</button>
        <span className="min-w-[4.5rem] text-center text-base" aria-live="polite">{value === undefined ? '未记录' : `${value} 次`}</span>
        <button
          type="button" className="chip min-h-[44px] min-w-[44px] text-lg" aria-label={`${label}增加`}
          disabled={value !== undefined && value >= max}
          onClick={() => onChange(value === undefined ? 0 : Math.min(max, value + 1))}
        >＋</button>
        {value !== undefined && <button type="button" className="btn-ghost px-2 text-sm" onClick={() => onChange(undefined)}>清除</button>}
      </div>
    </div>
  );
}

export function SleepForm({ date, initial, onDone }: Props<SleepRecord>) {
  const [d, setD] = useState(initial?.date ?? date);
  const [bedTime, setBed] = useState(splitTime(initial?.bedAt));
  const [wakeTime, setWake] = useState(splitTime(initial?.wakeAt));
  const [manual, setManual] = useState(initial?.durationSource === 'manual' && initial.durationMinutes ? String(initial.durationMinutes / 60) : '');
  const [feeling, setFeeling] = useState(initial?.feeling ?? '');
  const [tag, setTag] = useState<string | undefined>(initial?.feelingTag);
  const [awakenings, setAwakenings] = useState<number | undefined>(initial?.nightAwakenings);
  const [quality, setQuality] = useState<Level | undefined>(initial?.sleepQuality);
  const [wakeFeel, setWakeFeel] = useState<Level | undefined>(initial?.wakeFeeling);
  const { err, busy, run } = useSaver(onDone);
  const computed = useMemo(() => (bedTime && wakeTime ? computeSleep(d, bedTime, wakeTime) : null), [d, bedTime, wakeTime]);
  const both = !!(bedTime && wakeTime);

  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      const hours = manual.trim() ? Number(manual) : undefined;
      run(() => saveSleep({
        id: initial?.id, createdAt: initial?.createdAt, tz: initial?.tz, date: d, bedTime, wakeTime, feeling, feelingTag: tag,
        nightAwakenings: awakenings, sleepQuality: quality, wakeFeeling: wakeFeel,
        manualMinutes: !both && hours !== undefined ? (Number.isFinite(hours) ? Math.round(hours * 60) : NaN) : undefined,
      }), d);
    }}>
      <Field label="起床日期" hint="睡眠记在起床当天">
        <input type="date" className="field" value={d} onChange={(e) => isDate(e.target.value) && setD(e.target.value)} aria-label="起床日期" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="入睡时间"><input type="time" className="field" value={bedTime} onChange={(e) => setBed(e.target.value)} aria-label="入睡时间" /></Field>
        <Field label="起床时间"><input type="time" className="field" value={wakeTime} onChange={(e) => setWake(e.target.value)} aria-label="起床时间" /></Field>
      </div>
      <div className="mb-4 rounded-xl bg-sleep/10 px-3 py-2 text-sm" data-testid="sleep-duration">
        {both
          ? computed
            ? <>睡眠时长：<b>{formatMinutes(computed.durationMinutes)}</b>{computed.bedAt.slice(0, 10) !== d && <span className="text-ink/50">（前一天 {bedTime} 入睡）</span>}</>
            : '入睡和起床时间相同，无法计算'
          : '填写入睡和起床时间后自动计算时长'}
      </div>
      {!both && (
        <Field label="或直接填写时长（小时）" hint="例如 7.5。只在没有填两个时间时使用">
          <input className="field" inputMode="decimal" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="可选" aria-label="或直接填写时长（小时）" />
        </Field>
      )}
      <CountStepper label="夜间醒来次数" value={awakenings} onChange={setAwakenings} />
      <LevelPicker label="睡眠质量" value={quality} onChange={setQuality} low="很差" high="很好" />
      <LevelPicker label="起床后精神状态" value={wakeFeel} onChange={setWakeFeel} low="很困倦" high="精神饱满" />
      <Field label="睡眠感受（主观）">
        <Chips options={SLEEP_TAGS} value={tag} onChange={setTag} allowEmpty />
      </Field>
      <Field label="补充描述">
        <textarea className="field min-h-[64px]" value={feeling} onChange={(e) => setFeeling(e.target.value)} placeholder="可选" maxLength={2000} aria-label="补充描述" />
      </Field>
      <SaveBar busy={busy} err={err} />
    </form>
  );
}

export function ExerciseForm({ date, initial, onDone }: Props<ExerciseRecord>) {
  const [d, setD] = useState(initial?.date ?? date);
  const [type, setType] = useState(initial?.exerciseType ?? '');
  const [mins, setMins] = useState(initial?.durationMinutes ? String(initial.durationMinutes) : '');
  const [startTime, setStartTime] = useState(initial?.startTime ?? '');
  const [endTime, setEndTime] = useState(initial?.endTime ?? '');
  const [feeling, setFeeling] = useState(initial?.feeling ?? '');
  const { err, busy, run } = useSaver(onDone);
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      run(() => saveExercise({ id: initial?.id, createdAt: initial?.createdAt, tz: initial?.tz, date: d, exerciseType: type, durationMinutes: mins.trim() ? Number(mins) : undefined, startTime, endTime, feeling }), d);
    }}>
      <Field label="运动类型">
        <div className="mb-2 flex flex-wrap gap-2">
          {EXERCISE_PRESETS.map((p) => (
            <button type="button" key={p} className={type === p ? 'chip-on' : 'chip'} onClick={() => setType(type === p ? '' : p)}>{p}</button>
          ))}
        </div>
        <input className="field" value={type} onChange={(e) => setType(e.target.value)} placeholder="或自己填写" maxLength={100} aria-label="运动类型" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="时长（分钟）">
          <input className="field" inputMode="numeric" value={mins} onChange={(e) => setMins(e.target.value.replace(/[^\d]/g, ''))} placeholder="例如 30" aria-label="运动时长（分钟）" />
        </Field>
        <Field label="运动日期"><input type="date" className="field" value={d} onChange={(e) => isDate(e.target.value) && setD(e.target.value)} aria-label="运动日期" /></Field>
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        {[15, 30, 45, 60].map((m) => <button type="button" key={m} className={mins === String(m) ? 'chip-on' : 'chip'} onClick={() => setMins(String(m))}>{m} 分钟</button>)}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="开始时间（可选）" hint="不填也可以">
          <input type="time" className="field" value={startTime} onChange={(e) => setStartTime(e.target.value)} aria-label="运动开始时间" />
        </Field>
        <Field label="结束时间（可选）" hint="不填也可以">
          <input type="time" className="field" value={endTime} onChange={(e) => setEndTime(e.target.value)} aria-label="运动结束时间" />
        </Field>
      </div>
      <Field label="运动感受（主观）">
        <textarea className="field min-h-[64px]" value={feeling} onChange={(e) => setFeeling(e.target.value)} placeholder="可选，例如：微微出汗，很放松" maxLength={2000} aria-label="运动感受（主观）" />
      </Field>
      <SaveBar busy={busy} err={err} />
    </form>
  );
}

export function BodyForm({ date, initial, onDone }: Props<BodyRecord>) {
  const [d, setD] = useState(initial?.date ?? date);
  const [energy, setEnergy] = useState<Level | undefined>(initial?.energy);
  const [comfort, setComfort] = useState<Level | undefined>(initial?.comfort);
  const [fatigue, setFatigue] = useState<Level | undefined>(initial?.fatigue);
  const [bodyFeeling, setBF] = useState(initial?.bodyFeeling ?? '');
  const [dailyNote, setNote] = useState(initial?.dailyNote ?? '');
  const { err, busy, run } = useSaver(onDone);
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      run(() => saveBody({ id: initial?.id, createdAt: initial?.createdAt, tz: initial?.tz, date: d, energy, comfort, fatigue, bodyFeeling, dailyNote }), d);
    }}>
      <p className="mb-4 rounded-xl bg-body/10 px-3 py-2 text-xs leading-relaxed text-ink/70">
        以下 1~5 分是你自己的主观感受，只用于自我记录，不是医学指标，也不代表任何健康判断。
      </p>
      <LevelPicker label="精力" value={energy} onChange={setEnergy} low={LEVEL_TEXT.energy[0]} high={LEVEL_TEXT.energy[1]} />
      <LevelPicker label="身体舒适程度" value={comfort} onChange={setComfort} low={LEVEL_TEXT.comfort[0]} high={LEVEL_TEXT.comfort[1]} />
      <LevelPicker label="疲劳感" value={fatigue} onChange={setFatigue} low={LEVEL_TEXT.fatigue[0]} high={LEVEL_TEXT.fatigue[1]} />
      <Field label="身体感受">
        <textarea className="field min-h-[64px]" value={bodyFeeling} onChange={(e) => setBF(e.target.value)} placeholder="可选，例如：肩颈有点紧" maxLength={2000} aria-label="身体感受" />
      </Field>
      <Field label="每日备注">
        <textarea className="field min-h-[64px]" value={dailyNote} onChange={(e) => setNote(e.target.value)} placeholder="可选" maxLength={2000} aria-label="每日备注" />
      </Field>
      <Field label="日期"><input type="date" className="field" value={d} onChange={(e) => isDate(e.target.value) && setD(e.target.value)} aria-label="日期" /></Field>
      <SaveBar busy={busy} err={err} />
    </form>
  );
}

export function RecordSheet({ kind, date, initial, onClose, onSaved }: {
  kind: RecordKind; date: string; initial?: HealthRecord; onClose: () => void; onSaved: (msg: string, savedDate?: string) => void;
}) {
  const done = (m: string, savedDate?: string) => { onSaved(m, savedDate); onClose(); };
  const title = `${initial ? '编辑' : '记录'}${KIND_LABEL[kind]}`;
  return (
    <Sheet title={title} onClose={onClose}>
      {kind === 'meal' && <MealForm date={date} initial={initial as MealRecord} onDone={done} />}
      {kind === 'sleep' && <SleepForm date={date} initial={initial as SleepRecord} onDone={done} />}
      {kind === 'exercise' && <ExerciseForm date={date} initial={initial as ExerciseRecord} onDone={done} />}
      {kind === 'body' && <BodyForm date={date} initial={initial as BodyRecord} onDone={done} />}
    </Sheet>
  );
}
