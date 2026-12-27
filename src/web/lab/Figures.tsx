import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { num } from '../../shared/lab/format.ts';
import { PLANES, SOLIDS, UNITS, defaults, planeCalcs, planeDrawing, project, rotation, solidCalcs, solidCurves, solidRadius, triangleCalcs, triangleInfo, triangleKind, valueText } from '../../shared/lab/geometry.ts';
import type { Calc, Param, PlaneDrawing, PlaneId, Pt, SolidId, Unit, Values } from '../../shared/lab/geometry.ts';
import { motionK } from '../lib/motion.ts';
import { Button, Group, Label, Segmented } from '../ui/kit.tsx';
import { Swap, glide, useStep } from './anim.tsx';
import { useRemembered } from './store.ts';

/** The «Фигуры» tool: a triangle whose corners are dragged, plane figures and solids with sliders, every formula with its numbers. */

type Space = 'plane' | 'solid';

// ── the triangle: drag its corners (or move them with the arrow keys) ────────────────────────────────────────────

const ROOT3 = Math.sqrt(3);
const PRESETS: { id: string; label: string; points: Pt[] }[] = [
  { id: '345', label: '3-4-5', points: [{ x: -2, y: -1.5 }, { x: 2, y: -1.5 }, { x: -2, y: 1.5 }] },
  { id: 'eq', label: 'Равносторонний', points: [{ x: -3, y: -ROOT3 }, { x: 3, y: -ROOT3 }, { x: 0, y: 2 * ROOT3 }] },
  { id: 'iso', label: 'Равнобедренный', points: [{ x: -2.5, y: -2 }, { x: 2.5, y: -2 }, { x: 0, y: 3 }] },
  { id: 'obtuse', label: 'Тупоугольный', points: [{ x: -1, y: -1.5 }, { x: 4, y: -1.5 }, { x: -4, y: 2 }] },
];
const NAMES = ['A', 'B', 'C'];
type Extra = 'incircle' | 'circumcircle' | 'height';
const EXTRAS: { id: Extra; label: string }[] = [
  { id: 'height', label: 'Высота из A' },
  { id: 'incircle', label: 'Вписанная окружность' },
  { id: 'circumcircle', label: 'Описанная окружность' },
];

/** to the half-unit grid, inside the drawing */
const snap = (v: number, limit: number): number => Math.max(-limit, Math.min(limit, Math.round(v * 2) / 2));

