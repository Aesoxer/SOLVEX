/** Small pieces the owner's screens share. */
import type { ReactNode } from 'react';
import type { AccessKeyStatus, Health } from '../../../shared/owner.ts';
import { KEY_STATUS_LABEL } from '../../../shared/owner.ts';
import { useCountUp } from '../../lib/motion.ts';
import { cx } from '../../ui/kit.tsx';
import { Icon } from '../../ui/Icon.tsx';

export const HEALTH_LABEL: Record<Health, string> = { ok: 'в норме', warn: 'внимание', error: 'сбой', off: 'выключено', unknown: 'нет данных' };

/** a small round light: the colour is never the only sign, the state is also in the text next to it and in the label for a screen reader */
export function Dot({ s }: { s: Health }) {
  return <span className="o-dot" data-s={s} role="img" aria-label={HEALTH_LABEL[s]} />;
}

/** a state as a word with its light */
export function State({ s, text }: { s: Health; text?: string }) {
  return (
    <span className="o-state" data-s={s}>
      <Dot s={s} />
      {text ?? HEALTH_LABEL[s]}
    </span>
  );
}

const KEY_TAG: Record<AccessKeyStatus, string> = { active: 'ok', used: 'dim', expired: 'warn', revoked: 'bad' };
export function KeyTag({ status }: { status: AccessKeyStatus }) {
  return <span className={cx('tag', KEY_TAG[status])}>{KEY_STATUS_LABEL[status]}</span>;
}
export function UserTag({ status }: { status: 'active' | 'blocked' }) {
  return <span className={cx('tag', status === 'active' ? 'ok' : 'bad')}>{status === 'active' ? 'активен' : 'заблокирован'}</span>;
}

/** one number of the overview: a quiet glass card, the number counts up to its value */
export function Stat({ id, label, value, sub, icon, tone }: { id: string; label: string; value: number; sub?: ReactNode; icon: string; tone?: 'warn' | 'bad' }) {
  const shown = useCountUp(value, id);
  return (
    <div className={cx('o-stat', 'glass', tone)} data-stat={id}>
      <span className="o-stat-top">
        <Icon name={icon} size={16} />
        <span>{label}</span>
      </span>
      <b className="o-stat-n">{shown.toLocaleString('ru-RU')}</b>
      {sub ? <span className="o-stat-sub">{sub}</span> : null}
    </div>
  );
}

export function fmtUptime(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d} д ${h} ч`;
  if (h > 0) return `${h} ч ${m} мин`;
  if (m > 0) return `${m} мин`;
  return `${sec} с`;
}

export function fmtMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 10) return `${ms.toFixed(1)} мс`;
  if (ms < 10_000) return `${Math.round(ms)} мс`;
  return `${(ms / 1000).toFixed(1)} с`;
}

/** a key as it is shown in lists: the first group is the only one the server remembers in readable form */
export const keyMask = (hint: string): string => `SVX-${hint}-····-····-····-····`;
