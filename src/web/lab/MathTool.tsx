import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { num } from '../../shared/lab/format.ts';
import { FUNCTIONS, SPECIAL_ANGLES, coefDefaults, facts, fnDef, formula, graph, keyPoints, magnet, quadrant, radians, trig, valueAt } from '../../shared/lab/math.ts';
import type { Coef, FnId, Trig } from '../../shared/lab/math.ts';
import { motionK } from '../lib/motion.ts';
import { Group, Label, Segmented } from '../ui/kit.tsx';
import { Swap, glide, play, useStep } from './anim.tsx';
import { useRemembered } from './store.ts';

/** The «Математика» tool: graphs whose coefficients are moved with sliders, and the unit circle. */

const RANGES = ['5', '10', '20'];

/** pointer position in the units of the picture (y up) */
function inPicture(svg: SVGSVGElement, e: ReactPointerEvent): { x: number; y: number } | null {
  const screen = svg.getScreenCTM();
  if (!screen) return null;
  const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(screen.inverse());
  return { x: q.x, y: -q.y };
}

function Range({ label, name, min, max, step, value, onChange, unit = '' }: { label: ReactNode; name: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void; unit?: string }) {
  return (
    <label className="fig-param">
      <span>{label}</span>
      <span className="slider">
        <input type="range" min={min} max={max} step={step} value={value} aria-label={name} style={{ ['--pct' as string]: `${((value - min) / (max - min)) * 100}%` }} onChange={(e) => onChange(Number(e.target.value))} />
        <output className="slider-val">
          {num(value)}
          {unit}
        </output>
      </span>
    </label>
  );
}

// ── graphs ──────────────────────────────────────────────────────────────────────────────────────────────────────

function Plot({ id, coef, R }: { id: FnId; coef: Coef; R: number }) {
  const svg = useRef<SVGSVGElement>(null);
  const [trace, setTrace] = useState(2);
  const [drawn, setDrawn] = useState(() => (motionK() > 0 ? 0 : 1));
  useEffect(() => glide([drawn], [1], 750, ([part]) => setDrawn(part!)), []); // eslint-disable-line react-hooks/exhaustive-deps -- once, on arrival
  const content = useRef<SVGGElement>(null);
  const scale = useRef(R);
  useEffect(() => {
    if (scale.current === R) return;
    play(content.current, [{ transform: `scale(${R / scale.current})`, opacity: 0.4, offset: 0 }], 560);
    scale.current = R;
  }, [R]);
  const x = Math.max(-R, Math.min(R, Math.round(trace * 10) / 10));
  const y = valueAt(id, coef, x);
  const step = R === 5 ? 1 : R === 10 ? 2 : 5;
  const marks = Array.from({ length: (2 * R) / step - 1 }, (_, i) => -R + step * (i + 1)).filter((t) => t !== 0);
  const move = (e: ReactPointerEvent): void => {
    const q = svg.current && inPicture(svg.current, e);
    if (q) setTrace(q.x);
  };
  const shown = y !== null && Number.isFinite(y) && Math.abs(y) <= R;
  return (
    <svg
      ref={svg}
      className="plot"
      viewBox={`${-R} ${-R} ${2 * R} ${2 * R}`}
      role="img"
      aria-label={`График ${formula(id, coef)}. Проведите пальцем, чтобы увидеть значения`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        move(e);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e);
      }}
    >
      <g ref={content}>
        {Array.from({ length: (2 * R) / (R > 10 ? 2 : 1) - 1 }, (_, i) => -R + (R > 10 ? 2 : 1) * (i + 1)).map((t) => (
          <g key={t}>
            <line className="fig-grid" x1={t} y1={-R} x2={t} y2={R} />
            <line className="fig-grid" x1={-R} y1={t} x2={R} y2={t} />
          </g>
        ))}
        <line className="plot-axis" x1={-R} y1={0} x2={R} y2={0} />
        <line className="plot-axis" x1={0} y1={-R} x2={0} y2={R} />
        {marks.map((t) => (
          <g key={t} className="plot-num" fontSize={R * 0.062}>
            <text x={t} y={R * 0.075}>{num(t)}</text>
            <text x={-R * 0.065} y={-t}>{num(t)}</text>
          </g>
        ))}
        <text className="plot-num" fontSize={R * 0.075} x={R * 0.94} y={-R * 0.07}>x</text>
        <text className="plot-num" fontSize={R * 0.075} x={R * 0.07} y={-R * 0.93}>y</text>
        {graph(id, coef, R).map((line, i) => (
          <polyline key={i} className="plot-curve" points={(drawn < 1 ? line.slice(0, Math.max(2, Math.ceil(line.length * drawn))) : line).map((p) => `${p.x},${-p.y}`).join(' ')} />
        ))}
        {drawn >= 1 && keyPoints(id, coef).filter((p) => Math.abs(p.x) <= R && Math.abs(p.y) <= R).map((p, i) => <circle key={i} className="plot-key" cx={p.x} cy={-p.y} r={R * 0.022} />)}
        {shown && drawn >= 1 && <circle className="plot-trace" cx={x} cy={-y} r={R * 0.03} />}
      </g>
      <text className="plot-read" fontSize={R * 0.075} x={-R * 0.95} y={-R * 0.9}>
        {y === null ? `x = ${num(x)}: не определена` : `x = ${num(x)};  y = ${num(y, 2)}`}
      </text>
    </svg>
  );
}

