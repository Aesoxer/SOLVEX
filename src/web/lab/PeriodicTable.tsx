import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { CATEGORIES, ELEMENTS, PROPS, STATE_LABEL, configText, densityText, element, formatProp, massText, num, oxText, rangeOf, scaleOf, searchElements, shortValue, stateAt, yearText } from '../../shared/lab/elements.ts';
import type { Category, Element, NumericProp, PropId, State } from '../../shared/lab/elements.ts';
import { motionK } from '../lib/motion.ts';
import { useLoc } from '../lib/router.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Button, Group, Label, Notice, Row, Segmented, SelectBox, Sheet, Slider } from '../ui/kit.tsx';
import { Swap, play, useStep } from './anim.tsx';
import { labStore } from './store.ts';

/** One hue per category (HSL degrees). The colours are translucent tints, so they read on the dark and on the light themes alike. */
const HUE: Record<Category, number> = { alkali: 2, alkaline: 24, lanthanide: 46, metalloid: 76, nonmetal: 140, post: 178, transition: 212, halogen: 262, noble: 296, actinide: 335 };
const STATE_HUE: Record<State, number | null> = { gas: 200, liquid: 28, solid: null, unknown: null };
const STATES: State[] = ['gas', 'liquid', 'solid', 'unknown'];

/** The temperature slider runs from just under helium's boiling point to just over the highest boiling point in the table (tungsten, 5930 °C). */
const T_MIN = -268;
const T_MAX = 6000;
const PRESETS = [
  { t: -196, label: '−196 °C · жидкий азот' },
  { t: 20, label: '20 °C · комната' },
  { t: 100, label: '100 °C · кипит вода' },
  { t: 1000, label: '1000 °C' },
  { t: 3000, label: '3000 °C' },
  { t: 5000, label: '5000 °C' },
];

const PROP_KEY = 'solvex.pt.prop';
const BIG_KEY = 'solvex.pt.big';
const isProp = (v: string | null): v is PropId => PROPS.some((p) => p.id === v);
const vars = (o: Record<string, string | number | undefined>): CSSProperties => o as CSSProperties;

interface Paint {
  /** what a legend chip filters by: the category, or the state */
  key: string | null;
  kind: 'hue' | 'solid' | 'ramp' | 'none';
  hue?: number;
  /** opacity of the blue ramp, 0.1 (smallest value) to 0.92 (largest) */
  a?: number;
}

function paintOf(e: Element, prop: PropId, temp: number): Paint {
  if (prop === 'category') return { key: e.category, kind: 'hue', hue: HUE[e.category] };
  if (prop === 'state') {
    const s = stateAt(e, temp);
    if (s === 'unknown') return { key: s, kind: 'none' };
    const hue = STATE_HUE[s];
    return hue === null ? { key: s, kind: 'solid' } : { key: s, kind: 'hue', hue };
  }
  const t = scaleOf(e, prop);
  return t === null ? { key: null, kind: 'none' } : { key: null, kind: 'ramp', a: 0.1 + 0.82 * t };
}

const categoryLabel = (id: Category): string => CATEGORIES.find((c) => c.id === id)?.label ?? id;
const mpText = (x: number | null): string => (x === null ? 'нет данных' : `${num(x, 1)} °C`);

function legendNote(p: PropId): string {
  if (p === 'year') return 'Без цвета — известны с глубокой древности';
  return 'Без цвета — нет данных';
}

