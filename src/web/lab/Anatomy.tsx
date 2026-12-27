import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { BONES, ORGANS } from '../../shared/lab/anatomy.ts';
import type { Part } from '../../shared/lab/anatomy.ts';
import { Button, Segmented, cx } from '../ui/kit.tsx';
import { Swap, shake, useStep } from './anim.tsx';
import { useRemembered } from './store.ts';

/**
 * The «Анатомия» tool: a schematic body drawn here (front view: the person's right is on the left of the picture), with
 * organs or bones that can be tapped, and a «show me» game.
 */

const mirror = 'matrix(-1 0 0 1 200 0)';
/** the same shapes on both sides of the body */
const pair = (side: ReactNode): ReactNode => (
  <>
    {side}
    <g transform={mirror}>{side}</g>
  </>
);
/** a thin thing: its stroke, and a wider invisible one so that a finger can hit it */
const tube = (d: string, width: number, extra = ''): ReactNode => (
  <>
    <path className={`anat-tube ${extra}`} d={d} strokeWidth={width} />
    <path className="anat-hit" d={d} strokeWidth={Math.max(9, width)} />
  </>
);

const SILHOUETTE = (
  <g className="anat-skin" aria-hidden="true">
    <ellipse cx={100} cy={31} rx={19} ry={23} />
    <path d="M91 48 H109 L111 70 H89 Z" />
    <path d="M89 66 C78 67 66 69 60 79 C57 90 64 110 67 130 C70 146 72 160 70 174 C68 188 65 196 65 212 L100 221 L135 212 C135 196 132 188 130 174 C128 160 130 146 133 130 C136 110 143 90 140 79 C134 69 122 67 111 66 Z" />
    {pair(
      <>
        <path d="M66 71 C55 73 51 86 49 104 C46 130 40 170 34 206 L47 209 C52 178 60 146 64 122 C66 108 69 94 73 86 Z" />
        <ellipse cx={39} cy={221} rx={7.5} ry={15} transform="rotate(12 39 221)" />
        <path d="M65 205 C64 232 68 262 73 298 C71 320 73 348 79 390 L91 390 C92 352 96 322 93 298 C97 264 100 236 100 218 Z" />
        <ellipse cx={82} cy={398} rx={11} ry={8} />
      </>,
    )}
  </g>
);

