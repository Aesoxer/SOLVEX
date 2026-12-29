import { useEffect, useRef, useState } from 'react';
import { motionOn } from '../lib/motion.ts';
import { cx } from '../ui/kit.tsx';
import modelUrl from './body.mesh';
import { createBody3D, parseBody } from './body3d.ts';
import type { Body3D, BodyModel, Mark } from './body3d.ts';

/** the model is fetched once and kept: switching tabs does not load it again */
let loading: Promise<BodyModel> | null = null;
const loadModel = (): Promise<BodyModel> => {
  loading ??= fetch(modelUrl.startsWith('.') ? new URL(modelUrl, import.meta.url).href : modelUrl)
    .then((res) => {
      if (!res.ok) throw new Error(`модель не загрузилась (${res.status})`);
      return res.arrayBuffer();
    })
    .then(parseBody)
    .catch((e: unknown) => {
      loading = null;
      throw e;
    });
  return loading;
};

/** what is on the left and on the right of the picture: the person's sides, or — seen from the side — front and back */
export function sidesAt(yaw: number): [string, string] {
  const front = Math.cos(yaw);
  if (Math.abs(front) >= 0.5) return front > 0 ? ['правая', 'левая'] : ['левая', 'правая'];
  return Math.sin(yaw) > 0 ? ['спереди', 'сзади'] : ['сзади', 'спереди'];
}

export interface Body3DViewProps {
  mode: 'organs' | 'bones';
  marks: Readonly<Record<string, Mark>>;
  /** the part to turn to; null = the whole view */
  focus: string | null;
  /** what a tap means: `part` is what was hit, `covers(id)` says whether id lies under the finger at any depth */
  onTap: (part: string, covers: (id: string) => boolean) => void;
  onFail: () => void;
}

export function Body3DView({ mode, marks, focus, onTap, onFail }: Body3DViewProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const body = useRef<Body3D | null>(null);
  const tap = useRef(onTap);
  tap.current = onTap;
  const [ready, setReady] = useState(false);
  const [side, setSide] = useState({ labels: sidesAt(0), moved: false });

  useEffect(() => {
    let gone = false;
    loadModel()
      .then((model) => {
        const el = canvas.current;
        if (gone || !el) return;
        body.current = createBody3D(el, model, {
          animate: motionOn,
          onTap: (x, y) => {
            const b = body.current;
            const hit = b?.pick(x, y);
            if (b && hit) tap.current(hit, (id) => b.hits(id, x, y));
          },
          onTurn: (yaw, moved) => setSide((s) => {
            const labels = sidesAt(yaw);
            return s.labels[0] === labels[0] && s.labels[1] === labels[1] && s.moved === moved ? s : { labels, moved };
          }),
        });
        // lets the browser tests find a part on the screen
        (el as HTMLCanvasElement & { body3d?: Body3D }).body3d = body.current;
        setReady(true);
      })
      .catch(() => {
        if (!gone) onFail();
      });
    return () => {
      gone = true;
      body.current?.destroy();
      body.current = null;
    };
  }, [onFail]);

  const kind = mode === 'organs' ? 'organ' : 'bone';
  const marked = JSON.stringify(marks);
  useEffect(() => {
    if (ready) body.current?.show({ kind, marks });
  }, [ready, kind, marked]);
  useEffect(() => {
    if (ready) body.current?.focus(focus);
  }, [ready, focus]);

  return (
    <div className={cx('anat-view', ready && 'ready')}>
      <canvas ref={canvas} className="anat-3d" tabIndex={0} role="img" aria-label={mode === 'organs' ? 'Объёмная модель внутренних органов' : 'Объёмная модель скелета'} />
      {!ready && <p className="anat-loading" role="status"><span className="spinner" />Загружаю 3D-модель…</p>}
      {ready && (
        <>
          <span className="anat-side anat-side-l" aria-hidden="true">{side.labels[0]}</span>
          <span className="anat-side anat-side-r" aria-hidden="true">{side.labels[1]}</span>
          {side.moved && (
            <button type="button" className="anat-reset" onClick={() => body.current?.focus(null)}>Вид целиком</button>
          )}
        </>
      )}
    </div>
  );
}
