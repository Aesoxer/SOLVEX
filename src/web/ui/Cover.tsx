import { useState } from 'react';
import { subjectById } from '../../shared/subjects.ts';
import type { Textbook } from '../../shared/types.ts';
import { useStore } from '../lib/store.ts';
import { session } from '../store/session.ts';
import { useSetting } from '../store/settings.ts';
import { Icon } from './Icon.tsx';
import { DotText } from './dots.tsx';

type CoverBook = Pick<Textbook, 'id' | 'subject' | 'grades'> & Partial<Pick<Textbook, 'cover'>>;

/** Pictures that failed to load a moment ago (offline, source down): not retried for a minute so lists do not flicker. */
const failedAt = new Map<string, number>();
const RETRY_MS = 60_000;
const failedRecently = (key: string): boolean => Date.now() - (failedAt.get(key) ?? 0) < RETRY_MS;

/** Real pictures are shown when the server can serve them and the person has not chosen the dotted covers. */
export function useRealCovers(): boolean {
  const mode = useSetting<string>('list.covers');
  const served = useStore(session, (x) => x.config?.features.covers === true);
  return served && mode !== 'dots';
}

/**
 * The cover of a textbook. Underneath is always a drawn stand-in (grade numerals in dots, tinted by the subject),
 * so the layout never jumps. When the server knows a real cover the picture is laid over it and fades in; if it
 * cannot be loaded, the drawn one simply stays. The picture comes from our own server (/api/covers), never from
 * a third-party address.
 */
export function Cover({ book, size = 'sm' }: { book: CoverBook; size?: 'sm' | 'lg' }) {
  const s = subjectById(book.subject);
  const g = [...book.grades].sort((a, b) => a - b);
  const label = g.length === 0 ? '?' : g.length === 1 ? String(g[0]) : `${g[0]}-${g[g.length - 1]}`;
  // fit the numerals into the inner box of the cover: width 104px (lg) / 36px (sm), height at most 12 / 4.2 dot units
  const cols = label.length * 6 - 1;
  const unit = Math.round(Math.min((size === 'lg' ? 104 : 36) / cols, size === 'lg' ? 12 : 4.2) * 100) / 100;

  const allowed = useRealCovers();
  const key = `${book.id}:${size}`;
  const [state, setState] = useState<'wait' | 'ok' | 'bad'>(() => (failedRecently(key) ? 'bad' : 'wait'));
  const real = !!book.cover && allowed && state !== 'bad';

  return (
    <div className={`cover cover-${size}${real && state === 'ok' ? ' has-img' : ''}`} style={{ ['--h' as string]: String(s.hue) }} aria-hidden="true">
      <DotText text={label} animate={false} className="cover-dots" unit={unit} />
      <div className="cover-foot">
        <Icon name={s.icon} size={size === 'lg' ? 22 : 13} strokeWidth={1.6} />
        {size === 'lg' ? <span>{s.name}</span> : null}
      </div>
      {real ? (
        <img
          className="cover-img"
          src={`/api/covers/${encodeURIComponent(book.id)}${size === 'lg' ? '?s=l' : ''}`}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          onLoad={() => setState('ok')}
          onError={() => {
            failedAt.set(key, Date.now());
            setState('bad');
          }}
        />
      ) : null}
    </div>
  );
}
