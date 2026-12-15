import { useEffect, useMemo, useState } from 'react';
import { THEORY_KIND_LABEL, THEORY_SUBJECTS, THEORY_SUBJECT_NAME, isTheorySubject } from '../../shared/theory.ts';
import type { TheoryItem, TheorySet, TheorySubject } from '../../shared/theory.ts';
import { api } from '../lib/api.ts';
import { plural } from '../lib/format.ts';
import { useAsync, useDebounced } from '../lib/hooks.ts';
import { motionK } from '../lib/motion.ts';
import { navigate, useLoc } from '../lib/router.tsx';
import { useSetting } from '../store/settings.ts';
import { Icon } from '../ui/Icon.tsx';
import { Rich } from '../ui/Rich.tsx';
import { Empty, ErrorBox, Group, Label, Notice, Page, Row, Segmented, Skeleton, cx } from '../ui/kit.tsx';

const link = (subject: string, grade: number, item?: string): string => `/theory?subject=${subject}&grade=${grade}${item ? `&item=${encodeURIComponent(item)}` : ''}`;

function TheoryCard({ item, open, hl, onToggle }: { item: TheoryItem; open: boolean; hl: boolean; onToggle: () => void }) {
  const proof = item.proof;
  return (
    <article id={`t-${item.id}`} className="th-card" data-kind={item.kind} {...(hl ? { 'data-hl': '1' } : {})}>
      <header className="th-head">
        <span className="th-kind">{THEORY_KIND_LABEL[item.kind]}</span>
        <h3 className="th-title">{item.title}</h3>
      </header>
      <Rich text={item.text} className="th-text" />
      {proof ? (
        <div className="th-proof-wrap">
          <button type="button" className="th-proof-btn" aria-expanded={open} aria-controls={`p-${item.id}`} onClick={onToggle}>
            <span>{open ? 'Скрыть доказательство' : 'Показать доказательство'}</span>
            <Icon name="down" size={16} />
          </button>
          <div id={`p-${item.id}`} className="th-proof" data-open={open ? '1' : '0'} {...(open ? {} : { inert: true })}>
            <div className="th-proof-in">
              <div className="th-proof-box">
                <span className="th-proof-label">Доказательство</span>
                <Rich text={proof.join('\n\n')} />
              </div>
            </div>
          </div>
        </div>
      ) : item.proofNote ? (
        <p className="th-note"><Icon name="info" size={15} /><span>{item.proofNote}</span></p>
      ) : null}
    </article>
  );
}

function SetView({ set, itemId }: { set: TheorySet; itemId: string | null }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(itemId ? [itemId] : []));
  const [hl, setHl] = useState<string | null>(itemId);
  const proofs = useMemo(() => set.topics.flatMap((t) => t.items).filter((i) => i.proof).map((i) => i.id), [set]);
  const allOpen = proofs.length > 0 && proofs.every((id) => open.has(id));

  // a link from a search result or a textbook: bring the card into view, once the formulas have had time to settle
  useEffect(() => {
    if (!itemId) return;
    setOpen((o) => new Set(o).add(itemId));
    const go = (): void => document.getElementById(`t-${itemId}`)?.scrollIntoView({ block: 'center', behavior: motionK() === 0 ? 'auto' : 'smooth' });
    const a = setTimeout(go, 80);
    const b = setTimeout(go, 520);
    const c = setTimeout(() => setHl(null), 2200);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
      clearTimeout(c);
    };
  }, [itemId, set]);

  const toggle = (id: string): void =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const total = set.topics.reduce((n, t) => n + t.items.length, 0);

  return (
    <>
      <div className="count-row">
        <span>{total} {plural(total, 'запись', 'записи', 'записей')} · {proofs.length} {plural(proofs.length, 'доказательство', 'доказательства', 'доказательств')}</span>
        {proofs.length > 0 ? <button type="button" className="link-btn" onClick={() => setOpen(allOpen ? new Set() : new Set(proofs))}>{allOpen ? 'Свернуть все' : 'Раскрыть все'}</button> : null}
      </div>
      {set.topics.map((t) => (
        <section key={t.id} className="th-topic" aria-labelledby={`h-${t.id}`}>
          <Label large><span id={`h-${t.id}`}>{t.title}</span></Label>
          {t.items.map((it) => <TheoryCard key={it.id} item={it} open={open.has(it.id)} hl={hl === it.id} onToggle={() => toggle(it.id)} />)}
        </section>
      ))}
    </>
  );
}

