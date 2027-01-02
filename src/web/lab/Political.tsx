import { useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { inside } from '../../shared/lab/maps.ts';
import { PARTS, areaText, cityShown, countryAt, disputedAt, flagOf, peopleText, prepare, search, webZoom } from '../../shared/lab/political.ts';
import type { City, Country, Disputed, PoliticalFile, Political as World } from '../../shared/lab/political.ts';
import { Button, Segmented, TextField } from '../ui/kit.tsx';
import { Swap, shake, useStep } from './anim.tsx';
import { MapCanvas } from './MapCanvas.tsx';
import type { MapOptions, MapState, MapView } from './mapView.ts';
import { painter } from './politicalPaint.ts';
import type { PoliticsView } from './politicalPaint.ts';
import json from './political.json';
import { useRemembered } from './store.ts';

/**
 * The political view of «Карты»: every country and territory with its capital and largest cities, areas of dispute with
 * a line about each, a search, and two games — find the country, or find it by its capital.
 */

let cached: World | null = null;
const world = (): World => (cached ??= prepare(json as unknown as PoliticalFile));

type Chosen = { country: Country } | { city: City } | { dispute: Disputed } | null;
type Mode = 'name' | 'capital';
interface Game {
  mode: Mode;
  ask: Country;
  /** undefined: not answered yet; null: tapped on water */
  answer?: Country | null;
  right: number;
  total: number;
  asked: string[];
}

const FILTERS = [
  { value: 'all', label: 'Все' },
  ...['Европа', 'Азия', 'Африка', 'Сев. Америка', 'Юж. Америка', 'Океания'].map((label, i) => ({ value: String(i), label })),
  { value: 'disputed', label: 'Спорные' },
];
const byName = (a: Country, b: Country): number => a.name.localeCompare(b.name, 'ru');
const flagged = (c: Country): ReactNode => (
  <>
    {c.flag && <span aria-hidden="true">{flagOf(c.flag)} </span>}
    {c.name}
  </>
);

function Links({ title, items }: { title: string; items: Array<{ key: string | number; label: ReactNode; go: () => void }> }) {
  if (!items.length) return null;
  return (
    <div className="map-links" role="group" aria-label={title}>
      <h3>{title}</h3>
      {items.map((i) => (
        <button key={i.key} type="button" onClick={i.go}>{i.label}</button>
      ))}
    </div>
  );
}

function CountryCard({ c, p, show }: { c: Country; p: World; show: (next: Chosen) => void }) {
  const owner = c.owner ? p.countries.find((o) => o.id === c.owner) : undefined;
  const lands = p.countries.filter((o) => o.owner === c.id).sort(byName);
  const towns = p.cities.filter((t) => t.country === c.index && t !== c.capital).sort((a, b) => b.population - a.population).slice(0, 8);
  return (
    <>
      <h2>{flagged(c)}</h2>
      {c.full && <p className="map-full">{c.full}</p>}
      <dl className="map-facts">
        {owner && (
          <>
            <dt>Государство</dt>
            <dd><button type="button" onClick={() => show({ country: owner })}>{owner.name}</button> · {c.status}</dd>
          </>
        )}
        {c.capital && (
          <>
            <dt>Столица</dt>
            <dd>
              <button type="button" onClick={() => show({ city: c.capital! })}>{c.capital.name}</button>
              {c.capitalNote && <small>{c.capitalNote}</small>}
            </dd>
          </>
        )}
        {c.population !== undefined && (
          <>
            <dt>Население</dt>
            <dd>{peopleText(c.population)} <small>{c.year} г.</small></dd>
          </>
        )}
        <dt>Площадь</dt>
        <dd>{areaText(c.area)}</dd>
        <dt>Часть света</dt>
        <dd>{c.parts.map((i) => PARTS[i]).join(' и ')}</dd>
      </dl>
      {c.note && <p>{c.note}</p>}
      <Links title="Соседи" items={[...c.neighbours].sort(byName).map((n) => ({ key: n.id, label: flagged(n), go: () => show({ country: n }) }))} />
      <Links title="Крупные города" items={towns.map((t) => ({ key: t.index, label: t.name, go: () => show({ city: t }) }))} />
      <Links title="Территории" items={lands.map((l) => ({ key: l.id, label: flagged(l), go: () => show({ country: l }) }))} />
    </>
  );
}

function CityCard({ city, p, show }: { city: City; p: World; show: (next: Chosen) => void }) {
  const country = p.countries[city.country]!;
  return (
    <>
      <h2>{city.name}</h2>
      <dl className="map-facts">
        <dt>{city.capital ? 'Столица' : 'Страна'}</dt>
        <dd><button type="button" onClick={() => show({ country })}>{flagged(country)}</button></dd>
        {city.population > 0 && (
          <>
            <dt>Население</dt>
            <dd>{peopleText(city.population)} <small>с пригородами, оценка</small></dd>
          </>
        )}
      </dl>
    </>
  );
}

function DisputeCard({ d, p, show }: { d: Disputed; p: World; show: (next: Chosen) => void }) {
  // who has it on this map: the countries under the middles of its pieces
  const holders = d.of
    ? [d.of]
    : [...new Set(d.rings.map((r) => {
        let [x, y] = [0, 0];
        for (let i = 0; i < r.length; i += 2) [x, y] = [x + r[i]!, y + r[i + 1]!];
        return countryAt(p, (2 * x) / r.length, (2 * y) / r.length);
      }).filter((c): c is Country => c !== null))];
  return (
    <>
      <h2>{d.name}</h2>
      <p>{d.text}</p>
      <Links title="На этой карте" items={holders.map((c) => ({ key: c.id, label: flagged(c), go: () => show({ country: c }) }))} />
    </>
  );
}

export default function Political() {
  const p = world();
  const [filter, setFilter] = useRemembered('solvex.maps.part', FILTERS.map((f) => f.value), 'all');
  const [chosen, setChosen] = useState<Chosen>(null);
  const [query, setQuery] = useState('');
  const [game, setGame] = useState<Game | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const view = useRef<MapView | null>(null);
  const found = useMemo(() => search(p, query), [p, query]);
  const listed = useMemo(() => {
    const here = p.countries.filter((c) => c.id !== 'ATA' && (filter === 'all' || filter === 'disputed' || c.parts.includes(Number(filter)))).sort(byName);
    return { states: here.filter((c) => !c.owner), lands: here.filter((c) => c.owner) };
  }, [p, filter]);
  const answered = game !== null && game.answer !== undefined;
  const key = !chosen ? '' : 'country' in chosen ? chosen.country.id : 'city' in chosen ? `t${chosen.city.index}` : chosen.dispute.id;
  const cardStep = useStep(key.length);
  const filterStep = useStep(FILTERS.findIndex((f) => f.value === filter));

  const state = useMemo<MapState>(() => {
    let show: PoliticsView;
    if (game) {
      const marks: NonNullable<PoliticsView['marks']> = [];
      if (game.answer !== undefined) {
        if (game.answer && game.answer !== game.ask) marks.push({ country: game.answer, tone: 'wrong' });
        marks.push({ country: game.ask, tone: 'right' });
      }
      show = { marks, names: game.answer !== undefined };
    } else {
      show = { names: true, ...(chosen && 'country' in chosen ? { country: chosen.country } : chosen && 'city' in chosen ? { city: chosen.city } : chosen ? { dispute: chosen.dispute } : {}) };
    }
    return { outline: [], marks: [], paint: painter(p, show) };
  }, [p, game, chosen]);

  const toMap = (): void => stage.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  /** chosen from a list or a card: the camera goes there */
  const show = (next: Chosen): void => {
    setChosen(next);
    setQuery('');
    if (!next) return;
    if ('country' in next) view.current?.focusBox(next.country.main, 0.7, 30);
    else if ('city' in next) view.current?.focusBox({ x0: next.city.x, y0: next.city.y, x1: next.city.x, y1: next.city.y }, 1, 14);
    else view.current?.focusBox(next.dispute.box, 0.55, 18);
    toMap();
  };

  const tap: MapOptions['onTap'] = (x, y, reach) => {
    if (game) {
      if (game.answer !== undefined) return;
      const hit = countryAt(p, x, y, reach(12));
      // the state asked for counts even where a speck beside it was caught first
      const right = hit === game.ask || inside(x, y, game.ask.rings);
      setGame({ ...game, answer: right ? game.ask : hit, right: game.right + (right ? 1 : 0), total: game.total + 1 });
      if (!right) {
        shake(stage.current);
        view.current?.focusBox(game.ask.main, 0.5, 12);
      }
      return;
    }
    const zoom = webZoom(1 / reach(1));
    let city: City | null = null;
    let near = reach(14);
    for (const c of p.cities) {
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < near && cityShown(c, zoom)) [city, near] = [c, d];
    }
    if (city) return setChosen({ city });
    const dispute = disputedAt(p, x, y);
    // where the disputed land is a country of its own, its card says it all
    if (dispute && !dispute.of) return setChosen({ dispute });
    const country = countryAt(p, x, y, reach(12));
    setChosen(country ? { country } : null);
  };

  const start = (mode: Mode, from: Game | null): void => {
    const fits = (c: Country): boolean => mode === 'name' || c.capital !== undefined;
    const here = listed.states.filter(fits);
    const list = here.length > 1 ? here : p.countries.filter((c) => !c.owner && c.id !== 'ATA' && fits(c));
    const asked = from?.asked ?? [];
    const left = list.filter((c) => !asked.includes(c.id));
    const pool = left.length ? left : list.filter((c) => c.id !== asked[asked.length - 1]);
    const ask = pool[Math.floor(Math.random() * pool.length)]!;
    setGame({ mode, ask, right: from?.right ?? 0, total: from?.total ?? 0, asked: left.length ? [...asked, ask.id] : [ask.id] });
    setChosen(null);
    setQuery('');
    view.current?.focus(null);
    toMap();
  };
  const leave = (): void => {
    setGame(null);
    view.current?.focus(null);
  };

  return (
    <>
      {game && (
        <p key={`${game.ask.id}:${answered}`} className="map-task" role="status">
          {game.answer === undefined ? (
            game.mode === 'name' ? <>Покажите на карте: <strong>{game.ask.name}</strong></> : <>Покажите страну, столица которой — <strong>{game.ask.capital!.name}</strong></>
          ) : game.answer === game.ask ? (
            <><strong>Верно!</strong> {flagged(game.ask)}{game.mode === 'capital' ? `, столица — ${game.ask.capital!.name}` : ''}.</>
          ) : (
            <><strong>{game.answer ? `Нет, это — ${game.answer.name}.` : 'Мимо.'}</strong> {game.ask.name} — зелёным.</>
          )}
          <span>Верно {game.right} из {game.total}</span>
        </p>
      )}
      <div className="fig-stage map-stage" ref={stage}>
        <MapCanvas state={state} onTap={tap} view={view} label="Политическая карта мира" />
      </div>
      {game ? (
        <>
          {answered && <Button full onClick={() => start(game.mode, game)}>Дальше</Button>}
          <Button variant="glass" full onClick={leave}>Закончить</Button>
        </>
      ) : (
        <>
          <TextField className="map-search" aria-label="Найти страну или город" placeholder="Найти страну или город" type="search" enterKeyHint="search" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query.trim().length >= 2 && (
            <ul className="map-found">
              {found.length === 0 && <li className="map-none">Ничего не нашлось.</li>}
              {found.map((r) =>
                'dispute' in r ? (
                  <li key={r.dispute.id}>
                    <button type="button" onClick={() => show({ dispute: r.dispute })}>
                      {r.dispute.name}
                      <small>спорная территория</small>
                    </button>
                  </li>
                ) : 'country' in r ? (
                  <li key={r.country.id}>
                    <button type="button" onClick={() => show({ country: r.country })}>{flagged(r.country)}</button>
                  </li>
                ) : (
                  <li key={r.city.index}>
                    <button type="button" onClick={() => show({ city: r.city })}>
                      {r.city.name}
                      <small>{p.countries[r.city.country]!.name}</small>
                    </button>
                  </li>
                ),
              )}
            </ul>
          )}
          <section className="map-card" aria-live="polite">
            <Swap id={key} step={cardStep} className="map-inner">
              {!chosen ? (
                <p>Нажмите на страну или город, найдите по названию или выберите в списке.</p>
              ) : 'country' in chosen ? (
                <CountryCard c={chosen.country} p={p} show={show} />
              ) : 'city' in chosen ? (
                <CityCard city={chosen.city} p={p} show={show} />
              ) : (
                <DisputeCard d={chosen.dispute} p={p} show={show} />
              )}
            </Swap>
          </section>
          <div className="map-games">
            <Button variant="glass" full onClick={() => start('name', null)}>Проверить себя</Button>
            <Button variant="glass" full onClick={() => start('capital', null)}>По столицам</Button>
          </div>
          <Segmented label="Часть света" value={filter} onChange={setFilter} options={FILTERS} />
          <Swap id={filter} step={filterStep}>
            {filter === 'disputed' ? (
              <div className="fig-chips" role="group" aria-label="Спорные территории">
                {p.disputed.map((d) => (
                  <button key={d.id} type="button" aria-pressed={key === d.id} onClick={() => show({ dispute: d })}>{d.name}</button>
                ))}
              </div>
            ) : (
              <div className="stack">
                <div className="fig-chips" role="group" aria-label="Государства">
                  {listed.states.map((c) => (
                    <button key={c.id} type="button" aria-pressed={key === c.id} onClick={() => show({ country: c })}>{flagged(c)}</button>
                  ))}
                </div>
                {listed.lands.length > 0 && (
                  <>
                    <h3 className="map-head">Территории</h3>
                    <div className="fig-chips" role="group" aria-label="Территории">
                      {listed.lands.map((c) => (
                        <button key={c.id} type="button" aria-pressed={key === c.id} onClick={() => show({ country: c })}>{flagged(c)}</button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </Swap>
        </>
      )}
      <p className="lab-note">
        Границы показаны так, как на официальных картах России. Штриховкой отмечены спорные территории. Население — оценки Natural Earth (в основном 2019 год), России — Росстата (2025); площадь посчитана по контурам. Контуры — Natural Earth (общественное достояние).
      </p>
    </>
  );
}
