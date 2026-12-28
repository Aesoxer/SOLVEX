import { useState } from 'react';
import { BLOCK, OPEN_LIMIT, blocksOf, numberLabel, numbersOf, openGridFits, rangesFor } from '../../shared/numbering.ts';
import type { Textbook } from '../../shared/types.ts';
import { hostOf } from '../lib/format.ts';
import { cx } from '../ui/kit.tsx';

/**
 * The numbers of a textbook as buttons, like in the printed table of answers. Where the range was read from a
 * cited page it is shown exactly; otherwise the grid grows on request and says that the count is unknown.
 * Give it a `key` of book and part, so that the chosen chapter and block start anew.
 */
export function NumberGrid({ book, part, onPick }: { book: Textbook; part: number | null; onPick: (number: string) => void }) {
  const known = book.numbering ? rangesFor(book.numbering.ranges, part) : [];
  const [chapterAt, setChapterAt] = useState(0);
  const [blockAt, setBlockAt] = useState(0);
  const [openTo, setOpenTo] = useState(BLOCK);
  if (known.length === 0 && !openGridFits(book)) {
    return <p className="hint">Сетки номеров для этого учебника нет: введите номер выше или сфотографируйте задание.</p>;
  }

  const range = known.length > 0 ? (known[Math.min(chapterAt, known.length - 1)] as (typeof known)[number]) : null;
  const chapter = range?.chapter ?? null;
  const blocks = range ? blocksOf(range.from, range.to) : blocksOf(1, openTo);
  const block = blocks[Math.min(blockAt, blocks.length - 1)] as (typeof blocks)[number];

  return (
    <div className="ng">
      {known.length > 1 ? (
        <div className="chips" role="group" aria-label="Параграф">
          {known.map((r, i) => (
            <button key={`${r.part}-${r.chapter}-${r.from}`} type="button" className="chip" aria-pressed={r === range} onClick={() => { setChapterAt(i); setBlockAt(0); }}>
              {r.chapter === null ? `${r.from}–${r.to}` : `§ ${r.chapter}`}
            </button>
          ))}
        </div>
      ) : null}

      {blocks.length > 1 || !range ? (
        <div className="chips ng-blocks" role="group" aria-label="Диапазон номеров">
          {blocks.map((b, i) => (
            <button key={b.from} type="button" className="chip" aria-pressed={b === block} onClick={() => setBlockAt(i)}>
              {numberLabel(chapter, b.from)}–{numberLabel(chapter, b.to)}
            </button>
          ))}
          {!range && openTo < OPEN_LIMIT ? (
            <button type="button" className="chip ng-more" onClick={() => { setOpenTo(openTo + BLOCK); setBlockAt(blocks.length); }}>Ещё {BLOCK}</button>
          ) : null}
        </div>
      ) : null}

      <div key={`${chapter}-${block.from}`} className={cx('ng-grid', chapter !== null && 'wide')}>
        {numbersOf(block).map((n) => (
          <button key={n} type="button" className="ng-num" onClick={() => onPick(numberLabel(chapter, n))}>
            {numberLabel(chapter, n)}
          </button>
        ))}
      </div>

      {range ? (
        <p className="hint">
          Диапазоны номеров взяты со страниц-оглавлений: {(book.numbering?.sources ?? []).map((s) => hostOf(s.url)).join(', ')}. Оттуда только числа — без условий и ответов.
          {book.numbering?.note ? ` ${book.numbering.note}` : ''}
        </p>
      ) : (
        <p className="hint">Сколько номеров в этом учебнике, мы не проверяли: сетка просто идёт по порядку. Если номера нет в вашей книге, он лишний.</p>
      )}
    </div>
  );
}
