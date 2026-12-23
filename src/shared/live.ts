/**
 * A solution while it is being written: what the server sends piece by piece (POST /api/solve/stream) and what the app
 * makes of it. Only a preview: the finished result comes at the end and replaces it.
 */
import type { TaskCategory, VariantKind } from './types.ts';

export interface SolveMeta {
  provider: string;
  providerName: string;
  model: string | null;
  /** the stronger model was chosen because the task looks hard */
  strong: boolean;
  category: TaskCategory;
  /** the variants that were asked for, in order */
  plan: Array<{ kind: VariantKind; title: string }>;
  /** true: the same task was solved a moment ago, the result follows at once */
  cached: boolean;
}

/** Text to add to the answer, or to the kind, title or body of variant number `i` (in the order the model writes them). */
export type LiveUpdate = { f: 'answer'; a: string } | { f: 'kind' | 'title' | 'body'; i: number; a: string };

export interface LiveVariant {
  kind: string;
  title: string;
  body: string;
}

export interface LiveDraft {
  answer: string;
  variants: LiveVariant[];
}

export const emptyDraft = (): LiveDraft => ({ answer: '', variants: [] });

const MAX_VARIANTS = 8;

export function applyUpdate(d: LiveDraft, u: LiveUpdate): LiveDraft {
  if (u.f === 'answer') return { ...d, answer: d.answer + u.a };
  if (!Number.isInteger(u.i) || u.i < 0 || u.i >= MAX_VARIANTS) return d;
  const variants = [...d.variants];
  while (variants.length <= u.i) variants.push({ kind: '', title: '', body: '' });
  const v = variants[u.i] as LiveVariant;
  variants[u.i] = { ...v, [u.f]: v[u.f] + u.a };
  return { ...d, variants };
}

export const draftEmpty = (d: LiveDraft): boolean => d.answer.trim() === '' && d.variants.every((v) => v.body.trim() === '');

/** The heading of a variant: what the model called it, otherwise the name of the variant that was asked for. */
export function draftTitle(v: LiveVariant, i: number, plan: SolveMeta['plan']): string {
  return v.title.trim() || plan.find((p) => p.kind === v.kind)?.title || plan[i]?.title || 'Вариант';
}

/** LaTeX written with \( \) and \[ \] is shown the same way as $ and $$. */
export const normalizeMathDelimiters = (s: string): string =>
  s.replace(/\\\[((?:.|\n)*?)\\\]/g, (_m, g: string) => `$$${g.trim()}$$`).replace(/\\\(((?:.|\n)*?)\\\)/g, (_m, g: string) => `$${g.trim()}$`);

/** The longest tail that can still be an unfinished formula: anything longer is ordinary text with a dollar sign in it. */
const UNFINISHED_MAX = 160;

/** The text as far as it can be shown: a formula or a bold word that is still being written is held back, not shown as code. */
export function previewText(raw: string): string {
  let s = normalizeMathDelimiters(raw);
  const open = /\\[[(][^]*$/.exec(s);
  if (open && open[0].length <= UNFINISHED_MAX) s = s.slice(0, open.index);
  // the formula that is still open at the end, if any
  let unclosed: { at: number; block: boolean } | null = null;
  for (let i = 0; i < s.length; i++) {
    if (unclosed && !unclosed.block && s[i] === '\n') unclosed = null; // a formula in a line does not cross its end
    if (s[i] !== '$' || s[i - 1] === '\\') continue;
    const double = s[i + 1] === '$';
    if (!unclosed) {
      unclosed = { at: i, block: double };
      if (double) i++;
    } else if (!unclosed.block) unclosed = null;
    else if (double) {
      unclosed = null;
      i++;
    }
  }
  if (unclosed && s.length - unclosed.at <= UNFINISHED_MAX) s = s.slice(0, unclosed.at);
  const lastLine = s.slice(s.lastIndexOf('\n') + 1);
  if ((lastLine.match(/\*\*/g)?.length ?? 0) % 2 === 1) {
    const at = s.lastIndexOf('**');
    s = s.slice(0, at) + s.slice(at + 2);
  }
  return s.replace(/\*$/, '');
}
