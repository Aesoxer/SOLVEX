import { z } from 'zod';
import type { VariantSlot } from '../../shared/subjects.ts';
import { SUBJECT_IDS } from '../../shared/types.ts';
import type { VariantKind } from '../../shared/types.ts';
import { similarity } from '../../shared/normalize.ts';
import { normalizeMathDelimiters } from '../../shared/live.ts';
import { repairJson } from './latex.ts';
import type { RawOcr, RawSolution, RawVariant } from './types.ts';
import { ProviderError } from './types.ts';

/** Finds the JSON object in a model reply (tolerates ``` fences, chatter around it and unescaped LaTeX, see latex.ts). */
export function extractJson(text: string): unknown {
  const t = repairJson(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  try {
    return JSON.parse(t);
  } catch {
    /* fall through */
  }
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try {
      return JSON.parse(t.slice(a, b + 1));
    } catch {
      /* fall through */
    }
  }
  throw new ProviderError('bad_output', 'Модель вернула ответ не в том формате');
}

/**
 * Reasoning models (Qwen, DeepSeek, Gemma...) may leave their chain of thought in the text between <think> tags or in a
 * "thought" channel. It is not part of the answer, and its braces would confuse the JSON search below.
 */
export function stripReasoning(text: string): string {
  let t = text.replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').replace(/<\|channel>thought[\s\S]*?<channel\|>/g, '');
  // some chat templates open the tag themselves, so only the closing one comes back: everything before it is reasoning
  const close = /<\/(?:think|thinking|reasoning)>|<channel\|>/gi;
  let end = -1;
  for (let m = close.exec(t); m; m = close.exec(t)) end = m.index + m[0].length;
  if (end >= 0) t = t.slice(end);
  // an unfinished block: the answer was cut inside the reasoning, so there is no answer in it
  const open = /<(?:think|thinking|reasoning)>|<\|channel>thought/i.exec(t);
  if (open) t = t.slice(0, open.index);
  return t.trim();
}

const KIND_ALIASES: Record<string, VariantKind> = {
  detail: 'detailed', details: 'detailed', step_by_step: 'detailed', steps: 'detailed', brief: 'short', notebook: 'short', concise: 'short',
  alt: 'alternative', other: 'alternative', verification: 'check', verify: 'check', checking: 'check', complete: 'full', explanation: 'rule',
  explain: 'rule', rephrase: 'phrasing', variant: 'phrasing', translate: 'translation', basic: 'simple', extended_version: 'extended', structure2: 'structure',
};

const rawSchema = z.object({
  answer: z.union([z.string(), z.number(), z.null()]).optional(),
  variants: z.array(z.object({ kind: z.string().optional(), title: z.string().nullish(), body: z.union([z.string(), z.array(z.string())]) })).min(1, 'нет вариантов'),
  self_check: z.object({ verdict: z.string().optional(), note: z.string().nullish() }).nullish(),
  warnings: z.array(z.unknown()).optional(),
});

const clean = (s: string): string =>
  normalizeMathDelimiters(s)
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/javascript:/gi, '')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const MAX_BODY = 8000;