function TriangleStage({ points, onPoints, shown }: { points: Pt[]; onPoints: (p: Pt[]) => void; shown: Set<Extra> }) {
  const svg = useRef<SVGSVGElement>(null);
  const held = useRef<number | null>(null);
  const [A, B, C] = points as [Pt, Pt, Pt];
  const t = triangleInfo(A, B, C);
  const centre = { x: (A.x + B.x + C.x) / 3, y: (A.y + B.y + C.y) / 3 };
  const put = (i: number, x: number, y: number): void => onPoints(points.map((p, k) => (k === i ? { x: snap(x, 5.5), y: snap(y, 4) } : p)));

  const move = (e: ReactPointerEvent): void => {
    const i = held.current;
    const screen = svg.current?.getScreenCTM();
    if (i === null || !screen) return;
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(screen.inverse());
    put(i, q.x, -q.y);
  };
  const release = (): void => void (held.current = null);
  const keys = (i: number) => (e: ReactKeyboardEvent): void => {
    const step = { ArrowLeft: [-0.5, 0], ArrowRight: [0.5, 0], ArrowUp: [0, 0.5], ArrowDown: [0, -0.5] }[e.key];
    if (!step) return;
    e.preventDefault();
    put(i, points[i]!.x + step[0]!, points[i]!.y + step[1]!);
  };

  // the height from A meets the line BC at its foot, which lies beyond a side of an obtuse triangle
  const along = t.a > 0 ? ((A.x - B.x) * (C.x - B.x) + (A.y - B.y) * (C.y - B.y)) / (t.a * t.a) : 0;
  const foot = { x: B.x + along * (C.x - B.x), y: B.y + along * (C.y - B.y) };

  return (
    <svg ref={svg} viewBox="-6 -4.5 12 9" role="group" aria-label="Треугольник: вершины можно тянуть" onPointerMove={move} onPointerUp={release} onPointerCancel={release}>
      {Array.from({ length: 11 }, (_, k) => <line key={`x${k}`} className="fig-grid" x1={k - 5} y1={-4.5} x2={k - 5} y2={4.5} />)}
      {Array.from({ length: 9 }, (_, k) => <line key={`y${k}`} className="fig-grid" x1={-6} y1={k - 4} x2={6} y2={k - 4} />)}
      <polygon className="fig-shape" points={points.map((p) => `${p.x},${-p.y}`).join(' ')} />
      {t.ok && shown.has('incircle') && <circle className="fig-circle" cx={t.incenter.x} cy={-t.incenter.y} r={t.r} />}
      {t.ok && shown.has('circumcircle') && <circle className="fig-circle" cx={t.circumcenter.x} cy={-t.circumcenter.y} r={t.R} />}
      {t.ok && shown.has('height') && (
        <>
          <line className="fig-line" x1={A.x} y1={-A.y} x2={foot.x} y2={-foot.y} />
          {(along < 0 || along > 1) && <line className="fig-line fig-dash" x1={(along < 0 ? B : C).x} y1={-(along < 0 ? B : C).y} x2={foot.x} y2={-foot.y} />}
        </>
      )}
      {[[B, C, 'a'], [C, A, 'b'], [A, B, 'c']].map(([p, q, name]) => {
        const m = { x: ((p as Pt).x + (q as Pt).x) / 2, y: ((p as Pt).y + (q as Pt).y) / 2 };
        const out = Math.hypot(m.x - centre.x, m.y - centre.y) || 1;
        return <text key={name as string} className="fig-label fig-side" fontSize={0.42} x={m.x + ((m.x - centre.x) / out) * 0.38} y={-(m.y + ((m.y - centre.y) / out) * 0.38)}>{name as string}</text>;
      })}
      {points.map((p, i) => {
        const out = Math.hypot(p.x - centre.x, p.y - centre.y) || 1;
        return (
          <g key={NAMES[i]}>
            <text className="fig-label" fontSize={0.52} x={p.x + ((p.x - centre.x) / out) * 0.55} y={-(p.y + ((p.y - centre.y) / out) * 0.55)}>{NAMES[i]}</text>
            <circle className="fig-handle" cx={p.x} cy={-p.y} r={0.18} />
            <circle
              className="fig-hit"
              cx={p.x}
              cy={-p.y}
              r={0.75}
              tabIndex={0}
              role="button"
              aria-label={`Вершина ${NAMES[i]}: ${num(p.x)}; ${num(p.y)}. Стрелки двигают`}
              onKeyDown={keys(i)}
              onPointerDown={(e) => {
                held.current = i;
                svg.current?.setPointerCapture(e.pointerId);
              }}
            />
          </g>
        );
      })}
    </svg>
  );
}

// ── plane figures drawn from their parameters ────────────────────────────────────────────────────────────────────

/** A box of 4 : 3 around everything the figure can become, so that moving a slider really makes it bigger or smaller. */
function frame(drawings: PlaneDrawing[]): { x: number; y: number; w: number; h: number } {
  const pts: Pt[] = [];
  for (const d of drawings) {
    for (const p of d.polygons) pts.push(...p);
    for (const l of d.lines) pts.push(l.a, l.b);
    for (const l of d.labels) pts.push(l.at);
    for (const c of d.circles) pts.push({ x: c.c.x - c.r, y: c.c.y - c.r }, { x: c.c.x + c.r, y: c.c.y + c.r });
  }
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => -p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const w = Math.max(Math.max(...xs) - Math.min(...xs), ((Math.max(...ys) - Math.min(...ys)) * 4) / 3) + 0.9;
  return { x: cx - w / 2, y: cy - (w * 3) / 8, w, h: (w * 3) / 4 };
}

function PlaneStage({ id, values, params }: { id: PlaneId; values: Values; params: Param[] }) {
  const d = planeDrawing(id, values);
  const largest = Object.fromEntries(params.map((p) => [p.id, p.kind === 'deg' ? (values[p.id] ?? p.value) : p.max]));
  const box = frame([d, ...[30, 90, 150].map((alpha) => planeDrawing(id, { ...largest, ...(params.some((p) => p.id === 'alpha') ? { alpha } : {}) }))]);
  const at = (p: Pt): string => `${p.x},${-p.y}`;
  return (
    <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} role="img" aria-label={PLANES.find((p) => p.id === id)!.name}>
      {d.circles.map((c, i) => <circle key={i} className="fig-shape" cx={c.c.x} cy={-c.c.y} r={c.r} />)}
      {d.sectors.map((s, i) =>
        s.to - s.from >= Math.PI * 2 - 1e-6 ? (
          <circle key={i} className="fig-sector" cx={s.c.x} cy={-s.c.y} r={s.r} />
        ) : (
          <path key={i} className="fig-sector" d={`M ${at(s.c)} L ${at({ x: s.c.x + s.r * Math.cos(s.from), y: s.c.y + s.r * Math.sin(s.from) })} A ${s.r} ${s.r} 0 ${s.to - s.from > Math.PI ? 1 : 0} 0 ${at({ x: s.c.x + s.r * Math.cos(s.to), y: s.c.y + s.r * Math.sin(s.to) })} Z`} />
        ),
      )}
      {d.polygons.map((p, i) => <polygon key={i} className="fig-shape" points={p.map(at).join(' ')} />)}
      {d.lines.map((l, i) => <line key={i} className={l.dashed ? 'fig-line fig-dash' : 'fig-line'} x1={l.a.x} y1={-l.a.y} x2={l.b.x} y2={-l.b.y} />)}
      {d.labels.map((l, i) => <text key={i} className="fig-label" fontSize={box.w * 0.045} x={l.at.x} y={-l.at.y}>{l.text}</text>)}
    </svg>
  );
}

