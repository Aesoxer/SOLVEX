/** Results that are open right now (even when the history is switched off) and the hand-off from the photo screen to the solve screen. */
import type { SolveResult, SubjectId } from '../../shared/types.ts';
import { onScopeChange } from '../lib/scope.ts';
import { createStore } from '../lib/store.ts';
import { localHistory } from './local.ts';

const transient = new Map<string, SolveResult>();

export function rememberResult(r: SolveResult): void {
  transient.set(r.id, r);
  if (transient.size > 20) transient.delete(transient.keys().next().value as string);
}

export function findResult(id: string): SolveResult | null {
  return transient.get(id) ?? localHistory.get().find((x) => x.id === id)?.result ?? null;
}

export interface Draft {
  text: string;
  subject: SubjectId | null;
  grade: number | null;
  exerciseNumber: string | null;
  textbookId: string | null;
  origin: 'manual' | 'ocr' | 'catalog';
}
/** One-shot: read by the solve screen once and cleared. */
export const draft = createStore<Draft | null>(null);

// whatever was open for the person who has left (a result, a task waiting on the solve screen) is not shown to the next one
onScopeChange(() => {
  transient.clear();
  draft.set(null);
});
export function takeDraft(): Draft | null {
  const d = draft.get();
  if (d) draft.set(null);
  return d;
}
