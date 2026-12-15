/**
 * Theory reference: definitions, axioms, theorems and their proofs (geometry and algebra).
 *
 * The material lives in `data/theory/<subject>-<grade>.json` (one file per subject and grade) and is validated here, so a
 * new class or topic is a new JSON file: no code changes. Texts are written for SOLVEX in its own words after the school
 * programme; they are not quotations from any particular textbook. Formulas are LaTeX between `$...$` (rendered by KaTeX).
 */
import { z } from 'zod';
import { fixKeyboardLayout, foldCase, hasLatin, tokenize } from './normalize.ts';

export const THEORY_SUBJECTS = ['geometry', 'algebra'] as const;
export type TheorySubject = (typeof THEORY_SUBJECTS)[number];
export const THEORY_SUBJECT_NAME: Record<TheorySubject, string> = { geometry: 'Геометрия', algebra: 'Алгебра' };
export const isTheorySubject = (v: unknown): v is TheorySubject => THEORY_SUBJECTS.includes(v as TheorySubject);

export const THEORY_KINDS = ['definition', 'axiom', 'theorem', 'corollary', 'property', 'criterion', 'formula'] as const;
export type TheoryKind = (typeof THEORY_KINDS)[number];
export const THEORY_KIND_LABEL: Record<TheoryKind, string> = {
  definition: 'Определение',
  axiom: 'Аксиома',
  theorem: 'Теорема',
  corollary: 'Следствие',
  property: 'Свойство',
  criterion: 'Признак',
  formula: 'Формула',
};
/** kinds that claim something and therefore should come with a proof (or an honest note why there is none) */
export const PROVABLE_KINDS: readonly TheoryKind[] = ['theorem', 'corollary', 'property', 'criterion', 'formula'];

export interface TheoryItem {
  id: string;
  kind: TheoryKind;
  title: string;
  /** the statement: markdown subset + LaTeX */
  text: string;
  /** the proof, one paragraph per entry */
  proof?: string[];
  /** why there is no proof here (for statements whose proof is outside the school course) */
  proofNote?: string;
  keywords?: string[];
}
export interface TheoryTopic {
  id: string;
  title: string;
  items: TheoryItem[];
}
export interface TheorySet {
  subject: TheorySubject;
  grade: number;
  topics: TheoryTopic[];
}
export interface TheorySummary {
  subject: TheorySubject;
  grade: number;
  topics: number;
  items: number;
  proofs: number;
}
export interface TheoryHit {
  subject: TheorySubject;
  grade: number;
  topicId: string;
  topicTitle: string;
  id: string;
  kind: TheoryKind;
  title: string;
  hasProof: boolean;
}

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'id: только латиница, цифры и дефисы').max(70);
const proseLine = z.string().trim().min(2).max(1600);

export const theoryItemSchema = z
  .object({
    id: slug,
    kind: z.enum(THEORY_KINDS),
    title: z.string().trim().min(3).max(120),
    text: z.string().trim().min(5).max(2400),
    proof: z.array(proseLine).min(1).max(24).optional(),
    proofNote: z.string().trim().min(5).max(300).optional(),
    keywords: z.array(z.string().trim().min(2).max(60)).max(14).optional(),
  })
  .strict();

export const theoryTopicSchema = z.object({ id: slug, title: z.string().trim().min(3).max(120), items: z.array(theoryItemSchema).min(1).max(80) }).strict();

export const theoryFileSchema = z
  .object({ subject: z.enum(THEORY_SUBJECTS), grade: z.number().int().min(5).max(11), topics: z.array(theoryTopicSchema).min(1).max(40) })
  .strict();

/** All the places where text with formulas lives in an item (used by the checks). */
export function itemTexts(it: TheoryItem): string[] {
  return [it.title, it.text, ...(it.proof ?? []), ...(it.proofNote ? [it.proofNote] : [])];
}

/** `$...$` / `$$...$$` fragments of a text, so that a script can try to render every one of them. */
export function texFragments(text: string): string[] {
  const out: string[] = [];
  const t = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex: string) => {
    out.push(tex.trim());
    return ' ';
  });
  for (const m of t.matchAll(/\$([^$\n]+?)\$/g)) out.push((m[1] as string).trim());
  return out;
}

// ── index and search ─────────────────────────────────────────────────────────

interface Entry {
  hit: TheoryHit;
  title: string[];
  keywords: string[];
  topic: string[];
  label: string[];
  text: string[];
  foldedTitle: string;
  order: number;
}

export interface TheoryIndex {
  sets: TheorySet[];
  summaries: TheorySummary[];
  get(subject: TheorySubject, grade: number): TheorySet | undefined;
  search(q: string, opts?: { subject?: TheorySubject | null; grade?: number | null; limit?: number }): { items: TheoryHit[]; total: number };
}

/** The part of a query word that must start a word of the text: a crude stem, enough for Russian endings (треугольника → треугольн). */
function stemOf(t: string): string {
  const n = t.length;
  if (n <= 3) return t;
  if (n <= 5) return t.slice(0, n - 1);
  return t.slice(0, Math.max(4, n - 3));
}