/** drawn in this order: what lies deeper comes first, except the dashed shapes that must stay reachable */
const ORGAN_SHAPES: Record<string, ReactNode> = {
  oesophagus: tube('M106 56 C106 80 105 100 106 125 C107 138 109 144 114 147', 3, 'anat-behind'),
  trachea: tube('M100 52 V90 L91 100 M100 90 L109 100', 4.5),
  thyroid: <path d="M93 57 C95 55 98 56 99 60 H101 C102 56 105 55 107 57 C108 62 106 66 103 66 C101 66 101 63 100 63 C99 63 99 66 97 66 C94 66 92 62 93 57 Z" />,
  brain: (
    <>
      <path d="M86 27 C86 17 93 12 100 12 C108 12 115 17 115 27 C115 33 110 37 105 36 C103 39 97 39 95 36 C89 37 86 33 86 27 Z" />
      <path className="anat-fold" d="M100 13 V36 M91 19 q4 3 1 7 q5 1 4 7 M109 19 q-4 3 -1 7 q-5 1 -4 7" />
    </>
  ),
  lungs: (
    <>
      <path d="M95 84 C84 80 74 90 72 106 C70 120 71 132 76 136 C82 131 90 131 95 128 Z" />
      <path d="M108.5 84 C118 80 126 90 128 106 C130 120 129 132 124 136 C120 133 116 132 113 132 C118 124 118 112 112 106 L108.5 103 Z" />
    </>
  ),
  heart: <path d="M97 109 C100 103 109 103 114 108 C121 114 122 126 118 132 C110 132 101 127 96 119 C94 115 95 111 97 109 Z" />,
  diaphragm: tube('M69 141 C80 131 94 132 100 137 C108 132 122 131 131 141', 3),
  liver: <path d="M70 144 C80 138 96 140 112 146 C109 153 101 157 92 160 C84 165 76 166 72 160 C69 155 69 150 70 144 Z" />,
  gallbladder: <ellipse cx={89} cy={163} rx={3.5} ry={6.5} transform="rotate(25 89 163)" />,
  stomach: <path d="M110 145 C119 141 128 147 127 156 C126 166 116 171 103 170 C101 168 102 164 105 163 C112 163 115 160 115 156 C115 151 110 151 110 145 Z" />,
  spleen: <ellipse cx={130} cy={147} rx={4.5} ry={8} transform="rotate(-25 130 147)" />,
  large: tube('M81 204 V187 C81 183 84 181 89 181 H112 C117 181 120 183 120 188 V199 C120 205 112 205 106 208 L101 212', 7),
  small: tube('M90 188 C96 185 100 192 106 189 C113 186 115 192 110 194 C104 197 98 192 92 195 C87 197 90 201 96 200 C102 199 107 196 112 200 C110 205 102 203 96 206', 3.6),
  appendix: tube('M82 207 C83 212 88 212 89 217', 2.6),
  bladder: <ellipse cx={100} cy={214} rx={7.5} ry={6} />,
  kidneys: (
    <>
      <path className="anat-behind" d="M80 166 C86 166 87 172 84 175 C83 176 83 178 84 179 C87 182 86 188 80 188 C74 188 72 182 72 177 C72 171 75 166 80 166 Z" />
      <path className="anat-behind" transform="matrix(-1 0 0 1 200 -5)" d="M80 166 C86 166 87 172 84 175 C83 176 83 178 84 179 C87 182 86 188 80 188 C74 188 72 182 72 177 C72 171 75 166 80 166 Z" />
    </>
  ),
  pancreas: <path className="anat-behind" d="M94 172 C96 167 103 169 110 168 C117 167 122 163 127 164 C128 169 121 173 113 174 C108 175 104 178 99 178 C95 178 93 176 94 172 Z" />,
};

const RIB_WIDTH = [17, 23, 27, 30, 32, 33, 34, 33, 31, 28, 22, 17];
/** twelve ribs on one side: seven reach the breastbone, three join the one above, two end in the air */
const RIBS = RIB_WIDTH.map((w, i) => {
  const y = 80 + i * 6;
  const x = 100 - w;
  if (i >= 10) return `M97 ${y} C90 ${y - 1} ${x} ${y + 2} ${x} ${y + 11}`;
  const [ex, ey] = i < 7 ? [97, 85 + i * 6.4] : [95 - (i - 6) * 3, 123 + (i - 6) * 6];
  return `M97 ${y} C${x} ${y - 5} ${x - 3} ${y + 13} ${ex} ${ey}`;
}).join(' ');

const vertebrae = (count: number, top: number, step: number, width: number, height: number): ReactNode =>
  Array.from({ length: count }, (_, i) => <rect key={`${top}.${i}`} x={100 - width / 2} y={top + i * step} width={width} height={height} rx={1} />);

