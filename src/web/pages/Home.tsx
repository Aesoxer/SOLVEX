import { useLayoutEffect, useRef, useState } from 'react';
import { SUBJECTS, gradeLabel } from '../../shared/subjects.ts';
import { THEORY_SUBJECTS, THEORY_SUBJECT_NAME } from '../../shared/theory.ts';
import { HOME_TOOLS, LAB_TOOLS } from '../lab/registry.ts';
import { api } from '../lib/api.ts';
import { useBooks } from '../lib/books.ts';
import { plural, textbookMeta } from '../lib/format.ts';
import { useAsync } from '../lib/hooks.ts';
import { useCountUp } from '../lib/motion.ts';
import { Link, navigate } from '../lib/router.tsx';
import { useStore } from '../lib/store.ts';
import { graphHintSeen, pushQuery, useDailyCount, useFavTextbooks, recentTextbooks } from '../store/local.ts';
import { useSetting } from '../store/settings.ts';
import { session } from '../store/session.ts';
import { Cover } from '../ui/Cover.tsx';
import { DotMeter, DotText } from '../ui/dots.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Group, IconButton, Label, Row, Skeleton, cx } from '../ui/kit.tsx';
import { SubjectGraph } from '../ui/SubjectGraph.tsx';
import type { GraphItem } from '../ui/SubjectGraph.tsx';

const DATE = (): string => new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase();

function StatusLine() {
  const { config, configError, online } = useStore(session);
  const text = !online ? 'нет сети: каталог и история доступны' : configError ? 'сервер недоступен' : !config ? 'подключаюсь…' : (() => {
    const ai = config.providers.find((p) => p.available && p.capabilities.general);
    return ai ? `${ai.name} · готов` : 'не подключён · решаю встроенным решателем';
  })();
  return (
    <button type="button" className="status" onClick={() => navigate('/settings/ai')} aria-label={`Состояние ИИ: ${text}. Открыть настройки ИИ`}>
      <span className="tag">ИИ</span>
      <span className="status-text">{text}</span>
    </button>
  );
}

function AskBar({ compact }: { compact: boolean }) {
  const [q, setQ] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const go = (): void => {
    const t = q.replace(/\s+/g, ' ').trim();
    if (!t) return ref.current?.focus();
    pushQuery(t);
    navigate(`/search?q=${encodeURIComponent(t)}`);
  };
  // the field grows with the question (the CSS caps it at five lines); it shrinks back when the text is cleared
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [q]);
  return (
    <form className={cx('ask', compact && 'compact')} data-has={q.trim() ? '1' : '0'} role="search" onSubmit={(e) => { e.preventDefault(); go(); }}>
      <span className="ask-mark" aria-hidden="true"><DotText text="S" animate={false} unit={compact ? 3.2 : 4.4} /></span>
      <span className="ask-main">
        <textarea
          ref={ref}
          rows={1}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go(); } }}
          placeholder={compact ? 'Задание или учебник' : 'Найти или решить'}
          enterKeyHint="search"
          aria-label="Задание, номер упражнения или учебник"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={400}
        />
        {compact ? null : <span className="ask-sub">условие · номер · учебник</span>}
      </span>
      <button type="submit" className="ask-go" aria-label="Найти"><Icon name="arrow-up" size={20} strokeWidth={2.4} /></button>
    </form>
  );
}

const QUICK: Record<string, { label: string; icon: string; to: string }> = {
  photo: { label: 'Фото', icon: 'camera', to: '/scan' },
  number: { label: 'Номер', icon: 'hash', to: '/solve?mode=number' },
  text: { label: 'Текст', icon: 'type', to: '/solve' },
  catalog: { label: 'Каталог', icon: 'catalog', to: '/catalog' },
  theory: { label: 'Теория', icon: 'triangle', to: '/theory' },
};

function Quick() {
  const ids = useSetting<string[]>('home.quickActions');
  return (
    <div className="quick" style={{ ['--n' as string]: String(ids.length) }}>
      {Object.entries(QUICK).filter(([id]) => ids.includes(id)).map(([id, q]) => (
        <Link key={id} to={q.to} className="quick-btn">
          <Icon name={q.icon} size={22} strokeWidth={1.6} />
          <span>{q.label}</span>
        </Link>
      ))}
    </div>
  );
}

/** Definitions, theorems and proofs: one row per subject that has material on the server (no row, no block, when there is none). */
function TheoryBlock() {
  const t = useAsync(() => api.theory(), []);
  const sets = t.data?.sets ?? [];
  if (t.loading && !t.data) return <section><Label large>Теория</Label><Skeleton h={118} /></section>;
  if (sets.length === 0) return null;
  return (
    <section>
      <Label large>Теория</Label>
      <Group>
        {THEORY_SUBJECTS.filter((s) => sets.some((x) => x.subject === s)).map((s) => {
          const mine = sets.filter((x) => x.subject === s);
          const items = mine.reduce((n, x) => n + x.items, 0);
          const proofs = mine.reduce((n, x) => n + x.proofs, 0);
          return (
            <Row
              key={s}
              icon={s === 'geometry' ? 'triangle' : 'function'}
              title={THEORY_SUBJECT_NAME[s]}
              sub={`${gradeLabel(mine.map((x) => x.grade))} · ${items} ${plural(items, 'запись', 'записи', 'записей')}, ${proofs} ${plural(proofs, 'доказательство', 'доказательства', 'доказательств')}`}
              to={`/theory?subject=${s}`}
            />
          );
        })}
      </Group>
    </section>
  );
}

