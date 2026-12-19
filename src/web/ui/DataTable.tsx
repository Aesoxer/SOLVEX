/**
 * One table for every list of records (people, keys, the journal): a header and columns on a wide screen, one card per record on a phone.
 * The layout follows the width of the table's own box (a container query), not the screen: it works the same in a narrow sheet or a wide page.
 * The roles of the ARIA table stay on both layouts, so a screen reader reads a table either way.
 */
import type { CSSProperties, ReactNode } from 'react';
import { cx } from './kit.tsx';

export interface Column<T> {
  id: string;
  /** the name of the column: the header on a wide screen, a small caption before the value on a phone */
  header: string;
  cell: (row: T) => ReactNode;
  /** what the record is called: the first line of a card (and the button that opens the record) */
  primary?: boolean;
  /** a short mark kept at the end of the first line of a card (a status) */
  badge?: boolean;
  align?: 'start' | 'end';
  /** the width of the column on a wide screen, as a CSS grid track (default: an equal share) */
  width?: string;
  /** shown only in the wide table (the card keeps what is needed at a glance) */
  wideOnly?: boolean;
  /** on a phone the value stands without its caption (a date that says what it is by itself) */
  bare?: boolean;
}

interface Props<T> {
  /** what the table is, for a screen reader ("Пользователи") */
  label: string;
  columns: Array<Column<T>>;
  rows: T[];
  rowKey: (row: T) => string;
  /** makes every record open on a tap (the primary cell becomes a button that covers the whole record) */
  onOpen?: (row: T) => void;
  /** how many placeholder records to draw while the first page loads */
  loading?: boolean;
  /** what to show when there are no records */
  empty?: ReactNode;
  className?: string;
}

export function DataTable<T>({ label, columns, rows, rowKey, onOpen, loading, empty, className }: Props<T>) {
  const tracks = columns.map((c) => c.width ?? 'minmax(0, 1fr)').join(' ');
  const none = rows.length === 0;
  return (
    <div className={cx('dt', className)}>
      <div className="dt-table" role="table" aria-label={label} aria-busy={loading || undefined} style={{ ['--cols' as string]: tracks } as CSSProperties}>
        <div className="dt-head" role="row">
          {columns.map((c) => (
            <div key={c.id} role="columnheader" className={cx('dt-th', c.align === 'end' && 'end', c.wideOnly && 'wide-only')}>{c.header}</div>
          ))}
        </div>
        <div role="rowgroup">
          {none && loading
            ? [0, 1, 2, 3].map((i) => (
              <div key={i} className="dt-row dt-skel" role="row" aria-hidden="true">
                <span className="skel-bar w60" />
                <span className="skel-bar w30" />
              </div>
            ))
            : none
              ? <div className="dt-empty" role="row"><div role="cell">{empty}</div></div>
              : rows.map((r) => (
                <div key={rowKey(r)} className="dt-row" role="row" data-open={onOpen ? '1' : undefined}>
                  {columns.map((c) => {
                    const v = c.cell(r);
                    // no value: a card leaves the field out (a caption with nothing after it is noise), a table keeps the cell and draws a dash
                    const blank = v === null || v === undefined || v === false || v === '';
                    return (
                      <div key={c.id} role="cell" className={cx('dt-td', c.primary && 'is-primary', c.badge && 'is-badge', c.wideOnly && 'wide-only', c.align === 'end' && 'end', blank && 'is-blank')}>
                        {c.primary && onOpen
                          ? <button type="button" className="dt-open" onClick={() => onOpen(r)}>{v}</button>
                          : (
                            <>
                              {c.primary || c.badge || c.bare ? null : <span className="dt-lab">{c.header}</span>}
                              <span className="dt-val">{blank ? '—' : v}</span>
                            </>
                          )}
                      </div>
                    );
                  })}
                  <span className="dt-break" aria-hidden="true" />
                </div>
              ))}
        </div>
      </div>
    </div>
  );
}