export function normalizeSolution(rawInput: unknown, plan: readonly VariantSlot[], model: string | null): RawSolution {
  const parsed = rawSchema.safeParse(rawInput);
  if (!parsed.success) throw new ProviderError('bad_output', `Ответ модели не прошёл проверку формата: ${parsed.error.issues[0]?.message ?? 'ошибка'}`);
  const raw = parsed.data;
  const wanted = new Map(plan.map((s) => [s.kind as string, s]));
  const used = new Set<string>();
  const out: RawVariant[] = [];
  const leftovers: Array<{ title: string | null; body: string }> = [];

  for (const v of raw.variants) {
    const body = clean(Array.isArray(v.body) ? v.body.join('\n\n') : v.body).slice(0, MAX_BODY);
    if (body.length < 2) continue;
    const key = (v.kind ?? '').toLowerCase().trim();
    const kind = (wanted.has(key) ? key : KIND_ALIASES[key]) as VariantKind | undefined;
    const title = v.title ? clean(v.title).replace(/[*_`#]/g, '').slice(0, 80) || null : null;
    if (kind && wanted.has(kind) && !used.has(kind)) {
      used.add(kind);
      out.push({ kind, title, body });
    } else leftovers.push({ title, body });
  }
  const notes: string[] = [];
  // unknown or repeated kinds: a near-copy of something already there is dropped, anything else takes the first free slot
  for (const l of leftovers) {
    if (out.some((u) => similarity(u.body, l.body) >= 0.92)) {
      notes.push(`Вариант «${l.title ?? 'без названия'}» почти повторял другой и был убран.`);
      continue;
    }
    const slot = plan.find((s) => !used.has(s.kind));
    if (!slot) break;
    used.add(slot.kind);
    out.push({ kind: slot.kind, title: l.title, body: l.body });
  }
  // keep plan order, drop near-duplicates of an earlier variant
  const order = new Map(plan.map((s, i) => [s.kind as string, i]));
  out.sort((a, b) => (order.get(a.kind) ?? 99) - (order.get(b.kind) ?? 99));
  const unique: RawVariant[] = [];
  for (const v of out) {
    if (unique.some((u) => similarity(u.body, v.body) >= 0.92)) {
      notes.push(`Вариант «${v.title ?? v.kind}» почти повторял другой и был убран.`);
      continue;
    }
    unique.push(v);
  }
  if (unique.length === 0) throw new ProviderError('bad_output', 'Модель не вернула ни одного пригодного варианта');

  const answerRaw = raw.answer === undefined || raw.answer === null ? null : String(raw.answer).trim();
  const verdict = (raw.self_check?.verdict ?? '').toLowerCase();
  return {
    answer: answerRaw ? clean(answerRaw).slice(0, 300) : null,
    variants: unique,
    selfCheck: raw.self_check ? { verdict: verdict === 'ok' || verdict === 'error' ? verdict : 'doubt', note: raw.self_check.note ? clean(raw.self_check.note).slice(0, 300) : null } : null,
    warnings: [...(raw.warnings ?? []).filter((w): w is string => typeof w === 'string').map((w) => clean(w).slice(0, 220)).filter(Boolean).slice(0, 5), ...notes],
    model,
  };
}

const ocrSchema = z.object({
  text: z.string(),
  exercise_number: z.union([z.string(), z.number(), z.null()]).optional(),
  subject: z.string().nullish(),
  grade: z.union([z.number(), z.string(), z.null()]).optional(),
  has_formulas: z.boolean().optional(),
  confidence: z.string().optional(),
  warnings: z.array(z.unknown()).optional(),
});

export function normalizeOcr(rawInput: unknown, model: string | null): RawOcr {
  const p = ocrSchema.safeParse(rawInput);
  if (!p.success) throw new ProviderError('bad_output', 'Не удалось разобрать ответ распознавания');
  const r = p.data;
  const subject = (SUBJECT_IDS as readonly string[]).includes(r.subject ?? '') ? (r.subject as RawOcr['subject']) : null;
  const gradeNum = Number(r.grade);
  const confidence = r.confidence === 'high' || r.confidence === 'low' ? r.confidence : 'medium';
  const number = r.exercise_number === undefined || r.exercise_number === null ? null : String(r.exercise_number).trim().slice(0, 24) || null;
  return {
    text: clean(r.text).slice(0, 6000),
    exerciseNumber: number,
    subject,
    grade: Number.isInteger(gradeNum) && gradeNum >= 1 && gradeNum <= 11 ? gradeNum : null,
    textbookHint: null,
    hasFormulas: r.has_formulas ?? /[=+^*/]|sqrt|\d\s*[a-zх]\b/i.test(r.text),
    confidence,
    warnings: (r.warnings ?? []).filter((w): w is string => typeof w === 'string').map((w) => w.slice(0, 200)).slice(0, 5),
    model,
  };
}
