import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ASPECTS, GROUPS, TIMES, correct, search, spoken, tense } from '../../shared/lab/english.ts';
import type { GroupId, Tense, Verb } from '../../shared/lab/english.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Group, Segmented } from '../ui/kit.tsx';
import { Swap, play, shake, useStep } from './anim.tsx';
import { labStore, useRemembered } from './store.ts';

/** The «Английский» tool: a table of irregular verbs, a trainer for their forms and a table of the tenses. */

const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;
function speak(text: string): void {
  if (!canSpeak) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'en-GB';
  utterance.rate = 0.9;
  speechSynthesis.speak(utterance);
}

function GroupChips({ value, onChange }: { value: GroupId; onChange: (v: string) => void }) {
  return (
    <div className="fig-chips" role="group" aria-label="Группа глаголов">
      {GROUPS.map((g) => (
        <button key={g.id} type="button" aria-pressed={g.id === value} onClick={() => onChange(g.id)}>{g.name}</button>
      ))}
    </div>
  );
}

const useGroup = () => useRemembered<GroupId>('solvex.eng.group', GROUPS.map((g) => g.id), 'all');

// ── the table ───────────────────────────────────────────────────────────────────────────────────────────────────

function Verbs() {
  const [only, setOnly] = useGroup();
  const [query, setQuery] = useState('');
  const found = search(query, only);
  const step = useStep(GROUPS.findIndex((g) => g.id === only));
  return (
    <>
      <div className="searchbox">
        <Icon name="search" size={18} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="went, писать…" enterKeyHint="search" aria-label="Найти глагол" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      </div>
      <GroupChips value={only} onChange={setOnly} />
      <p className="lab-note" role="status">{found.length === 0 ? 'Такого глагола в списке нет' : `Глаголов: ${found.length}${canSpeak ? '. Нажмите на строку, чтобы услышать' : ''}`}</p>
      <Swap id={only} step={step}>
        {found.length > 0 && (
          <div className="eng-table">
            <div className="eng-row eng-head" aria-hidden="true">
              <span>V1</span>
              <span>V2</span>
              <span>V3</span>
            </div>
            <Group>
              {found.map((v) => (
                <button key={v.base} type="button" className="eng-row" onClick={() => speak(spoken(v))}>
                  <strong>{v.base}</strong>
                  <span>{v.past}</span>
                  <span>{v.participle}</span>
                  <small>{v.ru}</small>
                </button>
              ))}
            </Group>
          </div>
        )}
      </Swap>
    </>
  );
}

// ── the trainer ─────────────────────────────────────────────────────────────────────────────────────────────────

const pick = (list: Verb[], not?: Verb): Verb => {
  const rest = list.length > 1 ? list.filter((v) => v.base !== not?.base) : list;
  return rest[Math.floor(Math.random() * rest.length)]!;
};

function Trainer() {
  const [only, setOnly] = useGroup();
  const [verb, setVerb] = useState(() => pick(search('', only)));
  const [past, setPast] = useState('');
  const [participle, setParticiple] = useState('');
  const [checked, setChecked] = useState(false);
  const [streak, setStreak] = useState(0);
  const [best, setBest] = useState(() => Number(labStore.get('solvex.eng.best')) || 0);
  const first = useRef<HTMLInputElement>(null);
  const second = useRef<HTMLInputElement>(null);
  const card = useRef<HTMLFormElement>(null);
  const right = { past: correct(past, verb.past), participle: correct(participle, verb.participle) };

  const next = (from: Verb[]): void => {
    setVerb(pick(from, verb));
    setPast('');
    setParticiple('');
    setChecked(false);
  };
  const check = (): void => {
    setChecked(true);
    const win = right.past && right.participle;
    if (win) play(card.current, [{ transform: 'scale(1)' }, { transform: 'scale(1.035)', offset: 0.4 }, { transform: 'scale(1)' }], 480, { ease: 'ease' });
    else shake(card.current);
    const run = win ? streak + 1 : 0;
    setStreak(run);
    if (run > best) {
      setBest(run);
      labStore.set('solvex.eng.best', String(run));
    }
  };
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (checked) {
      next(search('', only));
      first.current?.focus();
    } else if (!past.trim()) first.current?.focus();
    else if (!participle.trim()) second.current?.focus();
    else check();
  };
  const field = (label: string, value: string, set: (v: string) => void, ok: boolean, answer: string, ref: typeof first) => (
    <label className="eng-field">
      <span>{label}</span>
      <input ref={ref} value={value} onChange={(e) => set(e.target.value)} readOnly={checked} aria-label={label} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go" data-right={checked ? ok : undefined} />
      {checked && <em data-right={ok}>{ok ? '✓ верно' : `✗ правильно: ${answer}`}</em>}
    </label>
  );
  return (
    <>
      <GroupChips
        value={only}
        onChange={(g) => {
          setOnly(g);
          next(search('', g as GroupId));
        }}
      />
      <form ref={card} className="eng-card" onSubmit={submit}>
        <p key={verb.base} className="eng-base" data-base={verb.base}>
          <strong>{verb.base}</strong>
          <span>{verb.ru}</span>
        </p>
        {field('Past Simple (V2)', past, setPast, right.past, verb.past, first)}
        {field('Past Participle (V3)', participle, setParticiple, right.participle, verb.participle, second)}
        <div className="eng-actions">
          {checked ? (
            <Button type="submit" full>Дальше</Button>
          ) : (
            <>
              <Button type="submit" full>Проверить</Button>
              <Button variant="glass" full onClick={check}>Не знаю</Button>
            </>
          )}
        </div>
      </form>
      <p className="eng-score" role="status">Подряд верно: <strong key={streak} className="lab-tick">{streak}</strong> · рекорд: <strong>{best}</strong></p>
    </>
  );
}