function Results({ q }: { q: string }) {
  const found = useAsync((s) => api.theorySearch(q, { limit: 40 }, s), [q]);
  if (found.error && !found.data) return <ErrorBox message={found.error} onRetry={found.reload} />;
  if (!found.data) return <div className="stack"><Skeleton h={64} /><Skeleton h={64} /></div>;
  const { items, total } = found.data;
  if (items.length === 0) return <Empty icon="search" title="Ничего не найдено" text="Попробуйте другое слово: «медиана», «Виета», «подобные», «прогрессия». Теория пока есть не для всех классов." />;
  return (
    <>
      <div className="count-row"><span>{total} {plural(total, 'результат', 'результата', 'результатов')}</span></div>
      <Group>
        {items.map((h) => (
          <Row
            key={h.id}
            icon={h.subject === 'geometry' ? 'triangle' : 'function'}
            title={h.title}
            sub={`${THEORY_KIND_LABEL[h.kind]} · ${THEORY_SUBJECT_NAME[h.subject]}, ${h.grade} класс · ${h.topicTitle}`}
            to={link(h.subject, h.grade, h.id)}
          />
        ))}
      </Group>
    </>
  );
}

export function TheoryPage() {
  const loc = useLoc();
  const studyGrade = Number(useSetting<string>('study.grade')) || null;
  const delay = Number(useSetting<number>('search.debounce'));
  const index = useAsync(() => api.theory(), []);
  const sets = index.data?.sets ?? [];

  const subjects = THEORY_SUBJECTS.filter((s) => sets.some((x) => x.subject === s));
  const qSubject = loc.query.get('subject');
  const subject: TheorySubject | null = isTheorySubject(qSubject) && subjects.includes(qSubject) ? qSubject : (subjects[0] ?? null);
  const grades = sets.filter((s) => s.subject === subject).map((s) => s.grade);
  const qGrade = Number(loc.query.get('grade'));
  const grade = grades.includes(qGrade) ? qGrade : studyGrade !== null && grades.includes(studyGrade) ? studyGrade : (grades[0] ?? null);
  const itemId = loc.query.get('item');

  const [text, setText] = useState(loc.query.get('q') ?? '');
  const q = useDebounced(text.trim(), delay);
  // `text` is checked as well as the debounced `q`: when the box is cleared the results go at once, not after the delay
  const searching = text.trim().length >= 2 && q.length >= 2;
  // a result (or a link from elsewhere) points at one card: leave the results and show the card in its set
  useEffect(() => {
    if (itemId) setText('');
  }, [itemId]);

  const set = useAsync(() => (subject && grade ? api.theorySet(subject, grade) : Promise.resolve(null)), [subject, grade]);
  const go = (s: string, g: number): void => navigate(link(s, g), { replace: true });
  // switching the subject keeps the grade when the other subject has it too, otherwise takes its first one
  const switchSubject = (v: string): void => {
    const gs = sets.filter((x) => x.subject === v).map((x) => x.grade);
    go(v, grade !== null && gs.includes(grade) ? grade : (gs[0] ?? 7));
  };

  return (
    <Page title="Теория" kicker="Определения · теоремы · доказательства" back="/">
      <div className="toolbar">
        <div className="searchbox">
          <Icon name="search" size={18} />
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Теорема Пифагора, медиана, Виета…" enterKeyHint="search" aria-label="Поиск по теории" autoComplete="off" autoCorrect="off" spellCheck={false} />
          {text ? <button type="button" aria-label="Очистить" onClick={() => setText('')}><Icon name="close" size={16} /></button> : null}
        </div>
      </div>

      {index.error && !index.data ? <ErrorBox message={index.error} onRetry={index.reload} /> : null}
      {index.loading && !index.data ? <div className="stack"><Skeleton h={44} /><Skeleton h={150} /><Skeleton h={150} /></div> : null}
      {index.data && sets.length === 0 ? <Empty icon="book" title="Раздел пока пуст" text="На сервере нет файлов теории (папка data/theory)." /> : null}

      {searching ? <Results q={q} /> : null}

      {!searching && subject && grade ? (
        <>
          {subjects.length > 1 ? (
            <Segmented label="Предмет" options={subjects.map((s) => ({ value: s, label: THEORY_SUBJECT_NAME[s] }))} value={subject} onChange={switchSubject} />
          ) : null}
          <div className="hscroll" role="group" aria-label="Класс">
            {grades.map((g) => (
              <button key={g} type="button" className="chip" aria-pressed={g === grade} onClick={() => go(subject, g)}>{g} класс</button>
            ))}
          </div>

          {set.error && !set.data ? <ErrorBox message={set.error} onRetry={set.reload} /> : null}
          {set.loading && !set.data ? <div className="stack"><Skeleton h={150} /><Skeleton h={150} /><Skeleton h={150} /></div> : null}
          {set.data ? <div className={cx('th-list', set.loading && 'busy')}><SetView key={`${subject}-${grade}`} set={set.data} itemId={itemId} /></div> : null}

          <Notice kind="info" icon="info">
            Материал изложен своими словами по школьной программе и не цитирует конкретный учебник: нумерация и ход доказательств в вашем учебнике могут отличаться.
            {grades.length < 5 ? ' Другие классы пока не добавлены.' : ''}
          </Notice>
        </>
      ) : null}
    </Page>
  );
}
