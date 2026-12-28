import { useEffect, useRef, useState } from 'react';
import { DEFAULT_EXTERNAL_SOURCE_IDS, buildExternalLinks } from '../../shared/external.ts';
import { gradeLabel, subjectById } from '../../shared/subjects.ts';
import { THEORY_SUBJECT_NAME, isTheorySubject } from '../../shared/theory.ts';
import type { ExerciseMatch, Textbook } from '../../shared/types.ts';
import { api, humanError } from '../lib/api.ts';
import { rememberBooks } from '../lib/books.ts';
import { hostOf, plural } from '../lib/format.ts';
import { useAsync } from '../lib/hooks.ts';
import { navigate, useLoc } from '../lib/router.tsx';
import { pushRecentTextbook, useFavTextbooks, toggleFavTextbook } from '../store/local.ts';
import { draft } from '../store/results.ts';
import { getSetting, useSetting } from '../store/settings.ts';
import { toast } from '../store/toast.ts';
import { motionOn } from '../lib/motion.ts';
import { Cover, useRealCovers } from '../ui/Cover.tsx';
import { Button, Empty, ErrorBox, Group, IconButton, Label, Notice, Page, Row, Segmented, Sheet, Skeleton, TextField, cx } from '../ui/kit.tsx';
import { Rich } from '../ui/Rich.tsx';
import { NumberGrid } from './NumberGrid.tsx';

const SOURCE_LABEL: Record<ExerciseMatch['source'], string> = { user: 'добавлено учеником', ocr: 'распознано с фото', import: 'импорт оператора' };
const LEVEL_LABEL: Record<string, string> = { basic: 'Базовый', advanced: 'Углублённый', profile: 'Профильный' };

/** What was tapped in the grid: a number, or the questions / tests of the book. */
interface Picked { number: string | null; what: 'number' | 'questions' | 'tests' }
const PICKED_TEXT: Record<Picked['what'], string> = { number: '', questions: 'вопросы к параграфу', tests: 'контрольная работа' };