// ── the tenses ──────────────────────────────────────────────────────────────────────────────────────────────────

/** the formula as it fits a cell: no explanation in brackets, and «V‑ing» does not break at its hyphen */
const cell = (plus: string): string => (plus.startsWith('V (') ? 'V / V-s' : plus.replace(/ \(.*\)$/, '')).replaceAll('-', '\u2011');

function Tenses() {
  const [open, setOpen] = useState<Tense>(() => tense('Present', 'Simple'));
  const name = `${open.time} ${open.aspect}`;
  const step = useStep(ASPECTS.indexOf(open.aspect) * TIMES.length + TIMES.indexOf(open.time));
  return (
    <>
      <div className="eng-grid" role="group" aria-label="Таблица времён">
        <span aria-hidden="true" />
        {TIMES.map((time) => (
          <span key={time} className="eng-colname">{time}</span>
        ))}
        {ASPECTS.map((aspect) => [
          <span key={aspect} className="eng-rowname">{aspect}</span>,
          ...TIMES.map((time) => {
            const x = tense(time, aspect);
            return (
              <button key={`${time} ${aspect}`} type="button" className="eng-cell" aria-pressed={x === open} aria-label={`${time} ${aspect}`} onClick={() => setOpen(x)}>
                {cell(x.plus)}
              </button>
            );
          }),
        ])}
      </div>
      <section className="eng-detail" aria-live="polite">
        <Swap id={name} step={step} className="lab-gap">
          <h2>{name}</h2>
          <p>{open.use}</p>
          <Group>
            {([['+', open.plus], ['−', open.minus], ['?', open.question]] as const).map(([sign, form]) => (
              <div key={sign} className="eng-form">
                <span>{sign}</span>
                <strong>{form}</strong>
              </div>
            ))}
          </Group>
          <p className="lab-note">Слова-подсказки: {open.signals}</p>
          <button type="button" className="eng-example" onClick={() => speak(open.example)}>
            <strong>{open.example}</strong>
            <span>{open.translation}</span>
          </button>
        </Swap>
      </section>
    </>
  );
}

type Tab = 'verbs' | 'train' | 'tenses';

export default function English() {
  const [tab, setTab] = useRemembered<Tab>('solvex.eng.tab', ['verbs', 'train', 'tenses'], 'verbs');
  const step = useStep(['verbs', 'train', 'tenses'].indexOf(tab));
  return (
    <div className="stack fig">
      <Segmented label="Что изучаем" value={tab} onChange={setTab} options={[{ value: 'verbs', label: 'Глаголы' }, { value: 'train', label: 'Тренажёр' }, { value: 'tenses', label: 'Времена' }]} />
      <Swap id={tab} step={step}>
        {tab === 'verbs' ? <Verbs /> : tab === 'train' ? <Trainer /> : <Tenses />}
      </Swap>
    </div>
  );
}