/** The «Интерактив» section: tables, models and a game; the list comes from the tool registry, so it never goes stale. */
function LabBlock() {
  return (
    <section>
      <Label large>Интерактив</Label>
      <Group>
        {HOME_TOOLS.map((t) => <Row key={t.id} icon={t.icon} title={t.title} sub={t.sub} to={`/lab/${t.id}`} />)}
        <Row icon="table" title="Все таблицы и игры" sub={`${LAB_TOOLS.length} ${plural(LAB_TOOLS.length, 'раздел', 'раздела', 'разделов')}`} to="/lab" />
      </Group>
    </section>
  );
}

function Goal() {
  const goal = Number(useSetting<number>('study.dailyGoal'));
  const done = useDailyCount();
  const shown = useCountUp(Math.min(done, 999), 'goal-done', 600);
  if (goal <= 0) return null;
  return (
    <div className="goal">
      <div className="goal-top">
        <span className="label">Цель на день</span>
        <span className="goal-n">{shown}<small> / {goal}</small></span>
      </div>
      <DotMeter done={done} total={goal} />
      <p className="goal-text">{done >= goal ? 'Цель выполнена. Можно отдохнуть.' : `Осталось ${goal - done} ${plural(goal - done, 'задание', 'задания', 'заданий')}`}</p>
    </div>
  );
}

function Subjects() {
  const ids = useSetting<string[]>('home.subjects');
  const grade = Number(useSetting<string>('study.grade')) || null;
  const seen = useStore(graphHintSeen);
  const cat = useAsync((s) => api.catalog({ pageSize: 1 }, s), []);
  const counts = new Map((cat.data?.facets.subjects ?? []).map((f) => [f.value, f.count]));
  const list = SUBJECTS.filter((s) => ids.includes(s.id));
  if (list.length === 0) return null;
  const max = Math.max(1, ...list.map((s) => counts.get(s.id) ?? 0));
  const items: GraphItem[] = list.map((s) => {
    const c = counts.get(s.id) ?? 0;
    return {
      id: s.id,
      label: s.short,
      sub: cat.data ? `${c} уч.` : '',
      aria: `${s.name}: ${c} ${plural(c, 'учебник', 'учебника', 'учебников')}`,
      weight: Math.sqrt(c / max),
      dim: grade !== null && (grade < s.gradeFrom || grade > s.gradeTo),
      to: `/catalog?subject=${s.id}`,
    };
  });
  return (
    <section>
      <Label large right={seen ? undefined : 'потяните шарик'}>Предметы</Label>
      <SubjectGraph items={items} total={cat.data?.total ?? null} ready={cat.data !== null || cat.error !== null} />
      {grade !== null ? <p className="hint">Серые — предметы, которых нет в {grade} классе.</p> : null}
    </section>
  );
}

function Shelf({ title, ids, empty }: { title: string; ids: string[]; empty?: boolean }) {
  const books = useBooks(ids.slice(0, 10));
  if (ids.length === 0 || (books.length === 0 && empty)) return null;
  return (
    <section>
      <Label large>{title}</Label>
      <div className="shelf">
        {books.map((b) => (
          <Link key={b.id} to={`/book/${b.id}`} className="shelf-item">
            <Cover book={b} size="lg" />
            <span className="shelf-title">{b.title}</span>
            <span className="shelf-meta">{textbookMeta(b)}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

export function Home() {
  const [wave, setWave] = useState(0);
  const blocks = useSetting<string[]>('home.blocks');
  const hero = useSetting<string>('home.hero');
  const bar = useSetting<string>('search.bar');
  const recent = useStore(recentTextbooks);
  const fav = useFavTextbooks();
  const render = (id: string) => {
    switch (id) {
      case 'search': return <AskBar compact={bar === 'compact'} />;
      case 'quick': return <Quick />;
      case 'goal': return <Goal />;
      case 'subjects': return <Subjects />;
      case 'theory': return <TheoryBlock />;
      case 'lab': return <LabBlock />;
      case 'recent': return <Shelf title="Недавно" ids={recent} empty />;
      case 'favorites': return <Shelf title="Избранное" ids={fav} empty />;
      default: return null;
    }
  };
  return (
    <main className="page home">
      <div className="home-top">
        <span className="label">{DATE()}</span>
        <IconButton icon="settings" label="Настройки" onClick={() => navigate('/settings')} />
      </div>
      {hero === 'dots' ? <div className="hero-wrap" role="presentation" onClick={() => setWave((w) => w + 1)}><DotText key={wave} text="SOLVEX" className="hero-dots" /></div> : hero === 'title' ? <h1 className="h1 hero-title">SOLVEX</h1> : null}
      <StatusLine />
      {blocks.map((b) => <div key={b} className="block">{render(b)}</div>)}
    </main>
  );
}
