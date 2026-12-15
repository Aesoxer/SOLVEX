import { useEffect, useRef, useState } from 'react';
import { SUBJECTS } from '../../shared/subjects.ts';
import { api } from '../lib/api.ts';
import { rememberBooks } from '../lib/books.ts';
import { THEORY_KIND_LABEL, THEORY_SUBJECT_NAME } from '../../shared/theory.ts';
import { plural } from '../lib/format.ts';
import { useAsync, useDebounced } from '../lib/hooks.ts';
import { navigate, useLoc } from '../lib/router.tsx';
import { useStore } from '../lib/store.ts';
import { clearQueries, pushQuery, recentQueries } from '../store/local.ts';
import { draft } from '../store/results.ts';
import { useSetting } from '../store/settings.ts';
import { BookRow } from '../ui/BookRow.tsx';
import { Empty, ErrorBox, Group, Label, Page, Row, Skeleton } from '../ui/kit.tsx';
import { Icon } from '../ui/Icon.tsx';

/** "Мерзляк 7 класс №123" → the part that names a book and the exercise number. A bare number counts only with a marker or when it is clearly not a grade. */
export function parseQuery(q: string): { bookQuery: string; number: string | null } {
  const m = /^(.*?)\s*(?:(?:№|#|номер|упр(?:ажнение)?\.?|задание|задача|зад\.?)\s*(\d+(?:[.,]\d+)?[а-яa-z]?)|(\d+[.,]\d+|\d{3,4}))\s*\.?$/iu.exec(q.trim());
  if (!m) return { bookQuery: q.trim(), number: null };
  return { bookQuery: (m[1] ?? '').trim(), number: (m[2] ?? m[3] ?? '').replace(',', '.') || null };
}

export function SearchPage() {
  const loc = useLoc();
  const [q, setQ] = useState(loc.query.get('q') ?? '');
  const delay = Number(useSetting<number>('search.debounce'));
  const showRecent = useSetting<boolean>('search.showRecent');
  const recent = useStore(recentQueries);
  const dq = useDebounced(q.trim(), delay);
  const parsed = parseQuery(dq);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!q) ref.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const res = useAsync(async (signal) => {
    if (dq.length < 2) return null;
    const r = await api.catalog({ q: parsed.bookQuery || dq, pageSize: 8 }, signal);
    rememberBooks(r.items);
    return r;
  }, [dq]);

  // definitions and theorems that match the words (nothing is shown when there are none: no empty "Theory" block)
  const theory = useAsync(async (signal) => {
    if (dq.length < 3) return null;
    return api.theorySearch(dq, { limit: 4 }, signal);
  }, [dq]);

  const solveAsTask = (): void => {
    pushQuery(dq);
    draft.set({ text: dq, subject: null, grade: null, exerciseNumber: null, textbookId: null, origin: 'manual' });
    navigate('/solve');
  };
  const books = res.data?.items ?? [];
  const th = theory.data;
  const theorySection = th && th.items.length > 0 ? (
    <section>
      <Label right={`${th.total} ${plural(th.total, 'запись', 'записи', 'записей')}`}>Теория</Label>
      <Group>
        {th.items.map((h) => (
          <Row
            key={h.id}
            icon={h.subject === 'geometry' ? 'triangle' : 'function'}
            title={h.title}
            sub={`${THEORY_KIND_LABEL[h.kind]} · ${THEORY_SUBJECT_NAME[h.subject]}, ${h.grade} класс`}
            to={`/theory?subject=${h.subject}&grade=${h.grade}&item=${encodeURIComponent(h.id)}`}
          />
        ))}
        {th.total > th.items.length ? <Row icon="book" title={`Показать всё в теории (${th.total})`} to={`/theory?q=${encodeURIComponent(dq)}`} /> : null}
      </Group>
    </section>
  ) : null;
  // when no textbook matches, the theory answer is what the person came for, so it goes first
  const theoryFirst = !!theorySection && !!res.data && books.length === 0;

  return (
    <Page title="Поиск" back>
      <form className="searchbox" role="search" onSubmit={(e) => { e.preventDefault(); pushQuery(q); }}>
        <Icon name="search" size={18} />
        <input ref={ref} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Учебник, автор, задание или номер" enterKeyHint="search" aria-label="Поиск" autoComplete="off" autoCorrect="off" spellCheck={false} maxLength={400} />
        {q ? <button type="button" aria-label="Очистить" onClick={() => { setQ(''); ref.current?.focus(); }}><Icon name="close" size={16} /></button> : null}
      </form>

      {dq.length < 2 ? (
        <>
          {showRecent && recent.length > 0 ? (
            <section>
              <Label right={<button type="button" className="link-btn" onClick={clearQueries}>Очистить</button>}>Недавние запросы</Label>
              <Group>
                {recent.map((r) => <Row key={r} icon="clock" title={r} onClick={() => setQ(r)} />)}
              </Group>
            </section>
          ) : null}
          <section>
            <Label>Предметы</Label>
            <Group>
              {SUBJECTS.slice(0, 6).map((s) => <Row key={s.id} icon={s.icon} title={s.name} to={`/catalog?subject=${s.id}`} />)}
              <Row icon="catalog" title="Все учебники" to="/catalog" />
              <Row icon="triangle" title="Теория: определения и теоремы" to="/theory" />
            </Group>
          </section>
          <p className="hint">Можно написать «Мерзляк алгебра 7 №123»: найдём учебник и упражнение. Или вставить условие задания целиком.</p>
        </>
      ) : (
        <>
          {dq.length >= 3 ? (
            <Group>
              <Row icon="sparkles" title="Решить как задание" sub={<span className="clamp-1">{dq}</span>} onClick={solveAsTask} chevron />
            </Group>
          ) : null}
          {theoryFirst ? theorySection : null}
          <section>
            <Label right={res.data ? `${res.data.total} ${plural(res.data.total, 'учебник', 'учебника', 'учебников')}` : undefined}>
              {parsed.number ? `Упражнение №${parsed.number}: выберите учебник` : 'Учебники'}
            </Label>
            {res.error ? <ErrorBox message={res.error} onRetry={res.reload} /> : null}
            {res.loading && !res.data ? <Skeleton h={190} /> : null}
            {!res.error && res.data && books.length === 0 ? (
              <Empty icon="search" title="Учебник не найден" text="В каталоге только проверенные учебники. Если вашего нет, решите задание без привязки к учебнику." />
            ) : null}
            {books.length > 0 ? (
              <Group>
                {books.map((b) => <BookRow key={b.id} book={b} to={parsed.number ? `/book/${b.id}?number=${encodeURIComponent(parsed.number)}` : `/book/${b.id}`} />)}
              </Group>
            ) : null}
            {res.data && res.data.total > books.length ? <Group><Row icon="catalog" title={`Показать все (${res.data.total})`} to={`/catalog?q=${encodeURIComponent(parsed.bookQuery || dq)}`} /></Group> : null}
            {res.data?.correctedQuery ? <p className="hint">Показаны результаты для «{res.data.correctedQuery}».</p> : null}
          </section>
          {theoryFirst ? null : theorySection}
        </>
      )}
    </Page>
  );
}
