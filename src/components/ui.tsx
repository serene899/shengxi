import { useEffect, useRef, useState, type PointerEvent as PE, type ReactNode } from 'react';
import { db } from '../lib/db';
import type { Level } from '../lib/types';

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  // iPhone Safari 弹出键盘时，fixed 层仍按布局视口计算，保存按钮会被挡住。
  // 只在 visualViewport 明显缩小（键盘弹出）时改用可视区域高度，避免测试/桌面把高度写成 0。
  const [inset, setInset] = useState<{ top: number; height: number } | null>(null);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const dragYRef = useRef(0);
  const dragRef = useRef<{ startY: number; lastY: number; lastT: number; active: boolean; vel: number } | null>(null);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const viewport = window.visualViewport;
    const update = () => {
      if (!viewport) { setInset(null); return; }
      const keyboard = viewport.height < window.innerHeight - 8 || viewport.offsetTop > 0;
      setInset(keyboard ? { top: viewport.offsetTop, height: viewport.height } : null);
    };
    update();
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
    };
  }, [onClose]);

  const onHandlePointerDown = (e: PE) => {
    if (e.button > 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    dragRef.current = { startY: e.clientY, lastY: e.clientY, lastT: performance.now(), active: true, vel: 0 };
    setDragging(true);
  };
  const onHandlePointerMove = (e: PE) => {
    const d = dragRef.current;
    if (!d?.active) return;
    const now = performance.now();
    const dy = Math.max(0, e.clientY - d.startY);
    const dt = Math.max(1, now - d.lastT);
    d.vel = (e.clientY - d.lastY) / dt;
    d.lastY = e.clientY;
    d.lastT = now;
    dragYRef.current = dy;
    setDragY(dy);
  };
  const endDrag = () => {
    const d = dragRef.current;
    if (!d?.active) return;
    d.active = false;
    setDragging(false);
    const dy = dragYRef.current;
    const shouldClose = dy > 120 || d.vel > 0.65;
    if (shouldClose) {
      dragYRef.current = Math.max(dy, 280);
      setDragY(Math.max(dy, 280));
      window.setTimeout(() => onClose(), 180);
    } else {
      dragYRef.current = 0;
      setDragY(0);
    }
  };

  const panelStyle: { transform?: string; transition?: string } = {
    transform: dragY ? `translateY(${dragY}px)` : undefined,
    transition: dragging ? 'none' : 'transform 0.38s cubic-bezier(0.32, 0.72, 0.24, 1)',
  };

  return (
    <div
      className={inset ? 'fixed z-40 flex items-end justify-center' : 'fixed inset-0 z-40 flex items-end justify-center'}
      style={inset ? { top: inset.top, height: inset.height, left: 0, right: 0 } : undefined}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="sheet-backdrop absolute inset-0 bg-black/35"
        style={{ opacity: Math.max(0.15, 1 - dragY / 420) }}
        onClick={onClose}
      />
      <div
        ref={panelRef}
        className="sheet-panel glass-sheet relative w-full max-w-lg max-h-[92%] overflow-y-auto overscroll-contain rounded-t-[28px] rounded-b-none pb-safe"
        style={panelStyle}
      >
        <div
          className="sticky top-0 z-10 px-5 pb-3 pt-1.5"
          style={{ background: 'var(--glass-fill-strong)', backdropFilter: 'blur(32px) saturate(1.7)', WebkitBackdropFilter: 'blur(32px) saturate(1.7)', touchAction: 'none' }}
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <div className="mx-auto mb-2.5 h-[5px] w-9 rounded-full bg-ink/20" aria-hidden />
          <div className="flex items-center justify-between">
            <h2 className="text-[17px] font-semibold tracking-tight">{title}</h2>
            <button type="button" className="btn-ghost min-h-[44px] px-3 text-[15px] text-sage-700" onClick={onClose} aria-label="关闭">完成</button>
          </div>
        </div>
        <div className="px-5 pb-6">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  // 不用 <label> 包裹整块：里面若有多个按钮（如餐次），第一个按钮的无障碍名称会被污染。
  return (
    <div className="mb-4">
      <div className="label">{label}</div>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink/50">{hint}</span>}
    </div>
  );
}

export function Chips<T extends string>({ options, value, onChange, labels, allowEmpty = false }: {
  options: T[]; value: T | undefined; onChange: (v: T | undefined) => void; labels?: Record<string, string>; allowEmpty?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          type="button"
          key={o}
          className={value === o ? 'chip-on' : 'chip'}
          aria-pressed={value === o}
          onClick={() => onChange(value === o && allowEmpty ? undefined : o)}
        >
          {labels?.[o] ?? o}
        </button>
      ))}
    </div>
  );
}

/** 主观 1~5 自评。再点一次可取消。 */
export function LevelPicker({ label, value, onChange, low, high }: {
  label: string; value: Level | undefined; onChange: (v: Level | undefined) => void; low: string; high: string;
}) {
  return (
    <fieldset className="mb-4">
      <legend className="label">{label} <span className="text-xs text-ink/40">（主观感受）</span></legend>
      <div className="flex gap-2" role="radiogroup" aria-label={label}>
        {([1, 2, 3, 4, 5] as Level[]).map((n) => (
          <button
            type="button"
            key={n}
            role="radio"
            aria-checked={value === n}
            aria-label={`${label} ${n}`}
            className={`flex-1 min-h-[44px] rounded-xl border text-base transition-transform duration-150 [transition-timing-function:var(--ease-spring-soft)] active:scale-[0.96] ${value === n ? 'bg-body text-white border-body' : 'border-ink/10 bg-[rgb(var(--c-card))] dark:border-white/15'}`}
            onClick={() => onChange(value === n ? undefined : n)}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-xs text-ink/45"><span>1 {low}</span><span>{high} 5</span></div>
    </fieldset>
  );
}

export function PhotoThumb({ photoId, className = 'h-16 w-16' }: { photoId: string; className?: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let u: string | undefined;
    let alive = true;
    db.photos.get(photoId).then((p) => {
      if (p && alive) {
        u = URL.createObjectURL(p.blob);
        setUrl(u);
      }
    });
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [photoId]);
  if (!url) return <div className={`${className} rounded-xl bg-ink/5`} />;
  return <img src={url} alt="饮食照片" className={`${className} rounded-xl object-cover`} />;
}

export function Toast({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div className="fixed inset-x-0 bottom-[7.5rem] z-50 flex justify-center px-6 pointer-events-none" role="status">
      {/* v0.4.4 修复：旧样式 bg-ink/90 + text-white 在深色模式下 ink 令牌翻转为近白色 → 白底白字看不见；
          改用固定中性色（深色底/白字，浅色模式反之），两模式都保持高对比。
          v0.9.3 注：Toast 本轮不玻璃化——此高对比实色样式有单测锁定（tests/unit），且实色更保对比 */}
      <div className="rounded-full bg-neutral-900/90 px-4 py-2 text-sm text-white shadow-lg dark:bg-neutral-100/95 dark:text-neutral-900">{text}</div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-3 text-sm text-ink/40">{children}</p>;
}