function Graphs() {
  const [id, setId] = useRemembered<FnId>('solvex.math.fn', FUNCTIONS.map((f) => f.id), 'quadratic');
  const [range, setRange] = useRemembered<string>('solvex.math.range', RANGES, '10');
  const [changed, setChanged] = useState<Partial<Record<FnId, Coef>>>({});
  const def = fnDef(id);
  const coef: Coef = { ...coefDefaults(def), ...changed[id] };
  const step = useStep(FUNCTIONS.findIndex((f) => f.id === id));
  return (
    <>
      <div className="fig-chips" role="group" aria-label="Функция">
        {FUNCTIONS.map((f) => (
          <button key={f.id} type="button" aria-pressed={f.id === id} onClick={() => setId(f.id)}>{f.name}</button>
        ))}
      </div>
      <div className="fig-stage">
        <Plot key={id} id={id} coef={coef} R={Number(range)} />
      </div>
      <Swap id={id} step={step}>
        <div className="plot-formula">
          <strong aria-live="polite">{formula(id, coef)}</strong>
          <span>общий вид: {def.form}</span>
        </div>
        {def.params.map((p) => (
          <Range key={`${id}.${p.id}`} label={<><b>{p.id}</b> — {p.hint}</>} name={`Коэффициент ${p.id}`} min={p.min} max={p.max} step={p.step} value={coef[p.id]!} onChange={(v) => setChanged((all) => ({ ...all, [id]: { ...all[id], [p.id]: v } }))} />
        ))}
        <Segmented label="Масштаб" value={range} onChange={setRange} options={RANGES.map((r) => ({ value: r, label: `от −${r} до ${r}` }))} />
        <section>
          <Label>Свойства</Label>
          <Group>
            {facts(id, coef).map((f, i) => (
              <div key={`${i}.${f.label}`} className="lab-fact">
                <span>{f.label}</span>
                <strong>{f.text}</strong>
              </div>
            ))}
          </Group>
        </section>
      </Swap>
    </>
  );
}

// ── the unit circle ─────────────────────────────────────────────────────────────────────────────────────────────

/** «√3/2 ≈ 0,866», «−1/2 = −0,5», «1» */
function shownTrig(t: Trig): string {
  if (t.value === null) return 'не существует';
  if (t.exact === null) return `≈ ${num(t.value)}`;
  if (t.exact.includes('√')) return `${t.exact} ≈ ${num(t.value)}`;
  return t.exact.includes('/') ? `${t.exact} = ${num(t.value)}` : t.exact;
}

