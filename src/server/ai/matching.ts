import { compactMath, similarity } from '../../shared/normalize.ts';
import type { SubjectId, Textbook } from '../../shared/types.ts';
import type { ExerciseMatch } from '../../shared/types.ts';
import type { Repos } from '../repo.ts';

/**
 * Digits and operators of a text in one unified spelling. Two task texts are never called "the same"
 * when this differs: "6×2" and "6÷2", or "x²−5x+6=0" and "x²−5x−6=0", must not be confused.
 */
export function mathSignature(text: string): string {
  const t = text
    .normalize('NFKC')
    .replace(/[−–—]/g, '-')
    .replace(/[×·⋅]/g, '*')
    .replace(/÷/g, ':')
    .replace(/(\d),(\d)/g, '$1.$2');
  return (t.match(/\d+(?:\.\d+)?|(?<=[\d)])\s*:\s*(?=[\d(])|[+\-*/=<>^√∛∜±≤≥≠≈∞π%°]/gu) ?? []).map((x) => x.trim()).join(' ');
}

/** "Exact" means: same words up to OCR noise and exactly the same numbers and signs. */
export function sameTask(a: string, b: string): { same: boolean; score: number } {
  const score = similarity(compactMath(a), compactMath(b));
  return { same: score >= 0.9 && mathSignature(a) === mathSignature(b), score: Math.round(score * 100) / 100 };
}

export interface MatchResult {
  exact: ExerciseMatch | null;
  similar: ExerciseMatch[];
  warnings: string[];
}

/** Finds the stored task for "textbook + number" or by text. Anything that is not an exact match is labelled `similar`. */
export function findMatches(repos: Repos, input: { textbook: Textbook | null; number: string | null; text: string; subject: SubjectId }): MatchResult {
  const { textbook, number, text, subject } = input;
  let exact: ExerciseMatch | null = null;
  const similar: ExerciseMatch[] = [];
  const warnings: string[] = [];

  if (textbook && number) {
    const rows = repos.exercises.byNumber(textbook.id, number);
    for (const r of rows) {
      const m = sameTask(text, r.text);
      if (m.same && !exact) exact = { ...r, match: 'exact', score: m.score };
      else similar.push({ ...r, match: 'similar', score: m.score });
    }
    if (!exact && rows.length > 0) {
      warnings.push('Под этим номером в учебнике у нас сохранён другой текст задания. Он показан как «похожее», а не как точное совпадение: проверьте, всё ли вы ввели верно.');
    }
  }

  const exclude = [...(exact ? [exact.id] : []), ...similar.map((s) => s.id)];
  const found = text.length >= 8 ? repos.exercises.similar(text, subject, { exclude, limit: 6, minScore: 0.5 }) : [];

  if (!exact && !textbook) {
    // No textbook given: an identical text stored for exactly one textbook identifies the textbook and the number.
    const same = found.filter((f) => sameTask(text, f.text).same);
    if (same.length === 1) {
      const one = same[0] as ExerciseMatch;
      exact = { ...one, match: 'exact' };
      found.splice(found.indexOf(one), 1);
    } else if (same.length > 1) {
      warnings.push('Такой текст есть в нескольких учебниках. Выберите учебник, чтобы найти точное совпадение.');
    }
  }

  similar.push(...found);
  similar.sort((a, b) => b.score - a.score);
  return { exact, similar: similar.slice(0, 5), warnings };
}
