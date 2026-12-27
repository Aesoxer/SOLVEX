import { useEffect, useState } from 'react';
import { num } from '../../shared/lab/format.ts';
import { PLANETS, circuit, flight } from '../../shared/lab/physics.ts';
import type { Throw, Wiring } from '../../shared/lab/physics.ts';
import { Button, Group, Segmented } from '../ui/kit.tsx';
import { useGlide } from './anim.tsx';
import { useRemembered } from './store.ts';

/** Two models of the «Физика» tool: a thrown body and a circuit with three resistors. */

function Range({ letter, name, unit, min, max, value, onChange }: { letter: string; name: string; unit: string; min: number; max: number; value: number; onChange: (v: number) => void }) {
  return (
    <label className="fig-param">
      <span>
        <b>{letter}</b> — {name}
      </span>
      <span className="slider">
        <input type="range" min={min} max={max} step={1} value={value} aria-label={name} style={{ ['--pct' as string]: `${((value - min) / (max - min)) * 100}%` }} onChange={(e) => onChange(Number(e.target.value))} />
        <output className="slider-val">
          {value}
          {unit}
        </output>
      </span>
    </label>
  );
}

const Fact = ({ label, text }: { label: string; text: string }) => (
  <div className="lab-fact">
    <span>{label}</span>
    <strong>{text}</strong>
  </div>
);

// ── a thrown body ───────────────────────────────────────────────────────────────────────────────────────────────

const stillPreferred = (): boolean => document.documentElement.dataset.anim === 'none' || matchMedia('(prefers-reduced-motion: reduce)').matches;

