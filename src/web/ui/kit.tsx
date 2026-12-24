/** Interface building blocks. All of them are styled in styles/ui.css and follow the user's appearance settings. */
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ButtonHTMLAttributes, InputHTMLAttributes, KeyboardEvent as ReactKeyboardEvent, PointerEvent as RPointerEvent, ReactNode, TextareaHTMLAttributes } from 'react';
import { back as goBack, Link, up } from '../lib/router.tsx';
import { motionK, useFlip, useThumb } from '../lib/motion.ts';
import { useLiquid } from '../lib/liquid.ts';
import type { Opt } from '../store/registry.ts';
import { createStore, useStore } from '../lib/store.ts';
import { getSetting } from '../store/settings.ts';
import { Icon } from './Icon.tsx';

export const cx = (...a: Array<string | false | null | undefined>): string => a.filter(Boolean).join(' ');

// ── buttons ────────────────────────────────────────────────────────────────────
type BtnProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & {
  variant?: 'primary' | 'glass' | 'ghost' | 'danger' | 'outline';
  size?: 'sm' | 'md' | 'lg';
  icon?: string;
  /** the filled weight of the icon (a favourite that is on) */
  iconFilled?: boolean;
  loading?: boolean;
  full?: boolean;
  type?: 'button' | 'submit';
};
export function Button({ variant = 'primary', size = 'md', icon, iconFilled, loading, full, children, className, disabled, type = 'button', ...rest }: BtnProps) {
  return (
    <button type={type} className={cx('btn', `btn-${variant}`, `btn-${size}`, full && 'btn-full', className)} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <Spinner size={16} /> : icon ? <Icon name={icon} size={size === 'lg' ? 21 : 18} fill={iconFilled} /> : null}
      {children ? <span>{children}</span> : null}
    </button>
  );
}

export function IconButton({ icon, label, className, size = 20, filled, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & { icon: string; label: string; size?: number; filled?: boolean }) {
  return (
    <button type="button" className={cx('icon-btn', className)} aria-label={label} title={label} {...rest}>
      <Icon name={icon} size={size} fill={filled} />
    </button>
  );
}

export function Spinner({ size = 20 }: { size?: number }) {
  return (
    <svg className="spin" width={size} height={size} viewBox="0 0 24 24" fill="none" role="status" aria-label="Загрузка">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".22" strokeWidth="2.4" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

/** Three dots that light up in turn: the loader that matches the dot-matrix look. */
export function DotLoader({ text }: { text?: string }) {
  return (
    <span className="dot-loader" role="status" aria-live="polite">
      <i />
      <i />
      <i />
      {text ? <span className="dot-loader-text">{text}</span> : null}
    </span>
  );
}

// ── form controls ──────────────────────────────────────────────────────────────
export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="switch" data-on={checked ? '1' : '0'} onClick={() => onChange(!checked)}>
      <span className="switch-knob" />
    </button>
  );
}

export function Slider({ value, min, max, step, onChange, unit, disabled, label }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; unit?: string; disabled?: boolean; label: string }) {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className="slider">
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled} aria-label={label} style={{ ['--pct' as string]: `${pct}%` }} onChange={(e) => onChange(Number(e.target.value))} />
      <output className="slider-val">
        {value}
        {unit ?? ''}
      </output>
    </div>
  );
}

export function Segmented({ options, value, onChange, label, disabled, className }: { options: Opt[]; value: string; onChange: (v: string) => void; label: string; disabled?: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  // the selected item gets a thumb that slides over to it (and the control scrolls to it when it does not fit)
  useThumb(ref, '[aria-pressed="true"]', `${value}|${options.map((o) => o.label).join('|')}`, true);
  useLiquid(ref, 'button');
  // arrows move the choice, as in the system's own segmented controls
  const keys = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'Home' ? -options.length : e.key === 'End' ? options.length : 0;
    if (!step || disabled) return;
    e.preventDefault();
    const at = options.findIndex((o) => o.value === value);
    const to = Math.min(options.length - 1, Math.max(0, at + step));
    if (to === at) return;
    ref.current?.querySelectorAll('button')[to]?.focus();
    onChange(options[to]!.value);
  };
  // when the options do not fit, the edge that has more behind it fades out (a hint that it scrolls), instead of cutting a word in half
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = (): void => {
      const more = el.scrollWidth - el.clientWidth;
      el.dataset.fade = more <= 2 ? 'none' : el.scrollLeft <= 2 ? 'end' : el.scrollLeft >= more - 2 ? 'start' : 'both';
    };
    set();
    el.addEventListener('scroll', set, { passive: true });
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', set);
      ro.disconnect();
    };
  }, [options.length]);
  return (
    <div ref={ref} className={cx('seg', className)} role="group" aria-label={label} onKeyDown={keys}>
      <span className="thumb" aria-hidden="true"><i /></span>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} disabled={disabled} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SelectBox({ options, value, onChange, label, disabled }: { options: Opt[]; value: string; onChange: (v: string) => void; label: string; disabled?: boolean }) {
  return (
    <label className="select">
      <select value={value} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
            {o.hint ? ` — ${o.hint}` : ''}
          </option>
        ))}
      </select>
      <Icon name="down" size={15} />
    </label>
  );
}

