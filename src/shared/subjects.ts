import type { SubjectId, TaskCategory, TaskTypeHint, VariantKind } from './types.ts';

export interface SubjectInfo {
  id: SubjectId;
  name: string;
  /** Short label for chips */
  short: string;
  /** Words (already lower-cased, ё→е) that should find this subject in search */
  aliases: string[];
  gradeFrom: number;
  gradeTo: number;
  category: TaskCategory;
  /** HSL hue used for generated covers and accents */
  hue: number;
  /** Key resolved to an icon component in the web layer */
  icon: string;
}

export const SUBJECTS: readonly SubjectInfo[] = [
  { id: 'math', name: 'Математика', short: 'Матем.', aliases: ['математика', 'матем', 'арифметика'], gradeFrom: 1, gradeTo: 6, category: 'computational', hue: 258, icon: 'sigma' },
  { id: 'algebra', name: 'Алгебра', short: 'Алгебра', aliases: ['алгебра', 'матем', 'математика'], gradeFrom: 7, gradeTo: 11, category: 'computational', hue: 276, icon: 'function' },
  { id: 'geometry', name: 'Геометрия', short: 'Геом.', aliases: ['геометрия', 'геом', 'матем', 'математика'], gradeFrom: 7, gradeTo: 11, category: 'computational', hue: 214, icon: 'triangle' },
  { id: 'russian', name: 'Русский язык', short: 'Русский', aliases: ['русский', 'язык', 'рус'], gradeFrom: 1, gradeTo: 11, category: 'russian', hue: 350, icon: 'pen' },
  { id: 'literature', name: 'Литература', short: 'Литер.', aliases: ['литература', 'литературное', 'чтение', 'лит'], gradeFrom: 1, gradeTo: 11, category: 'knowledge', hue: 24, icon: 'book' },
  { id: 'english', name: 'Английский язык', short: 'English', aliases: ['английский', 'english', 'язык', 'англ'], gradeFrom: 2, gradeTo: 11, category: 'english', hue: 200, icon: 'languages' },
  { id: 'history', name: 'История', short: 'История', aliases: ['история', 'истории'], gradeFrom: 5, gradeTo: 11, category: 'knowledge', hue: 38, icon: 'landmark' },
  { id: 'social', name: 'Обществознание', short: 'Общество', aliases: ['обществознание', 'общество', 'обществ'], gradeFrom: 6, gradeTo: 11, category: 'knowledge', hue: 168, icon: 'users' },
  { id: 'geography', name: 'География', short: 'География', aliases: ['география', 'геогр'], gradeFrom: 5, gradeTo: 11, category: 'knowledge', hue: 150, icon: 'globe' },
  { id: 'biology', name: 'Биология', short: 'Биология', aliases: ['биология', 'биол'], gradeFrom: 5, gradeTo: 11, category: 'knowledge', hue: 128, icon: 'dna' },
  { id: 'physics', name: 'Физика', short: 'Физика', aliases: ['физика', 'физ'], gradeFrom: 7, gradeTo: 11, category: 'computational', hue: 232, icon: 'atom' },
  { id: 'chemistry', name: 'Химия', short: 'Химия', aliases: ['химия', 'хим'], gradeFrom: 8, gradeTo: 11, category: 'computational', hue: 312, icon: 'flask' },
  { id: 'informatics', name: 'Информатика', short: 'Информ.', aliases: ['информатика', 'информ', 'инф', 'икт'], gradeFrom: 2, gradeTo: 11, category: 'computational', hue: 186, icon: 'cpu' },
];

const BY_ID = new Map<SubjectId, SubjectInfo>(SUBJECTS.map((s) => [s.id, s]));

export function subjectById(id: SubjectId): SubjectInfo {
  const s = BY_ID.get(id);
  if (!s) throw new Error(`Unknown subject: ${id}`);
  return s;
}

export function isSubjectId(value: unknown): value is SubjectId {
  return typeof value === 'string' && BY_ID.has(value as SubjectId);
}

export const GRADE_LIST: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

export function gradeLabel(grades: readonly number[]): string {
  const g = [...new Set(grades)].sort((a, b) => a - b);
  if (g.length === 0) return 'класс не указан';
  if (g.length === 1) return `${g[0]} класс`;
  const contiguous = g.every((v, i) => i === 0 || v === (g[i - 1] as number) + 1);
  return contiguous ? `${g[0]}–${g[g.length - 1]} классы` : `${g.join(', ')} классы`;
}

