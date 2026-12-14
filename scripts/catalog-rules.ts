/**
 * Rules shared by scripts/build-catalog.ts (which cleans research output) and scripts/check-catalog.ts (which
 * re-checks the finished catalog), so the two can never disagree about what a valid entry is.
 */

/** Sites that publish ready-made answers must never be a catalog source. */
export const FORBIDDEN_HOSTS = ['gdz.ru', 'reshak.ru', 'reshutka.ru', 'euroki.org', 'dzmen.ru', 'gdzolo.ru', 'spishy', 'megaresheba', 'putin-gdz', 'gdz-'];

export function forbiddenHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return FORBIDDEN_HOSTS.some((h) => host.includes(h));
  } catch {
    return false;
  }
}

/** True when the check digit of an ISBN-10 or ISBN-13 is right. Hyphens and spaces are ignored. */
export function isbnChecksumOk(raw: string): boolean {
  const s = raw.replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{13}$/.test(s)) {
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += Number(s[i]) * (i % 2 === 0 ? 1 : 3);
    return (10 - (sum % 10)) % 10 === Number(s[12]);
  }
  if (/^\d{9}[\dX]$/.test(s)) {
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += Number(s[i]) * (10 - i);
    sum += s[9] === 'X' ? 10 : Number(s[9]);
    return sum % 11 === 0;
  }
  return false;
}

/** Share of Cyrillic letters among all letters of a text (1 = fully Russian, digits and punctuation are ignored). */
export function cyrillicShare(text: string): number {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return 1;
  return letters.filter((c) => /[Ѐ-ӿ]/.test(c)).length / letters.length;
}

/** The bookstore's long form that build-catalog.ts removes from titles: it must never reach the finished catalog. */
export const TITLE_NOISE = /(?<![\p{L}\p{N}])(ФГОС|учебник|учебное пособие|\d{1,2}\s*класс)(?![\p{L}\p{N}])/iu;