const BONE_SHAPES: Record<string, ReactNode> = {
  pelvis: (
    <>
      <path d="M93 192 C84 182 70 185 70 196 C70 208 80 214 88 218 C92 221 96 222 100 220 C104 222 108 221 112 218 C120 214 130 208 130 196 C130 185 116 182 107 192 L103 208 H97 Z" />
      {pair(<ellipse className="anat-hole" cx={91} cy={214} rx={4} ry={3} />)}
    </>
  ),
  spine: (
    <>
      {vertebrae(7, 60, 2.6, 6, 2)}
      {vertebrae(12, 79, 6, 7, 4.4)}
      {vertebrae(5, 151, 8, 11, 6.4)}
      <path d="M92 192 H108 L103 209 H97 Z M98.4 211 H101.6 L100 217 Z" />
      <path className="anat-hit" d="M100 60 V214" strokeWidth={11} />
    </>
  ),
  ribs: pair(tube(RIBS, 2)),
  sternum: <path d="M97 80 H103 V83 L102 119 L100 127 L98 119 L97 83 Z" />,
  clavicle: pair(tube('M97 79 C90 75 82 80 66 74', 3.6)),
  scapula: pair(<path className="anat-behind" d="M67 79 L85 83 L77 112 Z" />),
  skull: (
    <>
      <path d="M84 28 C84 16 91 9 100 9 C109 9 116 16 116 28 C116 35 113 38 110 40 L110 45 C106 47 94 47 90 45 L90 40 C87 38 84 35 84 28 Z" />
      {pair(<circle className="anat-hole" cx={93} cy={30} r={4.2} />)}
      <path className="anat-hole" d="M100 33 L97.4 39 H102.6 Z" />
      <path className="anat-fold" d="M94 43.5 H106 M97 41.5 V46 M100 41.5 V46 M103 41.5 V46" />
    </>
  ),
  jaw: <path d="M89 45 C90 55 96 59 100 59 C104 59 110 55 111 45 L108 47 C107 51 104 53.5 100 53.5 C96 53.5 93 51 92 47 Z" />,
  humerus: pair(
    <>
      <circle cx={64} cy={82} r={5.5} />
      {tube('M63 85 L53 145', 6)}
      <circle cx={53} cy={146} r={4.5} />
    </>,
  ),
  radius: pair(tube('M50 151 L38 204', 3.6)),
  ulna: pair(tube('M56 150 L46 206', 3.6)),
  hand: pair(
    <>
      <ellipse cx={41} cy={210} rx={5.5} ry={3.5} />
      {tube('M36 212 L29 221 M38 214 L32 232 M40 215 L37 236 M43 215 L42 237 M45 213 L46 232', 1.8)}
    </>,
  ),
  femur: pair(
    <>
      <circle cx={85} cy={217} r={5.5} />
      {tube('M84 218 L76 224 L86 291', 6.5)}
      <circle cx={86.5} cy={294} r={5.5} />
    </>,
  ),
  patella: pair(<circle cx={86} cy={304} r={5} />),
  tibia: pair(
    <>
      <circle cx={88.5} cy={312} r={4} />
      {tube('M89 312 L88 383', 6)}
    </>,
  ),
  fibula: pair(tube('M80 313 L81 386', 2.6)),
  foot: pair(
    <>
      <ellipse cx={85} cy={391} rx={7} ry={4} />
      {tube('M80 393 L73 403 M83 394 L78 406 M86 394 L84 407 M89 394 L90 406 M91 393 L95 403', 2)}
    </>,
  ),
};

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
  const stage = useRef<HTMLDivElement>(null);
  const parts = mode === 'organs' ? ORGANS : BONES;
  const shapes = mode === 'organs' ? ORGAN_SHAPES : BONE_SHAPES;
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
  // the highlighted part is drawn last so that nothing covers it
  const order = Object.keys(shapes).sort((a, b) => Number(look(a) !== '') - Number(look(b) !== ''));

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
            <>Покажите на схеме: <strong>{game.ask.name}</strong></>
          ) : game.picked === game.ask.id ? (
            <><strong>Верно!</strong> Это {game.ask.name.toLowerCase()}.</>
          ) : (
            <><strong>Нет, это {parts.find((p) => p.id === game.picked)!.name.toLowerCase()}.</strong> {game.ask.name} — зелёным.</>
          )}
          <span>Верно {game.right} из {game.total}</span>
        </p>
      )}
      <Swap id={mode} step={modeStep}>
        <div className="fig-stage" ref={stage}>
          <svg className="anat" viewBox="0 0 200 420" role="group" aria-label={mode === 'organs' ? 'Схема внутренних органов' : 'Схема скелета'}>
            {SILHOUETTE}
            {order.map((id) => (
              <g key={id} data-part={id} className={cx('anat-part', look(id) && `anat-${look(id)}`)} onClick={() => tap(id)}>
                {shapes[id]}
              </g>
            ))}
          </svg>
        </div>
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
                  <p>Нажмите на {mode === 'organs' ? 'орган' : 'кость'} на схеме или выберите в списке.</p>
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
      <p className="lab-note">Упрощённая схема, вид спереди: правая сторона человека — слева на рисунке. Пунктиром — то, что лежит глубже или сзади.</p>
    </div>
  );
}