function ElementCard({ e, temp, prop }: { e: Element; temp: number; prop: PropId }) {
  const t = prop === 'state' ? temp : 20;
  const state = stateAt(e, t);
  const dens = densityText(e);
  return (
    <div className="pt-card">
      <div className="pt-hero">
        <div className="pt-tile" style={vars({ '--h': HUE[e.category] })} aria-hidden="true">
          <i>{e.z}</i>
          <b>{e.sym}</b>
          <span>{massText(e)}</span>
        </div>
        <div className="pt-names">
          <h3>{e.ru}</h3>
          <p>{e.en}</p>
          {e.read ? <p>читается «{e.read}»</p> : null}
          <p className="pt-cat">
            <span className="pt-dot" style={vars({ '--h': HUE[e.category] })} />
            {categoryLabel(e.category)}
          </p>
        </div>
      </div>

      {e.predicted ? <Notice icon="info">Свойства элементов с номера 104 в основном предсказаны расчётами, а не измерены: значения ориентировочные.</Notice> : null}

      <Group>
        <Row title="Положение" value={`${e.period}-й период, ${e.block === 'f' ? 'f-семейство' : `${e.group}-я группа`}`} />
        <Row title="Электронное семейство" value={`${e.block}-элемент`} />
        <Row title="Атомная масса" value={massText(e)} sub={e.massNumber ? 'В скобках — массовое число самого долгоживущего изотопа: у элемента нет стабильных изотопов' : undefined} />
        <Row title="Электронные оболочки" value={e.shells.join(' · ')} />
        <Row title="Электронная конфигурация" sub={<span className="pt-config">{configText(e)}</span>} />
        <Row title="Электроотрицательность (по Полингу)" value={e.eneg === null ? 'нет данных' : num(e.eneg, 2)} />
        <Row title="Степени окисления" value={e.ox.length ? oxText(e.ox) : 'нет данных'} sub={e.ox.length ? (e.oxSource === 'course' ? 'Типичные для школьного курса' : 'По справочным данным: в вашем учебнике список может быть короче или длиннее') : undefined} />
      </Group>

      <Group>
        <Row title={`Состояние при ${num(t, 0)} °C`} value={STATE_LABEL[state]} />
        <Row title="Температура плавления" value={mpText(e.mp)} />
        <Row title="Температура кипения" value={mpText(e.bp)} />
        <Row title="Плотность" value={dens ?? 'нет данных'} />
        <Row title="Первая энергия ионизации" value={e.ie === null ? 'нет данных' : `${num(e.ie, 1)} кДж/моль`} sub={e.ieCalc ? 'Расчётное значение' : undefined} />
      </Group>

      <Group>
        <Row title="Открытие" value={yearText(e)} />
        <Row title="Радиоактивность" value={e.radioactive ? 'Радиоактивен' : 'Есть стабильные изотопы'} sub={e.radioactive ? 'Стабильных изотопов нет' : undefined} />
      </Group>
    </div>
  );
}

