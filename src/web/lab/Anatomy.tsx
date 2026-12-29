import { useCallback, useRef, useState } from 'react';
import { BONES, ORGANS } from '../../shared/lab/anatomy.ts';
import type { Part } from '../../shared/lab/anatomy.ts';
import { Button, Segmented } from '../ui/kit.tsx';
import { FlatBody } from './AnatomyFlat.tsx';
import { Swap, shake, useStep } from './anim.tsx';
import { Body3DView } from './Body3DView.tsx';
import type { Mark } from './body3d.ts';
import { useRemembered } from './store.ts';

/**
 * The «Анатомия» tool: a 3D body that can be turned with a finger and tapped, with organs or bones, and a «show me»
 * game. Without WebGL (or if the model does not load) a flat drawing takes its place.
 */

/** parts that lie behind others: in the game a tap over them counts, though something else is in front */
const DEEP = new Set(['pancreas', 'kidneys', 'oesophagus', 'spleen', 'gallbladder', 'appendix', 'thyroid', 'bladder', 'spine', 'scapula']);

interface Game {
  ask: Part;
  picked: string | null;
  right: number;
  total: number;
}

const another = (list: Part[], not?: string): Part => {
  const rest = list.filter((p) => p.id !== not);
  return rest[Math.floor(Math.random() * rest.length)]!;
};

export default function Anatomy() {
  const [mode, setMode] = useRemembered<'organs' | 'bones'>('solvex.anat.mode', ['organs', 'bones'], 'organs');
  const [selected, setSelected] = useState<string | null>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [flat, setFlat] = useState(false);
  const fail = useCallback(() => setFlat(true), []);
  const stage = useRef<HTMLDivElement>(null);
  const parts = mode === 'organs' ? ORGANS : BONES;
  const chosen = parts.find((p) => p.id === selected) ?? null;
  const modeStep = useStep(mode === 'organs' ? 0 : 1);
  const partStep = useStep(parts.findIndex((p) => p.id === selected));

  const tap = (id: string): void => {
    if (!game) setSelected(id);
    else if (game.picked === null) {
      setGame({ ...game, picked: id, right: game.right + (id === game.ask.id ? 1 : 0), total: game.total + 1 });
      if (id !== game.ask.id) shake(stage.current);
    }
  };
  const look = (id: string): 'on' | 'right' | 'wrong' | '' => {
    if (!game) return id === selected ? 'on' : '';
    if (game.picked === null) return '';
    return id === game.ask.id ? 'right' : id === game.picked ? 'wrong' : '';
  };
  const marks: Record<string, Mark> = {};
  for (const p of parts) {
    const mark = look(p.id);
    if (mark) marks[p.id] = mark;
  }
  const touch = (id: string, covers: (part: string) => boolean): void => {
    const hidden = game && game.picked === null && id !== game.ask.id && DEEP.has(game.ask.id) && covers(game.ask.id);
    tap(hidden ? game.ask.id : id);
  };
  // the camera turns to what was chosen, or to the answer of the game
  const focus = game ? (game.picked === null ? null : game.ask.id) : selected;

  return (
    <div className="stack fig">
      <Segmented
        label="Что изучаем"
        value={mode}
        onChange={(v) => {
          setMode(v);
          setSelected(null);
          setGame(null);
        }}
        options={[{ value: 'organs', label: 'Органы' }, { value: 'bones', label: 'Скелет' }]}
      />
      {game && (
        <p key={`${game.ask.id}:${game.picked}`} className="anat-task" role="status">
          {game.picked === null ? (
            <>Покажите: <strong>{game.ask.name}</strong></>
          ) : game.picked === game.ask.id ? (
            <><strong>Верно!</strong> Это {game.ask.name.toLowerCase()}.</>
          ) : (
            <><strong>Нет, это {parts.find((p) => p.id === game.picked)!.name.toLowerCase()}.</strong> {game.ask.name} — зелёным.</>
          )}
          <span>Верно {game.right} из {game.total}</span>
        </p>
      )}
      <div className="fig-stage" ref={stage}>
        {flat ? (
          <FlatBody mode={mode} look={look} onTap={tap} />
        ) : (
          <Body3DView mode={mode} marks={marks} focus={focus} onTap={touch} onFail={fail} />
        )}
      </div>
      <Swap id={mode} step={modeStep}>
        {game ? (
          <>
            {game.picked !== null && <Button full onClick={() => setGame({ ...game, ask: another(parts, game.ask.id), picked: null })}>Дальше</Button>}
            <Button variant="glass" full onClick={() => setGame(null)}>Закончить</Button>
          </>
        ) : (
          <>
            <section className="anat-card" aria-live="polite">
              <Swap id={selected ?? ''} step={partStep} className="anat-inner">
                {chosen ? (
                  <>
                    <h2>{chosen.name}</h2>
                    <span>{chosen.system}</span>
                    <p>{chosen.does}</p>
                    <p>{chosen.fact}</p>
                  </>
                ) : (
                  <p>Нажмите на {mode === 'organs' ? 'орган' : 'кость'} на модели или выберите в списке.</p>
                )}
              </Swap>
            </section>
            <Button
              variant="glass"
              full
              onClick={() => {
                setGame({ ask: another(parts), picked: null, right: 0, total: 0 });
                setSelected(null);
                stage.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
              }}
            >
              Проверить себя
            </Button>
            <div className="fig-chips" role="group" aria-label={mode === 'organs' ? 'Органы' : 'Кости'}>
              {parts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={p.id === selected}
                  onClick={() => {
                    setSelected(p.id);
                    stage.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                  }}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </>
        )}
      </Swap>
      <p className="lab-note">
        {flat
          ? 'Объёмную модель показать не получилось, поэтому здесь упрощённая схема, вид спереди: правая сторона человека — слева.'
          : 'Поворачивайте пальцем, приближайте двумя, двойное касание возвращает вид. Модель взрослого мужчины из набора BodyParts3D, © The Database Center for Life Science, CC BY 4.0. Лёгкие и стенки желудочков в нём не нарисованы и достроены по бронхам, сосудам и полостям; щитовидной железы там нет — она показана упрощённо.'}
      </p>
    </div>
  );
}
