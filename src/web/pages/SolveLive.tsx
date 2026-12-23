/** The solution while it is being written, and what is left of it if it was stopped or broke off. */
import { useEffect, useRef } from 'react';
import { draftTitle, previewText } from '../../shared/live.ts';
import type { LiveDraft, SolveMeta } from '../../shared/live.ts';
import { subjectById } from '../../shared/subjects.ts';
import type { SubjectId } from '../../shared/types.ts';
import { Button, DotLoader, Notice, cx } from '../ui/kit.tsx';
import { Rich } from '../ui/Rich.tsx';

export interface LiveRun {
  /** what was asked, shown above the solution */
  task: string;
  subject: SubjectId;
  grade: number | null;
  /** what the server said about the run, before the first word */
  meta: SolveMeta | null;
  draft: LiveDraft;
  /** what the latest words went into: the caret is drawn there */
  cursor: 'answer' | number | null;
  /** null while it is being written */
  ended: 'stopped' | 'failed' | null;
  error: string | null;
}

/** How close to the end of the page still counts as reading along. */
const NEAR_END = 48;

/** Keeps the end of the growing text on the screen, unless the person has scrolled up to read something. */
function useFollow(grown: unknown, on: boolean): void {
  const follow = useRef(true);
  useEffect(() => {
    if (!on) return;
    follow.current = true;
    const check = (): void => {
      follow.current = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - NEAR_END;
    };
    addEventListener('scroll', check, { passive: true });
    return () => removeEventListener('scroll', check);
  }, [on]);
  useEffect(() => {
    if (on && follow.current) window.scrollTo(0, document.documentElement.scrollHeight);
  }, [grown, on]);
}

export function LiveSolution({ run, hideAnswer, onStop, onRetry, onEdit }: { run: LiveRun; hideAnswer: boolean; onStop: () => void; onRetry: () => void; onEdit: () => void }) {
  const writing = run.ended === null;
  const { draft, meta } = run;
  const variants = draft.variants.map((v, i) => ({ v, i })).filter((x) => x.v.body.trim() !== '');
  const answer = draft.answer.trim() === '' || draft.answer.trim() === 'null' ? '' : draft.answer;
  const started = variants.length > 0 || answer !== '';
  useFollow(draft, writing);

  const status = !meta ? 'Отправляю…' : !started ? 'Думаю над решением…' : hideAnswer ? 'Пишу решение, ответ спрятан…' : 'Пишу решение…';

  return (
    <>
      <section className="card task-card">
        <div className="chips-static">
          <span className="tag">{subjectById(run.subject).name}</span>
          {run.grade ? <span className="tag">{run.grade} класс</span> : null}
          {meta?.strong ? <span className="tag accent">сильная модель</span> : null}
        </div>
        <Rich text={run.task} />
      </section>

      {writing ? <div className="solving"><DotLoader text={status} /></div> : null}
      {run.ended === 'stopped' ? <Notice kind="warn">Остановлено. Решение неполное и в историю не сохранено.</Notice> : null}
      {run.ended === 'failed' ? <Notice kind="error">{run.error} Ниже то, что успело прийти: решение неполное.</Notice> : null}

      {!hideAnswer && started ? (
        <div className="live" aria-busy={writing}>
          {variants.map(({ v, i }) => (
            <section key={i} className={cx('card solution', writing && run.cursor === i && 'caret')}>
              <span className="label">{draftTitle(v, i, meta?.plan ?? [])}</span>
              <Rich text={previewText(v.body)} />
            </section>
          ))}
          {answer ? (
            <section className={cx('answer', writing && run.cursor === 'answer' && 'caret')}>
              <span className="label">Ответ</span>
              <div className="answer-text"><Rich text={previewText(answer)} /></div>
            </section>
          ) : null}
        </div>
      ) : null}

      <div className="live-bar">
        <div className="glass">
          {writing ? (
            <Button variant="ghost" icon="stop" iconFilled onClick={onStop}>Стоп</Button>
          ) : (
            <>
              <Button variant="ghost" icon="pen" onClick={onEdit}>Изменить</Button>
              <Button icon="refresh" onClick={onRetry}>Решить заново</Button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