function UnitCircle() {
  const svg = useRef<SVGSVGElement>(null);
  const [angle, setAngle] = useState(30);
  // on arrival the radius sweeps round to the angle; a touch ends the sweep
  const [sweep, setSweep] = useState<number | null>(() => (motionK() > 0 ? 0 : null));
  const stop = useRef<() => void>(() => undefined);
  useEffect(() => {
    stop.current = glide([0], [angle], 800, ([a], done) => setSweep(done ? null : a!));
    return () => stop.current();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, on arrival
  const turn = (next: number): void => {
    stop.current();
    setSweep(null);
    setAngle(next);
  };
  const seen = sweep ?? angle;
  const t = trig(angle);
  const r = (seen * Math.PI) / 180;
  const at = { x: Math.cos(r), y: -Math.sin(r) };
  const drag = (e: ReactPointerEvent): void => {
    const q = svg.current && inPicture(svg.current, e);
    if (q && Math.hypot(q.x, q.y) > 0.15) turn(magnet((Math.atan2(q.y, q.x) * 180) / Math.PI));
  };
  const tg = sweep === null ? t.tg.value : Math.tan(r);
  const arc = seen === 0 ? '' : `M 0.28 0 A 0.28 0.28 0 ${seen > 180 ? 1 : 0} 0 ${0.28 * Math.cos(r)} ${-0.28 * Math.sin(r)}`;
  return (
    <>
      <div className="fig-stage">
        <svg
          ref={svg}
          className="circle"
          viewBox="-1.45 -1.45 2.9 2.9"
          tabIndex={0}
          role="slider"
          aria-label="Угол на единичной окружности"
          aria-valuemin={0}
          aria-valuemax={359}
          aria-valuenow={angle}
          aria-valuetext={`${angle} градусов`}
          onKeyDown={(e) => {
            const up = e.key === 'ArrowRight' || e.key === 'ArrowUp';
            if (!up && e.key !== 'ArrowLeft' && e.key !== 'ArrowDown') return;
            e.preventDefault();
            const list = SPECIAL_ANGLES.slice(0, -1);
            turn(up ? (list.find((s) => s > angle) ?? 0) : ([...list].reverse().find((s) => s < angle) ?? 330));
          }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag(e);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e);
          }}
        >
          <line className="plot-axis" x1={-1.4} y1={0} x2={1.4} y2={0} />
          <line className="plot-axis" x1={0} y1={-1.4} x2={0} y2={1.4} />
          <circle className="circle-ring" cx={0} cy={0} r={1} />
          {SPECIAL_ANGLES.slice(0, -1).map((s) => <circle key={s} className="circle-tick" cx={Math.cos((s * Math.PI) / 180)} cy={-Math.sin((s * Math.PI) / 180)} r={0.018} />)}
          {tg !== null && Math.abs(tg) <= 1.4 && (
            <>
              <line className="circle-dash" x1={0} y1={0} x2={1} y2={-tg} />
              <line className="circle-tg" x1={1} y1={0} x2={1} y2={-tg} />
            </>
          )}
          <path className="circle-arc" d={arc} />
          <line className="circle-radius" x1={0} y1={0} x2={at.x} y2={at.y} />
          <line className="circle-cos" x1={0} y1={0} x2={at.x} y2={0} />
          <line className="circle-sin" x1={at.x} y1={0} x2={at.x} y2={at.y} />
          <circle className="circle-point" cx={at.x} cy={at.y} r={0.065} />
          {[['1', 1.1, 0.13], ['−1', -1.14, 0.13], ['1', -0.11, -1.1], ['−1', -0.13, 1.12]].map(([text, x, y], i) => (
            <text key={i} className="plot-num" fontSize={0.12} x={x as number} y={y as number}>{text}</text>
          ))}
          <text className="plot-read" fontSize={0.13} x={-1.38} y={-1.28}>α = {angle}°</text>
        </svg>
      </div>
      <Range label={<><b>α</b> — угол поворота</>} name="Угол в градусах" min={0} max={359} step={1} value={angle} onChange={turn} unit="°" />
      <section>
        {/* not a <Label>: its capitals would turn π into Π */}
        <p className="circle-angle">{`${angle}° ${angle % 15 === 0 ? '= ' : ''}${radians(angle)} рад · ${quadrant(angle)}`}</p>
        <Group>
          {([['cos α', t.cos, 'circle-cos'], ['sin α', t.sin, 'circle-sin'], ['tg α', t.tg, 'circle-tg'], ['ctg α', t.ctg, '']] as const).map(([name, value, key]) => (
            <div key={name} className="lab-fact">
              <span>{key && <i className={`legend ${key}`} aria-hidden="true" />}{name}</span>
              <strong>{shownTrig(value)}</strong>
            </div>
          ))}
        </Group>
      </section>
    </>
  );
}

export default function MathTool() {
  const [mode, setMode] = useRemembered<'graphs' | 'circle'>('solvex.math.mode', ['graphs', 'circle'], 'graphs');
  const step = useStep(mode === 'graphs' ? 0 : 1);
  return (
    <div className="stack fig">
      <Segmented label="Что изучаем" value={mode} onChange={setMode} options={[{ value: 'graphs', label: 'Графики' }, { value: 'circle', label: 'Тригонометрия' }]} />
      <Swap id={mode} step={step}>
        {mode === 'graphs' ? <Graphs /> : <UnitCircle />}
      </Swap>
    </div>
  );
}