/** Stored exercises that match a number. "Exact" is only about the number; the text is a student's record, not the publisher's. */
export function MatchList({ matches, onUse }: { matches: ExerciseMatch[]; onUse: (m: ExerciseMatch) => void }) {
  return (
    <div className="stack">
      {matches.map((m) => (
        <div key={m.id} className={cx('match card', m.match === 'exact' && 'exact')}>
          <div className="match-head">
            <span className="tag">№{m.number}</span>
            <span className={cx('tag', m.match === 'exact' ? 'ok' : 'warn')}>{m.match === 'exact' ? 'совпадение по номеру' : `похожее, не то же самое · ${Math.round(m.score * 100)}%`}</span>
          </div>
          <div className="match-text clamp-4"><Rich text={m.text} /></div>
          <div className="match-foot">
            <span>{SOURCE_LABEL[m.source]}{m.verified ? ' · проверено' : ''}{m.confirmations > 1 ? ` · подтверждений: ${m.confirmations}` : ''}</span>
            <Button size="sm" variant={m.match === 'exact' ? 'primary' : 'glass'} onClick={() => onUse(m)}>{m.match === 'exact' ? 'Решить' : 'Взять как основу'}</Button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function BookPage({ id }: { id: string }) {
  const loc = useLoc();
  const info = useAsync(async () => {
    const r = await api.textbook(id);
    rememberBooks([r.textbook]);
    return r;
  }, [id]);
  const isFav = useFavTextbooks().includes(id);
  const extOn = useSetting<boolean>('ai.externalSearch');
  const realCovers = useRealCovers();
  const [num, setNum] = useState(loc.query.get('number') ?? '');
  const [look, setLook] = useState<{ number: string; matches: ExerciseMatch[] } | null>(null);
  const [looking, setLooking] = useState(false);
  const [lookErr, setLookErr] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const list = useAsync(() => (showAll ? api.exercises(id, 20, 0) : Promise.resolve(null)), [id, showAll]);
  // the theory section exists for some subjects and grades only; a link is shown only where the page it leads to has content
  const theory = useAsync(() => api.theory(), []);
  const auto = useRef(false);
  const [part, setPart] = useState(() => Number(loc.query.get('part')) || 1);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [sheet, setSheet] = useState(false);
  const findRef = useRef<HTMLElement>(null);

  useEffect(() => {
    pushRecentTextbook(id);
  }, [id]);

  const book: Textbook | undefined = info.data?.textbook;

  const find = async (value = num): Promise<void> => {
    const n = value.trim();
    if (!n) return;
    setLooking(true);
    setLookErr(null);
    try {
      const r = await api.lookup(id, n);
      setLook({ number: r.number, matches: r.matches });
    } catch (e) {
      setLookErr(humanError(e));
    } finally {
      setLooking(false);
    }
  };
  useEffect(() => {
    if (book && num && !auto.current) {
      auto.current = true;
      void find(num);
    }
  }, [book]); // eslint-disable-line react-hooks/exhaustive-deps

  const [pop, setPop] = useState(false);
  const toggleFav = (): void => {
    setPop(true);
    setTimeout(() => setPop(false), 700);
    toast(toggleFavTextbook(id) ? 'Добавлено в избранное' : 'Убрано из избранного');
  };

  const solveWith = (m: ExerciseMatch | null, number: string): void => {
    if (!book) return;
    draft.set({ text: m?.text ?? '', subject: book.subject, grade: book.grades.length === 1 ? (book.grades[0] as number) : null, exerciseNumber: number || null, textbookId: book.id, origin: m && m.match === 'exact' ? 'catalog' : 'manual' });
    navigate('/solve');
  };

  if (info.error && !book) return <Page title="Учебник" back><ErrorBox message={info.error} onRetry={info.reload} /></Page>;
  if (!book) return <Page title="Учебник" back><Skeleton h={180} /><Skeleton h={120} /></Page>;

  const subject = subjectById(book.subject);
  const facts: Array<[string, string | null]> = [
    ['Предмет', subject.name],
    ['Класс', book.grades.length ? gradeLabel(book.grades) : null],
    ['Авторы', book.authors.length ? book.authors.join(', ') : null],
    ['Издательство', book.publisher],
    ['Серия', book.series],
    ['Уровень', book.level ? (LEVEL_LABEL[book.level] ?? book.level) : null],
    ['Год', book.year ? String(book.year) : null],
    ['Издание', book.edition],
    ['ISBN', book.isbn],
    ['Федеральный перечень', book.inFederalList === null ? null : book.inFederalList ? 'входит' : 'не входит'],
  ];
  const oneGrade = book.grades.length === 1 ? (book.grades[0] as number) : null;
  const parts = book.parts ?? 0;
  const partNow = parts >= 2 ? Math.min(Math.max(Math.trunc(part) || 1, 1), parts) : null;
  const linksFor = (number: string | null, text: string, volume: number | null) => {
    if (!extOn) return [];
    const own = getSetting<string[]>('ai.externalSources') ?? [];
    return buildExternalLinks(
      { text, subject: book.subject, grade: oneGrade, textbook: { title: book.title, authors: book.authors }, exerciseNumber: number, part: volume },
      own.length ? own : [...DEFAULT_EXTERNAL_SOURCE_IDS],
      getSetting<string>('ai.searchEngine') as 'yandex' | 'google' | 'duckduckgo',
    );
  };
  const ext = linksFor(null, '', null);
  const open = (next: Picked): void => {
    setPicked(next);
    setSheet(true);
  };
  const photo = (number: string | null): void => {
    const q = new URLSearchParams({ textbook: book.id, subject: book.subject, ...(number ? { number } : {}), ...(oneGrade ? { grade: String(oneGrade) } : {}) });
    setSheet(false);
    navigate(`/scan?${q.toString()}`);
  };
  const findInBase = (number: string): void => {
    setSheet(false);
    setNum(number);
    void find(number);
    findRef.current?.scrollIntoView({ block: 'start', behavior: motionOn() ? 'smooth' : 'auto' });
  };
  const pickedTitle = !picked ? '' : `${picked.what === 'number' ? `№ ${picked.number}` : picked.what === 'questions' ? 'Вопросы' : 'Контрольные'}${partNow ? ` · часть ${partNow}` : ''}`;
  const count = info.data?.exerciseCount ?? 0;
  const theoryGrades = isTheorySubject(book.subject)
    ? (theory.data?.sets ?? []).filter((t) => t.subject === book.subject && (book.grades.length === 0 || book.grades.includes(t.grade))).slice(0, 3)
    : [];

  return (
    <Page
      title={book.title}
      kicker={subject.name}
      back="/catalog"
      compactTitle={book.title}
      className="book"
      right={<IconButton icon="star" label={isFav ? 'Убрать из избранного' : 'В избранное'} className={cx(isFav && 'on', pop && 'pop')} filled={isFav} onClick={toggleFav} />}
    >
      <div className="book-hero">
        <Cover book={book} size="lg" />
        <div className="book-hero-text">
          <p className="book-authors">{book.authors.length ? book.authors.join(', ') : 'Авторы не указаны'}</p>
          <p className="muted">{[book.publisher, book.year].filter(Boolean).join(', ') || 'Издательство и год не указаны'}</p>
          {book.subtitle ? <p className="muted">{book.subtitle}</p> : null}
        </div>
      </div>

      <Button size="lg" icon="sparkles" iconFilled full onClick={() => solveWith(null, '')}>Решить задание</Button>

      {partNow ? (
        <Segmented label="Часть учебника" value={String(partNow)} onChange={(v) => setPart(Number(v))} options={Array.from({ length: parts }, (_, i) => ({ value: String(i + 1), label: `Часть ${i + 1}` }))} />
      ) : null}

      <section ref={findRef}>
        <Label>Упражнение по номеру</Label>
        <form className="numform" onSubmit={(e) => { e.preventDefault(); void find(); }}>
          <TextField aria-label="Номер упражнения" placeholder="Например, 123 или 4.15" inputMode="text" maxLength={24} value={num} onChange={(e) => setNum(e.target.value)} />
          <Button type="submit" size="lg" icon="search" loading={looking} disabled={!num.trim()}>Найти</Button>
        </form>
        {lookErr ? <Notice kind="error">{lookErr}</Notice> : null}
        {look && look.matches.length > 0 ? <MatchList matches={look.matches} onUse={(m) => solveWith(m, m.match === 'exact' ? m.number : look.number)} /> : null}
        {look && look.matches.length === 0 ? (
          <Empty icon="file" title={`№${look.number} в базе нет`} text="Мы не храним тексты учебников издательств. Задания в базе добавляют сами ученики, поэтому его может не быть. Введите условие вручную или сфотографируйте страницу." action={<Button variant="glass" onClick={() => solveWith(null, look.number)}>Ввести условие</Button>} />
        ) : null}
        <p className="hint">{count > 0 ? `В базе по этому учебнику: ${count} ${plural(count, 'задание', 'задания', 'заданий')}.` : 'В базе пока нет ни одного задания этого учебника.'} Тексты внесены учениками, не издательством, и могут быть неточными.</p>
        {count > 0 ? (
          <>
            {!showAll ? <Button variant="ghost" onClick={() => setShowAll(true)}>Показать задания из базы</Button> : null}
            {showAll && list.data ? <MatchList matches={list.data.items.map((m) => ({ ...m, match: 'similar' as const, score: 0 }))} onUse={(m) => solveWith(m, m.number)} /> : null}
          </>
        ) : null}
      </section>

      <section className="ng-section">
        <Label>Номера</Label>
        <NumberGrid key={`${book.id}-${partNow ?? 0}`} book={book} part={partNow} onPick={(number) => open({ number, what: 'number' })} />
        <div className="ng-extra">
          <Button variant="glass" icon="help" onClick={() => open({ number: null, what: 'questions' })}>Вопросы</Button>
          <Button variant="glass" icon="file" onClick={() => open({ number: null, what: 'tests' })}>Контрольные</Button>
        </div>
      </section>

      {theoryGrades.length > 0 && isTheorySubject(book.subject) ? (
        <section>
          <Label>Теория к учебнику</Label>
          <Group>
            {theoryGrades.map((t) => (
              <Row key={t.grade} icon={book.subject === 'geometry' ? 'triangle' : 'function'} title={`${THEORY_SUBJECT_NAME[book.subject as 'geometry' | 'algebra']}, ${t.grade} класс`} sub={`${t.items} ${plural(t.items, 'запись', 'записи', 'записей')}, из них доказательств: ${t.proofs}`} to={`/theory?subject=${book.subject}&grade=${t.grade}`} />
            ))}
          </Group>
          <p className="hint">Определения, теоремы и доказательства по школьной программе: изложены своими словами, нумерация в вашем учебнике может отличаться.</p>
        </section>
      ) : null}

      <section>
        <Label>Сведения</Label>
        <Group>
          {facts.map(([k, v]) => (
            <div key={k} className="row fact">
              <span className="row-title">{k}</span>
              <span className={cx('row-value', v === null && 'unknown')}>{v ?? 'не указано'}</span>
            </div>
          ))}
        </Group>
        {book.notes ? <p className="hint">{book.notes}</p> : null}
      </section>

      {book.sources.length > 0 ? (
        <section>
          <Label>Источники сведений</Label>
          <Group>{book.sources.map((s) => <Row key={s.url} icon="external" title={s.title} sub={new URL(s.url).host} external={s.url} />)}</Group>
          {book.cover && realCovers ? <p className="hint">Обложка взята со страницы {hostOf(book.cover.source)} и принадлежит издательству. Если она не нужна, в настройках можно выбрать точечные обложки.</p> : null}
        </section>
      ) : null}

      {ext.length > 0 ? (
        <section>
          <Label>Искать на других сайтах</Label>
          <Group>{ext.map((l) => <Row key={l.sourceId} icon="external" title={l.name} sub={l.kind === 'official' ? 'официальный ресурс' : 'готовые решения'} external={l.url} />)}</Group>
          <p className="hint">Это поисковые ссылки: мы ничего не копируем с этих сайтов и не проверяем, что там есть нужное задание.</p>
        </section>
      ) : null}

      <Sheet open={sheet} onClose={() => setSheet(false)} title={pickedTitle}>
        {picked ? (
          <div className="stack">
            <Button size="lg" full icon="camera" onClick={() => photo(picked.number)}>Сфотографировать условие</Button>
            <Button full variant="glass" icon="pen" onClick={() => { setSheet(false); solveWith(null, picked.number ?? ''); }}>Ввести условие</Button>
            {picked.number ? <Button full variant="glass" icon="search" onClick={() => findInBase(picked.number as string)}>Найти в базе</Button> : null}
            {extOn ? (
              <>
                <Label>Сверить на сайтах</Label>
                <Group>{linksFor(picked.number, PICKED_TEXT[picked.what], partNow).map((l) => <Row key={l.sourceId} icon="external" title={l.name} sub={l.kind === 'official' ? 'официальный ресурс' : 'готовые решения'} external={l.url} />)}</Group>
                <p className="hint">Поисковые ссылки: откроется поиск по сайту. Ответы оттуда мы не копируем.</p>
              </>
            ) : null}
          </div>
        ) : null}
      </Sheet>
    </Page>
  );
}
