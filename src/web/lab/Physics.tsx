import { useState } from 'react';
import { FORMULAS, TOPICS, parse, solve } from '../../shared/lab/physics.ts';
import type { Formula, TopicId, Values } from '../../shared/lab/physics.ts';
import { Group, Segmented } from '../ui/kit.tsx';
import { Fold, Swap, useStep } from './anim.tsx';
import { Circuit, ThrownBody } from './PhysicsModels.tsx';
import { useRemembered } from './store.ts';

/** The «Физика» tool: formulas that solve for any of their quantities, a thrown body and a circuit. */

const examples = (f: Formula): Values => Object.fromEntries(f.vars.map((v) => [v.id, v.example]));
/** «s = v·t»: the first quantity of the formula, with letters */
const headline = (f: Formula): string => solve(f, f.vars[0]!.id, examples(f))!.letters;

function Calculator({ formula }: { formula: Formula }) {
  const [target, setTarget] = useState(formula.vars[0]!.id);
  const [typed, setTyped] = useState<Record<string, string>>(() => Object.fromEntries(formula.vars.map((v) => [v.id, String(v.example).replace('.', ',')])));
  const given = formula.vars.filter((v) => v.id !== target);
  const values: Values = Object.fromEntries(formula.vars.map((v) => [v.id, parse(typed[v.id] ?? '')]));
  const answer = solve(formula, target, values);
  const missing = given.some((v) => Number.isNaN(values[v.id]));
  const step = useStep(formula.vars.findIndex((v) => v.id === target));
  return (
    <div className="solver">
      <div className="fig-chips" role="group" aria-label="Что найти">
        {formula.vars.map((v) => (
          <button key={v.id} type="button" aria-pressed={v.id === target} onClick={() => setTarget(v.id)}>найти {v.symbol}</button>
        ))}
      </div>
      <Swap id={target} step={step} className="lab-gap">
        {given.map((v) => (
          <label key={v.id} className="quantity">
            <span>
              <b>{v.symbol}</b> — {v.name}
            </span>
            <input type="text" inputMode="decimal" enterKeyHint="done" autoComplete="off" value={typed[v.id]} aria-label={`${v.symbol}, ${v.name}`} onChange={(e) => setTyped((all) => ({ ...all, [v.id]: e.target.value }))} />
            <em>{v.unit}</em>
          </label>
        ))}
      </Swap>
      <output className="solver-result" aria-live="polite">
        {answer ? (
          <>
            <span>{answer.letters}</span>
            <strong key={answer.numbers} className="lab-tick">{answer.numbers}</strong>
          </>
        ) : (
          <span>{missing ? 'Введите все величины' : 'С такими числами ответа нет'}</span>
        )}
      </output>
    </div>
  );
}

function Formulas() {
  const [topic, setTopic] = useRemembered<TopicId>('solvex.phys.topic', TOPICS.map((t) => t.id), 'motion');
  const [open, setOpen] = useState<string | null>(null);
  const step = useStep(TOPICS.findIndex((t) => t.id === topic));
  return (
    <>
      <div className="fig-chips" role="group" aria-label="Раздел">
        {TOPICS.map((t) => (
          <button key={t.id} type="button" aria-pressed={t.id === topic} onClick={() => setTopic(t.id)}>{t.name}</button>
        ))}
      </div>
      <Swap id={topic} step={step}>
        <Group>
          {FORMULAS.filter((f) => f.topic === topic).map((f) => (
            <div key={f.id}>
              <button type="button" className="formula-row" aria-expanded={open === f.id} onClick={() => setOpen(open === f.id ? null : f.id)}>
                <span>{f.name}</span>
                <strong>{headline(f)}</strong>
              </button>
              <Fold open={open === f.id}>
                <Calculator formula={f} />
              </Fold>
            </div>
          ))}
        </Group>
      </Swap>
    </>
  );
}

type Tab = 'formulas' | 'throw' | 'circuit';

export default function Physics() {
  const [tab, setTab] = useRemembered<Tab>('solvex.phys.tab', ['formulas', 'throw', 'circuit'], 'formulas');
  const step = useStep(['formulas', 'throw', 'circuit'].indexOf(tab));
  return (
    <div className="stack fig">
      <Segmented label="Что изучаем" value={tab} onChange={setTab} options={[{ value: 'formulas', label: 'Формулы' }, { value: 'throw', label: 'Бросок' }, { value: 'circuit', label: 'Цепи' }]} />
      <Swap id={tab} step={step}>
        {tab === 'formulas' ? <Formulas /> : tab === 'throw' ? <ThrownBody /> : <Circuit />}
      </Swap>
    </div>
  );
}
