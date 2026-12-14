/** Text helpers shared by the catalog search, exercise matching and the OCR post-processing. */

export function foldCase(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/ё/g, 'е');
}

export function tokenize(s: string): string[] {
  return foldCase(s).match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Lower-case, ё→е, drop decorative punctuation, keep math-relevant symbols. */
export function normalizeText(s: string): string {
  return foldCase(s)
    .replace(/[^\p{L}\p{N}\s.,+\-−*/=^()<>%°:;]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Spacing around operators and sentence punctuation must not make two spellings of one task look different. */
export function compactMath(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/\s*([+\-−–*/=^<>()×÷·])\s*/g, '$1')
    .replace(/[.,;:!?]+(?=\s|$)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Canonical form of a task text: used to merge identical tasks that were typed with different spacing. */
export function canonicalTask(s: string): string {
  return normalizeText(compactMath(s));
}

export function hasCyrillic(s: string): boolean {
  return /[Ѐ-ӿ]/.test(s);
}

export function hasLatin(s: string): boolean {
  return /[A-Za-z]/.test(s);
}

const TRANSLIT_MULTI: ReadonlyArray<[string, string]> = [
  ['shch', 'щ'], ['sch', 'щ'], ['zh', 'ж'], ['kh', 'х'], ['ts', 'ц'], ['ch', 'ч'], ['sh', 'ш'],
  ['yu', 'ю'], ['ya', 'я'], ['ye', 'е'], ['yo', 'е'], ['ju', 'ю'], ['ja', 'я'], ['jo', 'е'], ['iy', 'ий'], ['ij', 'ий'],
];
const TRANSLIT_SINGLE: Record<string, string> = {
  a: 'а', b: 'б', c: 'к', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'х', i: 'и', j: 'й', k: 'к', l: 'л', m: 'м',
  n: 'н', o: 'о', p: 'п', q: 'к', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', w: 'в', x: 'кс', y: 'ы', z: 'з',
};

/** "makarychev" → "макарычев". An approximation used only as a search fallback. */
export function latinToCyrillic(input: string): string {
  let s = foldCase(input);
  let out = '';
  while (s.length > 0) {
    let matched = false;
    for (const [lat, cyr] of TRANSLIT_MULTI) {
      if (s.startsWith(lat)) {
        out += cyr;
        s = s.slice(lat.length);
        matched = true;
        break;
      }
    }
    if (matched) continue;
    const ch = s[0] as string;
    out += TRANSLIT_SINGLE[ch] ?? ch;
    s = s.slice(1);
  }
  return out;
}

const QWERTY = "qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const JCUKEN = 'йцукенгшщзхъфывапролджэячсмитьбю';

/** Text typed with the wrong keyboard layout: "vfrfhsxtd" → "макарычев". */
export function fixKeyboardLayout(input: string): string {
  let out = '';
  for (const ch of foldCase(input)) {
    const i = QWERTY.indexOf(ch);
    out += i >= 0 ? (JCUKEN[i] as string) : ch;
  }
  return out;
}

/** Edit distance with an upper bound: returns max+1 as soon as the distance exceeds max. */
export function levenshtein(a: string, b: string, max = 2): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min((prev[j] as number) + 1, (cur[j - 1] as number) + 1, (prev[j - 1] as number) + cost);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length] as number;
}

function trigrams(s: string): Set<string> {
  const padded = `  ${s} `;
  const out = new Set<string>();
  for (let i = 0; i < padded.length - 2; i++) out.add(padded.slice(i, i + 3));
  return out;
}

/** 0…1 similarity of two task texts: average of word-set Jaccard and character-trigram Dice. */
export function similarity(a: string, b: string): number {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const wa = new Set(tokenize(na));
  const wb = new Set(tokenize(nb));
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  const jaccard = inter / (wa.size + wb.size - inter || 1);
  const ta = trigrams(na);
  const tb = trigrams(nb);
  let tInter = 0;
  for (const t of ta) if (tb.has(t)) tInter++;
  const dice = (2 * tInter) / (ta.size + tb.size || 1);
  return (jaccard + dice) / 2;
}

const LOOKALIKE: Record<string, string> = { a: 'а', c: 'с', e: 'е', o: 'о', p: 'р', x: 'х', y: 'у', b: 'в', k: 'к', m: 'м', h: 'н', t: 'т' };

/**
 * Canonical exercise number: "№ 123а", "упр. 123 a", "Номер 123А." → "123а".
 * Keeps digits, letters, dots, dashes and slashes ("12.5", "3-4", "§2/15").
 */
export function normalizeExerciseNumber(input: string): string {
  let s = foldCase(input);
  s = s.replace(/упражнени[еяй]|упр\.?|номер|задани[еяй]|задача|задачи|задач|№|#|n[o°]\.?/gu, ' ');
  s = s.replace(/[^\p{L}\p{N}.\-/§]/gu, '');
  s = s.replace(/[.\-/]+$/g, '').replace(/^[.\-/]+/g, '');
  s = s.replace(/[a-z]/g, (ch) => LOOKALIKE[ch] ?? ch);
  return s;
}