export default function PeriodicTable() {
  const loc = useLoc();
  const fromLink = Number(loc.query.get('z'));
  const [prop, setPropState] = useState<PropId>(() => {
    const v = labStore.get(PROP_KEY);
    return isProp(v) ? v : 'category';
  });
  const [big, setBigState] = useState(() => labStore.get(BIG_KEY) === '1');
  const [temp, setTemp] = useState(20);
  const [hl, setHl] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [z, setZ] = useState<number | null>(Number.isInteger(fromLink) && fromLink >= 1 && fromLink <= 118 ? fromLink : null);
  const frame = useRef<HTMLDivElement>(null);
  // the card keeps showing the element it was opened for while it slides away
  const lastZ = useRef(z ?? 26);
  if (z !== null) lastZ.current = z;
  const card = element(lastZ.current) as Element;
  const cardStep = useStep(card.z);
  const grid = useRef<HTMLDivElement>(null);

  const setProp = (v: string): void => {
    if (!isProp(v)) return;
    setPropState(v);
    setHl(null);
    labStore.set(PROP_KEY, v);
  };
  const setBig = (v: boolean): void => {
    setBigState(v);
    labStore.set(BIG_KEY, v ? '1' : '0');
  };

  const found = useMemo(() => searchElements(query), [query]);
  const foundSet = useMemo(() => new Set(found.map((e) => e.z)), [found]);
  const searching = query.trim().length > 0;

  const paints = useMemo(() => ELEMENTS.map((e) => paintOf(e, prop, temp)), [prop, temp]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of paints) if (p.key) c[p.key] = (c[p.key] ?? 0) + 1;
    return c;
  }, [paints]);

  // a new colouring or size runs across the table from its top left corner
  const drawn = useRef(`${prop}|${big}`);
  useEffect(() => {
    if (drawn.current === `${prop}|${big}`) return;
    drawn.current = `${prop}|${big}`;
    for (const el of grid.current?.querySelectorAll<HTMLElement>('.pt-cell') ?? []) {
      const far = Number.parseInt(el.style.gridColumnStart, 10) + Number.parseInt(el.style.gridRowStart, 10);
      play(el, [{ transform: 'scale(0.55)', opacity: 0, offset: 0 }], 440, { delay: (far || 0) * 13, ease: 'spring' });
    }
  }, [prop, big]);
  // the elements picked out by a legend chip bounce once
  useEffect(() => {
    if (hl === null) return;
    for (const el of grid.current?.querySelectorAll<HTMLElement>('.pt-cell[data-z]:not([data-dim])') ?? []) {
      play(el, [{ transform: 'scale(1)' }, { transform: 'scale(1.24)', offset: 0.45 }, { transform: 'scale(1)' }], 500, { ease: 'ease' });
    }
  }, [hl]);

  // in the big table, an element chosen from a result or with the arrows is brought into view
  useEffect(() => {
    if (!big || z === null) return;
    frame.current?.querySelector(`[data-z="${z}"]`)?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: motionK() > 0 ? 'smooth' : 'auto' });
  }, [z, big]);

  const dimmed = (e: Element): boolean => {
    if (searching && found.length > 0 && !foundSet.has(e.z)) return true;
    const p = paints[e.z - 1] as Paint;
    return hl !== null && p.key !== hl;
  };
  const toggleHl = (k: string): void => setHl((cur) => (cur === k ? null : k));
  const categoryMode = prop === 'category';

  const range = prop === 'category' || prop === 'state' ? null : rangeOf(prop);
  const unit = PROPS.find((p) => p.id === prop)?.unit;

  return (
    <div className="pt">
      <div className="toolbar">
        <div className="searchbox">
          <Icon name="search" size={18} />
          <input
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter' && found[0]) setZ(found[0].z);
            }}
            placeholder="Железо, Fe, 26…"
            enterKeyHint="search"
            aria-label="Найти элемент"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
          />
          {query ? (
            <button type="button" aria-label="Очистить" onClick={() => setQuery('')}>
              <Icon name="close" size={16} />
            </button>
          ) : null}
        </div>
      </div>

      {searching ? (
        found.length > 0 ? (
          <div className="pt-find" role="group" aria-label="Найденные элементы">
            {found.slice(0, 8).map((e) => (
              <button key={e.z} type="button" className="chip" onClick={() => setZ(e.z)}>
                <b>{e.sym}</b> {e.ru}
              </button>
            ))}
            {found.length > 8 ? <span className="pt-more">и ещё {found.length - 8}</span> : null}
          </div>
        ) : (
          <p className="pt-empty" role="status">
            Ничего не нашлось. Попробуйте номер (26), символ (Fe) или название (железо, iron).
          </p>
        )
      ) : null}

      <div className="pt-controls">
        <Label>Раскраска</Label>
        <SelectBox label="Раскраска таблицы" value={prop} onChange={setProp} options={PROPS.map((p) => ({ value: p.id, label: p.unit ? `${p.label}, ${p.unit}` : p.label }))} />
        <Segmented
          label="Размер таблицы"
          value={big ? 'big' : 'fit'}
          onChange={(v) => setBig(v === 'big')}
          options={[
            { value: 'fit', label: 'Вся таблица' },
            { value: 'big', label: 'Крупно' },
          ]}
        />
      </div>

      {prop === 'state' ? (
        <div className="pt-temp">
          <Slider label="Температура" value={temp} min={T_MIN} max={T_MAX} step={1} unit=" °C" onChange={(v) => setTemp(v)} />
          <div className="hscroll" role="group" aria-label="Температура: готовые значения">
            {PRESETS.map((p) => (
              <button key={p.t} type="button" className="chip" aria-pressed={temp === p.t} onClick={() => setTemp(p.t)}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="pt-frame" ref={frame} data-big={big ? '1' : undefined}>
        <div ref={grid} className="pt-grid" role="group" aria-label="Периодическая таблица">
          {Array.from({ length: 18 }, (_, i) => (
            <span key={`g${i}`} className="pt-axis" aria-hidden="true" style={{ gridRow: 1, gridColumn: i + 2 }}>
              {i + 1}
            </span>
          ))}
          {Array.from({ length: 7 }, (_, i) => (
            <span key={`p${i}`} className="pt-axis" aria-hidden="true" style={{ gridRow: i + 2, gridColumn: 1 }}>
              {i + 1}
            </span>
          ))}

          {ELEMENTS.map((e) => {
            const p = paints[e.z - 1] as Paint;
            return (
              <button
                key={e.z}
                type="button"
                className="pt-cell"
                data-z={e.z}
                data-p={p.kind}
                data-hi={p.a !== undefined && p.a > 0.62 ? '1' : undefined}
                data-dim={dimmed(e) ? '1' : undefined}
                data-pred={e.predicted ? '1' : undefined}
                aria-label={`${e.ru}, ${e.sym}, номер ${e.z}`}
                aria-current={z === e.z ? 'true' : undefined}
                style={vars({ gridRow: e.row + 1, gridColumn: e.col + 1, '--h': p.hue, '--a': p.a })}
                onClick={() => setZ(e.z)}
              >
                <i className="pt-n">{e.z}</i>
                <b className="pt-s">{e.sym}</b>
                <i className="pt-v">{shortValue(e, prop)}</i>
              </button>
            );
          })}

          {/* the lanthanides and actinides are drawn below the table; in the table itself one cell stands for each family */}
          {(['lanthanide', 'actinide'] as const).map((c, i) => {
            const tint = categoryMode ? 'hue' : 'solid';
            const off = hl !== null && hl !== c;
            const body = (
              <>
                <span className="pt-fit">{'*'.repeat(i + 1)}</span>
                <span className="pt-big">{i === 0 ? '57–71' : '89–103'}</span>
              </>
            );
            const style = vars({ gridRow: i === 0 ? 7 : 8, gridColumn: 4, '--h': HUE[c] });
            return categoryMode ? (
              <button key={c} type="button" className="pt-cell pt-range" data-p={tint} data-dim={off || (searching && found.length > 0) ? '1' : undefined} aria-pressed={hl === c} aria-label={categoryLabel(c)} style={style} onClick={() => toggleHl(c)}>
                {body}
              </button>
            ) : (
              <span key={c} className="pt-cell pt-range" data-p={tint} data-dim={searching && found.length > 0 ? '1' : undefined} aria-hidden="true" style={style}>
                {body}
              </span>
            );
          })}
          {[0, 1].map((i) => (
            <span key={`m${i}`} className="pt-mark" aria-hidden="true" style={{ gridRow: 10 + i, gridColumn: '2 / span 2' }}>
              <span className="pt-fit">{'*'.repeat(i + 1)}</span>
              <span className="pt-big">
                {'*'.repeat(i + 1)} {i === 0 ? 'Лантаноиды' : 'Актиноиды'}
              </span>
            </span>
          ))}
        </div>
      </div>

      <div className="pt-legend">
        {categoryMode ? (
          <div className="pt-chips" role="group" aria-label="Категории элементов">
            {CATEGORIES.map((c) => (
              <button key={c.id} type="button" className="chip pt-chip" aria-pressed={hl === c.id} title={c.hint} onClick={() => toggleHl(c.id)}>
                <span className="pt-dot" style={vars({ '--h': HUE[c.id] })} />
                {c.short}
              </button>
            ))}
          </div>
        ) : null}
        {prop === 'state' ? (
          <div className="pt-chips" role="group" aria-label="Агрегатное состояние">
            {STATES.map((s) => (
              <button key={s} type="button" className="chip pt-chip" aria-pressed={hl === s} onClick={() => toggleHl(s)}>
                <span className={`pt-dot ${s}`} style={vars({ '--h': STATE_HUE[s] ?? undefined })} />
                {STATE_LABEL[s]} · {counts[s] ?? 0}
              </button>
            ))}
          </div>
        ) : null}
        {range ? (
          <div className="pt-scale">
            <div className="pt-ramp" aria-hidden="true" />
            <div className="pt-ramp-labels">
              <span>{formatProp(prop as NumericProp, range.lo)}</span>
              <span>{range.log ? 'логарифмическая шкала' : unit}</span>
              <span>{formatProp(prop as NumericProp, range.hi)}</span>
            </div>
            <p className="pt-note">{legendNote(prop)}</p>
          </div>
        ) : null}
      </div>

      <p className="pt-note">
        Пунктирная рамка — свойства элемента в основном рассчитаны, а не измерены. Границы категорий условны: в разных таблицах селен, полоний и астат относят по-разному. Данные взяты из открытого набора pgf-PeriodicTable (лицензия LPPL) и сверены с независимыми таблицами нуклидов; русские названия, «как читается» и степени окисления элементов 1–36 написаны вручную по школьному курсу. Учитель материал не проверял: сверяйтесь с учебником.
      </p>

      <Sheet
        open={z !== null}
        onClose={() => setZ(null)}
        title={`${card.z} · ${card.ru}`}
        footer={
          <div className="pt-nav">
            <Button variant="glass" icon="back" aria-label={card.z > 1 ? `Предыдущий элемент: ${(element(card.z - 1) as Element).ru}` : 'Предыдущего элемента нет'} disabled={card.z <= 1} onClick={() => setZ(card.z - 1)}>
              {card.z > 1 ? (element(card.z - 1) as Element).sym : ''}
            </Button>
            <Button variant="glass" className="next" icon="chevron" aria-label={card.z < 118 ? `Следующий элемент: ${(element(card.z + 1) as Element).ru}` : 'Следующего элемента нет'} disabled={card.z >= 118} onClick={() => setZ(card.z + 1)}>
              {card.z < 118 ? (element(card.z + 1) as Element).sym : ''}
            </Button>
          </div>
        }
      >
        <Swap id={String(card.z)} step={cardStep}>
          <ElementCard e={card} temp={temp} prop={prop} />
        </Swap>
      </Sheet>
    </div>
  );
}