export function ThrownBody() {
  const [planet, setPlanet] = useRemembered<string>('solvex.phys.planet', PLANETS.map((p) => p.id), 'earth');
  const [angle, setAngle] = useState(45);
  const [v, setV] = useState(20);
  const [h, setH] = useState(0);
  const g = PLANETS.find((p) => p.id === planet)!.g;
  const now: Throw = { v, angle, h, g };
  const [launch, setLaunch] = useState<Throw | null>(null);
  const [ghost, setGhost] = useState<Throw | null>(null);
  const [t, setT] = useState(0);
  const same = (a: Throw | null): boolean => !!a && a.v === v && a.angle === angle && a.h === h && a.g === g;
  const flying = same(launch);
  const exact = flight(now);
  // the picture moves to a new planet's gravity, the numbers below change at once
  const shownG = useGlide(g, 700);
  const f = flight({ ...now, g: shownG });

  // the ball crosses the picture in one to four seconds, however long the real flight is
  useEffect(() => {
    if (!launch) return;
    const total = flight(launch).time;
    if (stillPreferred()) {
      setT(total);
      return;
    }
    const wall = Math.min(4, Math.max(1, total)) * 1000;
    let frame = 0;
    let start = 0;
    const step = (at: number): void => {
      start ||= at;
      const part = Math.min(1, (at - start) / wall);
      setT(part * total);
      if (part < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [launch]);

  const old = ghost && !same(ghost) ? flight(ghost) : null;
  const scale = Math.min(348 / Math.max(f.range, old?.range ?? 0, 10), 232 / Math.max(f.apex, old?.apex ?? 0, 5));
  const X = (x: number): number => 30 + x * scale;
  const Y = (y: number): number => 268 - y * scale;
  const path = (of: typeof f): string => Array.from({ length: 81 }, (_, i) => of.at((of.time * i) / 80)).map((p) => `${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
  const time = flying ? t : 0;
  const ball = f.at(time);
  const speed = Math.hypot(ball.vx, ball.vy);
  const bx = X(ball.x);
  const by = Y(ball.y);
  const tip = { x: bx + ball.vx * 1.3, y: by - ball.vy * 1.3 };
  const head = Math.atan2(tip.y - by, tip.x - bx);
  return (
    <>
      <Segmented label="Где бросаем" value={planet} onChange={setPlanet} options={PLANETS.map((p) => ({ value: p.id, label: p.name }))} />
      <div className="fig-stage">
        <svg className="throw" viewBox="0 0 400 300" role="img" aria-label={`Траектория: дальность ${num(exact.range, 1)} м, высота ${num(exact.apex, 1)} м`}>
          <line className="plot-axis" x1={0} y1={268} x2={400} y2={268} />
          {h > 0 && <rect className="throw-tower" x={16} y={Y(h)} width={14} height={268 - Y(h)} />}
          {old && <polyline className="throw-ghost" points={path(old)} />}
          <polyline className="throw-path" points={path(f)} />
          {f.apex > 0 && <line className="circle-dash" x1={30} y1={Y(f.apex)} x2={390} y2={Y(f.apex)} />}
          <text className="plot-num throw-label" x={392} y={Y(f.apex) - 9}>H = {num(f.apex, 1)} м</text>
          {/* to the left of the landing point: the velocity arrow points down and to the right */}
          <text className="plot-num throw-label" x={Math.max(70, X(f.range) - 8)} y={285}>{num(f.range, 1)} м</text>
          {speed > 0 && (
            <g className="throw-arrow">
              <line x1={bx} y1={by} x2={tip.x} y2={tip.y} />
              <path d={`M ${tip.x} ${tip.y} L ${tip.x - 8 * Math.cos(head - 0.4)} ${tip.y - 8 * Math.sin(head - 0.4)} M ${tip.x} ${tip.y} L ${tip.x - 8 * Math.cos(head + 0.4)} ${tip.y - 8 * Math.sin(head + 0.4)}`} />
            </g>
          )}
          <circle className="throw-ball" cx={bx} cy={by} r={7} />
          <text className="plot-read" x={12} y={16}>
            t = {num(time, 1)} с · h = {num(ball.y, 1)} м · v = {num(speed, 1)} м/с
          </text>
        </svg>
      </div>
      <Button
        full
        icon="play"
        onClick={() => {
          if (launch && !same(launch)) setGhost(launch);
          setT(0);
          setLaunch({ ...now });
        }}
      >
        Бросить
      </Button>
      <Range letter="α" name="угол к горизонту" unit="°" min={0} max={90} value={angle} onChange={setAngle} />
      <Range letter="v₀" name="начальная скорость" unit=" м/с" min={1} max={50} value={v} onChange={setV} />
      <Range letter="h" name="высота точки броска" unit=" м" min={0} max={50} value={h} onChange={setH} />
      <Group>
        <Fact label="Время полёта" text={`${num(exact.time, 2)} с`} />
        <Fact label="Дальность" text={`${num(exact.range, 1)} м`} />
        <Fact label="Наибольшая высота" text={`${num(exact.apex, 1)} м`} />
        <Fact label="Скорость у земли" text={`${num(exact.landing, 1)} м/с`} />
        <Fact label="Ускорение свободного падения" text={`g = ${num(g)} м/с²`} />
      </Group>
      <p className="lab-note">Без сопротивления воздуха: по горизонтали тело движется равномерно, по вертикали — равноускоренно.</p>
    </>
  );
}

// ── a circuit ───────────────────────────────────────────────────────────────────────────────────────────────────

/** one piece of wire with the current that runs through it: the dots go faster where it is larger */
const Wire = ({ d, current }: { d: string; current: number }) => (
  <>
    <path className="wire" d={d} />
    <path className="flow" d={d} style={{ animationDuration: `${Math.min(2.5, Math.max(0.12, 1 / current)).toFixed(3)}s` }} />
  </>
);

/** Across the wire its labels sit above and below; along an upright one they stand beside it in three lines. */
function Resistor({ x, y, upright, name, ohms, text }: { x: number; y: number; upright?: boolean; name: string; ohms: number; text: string }) {
  const w = upright ? 18 : 44;
  const hgt = upright ? 44 : 18;
  return (
    <g>
      <rect className="resistor" x={x - w / 2} y={y - hgt / 2} width={w} height={hgt} rx={3} />
      {upright ? (
        <>
          <text className="circuit-name" x={x + 15} y={y - 16}>{name}</text>
          <text className="circuit-name" x={x + 15} y={y}>{ohms} Ом</text>
          <text className="plot-read" x={x + 15} y={y + 17}>{text}</text>
        </>
      ) : (
        <>
          <text className="plot-num" x={x} y={y - 20}>{name} = {ohms} Ом</text>
          <text className="plot-read circuit-value" x={x} y={y + 22}>{text}</text>
        </>
      )}
    </g>
  );
}

const SUB = ['₁', '₂', '₃'];
const WIRINGS: Array<[Wiring, string]> = [['series', 'Последовательное'], ['parallel', 'Параллельное'], ['mixed', 'Смешанное']];

export function Circuit() {
  const [wiring, setWiring] = useRemembered<Wiring>('solvex.phys.wiring', ['series', 'parallel', 'mixed'], 'series');
  const [U, setU] = useState(12);
  const [R, setR] = useState<[number, number, number]>([2, 3, 6]);
  const c = circuit(wiring, U, R);
  const [i1, i2, i3] = c.each.map((e) => e.i) as [number, number, number];
  const amps = (i: number): string => `${num(i, 2)} А`;
  const places: Array<{ x: number; y: number; upright?: boolean }> =
    wiring === 'series' ? [{ x: 100, y: 44 }, { x: 186, y: 44 }, { x: 272, y: 44 }] : wiring === 'parallel' ? [{ x: 124, y: 110, upright: true }, { x: 212, y: 110, upright: true }, { x: 300, y: 110, upright: true }] : [{ x: 118, y: 44 }, { x: 212, y: 110, upright: true }, { x: 300, y: 110, upright: true }];
  return (
    <>
      <div className="fig-chips" role="group" aria-label="Соединение">
        {WIRINGS.map(([id, name]) => (
          <button key={id} type="button" aria-pressed={id === wiring} onClick={() => setWiring(id)}>{name}</button>
        ))}
      </div>
      <div className="fig-stage">
        <svg key={wiring} className="circuit" viewBox="0 0 360 214" role="img" aria-label={`Схема: общее сопротивление ${num(c.total, 2)} Ом, ток ${amps(c.current)}`}>
          {wiring === 'series' && <Wire d="M36 100 V44 H340 V176 H36 V120" current={c.current} />}
          {wiring === 'parallel' && (
            <>
              <Wire d="M36 100 V44 H124" current={c.current} />
              <Wire d="M124 44 H212" current={i2 + i3} />
              <Wire d="M212 44 H300" current={i3} />
              <Wire d="M124 44 V176" current={i1} />
              <Wire d="M212 44 V176" current={i2} />
              <Wire d="M300 44 V176" current={i3} />
              <Wire d="M300 176 H212" current={i3} />
              <Wire d="M212 176 H124" current={i2 + i3} />
              <Wire d="M124 176 H36 V120" current={c.current} />
            </>
          )}
          {wiring === 'mixed' && (
            <>
              <Wire d="M36 100 V44 H212" current={c.current} />
              <Wire d="M212 44 H300" current={i3} />
              <Wire d="M212 44 V176" current={i2} />
              <Wire d="M300 44 V176" current={i3} />
              <Wire d="M300 176 H212" current={i3} />
              <Wire d="M212 176 H36 V120" current={c.current} />
            </>
          )}
          {/* the source: the long plate is the plus */}
          <line className="plate" x1={22} y1={100} x2={50} y2={100} />
          <line className="plate plate-minus" x1={29} y1={120} x2={43} y2={120} />
          <text className="plot-num" x={12} y={94}>+</text>
          <text className="plot-read" x={56} y={103}>{num(U)} В</text>
          <text className="plot-read" x={56} y={121}>{amps(c.current)}</text>
          {places.map((place, n) => (
            <Resistor key={n} {...place} name={`R${SUB[n]}`} ohms={R[n]!} text={place.upright ? amps(c.each[n]!.i) : `${num(c.each[n]!.u, 2)} В`} />
          ))}
        </svg>
      </div>
      <Range letter="U" name="напряжение источника" unit=" В" min={1} max={24} value={U} onChange={setU} />
      {R.map((r, n) => (
        <Range key={n} letter={`R${SUB[n]}`} name={`сопротивление ${n + 1}`} unit=" Ом" min={1} max={20} value={r} onChange={(value) => setR((all) => all.map((old, k) => (k === n ? value : old)) as [number, number, number])} />
      ))}
      <Group key={wiring}>
        <Fact label="Общее сопротивление" text={`${wiring === 'series' ? 'R = R₁ + R₂ + R₃' : wiring === 'parallel' ? '1/R = 1/R₁ + 1/R₂ + 1/R₃' : 'R = R₁ + R₂·R₃ / (R₂ + R₃)'} = ${num(c.total, 2)} Ом`} />
        <Fact label="Сила тока в цепи" text={`I = U / R = ${amps(c.current)}`} />
        <Fact label="Мощность" text={`P = U·I = ${num(c.power, 2)} Вт`} />
        {c.each.map((e, n) => (
          <Fact key={n} label={`Резистор R${SUB[n]} = ${e.r} Ом`} text={`U = ${num(e.u, 2)} В · I = ${amps(e.i)} · P = ${num(e.p, 2)} Вт`} />
        ))}
      </Group>
    </>
  );
}