// ── solids: turned with a finger, hidden edges dashed ────────────────────────────────────────────────────────────

const START = { yaw: 0.55, pitch: 0.42 };

function SolidStage({ id, values, params }: { id: SolidId; values: Values; params: Param[] }) {
  // a solid arrives turning, and «Вид сначала» turns it back the short way
  const [view, setView] = useState(() => (motionK() > 0 ? { yaw: START.yaw - 2.4, pitch: START.pitch + 0.45 } : START));
  const spin = useRef<() => void>(() => undefined);
  const home = (from: typeof START, ms: number): void => {
    spin.current();
    const turns = Math.atan2(Math.sin(START.yaw - from.yaw), Math.cos(START.yaw - from.yaw));
    spin.current = glide([from.yaw, from.pitch], [from.yaw + turns, START.pitch], ms, ([yaw, pitch], done) => setView(done ? START : { yaw: yaw!, pitch: pitch! }));
  };
  useEffect(() => {
    home(view, 900);
    return () => spin.current();
    // only on arrival
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const last = useRef<{ x: number; y: number } | null>(null);
  const rot = rotation(view.yaw, view.pitch);
  const { visible, hidden } = project(solidCurves(id, values, rot), rot);
  // room for the biggest of its kind, but a small one is not drawn as a speck
  const R = Math.max(solidRadius(id, values), solidRadius(id, Object.fromEntries(params.map((p) => [p.id, p.id === 'n' ? (values.n ?? p.value) : p.max]))) * 0.55) * 1.12;
  const turn = (dx: number, dy: number): void => {
    spin.current();
    setView((v) => ({ yaw: v.yaw + dx, pitch: Math.max(-1.45, Math.min(1.45, v.pitch + dy)) }));
  };
  const release = (): void => void (last.current = null);
  const line = (p: Pt[]): string => p.map((q) => `${q.x},${-q.y}`).join(' ');
  return (
    <>
      <svg
        viewBox={`${(-R * 4) / 3} ${-R} ${(R * 8) / 3} ${R * 2}`}
        tabIndex={0}
        role="img"
        aria-label={`${SOLIDS.find((s) => s.id === id)!.name}. Поворачивается пальцем или стрелками`}
        onKeyDown={(e) => {
          const step = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, -0.15], ArrowDown: [0, 0.15] }[e.key];
          if (!step) return;
          e.preventDefault();
          turn(step[0]!, step[1]!);
        }}
        onPointerDown={(e) => {
          last.current = { x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!last.current) return;
          turn((e.clientX - last.current.x) * 0.012, (e.clientY - last.current.y) * 0.012);
          last.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerUp={release}
        onPointerCancel={release}
      >
        {hidden.map((p, i) => <polyline key={`h${i}`} className="fig-edge fig-hidden" points={line(p)} />)}
        {visible.map((p, i) => <polyline key={`v${i}`} className="fig-edge" points={line(p)} />)}
      </svg>
      <button type="button" className="fig-reset" onClick={() => home(view, 520)}>Вид сначала</button>
    </>
  );
}

// ── the screen ──────────────────────────────────────────────────────────────────────────────────────────────────

function Calcs({ calcs, unit }: { calcs: Calc[]; unit: Unit }) {
  return (
    <Group>
      {calcs.map((c) => (
        <div key={c.id} className="calc">
          <span>{c.label}</span>
          <strong>{valueText(c, unit)}</strong>
          <span className="calc-formula">{c.subst ? `${c.formula} = ${c.subst}` : c.formula}</span>
        </div>
      ))}
    </Group>
  );
}

export default function Figures() {
  const [space, setSpace] = useRemembered<Space>('solvex.fig.space', ['plane', 'solid'], 'plane');
  const [plane, setPlane] = useRemembered<PlaneId>('solvex.fig.plane', PLANES.map((p) => p.id), 'triangle');
  const [solid, setSolid] = useRemembered<SolidId>('solvex.fig.solid', SOLIDS.map((s) => s.id), 'cube');
  const [unit, setUnit] = useRemembered<Unit>('solvex.fig.unit', UNITS.map((u) => u.id), 'cm');
  const [points, setPoints] = useState<Pt[]>(PRESETS[0]!.points);
  const [shown, setShown] = useState<Set<Extra>>(() => new Set());
  const [changed, setChanged] = useState<Record<string, Values>>({});

  const list = space === 'plane' ? PLANES : SOLIDS;
  const id = space === 'plane' ? plane : solid;
  const figure = list.find((f) => f.id === id)!;
  const key = `${space}:${id}`;
  const spaceStep = useStep(space === 'plane' ? 0 : 1);
  const step = useStep((space === 'plane' ? 0 : 100) + list.findIndex((f) => f.id === id));
  // the corners of the triangle travel to a preset
  const travel = useRef<() => void>(() => undefined);
  useEffect(() => () => travel.current(), []);
  const place = (next: Pt[]): void => {
    travel.current();
    setPoints(next);
  };
  const travelTo = (target: Pt[]): void => {
    travel.current();
    const flat = (of: Pt[]): number[] => of.flatMap((p) => [p.x, p.y]);
    travel.current = glide(flat(points), flat(target), 480, (n, done) => setPoints(done ? target : target.map((_, i) => ({ x: n[2 * i]!, y: n[2 * i + 1]! }))));
  };
  const values = { ...defaults(figure.params), ...changed[key] };
  const triangle = space === 'plane' && plane === 'triangle';
  const t = triangleInfo(points[0]!, points[1]!, points[2]!);
  const calcs = triangle ? triangleCalcs(t) : space === 'plane' ? planeCalcs(plane, values) : solidCalcs(solid, values);
  const toggle = (x: Extra): void => setShown((s) => new Set(s.has(x) ? [...s].filter((v) => v !== x) : [...s, x]));

  return (
    <div className="stack fig">
      <Segmented label="Плоские фигуры или тела" value={space} onChange={setSpace} options={[{ value: 'plane', label: 'Плоские' }, { value: 'solid', label: 'Тела' }]} />
      <Swap id={space} step={spaceStep}>
        <div className="fig-chips" role="group" aria-label="Фигура">
          {list.map((f) => (
            <button key={f.id} type="button" aria-pressed={f.id === id} onClick={() => (space === 'plane' ? setPlane(f.id) : setSolid(f.id))}>{f.name}</button>
          ))}
        </div>
      </Swap>

      <Swap id={key} step={step}>
        <div className="fig-stage">
          {triangle ? (
            <TriangleStage points={points} onPoints={place} shown={shown} />
          ) : space === 'plane' ? (
            <PlaneStage id={plane} values={values} params={figure.params} />
          ) : (
            <SolidStage id={solid} values={values} params={figure.params} />
          )}
        </div>

        {triangle && (
          <>
            <div className="fig-chips" role="group" aria-label="Заготовки треугольника">
              {PRESETS.map((p) => <button key={p.id} type="button" aria-pressed={p.points === points} onClick={() => travelTo(p.points)}>{p.label}</button>)}
            </div>
            <div className="fig-chips" role="group" aria-label="Что показать">
              {EXTRAS.map((x) => <button key={x.id} type="button" aria-pressed={shown.has(x.id)} onClick={() => toggle(x.id)}>{x.label}</button>)}
            </div>
          </>
        )}

        {figure.params.map((p) => {
          const value = values[p.id]!;
          return (
            <label key={p.id} className="fig-param">
              <span><b>{p.sym}</b> · {p.name}</span>
              <span className="slider">
                <input
                  type="range"
                  min={p.min}
                  max={p.max}
                  step={p.step}
                  value={value}
                  aria-label={p.name}
                  style={{ ['--pct' as string]: `${((value - p.min) / (p.max - p.min)) * 100}%` }}
                  onChange={(e) => setChanged((all) => ({ ...all, [key]: { ...all[key], [p.id]: Number(e.target.value) } }))}
                />
                <output className="slider-val">
                  {num(value)}
                  {p.kind === 'deg' ? '°' : ''}
                </output>
              </span>
            </label>
          );
        })}

        <Segmented label="Единицы длины" value={unit} onChange={setUnit} options={UNITS.map((u) => ({ value: u.id, label: u.label }))} />

        <section>
          <Label>{triangle ? (t.ok ? triangleKind(t) : 'Три точки на одной прямой') : figure.name}</Label>
          {calcs.length > 0 ? <Calcs calcs={calcs} unit={unit} /> : <Button onClick={() => travelTo(PRESETS[0]!.points)}>Вернуть треугольник</Button>}
        </section>
      </Swap>
    </div>
  );
}
