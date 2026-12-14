/**
 * Independent check of an answer produced by a language model: when the task is something the built-in
 * solver can do exactly, the model's final answer is compared with the exact result.
 */
import type { VerificationInfo } from '../types.ts';
import type { Q } from './math.ts';
import { eq, q } from './math.ts';
import type { LocalSolution } from './solve.ts';
import { solveLocally } from './solve.ts';

const NONE_RE = /(нет\s+(действительных\s+|вещественных\s+)?(корней|решений)|не\s+имеет\s+(действительных\s+|вещественных\s+)?(корней|решений)|корней\s+нет|решений\s+нет|пустое\s+множество|∅|no\s+(real\s+)?(roots|solutions?))/i;
const ALL_RE = /(любое|любой|любые|бесконечно\s+много|тождеств|∈\s*r\b|\br\b\s*\)|все\s+действительные|any\s+(real\s+)?number)/i;
const IRRATIONAL_RE = /(√|sqrt|\\sqrt|корень\s+из)/i;

/** Rational numbers mentioned in a short answer such as "x₁ = −1, x₂ = 5/2" (± gives both signs). */
export function extractNumbers(text: string): Q[] {
  const s = text
    .replace(/[−–—]/g, '-')
    .replace(/(?<=\d),(?=\d)/g, '.')
    .replace(/[a-zа-я]\s*(?:_\s*\{?\d\}?|[₀-₉])\s*(?==)/giu, '')
    .replace(/[a-zа-я]\d(?=\s*=)/giu, '');
  const out: Q[] = [];
  const re = /(±)?\s*(-)?\s*(?:(\d+)\s+(\d+)\s*\/\s*(\d+)|(\d+)\s*\/\s*(\d+)|(\d+\.\d+)|(\d+))/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const start = m.index + (m[0].length - m[0].trimStart().length);
    const before = s[start - 1] ?? '';
    const pm = !!m[1];
    let negative = !!m[2];
    if (negative && /[\p{L}\d)]/u.test(before)) negative = false; // "x-3" is subtraction, not a sign
    let v: Q;
    try {
      if (m[3] !== undefined) v = q(BigInt(m[3]) * BigInt(m[5] as string) + BigInt(m[4] as string), BigInt(m[5] as string));
      else if (m[6] !== undefined) v = q(BigInt(m[6]), BigInt(m[7] as string));
      else if (m[8] !== undefined) {
        const [i, f = ''] = m[8].split('.');
        v = q(BigInt((i as string) + f), 10n ** BigInt(f.length));
      } else v = q(BigInt(m[9] as string));
    } catch {
      continue;
    }
    if (pm) {
      out.push(v, q(-v.n, v.d));
    } else out.push(negative ? q(-v.n, v.d) : v);
  }
  return out;
}

const uniq = (xs: Q[]): Q[] => xs.filter((x, i) => xs.findIndex((y) => eq(x, y)) === i);

export function compareWithLocal(local: LocalSolution, aiAnswer: string): VerificationInfo {
  const base = { performed: true, method: 'local-solver' } as const;
  if (local.roots === null || !local.rootsExact) {
    return { ...base, verdict: 'unknown', note: 'Ответ слишком сложной формы для автоматического сравнения (иррациональные числа или неравенство)' };
  }
  if (IRRATIONAL_RE.test(aiAnswer)) return { ...base, verdict: 'mismatch', note: `Модель дала иррациональный ответ, а точное решение рациональное: ${local.answer}` };
  const nums = uniq(extractNumbers(aiAnswer));
  if (local.roots === 'none') {
    if (NONE_RE.test(aiAnswer)) return { ...base, verdict: 'match', note: 'Ответ модели совпал: решений нет' };
    return nums.length > 0 ? { ...base, verdict: 'mismatch', note: 'По точному решению корней нет, а модель назвала числа' } : { ...base, verdict: 'unknown', note: null };
  }
  if (local.roots === 'all') {
    if (ALL_RE.test(aiAnswer)) return { ...base, verdict: 'match', note: 'Ответ модели совпал: подходит любое число' };
    return nums.length > 0 ? { ...base, verdict: 'mismatch', note: 'Точное решение: подходит любое число' } : { ...base, verdict: 'unknown', note: null };
  }
  const want = uniq(local.roots);
  if (nums.length === 0 && NONE_RE.test(aiAnswer)) return { ...base, verdict: 'mismatch', note: `Модель считает, что решений нет, а точное решение: ${local.answer}` };
  if (nums.length === 0 && ALL_RE.test(aiAnswer)) return { ...base, verdict: 'mismatch', note: `Модель считает, что подходит любое число, а точное решение: ${local.answer}` };
  if (nums.length === 0) return { ...base, verdict: 'unknown', note: 'В ответе модели не нашлось чисел для сравнения' };
  const missing = want.filter((w) => !nums.some((n) => eq(n, w)));
  const extra = nums.filter((n) => !want.some((w) => eq(n, w)));
  if (missing.length === 0 && extra.length === 0) return { ...base, verdict: 'match', note: 'Ответ модели совпал с точным решением' };
  if (missing.length === 0) return { ...base, verdict: 'unknown', note: 'Верный ответ найден, но в записи есть лишние числа' };
  return { ...base, verdict: 'mismatch', note: `Точный ответ встроенного решателя: ${local.answer}` };
}

/** Returns null when the task is outside what the built-in solver can verify. */
export function crossCheck(taskText: string, aiAnswer: string | null): VerificationInfo | null {
  if (!aiAnswer) return null;
  const r = solveLocally(taskText);
  if (!r.ok) return null;
  return compareWithLocal(r.solution, aiAnswer);
}