export function buildTheoryIndex(sets: TheorySet[]): TheoryIndex {
  const seenSets = new Set<string>();
  const seenTopics = new Set<string>();
  const seenItems = new Set<string>();
  const entries: Entry[] = [];
  for (const s of sets) {
    const key = `${s.subject}-${s.grade}`;
    if (seenSets.has(key)) throw new Error(`Теория: набор ${key} задан дважды`);
    seenSets.add(key);
    for (const t of s.topics) {
      if (seenTopics.has(t.id)) throw new Error(`Теория: тема ${t.id} встречается дважды`);
      seenTopics.add(t.id);
      for (const it of t.items) {
        if (seenItems.has(it.id)) throw new Error(`Теория: id ${it.id} встречается дважды`);
        seenItems.add(it.id);
        entries.push({
          hit: { subject: s.subject, grade: s.grade, topicId: t.id, topicTitle: t.title, id: it.id, kind: it.kind, title: it.title, hasProof: (it.proof?.length ?? 0) > 0 },
          title: tokenize(it.title),
          keywords: tokenize((it.keywords ?? []).join(' ')),
          topic: tokenize(t.title),
          label: tokenize(THEORY_KIND_LABEL[it.kind]),
          text: tokenize(it.text),
          foldedTitle: foldCase(it.title),
          order: entries.length,
        });
      }
    }
  }
  const ordered = [...sets].sort((a, b) => (a.subject === b.subject ? a.grade - b.grade : THEORY_SUBJECTS.indexOf(a.subject) - THEORY_SUBJECTS.indexOf(b.subject)));
  const summaries = ordered.map((s) => ({
    subject: s.subject,
    grade: s.grade,
    topics: s.topics.length,
    items: s.topics.reduce((n, t) => n + t.items.length, 0),
    proofs: s.topics.reduce((n, t) => n + t.items.filter((i) => (i.proof?.length ?? 0) > 0).length, 0),
  }));

  const run = (q: string, subject: TheorySubject | null, grade: number | null): Array<{ e: Entry; score: number }> => {
    const words = tokenize(q).filter((w) => w.length >= 2);
    if (words.length === 0) return [];
    const stems = words.map(stemOf);
    const folded = foldCase(q).replace(/\s+/g, ' ').trim();
    const out: Array<{ e: Entry; score: number }> = [];
    for (const e of entries) {
      if ((subject && e.hit.subject !== subject) || (grade && e.hit.grade !== grade)) continue;
      let score = 0;
      let all = true;
      for (const st of stems) {
        const has = (ws: string[]): boolean => ws.some((w) => w.startsWith(st));
        if (has(e.title)) score += 10;
        else if (has(e.keywords)) score += 8;
        else if (has(e.topic)) score += 4;
        else if (has(e.label)) score += 3;
        else if (has(e.text)) score += 1;
        else {
          all = false;
          break;
        }
      }
      if (!all) continue;
      if (e.foldedTitle.includes(folded)) score += 20;
      out.push({ e, score });
    }
    return out.sort((a, b) => b.score - a.score || a.e.order - b.e.order);
  };

  return {
    sets: ordered,
    summaries,
    get: (subject, grade) => sets.find((s) => s.subject === subject && s.grade === grade),
    search(q, opts = {}) {
      const subject = opts.subject ?? null;
      const grade = opts.grade ?? null;
      let found = run(q, subject, grade);
      // a query typed in the wrong keyboard layout ("ntjhtvf" instead of "теорема")
      if (found.length === 0 && hasLatin(q)) found = run(fixKeyboardLayout(q), subject, grade);
      const limit = Math.max(1, Math.min(opts.limit ?? 30, 100));
      return { items: found.slice(0, limit).map((f) => f.e.hit), total: found.length };
    },
  };
}

// ── content checks (used by scripts/check-theory.ts and the tests) ───────────

/**
 * Everything that can be wrong with the material without a human reading it: a theorem with neither proof nor an honest
 * note, unbalanced `$`, a formula KaTeX cannot render. `renderTex` returns an error message, or null when it renders.
 */
export function checkTheory(sets: TheorySet[], renderTex: (tex: string) => string | null): string[] {
  const problems: string[] = [];
  for (const s of sets) {
    for (const t of s.topics) {
      for (const it of t.items) {
        const where = `${s.subject}-${s.grade} / ${it.id}`;
        if (PROVABLE_KINDS.includes(it.kind) && !(it.proof?.length) && !it.proofNote) problems.push(`${where}: «${THEORY_KIND_LABEL[it.kind]}» без доказательства и без пометки, почему его нет`);
        if (it.proof && it.proofNote) problems.push(`${where}: заданы и proof, и proofNote`);
        const texts = itemTexts(it);
        if (/TODO|XXX|\?\?\?/.test(texts.join(' '))) problems.push(`${where}: в тексте остался черновой маркер`);
        for (const text of texts) {
          const bare = text.replace(/\$\$[\s\S]+?\$\$/g, '');
          if ((bare.match(/\$/g) ?? []).length % 2 !== 0) problems.push(`${where}: нечётное число знаков $ в «${text.slice(0, 50)}…»`);
          for (const tex of texFragments(text)) {
            const err = renderTex(tex);
            if (err) problems.push(`${where}: формула «${tex.slice(0, 60)}»: ${err}`);
          }
        }
      }
    }
  }
  return problems;
}