const WRITING_RE =
  /(сочинени|эссе|изложени|рассуждени|аннотаци|напиши(?:те)?\s+(?:письмо|текст|рассказ|отзыв|мини)|write\s+(?:an?\s+)?(?:essay|letter|email|e-mail|story|composition|paragraph)|опиши(?:те)?\s+(?:свой|свою|свое|своего)|my\s+(?:favou?rite|best|family|school|hobby))/i;

/** Decide which family of answer variants the task needs. */
export function detectCategory(subject: SubjectId, text: string, hint: TaskTypeHint = 'auto'): TaskCategory {
  const base = subjectById(subject).category;
  if (hint === 'writing') return 'writing';
  if (hint === 'solve') return base;
  if ((subject === 'russian' || subject === 'english' || subject === 'literature') && WRITING_RE.test(text)) return 'writing';
  return base;
}

export interface VariantSlot {
  kind: VariantKind;
  title: string;
  /** Always requested (when the variants limit allows) */
  core: boolean;
  /** One-line instruction for the model */
  hint: string;
}

/** Which different ways of completing a task SOLVEX asks for, by task family. */
export const VARIANT_PLAN: Record<TaskCategory, readonly VariantSlot[]> = {
  computational: [
    { kind: 'detailed', title: 'Подробное решение', core: true, hint: 'пошаговое решение с объяснением каждого шага' },
    { kind: 'short', title: 'Кратко для тетради', core: true, hint: 'короткая запись решения так, как её пишут в тетрадь, без пояснений' },
    { kind: 'alternative', title: 'Другой способ', core: false, hint: 'принципиально другой метод решения; только если он действительно существует, иначе не включай этот вариант' },
    { kind: 'check', title: 'Проверка ответа', core: false, hint: 'независимая проверка полученного ответа (подстановка, прикидка, обратное действие)' },
  ],
  russian: [
    { kind: 'full', title: 'Полный ответ', core: true, hint: 'выполненное задание целиком, со всеми требуемыми записями' },
    { kind: 'short', title: 'Краткий ответ', core: true, hint: 'только итоговые слова/записи, без пояснений' },
    { kind: 'rule', title: 'Правило', core: true, hint: 'какое правило применяется и почему слова пишутся именно так, в рамках программы класса' },
    { kind: 'phrasing', title: 'Другая формулировка', core: false, hint: 'иной допустимый вариант выполнения, только если задание допускает несколько вариантов' },
  ],
  english: [
    { kind: 'simple', title: 'Простой вариант', core: true, hint: 'ответ простыми конструкциями и базовой лексикой' },
    { kind: 'natural', title: 'Естественный вариант', core: true, hint: 'как сказал бы носитель языка, но в рамках школьного уровня' },
    { kind: 'extended', title: 'Развёрнутый вариант', core: false, hint: 'более развёрнутый ответ с дополнительными деталями' },
    { kind: 'translation', title: 'Перевод и разбор', core: true, hint: 'перевод на русский и объяснение сложных выражений и грамматики' },
  ],
  writing: [
    { kind: 'simple', title: 'Простая лексика', core: true, hint: 'текст простыми словами и короткими предложениями' },
    { kind: 'natural', title: 'Школьный стиль', core: true, hint: 'естественный текст в обычном школьном стиле' },
    { kind: 'extended', title: 'Развёрнутый вариант', core: false, hint: 'более подробный и богатый по лексике текст' },
    { kind: 'structure', title: 'Другая структура', core: false, hint: 'тот же замысел, но с иной композицией текста (план/порядок частей)' },
  ],
  knowledge: [
    { kind: 'full', title: 'Полный ответ', core: true, hint: 'развёрнутый ответ с объяснением причин и связей' },
    { kind: 'short', title: 'Краткий ответ', core: true, hint: 'ответ одним-двумя предложениями для записи' },
    { kind: 'rule', title: 'Объяснение', core: true, hint: 'ключевые понятия и объяснение, почему ответ именно такой' },
    { kind: 'phrasing', title: 'Другая формулировка', core: false, hint: 'тот же ответ другими словами, если уместно' },
  ],
};
