import type { ExternalLink, SubjectId, Textbook } from './types.ts';

/**
 * External sources from the product spec.
 *
 * SOLVEX never scrapes or copies these sites: they do not promise an API, and many forbid automatic
 * copying. We only build a web-search link restricted to the site (site:host) so that the student opens
 * the page themselves. Whether the page really contains the task is NOT verified, and the UI says so.
 */
export interface ExternalSourceDef {
  id: string;
  name: string;
  host: string;
  homepage: string;
  kind: 'gdz' | 'official';
  note: string;
}

export const EXTERNAL_SOURCES: readonly ExternalSourceDef[] = [
  { id: 'gdz-ru', name: 'GDZ.ru', host: 'gdz.ru', homepage: 'https://gdz.ru/', kind: 'gdz', note: 'Готовые решения. Автоматическое копирование не используется.' },
  { id: 'reshak', name: 'Reshak.ru', host: 'reshak.ru', homepage: 'https://reshak.ru/', kind: 'gdz', note: 'Готовые решения. Автоматическое копирование не используется.' },
  { id: 'reshutka', name: 'Reshutka.ru', host: 'reshutka.ru', homepage: 'https://reshutka.ru/', kind: 'gdz', note: 'Готовые решения. Автоматическое копирование не используется.' },
  { id: 'euroki', name: 'Euroki.org', host: 'euroki.org', homepage: 'https://www.euroki.org/', kind: 'gdz', note: 'Готовые решения и уроки. Автоматическое копирование не используется.' },
  { id: 'dzmen', name: 'Dzmen.ru', host: 'dzmen.ru', homepage: 'https://dzmen.ru/', kind: 'gdz', note: 'Готовые решения. Автоматическое копирование не используется.' },
  { id: 'gdzolo', name: 'Gdzolo.ru', host: 'gdzolo.ru', homepage: 'https://gdzolo.ru/', kind: 'gdz', note: 'Готовые решения. Автоматическое копирование не используется.' },
  { id: 'pomogalka', name: 'Pomogalka.me', host: 'pomogalka.me', homepage: 'https://pomogalka.me/', kind: 'gdz', note: 'Готовые решения. Автоматическое копирование не используется.' },
  { id: 'megaresheba', name: 'Megaresheba.ru', host: 'megaresheba.ru', homepage: 'https://megaresheba.ru/', kind: 'gdz', note: 'Готовые решения. Автоматическое копирование не используется.' },
  { id: 'resh-edu', name: 'РЭШ (resh.edu.ru)', host: 'resh.edu.ru', homepage: 'https://resh.edu.ru/', kind: 'official', note: 'Официальные уроки Российской электронной школы.' },
  { id: 'prosv-media', name: 'Просвещение — медиа', host: 'media.prosv.ru', homepage: 'https://media.prosv.ru/', kind: 'official', note: 'Материалы издательства «Просвещение».' },
  { id: 'rosuchebnik', name: 'Российский учебник', host: 'rosuchebnik.ru', homepage: 'https://rosuchebnik.ru/', kind: 'official', note: 'Материалы издательской корпорации «Российский учебник».' },
];

export const DEFAULT_EXTERNAL_SOURCE_IDS: readonly string[] = ['gdz-ru', 'reshak', 'pomogalka', 'euroki', 'megaresheba', 'resh-edu'];

export type SearchEngineId = 'yandex' | 'google' | 'duckduckgo';

export const SEARCH_ENGINES: Record<SearchEngineId, { name: string; url: (q: string) => string }> = {
  yandex: { name: 'Яндекс', url: (q) => `https://yandex.ru/search/?text=${encodeURIComponent(q)}` },
  google: { name: 'Google', url: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}` },
  duckduckgo: { name: 'DuckDuckGo', url: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}` },
};

export interface ExternalQueryInput {
  text: string;
  subject: SubjectId;
  grade: number | null;
  textbook: Pick<Textbook, 'title' | 'authors'> | null;
  exerciseNumber: string | null;
  /** volume of a textbook that comes in several */
  part?: number | null;
}

const SUBJECT_WORD: Record<SubjectId, string> = {
  math: 'математика', algebra: 'алгебра', geometry: 'геометрия', russian: 'русский язык', literature: 'литература',
  english: 'английский язык', history: 'история', social: 'обществознание', geography: 'география', biology: 'биология',
  physics: 'физика', chemistry: 'химия', informatics: 'информатика',
};

/** Compose a compact web-search query from what we know about the task. */
export function buildExternalQuery(input: ExternalQueryInput): string {
  const parts: string[] = [];
  if (input.textbook) {
    parts.push(input.textbook.title);
    const first = input.textbook.authors[0];
    if (first) parts.push(first.split(' ')[0] as string);
  } else {
    parts.push(SUBJECT_WORD[input.subject]);
  }
  if (input.grade) parts.push(`${input.grade} класс`);
  if (input.textbook && input.part) parts.push(`часть ${input.part}`);
  if (input.exerciseNumber) parts.push(`номер ${input.exerciseNumber}`);
  else {
    const words = input.text.replace(/\s+/g, ' ').trim().split(' ').slice(0, 9).join(' ');
    if (words) parts.push(words);
  }
  return parts.join(' ').slice(0, 160);
}

export function buildExternalLinks(
  input: ExternalQueryInput,
  sourceIds: readonly string[] = DEFAULT_EXTERNAL_SOURCE_IDS,
  engine: SearchEngineId = 'yandex',
): ExternalLink[] {
  const query = buildExternalQuery(input);
  const links: ExternalLink[] = [];
  for (const id of sourceIds) {
    const src = EXTERNAL_SOURCES.find((s) => s.id === id);
    if (!src) continue;
    links.push({
      sourceId: src.id,
      name: src.name,
      kind: src.kind,
      url: SEARCH_ENGINES[engine].url(`site:${src.host} ${query}`),
      match: 'not-checked',
      confidence: null,
      note: `Поиск по сайту через ${SEARCH_ENGINES[engine].name}. Совпадение с заданием не проверено.`,
    });
  }
  return links;
}
