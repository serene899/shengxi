import type { HealthRecord } from '../lib/types';
import { KIND_LABEL, MEAL_LABEL } from '../lib/types';
import { formatMinutes } from '../lib/time';
import { PhotoThumb } from './ui';

const DOT: Record<HealthRecord['kind'], string> = { meal: 'bg-meal', sleep: 'bg-sleep', exercise: 'bg-exercise', body: 'bg-body' };

export function KindDot({ kind, size = 'md' }: { kind: HealthRecord['kind']; size?: 'sm' | 'md' }) {
  const dim = size === 'sm' ? 'h-1.5 w-1.5' : 'h-2.5 w-2.5';
  return <span className={`inline-block shrink-0 rounded-full ${DOT[kind]} ${dim}`} aria-hidden />;
}

/** 每类记录的系统色与图标（iOS 设置式彩色图标块） */
export const KIND_TILE: Record<HealthRecord['kind'], { hex: string; icon: string }> = {
  meal: { hex: '#ff3b30', icon: '🍚' },
  sleep: { hex: '#5856d6', icon: '🌙' },
  exercise: { hex: '#34c759', icon: '🏃' },
  body: { hex: '#af52de', icon: '🌿' },
};

export function KindTile({ kind, size = 40 }: { kind: HealthRecord['kind']; size?: number }) {
  const t = KIND_TILE[kind];
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-[12px]"
      style={{ width: size, height: size, background: `${t.hex}24`, fontSize: size * 0.48 }}
      aria-hidden
    >
      {t.icon}
    </span>
  );
}

function lines(r: HealthRecord, showKind: boolean): { title: string; sub: string[] } {
  switch (r.kind) {
    case 'meal':
      return { title: `${MEAL_LABEL[r.mealType]}${r.foodName ? ` · ${r.foodName}` : ''}`, sub: [r.time ?? '', r.note ?? ''].filter(Boolean) };
    case 'sleep': {
      const t = r.bedAt || r.wakeAt ? `${r.bedAt ? r.bedAt.slice(11) : '—'} → ${r.wakeAt ? r.wakeAt.slice(11) : '—'}` : '';
      const dur = r.durationMinutes ? formatMinutes(r.durationMinutes) : '';
      // v0.6.0 新字段：有才显示，只报数字与次数，不加任何评价词
      const stats = [
        r.sleepQuality ? `睡眠质量 ${r.sleepQuality}/5` : '',
        r.wakeFeeling ? `起床精神 ${r.wakeFeeling}/5` : '',
        r.nightAwakenings !== undefined ? `夜间醒来 ${r.nightAwakenings} 次` : '',
      ].filter(Boolean).join(' · ');
      return {
        title: showKind ? (dur || '睡眠记录') : `睡眠${dur ? ` · ${dur}` : ''}`,
        sub: [t, r.durationSource === 'manual' ? '手动填写时长' : '', stats, r.feelingTag ?? '', r.feeling ?? ''].filter(Boolean),
      };
    }
    case 'exercise': {
      // v0.8.0：有开始 / 结束时间时在标题里如实呈现时段（只报时间，不与时长互相推导）
      const span = r.startTime && r.endTime ? `${r.startTime}–${r.endTime}` : r.startTime ? `${r.startTime} 开始` : r.endTime ? `${r.endTime} 结束` : '';
      return {
        title: `${r.exerciseType ?? '运动'}${span ? ` · ${span}` : ''}${r.durationMinutes ? ` · ${r.durationMinutes} 分钟` : ''}`,
        sub: [r.feeling ?? ''].filter(Boolean),
      };
    }
    case 'body': {
      const s = [
        r.energy ? `精力 ${r.energy}/5` : '',
        r.comfort ? `舒适 ${r.comfort}/5` : '',
        r.fatigue ? `疲劳 ${r.fatigue}/5` : '',
      ].filter(Boolean).join(' · ');
      return {
        title: showKind ? (s ? `${s}（主观）` : '心理状态') : '心理状态',
        sub: [!showKind && s ? `${s}（主观）` : '', r.bodyFeeling ?? '', r.dailyNote ? `备注：${r.dailyNote}` : ''].filter(Boolean),
      };
    }
  }
}

export function RecordCard({ r, onEdit, onDelete, showKind = false }: {
  r: HealthRecord; onEdit?: () => void; onDelete?: () => void; showKind?: boolean;
}) {
  const { title, sub } = lines(r, showKind);
  return (
    <div className="flex items-start gap-3 py-3" data-testid={`record-${r.kind}`}>
      <div className="pt-0.5"><KindTile kind={r.kind} /></div>
      <button type="button" className="min-w-0 flex-1 text-left" onClick={onEdit} aria-label={`编辑 ${title}`}>
        <div className="font-medium break-words">{showKind && <span className="mr-1 text-xs text-ink/40">{KIND_LABEL[r.kind]}</span>}{title}</div>
        {sub.map((s, i) => <div key={i} className="text-sm text-ink/55 break-words whitespace-pre-wrap">{s}</div>)}
      </button>
      {r.kind === 'meal' && r.photoId && <PhotoThumb photoId={r.photoId} className="h-12 w-12 shrink-0" />}
      {onDelete && (
        <button type="button" className="shrink-0 min-h-[44px] min-w-[44px] px-1 text-sm text-red-700/80 dark:text-red-400/90" onClick={onDelete} aria-label="删除">删除</button>
      )}
    </div>
  );
}
