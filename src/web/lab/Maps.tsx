import { useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { MAP_GROUPS, distanceToShape, placeAt } from '../../shared/lab/maps.ts';
import type { MapGroupId, WorldFile } from '../../shared/lab/maps.ts';
import { Button, Segmented } from '../ui/kit.tsx';
import { Swap, shake, useStep } from './anim.tsx';
import { createMapView, prepare } from './mapView.ts';
import type { MapData, MapItem, MapOptions, MapState, MapView } from './mapView.ts';
import { useRemembered } from './store.ts';
import worldJson from './world.json';

/**
 * The «Карты» tool: a physical map of the world that can be dragged and zoomed, groups of places (continents, seas,
 * rivers, mountains…) with a line about each, and a «show it on the map» game, as with a contour map at school.
 */

let cached: MapData | null = null;
const mapData = (): MapData => (cached ??= prepare(worldJson as unknown as WorldFile));

/** places that are dots: a finger needs more room around them */
const DOTS: MapGroupId[] = ['peaks', 'capes'];
/** what any map shows anyway, so it stays on the screen while the game asks */
const ALWAYS: MapGroupId[] = ['rivers', 'lakes', 'peaks', 'capes'];

interface Game {
  ask: MapItem;
  /** undefined: not answered yet; null: tapped where nothing of the group is */
  answer?: MapItem | null;
  right: number;
  total: number;
  asked: string[];
}

/** the next question: every place once before any comes again */
const question = (list: MapItem[], asked: string[]): { ask: MapItem; asked: string[] } => {
  const left = list.filter((p) => !asked.includes(p.id));
  const pool = left.length ? left : list.filter((p) => p.id !== asked[asked.length - 1]);
  const ask = pool[Math.floor(Math.random() * pool.length)]!;
  return { ask, asked: left.length ? [...asked, ask.id] : [ask.id] };
};

function MapCanvas({ state, onTap, view, label }: { state: MapState; onTap: MapOptions['onTap']; view: MutableRefObject<MapView | null>; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const tap = useRef(onTap);
  tap.current = onTap;
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const made = createMapView(el, mapData(), { onTap: (x, y, reach) => tap.current(x, y, reach), onZoom: setZoomed });
    view.current = made;
    // lets the browser tests find a place on the screen
    (el as HTMLCanvasElement & { mapView?: MapView }).mapView = made;
    return () => {
      made.destroy();
      view.current = null;
    };
  }, [view]);
  useEffect(() => view.current?.show(state), [view, state]);

  return (
    <>
      <canvas ref={canvas} className="map-canvas" tabIndex={0} role="img" aria-label={label} />
      <div className="map-zoom">
        <button type="button" aria-label="Приблизить" onClick={() => view.current?.zoomBy(2)}>+</button>
        <button type="button" aria-label="Отдалить" disabled={!zoomed} onClick={() => view.current?.zoomBy(0.5)}>−</button>
      </div>
      {zoomed && (
        <button type="button" className="map-reset" onClick={() => view.current?.focus(null)}>Весь мир</button>
      )}
    </>
  );
}

export default function Maps() {
  const [group, setGroup] = useRemembered<MapGroupId>('solvex.maps.group', MAP_GROUPS.map((g) => g.id), 'continents');
  const [selected, setSelected] = useState<string | null>(null);
  const [game, setGame] = useState<Game | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const view = useRef<MapView | null>(null);
  const items = useMemo(() => mapData().items.filter((p) => p.group === group), [group]);
  const info = MAP_GROUPS.find((g) => g.id === group)!;
  const chosen = items.find((p) => p.id === selected) ?? null;
  const groupStep = useStep(MAP_GROUPS.indexOf(info));
  const placeStep = useStep(items.findIndex((p) => p.id === selected));
  const answered = game !== null && game.answer !== undefined;

  const state = useMemo<MapState>(() => {
    const marks: MapState['marks'] = [];
    if (!game) {
      if (chosen) marks.push({ item: chosen, tone: 'on' });
    } else if (game.answer !== undefined) {
      if (game.answer && game.answer !== game.ask) marks.push({ item: game.answer, tone: 'wrong' });
      marks.push({ item: game.ask, tone: 'right' });
    }
    return { outline: !game || ALWAYS.includes(group) ? items : [], marks };
  }, [game, chosen, group, items]);

  const tap: MapOptions['onTap'] = (x, y, reach) => {
    const near = reach(DOTS.includes(group) ? 22 : 14);
    if (!game) {
      setSelected(placeAt(x, y, items, near)?.id ?? null);
      return;
    }
    if (game.answer !== undefined) return;
    // the place asked for counts even where a smaller one lies over it
    const right = distanceToShape(x, y, game.ask.shape) <= (game.ask.shape.areas.length ? reach(8) : near);
    const answer = right ? game.ask : placeAt(x, y, items, near);
    setGame({ ...game, answer, right: game.right + (right ? 1 : 0), total: game.total + 1 });
    if (!right) {
      shake(stage.current);
      view.current?.focus(game.ask);
    }
  };
  const start = (from: Game | null): void => {
    setGame({ ...question(items, from?.asked ?? []), right: from?.right ?? 0, total: from?.total ?? 0 });
    setSelected(null);
    view.current?.focus(null);
    stage.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const leave = (): void => {
    setGame(null);
    view.current?.focus(null);
  };

  return (
    <div className="stack fig">
      <Segmented
        label="Что показать"
        value={group}
        onChange={(v) => {
          setGroup(v);
          setSelected(null);
          leave();
        }}
        options={MAP_GROUPS.map((g) => ({ value: g.id, label: g.title }))}
      />
      {game && (
        <p key={`${game.ask.id}:${answered}`} className="map-task" role="status">
          {game.answer === undefined ? (
            <>Покажите на карте: <strong>{game.ask.name}</strong></>
          ) : game.answer === game.ask ? (
            <><strong>Верно!</strong> {game.ask.name}.</>
          ) : (
            <><strong>{game.answer ? `Нет, это — ${game.answer.name}.` : 'Мимо.'}</strong> {game.ask.name} — зелёным.</>
          )}
          <span>Верно {game.right} из {game.total}</span>
        </p>
      )}
      <div className="fig-stage map-stage" ref={stage}>
        <MapCanvas state={state} onTap={tap} view={view} label="Физическая карта мира" />
      </div>
      <Swap id={group} step={groupStep}>
        {game ? (
          <>
            {answered && <Button full onClick={() => start(game)}>Дальше</Button>}
            <Button variant="glass" full onClick={leave}>Закончить</Button>
          </>
        ) : (
          <>
            <section className="map-card" aria-live="polite">
              <Swap id={selected ?? ''} step={placeStep} className="map-inner">
                {chosen ? (
                  <>
                    <h2>{chosen.name}</h2>
                    <p>{chosen.fact}</p>
                  </>
                ) : (
                  <p>Нажмите на карту или выберите {info.one} в списке.</p>
                )}
              </Swap>
            </section>
            <Button variant="glass" full onClick={() => start(null)}>Проверить себя</Button>
            <div className="fig-chips" role="group" aria-label={info.title}>
              {items.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={p.id === selected}
                  onClick={() => {
                    setSelected(p.id);
                    view.current?.focus(p);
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
      <p className="lab-note">Это физическая карта, границ государств на ней нет. Двигайте пальцем, приближайте двумя или кнопками. Небольшие объекты и проливы нанесены приблизительно. Контуры — Natural Earth (общественное достояние).</p>
    </div>
  );
}