export function Chips({ options, value, onToggle, min = 0, disabled }: { options: Opt[]; value: string[]; onToggle: (next: string[]) => void; min?: number; disabled?: boolean }) {
  const toggle = (v: string): void => {
    const has = value.includes(v);
    if (has && value.length <= min) return;
    onToggle(has ? value.filter((x) => x !== v) : [...value, v]);
  };
  return (
    <div className="chips" role="group">
      {options.map((o) => (
        <button key={o.value} type="button" className="chip" aria-pressed={value.includes(o.value)} disabled={disabled} onClick={() => toggle(o.value)}>
          {value.includes(o.value) ? <Icon name="check" size={13} strokeWidth={2.6} /> : null}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Choose blocks and put them in order (up/down buttons: works the same with a finger and a keyboard). */
export function OrderList({ options, value, onChange, min = 0 }: { options: Opt[]; value: string[]; onChange: (next: string[]) => void; min?: number }) {
  const ref = useRef<HTMLUListElement>(null);
  useFlip(ref, value.join(','));
  const rest = options.filter((o) => !value.includes(o.value));
  const label = (v: string): string => options.find((o) => o.value === v)?.label ?? v;
  const move = (i: number, d: -1 | 1): void => {
    const j = i + d;
    if (j < 0 || j >= value.length) return;
    const next = [...value];
    [next[i], next[j]] = [next[j] as string, next[i] as string];
    onChange(next);
  };
  return (
    <ul ref={ref} className="order">
      {value.map((v, i) => (
        <li key={v} data-flip={v}>
          <span className="order-name">{label(v)}</span>
          <button type="button" aria-label={`${label(v)}: выше`} disabled={i === 0} onClick={() => move(i, -1)}>
            <Icon name="arrow-up" size={16} />
          </button>
          <button type="button" aria-label={`${label(v)}: ниже`} disabled={i === value.length - 1} onClick={() => move(i, 1)}>
            <Icon name="arrow-up" size={16} className="flip" />
          </button>
          <button type="button" aria-label={`${label(v)}: скрыть`} disabled={value.length <= min} onClick={() => onChange(value.filter((x) => x !== v))}>
            <Icon name="eye" size={16} />
          </button>
        </li>
      ))}
      {rest.map((o) => (
        <li key={o.value} className="off" data-flip={o.value}>
          <span className="order-name">{o.label}</span>
          <button type="button" aria-label={`${o.label}: показать`} onClick={() => onChange([...value, o.value])}>
            <Icon name="eye-off" size={16} />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function TextField({ label, hint, error, onEnter, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: string; error?: string | null; onEnter?: () => void }) {
  const id = useId();
  return (
    <div className={cx('field', error && 'has-error', className)}>
      {label ? <label htmlFor={id}>{label}</label> : null}
      <input id={id} {...rest} onKeyDown={(e) => { rest.onKeyDown?.(e); if (e.key === 'Enter' && onEnter) onEnter(); }} />
      {error ? <p className="field-msg err">{error}</p> : hint ? <p className="field-msg">{hint}</p> : null}
    </div>
  );
}

export function TextArea({ label, hint, error, className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; hint?: string; error?: string | null }) {
  const id = useId();
  return (
    <div className={cx('field', error && 'has-error', className)}>
      {label ? <label htmlFor={id}>{label}</label> : null}
      <textarea id={id} {...rest} />
      {error ? <p className="field-msg err">{error}</p> : hint ? <p className="field-msg">{hint}</p> : null}
    </div>
  );
}

// ── lists ──────────────────────────────────────────────────────────────────────
export const Group = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cx('group', className)}>{children}</div>;

export function Label({ children, right, large }: { children: ReactNode; right?: ReactNode; large?: boolean }) {
  return (
    <div className="label-row">
      <span className={cx('label', large && 'label-lg')}>{children}</span>
      {right ? <span className="label">{right}</span> : null}
    </div>
  );
}

interface RowProps {
  icon?: string;
  lead?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  to?: string;
  onClick?: () => void;
  chevron?: boolean;
  trailing?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  external?: string;
}
export function Row({ icon, lead, title, sub, value, to, onClick, chevron, trailing, danger, disabled, external }: RowProps) {
  const inner = (
    <>
      {lead ?? (icon ? <span className="row-icon"><Icon name={icon} size={18} /></span> : null)}
      <span className="row-main">
        <span className="row-title">{title}</span>
        {sub ? <span className="row-sub">{sub}</span> : null}
      </span>
      {value ? <span className="row-value">{value}</span> : null}
      {trailing}
      {chevron || (to && chevron !== false) ? <Icon name="chevron" size={16} className="row-chev" /> : external ? <Icon name="external" size={15} className="row-chev" /> : null}
    </>
  );
  const cls = cx('row', danger && 'danger');
  if (external) return <a className={cls} href={external} target="_blank" rel="noopener noreferrer">{inner}</a>;
  if (to) return <Link className={cls} to={to}>{inner}</Link>;
  if (onClick) return <button type="button" className={cls} disabled={disabled} onClick={onClick}>{inner}</button>;
  return <div className={cls}>{inner}</div>;
}

// ── states ─────────────────────────────────────────────────────────────────────
export function Empty({ icon = 'search', title, text, action }: { icon?: string; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon"><Icon name={icon} size={44} /></span>
      <h3>{title}</h3>
      {text ? <p>{text}</p> : null}
      {action}
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="empty error" role="alert">
      <span className="empty-icon"><Icon name="alert" size={44} /></span>
      <h3>Не получилось</h3>
      <p>{message}</p>
      {onRetry ? <Button variant="glass" icon="refresh" onClick={onRetry}>Повторить</Button> : null}
    </div>
  );
}

export function Skeleton({ h = 64, r }: { h?: number; r?: number }) {
  return <div className="skel" style={{ height: h, ...(r !== undefined ? { borderRadius: r } : {}) }} aria-hidden="true" />;
}

export function Notice({ kind = 'info', icon, children }: { kind?: 'info' | 'warn' | 'ok' | 'error'; icon?: string; children: ReactNode }) {
  return (
    <div className={cx('notice', `notice-${kind}`)} role={kind === 'error' ? 'alert' : undefined}>
      <Icon name={icon ?? (kind === 'warn' || kind === 'error' ? 'alert' : kind === 'ok' ? 'ok' : 'info')} size={17} />
      <div>{children}</div>
    </div>
  );
}

// ── page frame with the Apple-style collapsing title ───────────────────────────
export function Page({ title, kicker, back, right, children, className, compactTitle }: { title: string; kicker?: string; back?: string | true; right?: ReactNode; children: ReactNode; className?: string; compactTitle?: string }) {
  const [scrolled, setScrolled] = useState(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    document.title = `${title} · SOLVEX`;
    let raf = 0;
    const on = (): void => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const y = window.scrollY;
        setScrolled(y > 44);
        // how far the large title has gone: it fades out as it scrolls away, instead of vanishing with a jump
        ref.current?.style.setProperty('--prog', String(Math.min(1, Math.max(0, y / 64))));
      });
    };
    on();
    addEventListener('scroll', on, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener('scroll', on);
    };
  }, [title]);
  return (
    <main ref={ref} className={cx('page', className)}>
      <header className="bar" data-scrolled={scrolled ? '1' : '0'}>
        <div className="bar-side">
          {back ? <IconButton icon="back" label="Назад" onClick={() => (back === true ? goBack('/') : up(back))} /> : null}
        </div>
        <div className="bar-title" aria-hidden="true">{compactTitle ?? title}</div>
        <div className="bar-side end">{right}</div>
      </header>
      <div className="page-head">
        {kicker ? <div className="label">{kicker}</div> : null}
        <h1 className="h1">{title}</h1>
      </div>
      {children}
    </main>
  );
}

// ── bottom sheet ───────────────────────────────────────────────────────────────
/** the sheets that are open now; the last one is on top */
const openSheets: object[] = [];

export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title?: string; children: ReactNode; footer?: ReactNode }) {
  const [present, setPresent] = useState(open);
  const [shown, setShown] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLDivElement>(null);
  const prev = useRef<HTMLElement | null>(null);
  const drag = useRef<{ y: number; dy: number; lastY: number; lastT: number; v: number } | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (open) {
      prev.current = document.activeElement as HTMLElement | null;
      setPresent(true);
      const id = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(id);
    }
    setShown(false);
    const t = setTimeout(() => setPresent(false), 380 * motionK());
    return () => clearTimeout(t);
  }, [open]);

  // several sheets can be open at once (a question over a record): the page stays locked until the last one is gone, and Escape closes the top one only
  const token = useRef<object>({});
  useEffect(() => {
    if (!present) return;
    openSheets.push(token.current);
    document.body.classList.add('lock');
    return () => {
      const i = openSheets.indexOf(token.current);
      if (i >= 0) openSheets.splice(i, 1);
      if (openSheets.length === 0) document.body.classList.remove('lock');
    };
  }, [present]);
  useEffect(() => {
    if (!present) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && openSheets[openSheets.length - 1] === token.current) onClose();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [present, onClose]);

  useEffect(() => {
    if (shown) ref.current?.focus({ preventScroll: true });
    else if (!open) prev.current?.focus?.({ preventScroll: true });
  }, [shown, open]);

  if (!present) return null;
  const down = (e: RPointerEvent<HTMLDivElement>): void => {
    drag.current = { y: e.clientY, dy: 0, lastY: e.clientY, lastT: performance.now(), v: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: RPointerEvent<HTMLDivElement>): void => {
    const d = drag.current;
    const el = ref.current;
    if (!d || !el) return;
    const now = performance.now();
    if (now > d.lastT) d.v = (e.clientY - d.lastY) / (now - d.lastT); // px per ms, positive = downwards
    d.lastY = e.clientY;
    d.lastT = now;
    const dy = e.clientY - d.y;
    d.dy = Math.max(0, dy);
    // down: the sheet follows the finger; up: it only gives a little, like a rubber band
    const shift = dy >= 0 ? dy : -Math.min(22, Math.sqrt(-dy) * 2.4);
    el.style.transition = 'none';
    el.style.transform = `translate(-50%, ${shift}px)`;
    if (backRef.current) {
      backRef.current.style.transition = 'none';
      backRef.current.style.opacity = String(Math.max(0, 1 - d.dy / Math.max(1, el.offsetHeight)));
    }
  };
  const up = (): void => {
    const d = drag.current;
    drag.current = null;
    const el = ref.current;
    const back = backRef.current;
    if (!d || !el) return;
    const k = motionK();
    if (d.dy > 110 || d.v > 0.7) {
      // carry on downwards from where the finger let go (the CSS close animation would start from the open position)
      el.style.transition = `transform ${Math.round(340 * k)}ms var(--ease)`;
      el.style.transform = 'translate(-50%, 102%)';
      if (back) {
        back.style.transition = `opacity ${Math.round(300 * k)}ms`;
        back.style.opacity = '0';
      }
      onClose();
      return;
    }
    // not far enough: it springs back
    el.style.transition = `transform ${Math.round(520 * k)}ms var(--spring-soft)`;
    el.style.transform = '';
    if (back) {
      back.style.transition = `opacity ${Math.round(300 * k)}ms`;
      back.style.opacity = '';
    }
    setTimeout(() => {
      if (ref.current) ref.current.style.transition = '';
      if (backRef.current) backRef.current.style.transition = '';
    }, 560 * k);
  };
  // rendered into <body>: an ancestor with a transform (page transitions) would otherwise become the containing block of this fixed layer
  return createPortal(
    <div className="sheet-root" data-shown={shown ? '1' : '0'}>
      <div ref={backRef} className="sheet-back" onClick={onClose} aria-hidden="true" />
      <div ref={ref} className="sheet glass" role="dialog" aria-modal="true" aria-labelledby={title ? titleId : undefined} aria-label={title ? undefined : 'Окно'} tabIndex={-1}>
        <div className="sheet-head" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <span className="grabber" />
          {title ? <h2 id={titleId}>{title}</h2> : null}
          <button type="button" className="sheet-x" aria-label="Закрыть" onClick={onClose} onPointerDown={(e) => e.stopPropagation()}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer ? <div className="sheet-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

// ── confirm dialog (promise based) ─────────────────────────────────────────────
interface ConfirmOpts {
  title: string;
  text?: string;
  confirm?: string;
  danger?: boolean;
}
const confirmState = createStore<{ opts: ConfirmOpts; resolve: (v: boolean) => void } | null>(null);

export const ask = (opts: ConfirmOpts): Promise<boolean> =>
  new Promise((resolve) => {
    confirmState.get()?.resolve(false);
    confirmState.set({ opts, resolve });
  });

/** Deletions ask first, unless the user turned the question off in the settings. */
export const confirmIf = (opts: ConfirmOpts): Promise<boolean> => (getSetting('adv.confirmDelete') === false ? Promise.resolve(true) : ask(opts));

export function ConfirmHost() {
  const s = useStore(confirmState);
  const done = (v: boolean): void => {
    s?.resolve(v);
    confirmState.set(null);
  };
  return (
    <Sheet open={!!s} onClose={() => done(false)} title={s?.opts.title ?? ''}>
      {s?.opts.text ? <p className="muted">{s.opts.text}</p> : null}
      <div className="stack">
        <Button variant={s?.opts.danger === false ? 'primary' : 'danger'} size="lg" full onClick={() => done(true)}>{s?.opts.confirm ?? 'Удалить'}</Button>
        <Button variant="glass" size="lg" full onClick={() => done(false)}>Отмена</Button>
      </div>
    </Sheet>
  );
}
