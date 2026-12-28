import { z } from 'zod';
import { SUBJECT_IDS } from './types.ts';
import type { AiPrefs, SolveRequest, Textbook } from './types.ts';

/** Runtime validation for everything that crosses a trust boundary (HTTP bodies, catalog files). */

export const MAX_TEXT_CHARS = 6000;

export const subjectSchema = z.enum(SUBJECT_IDS);

export const textbookSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,80}$/),
  title: z.string().min(2).max(160),
  subtitle: z.string().max(200).nullable(),
  subject: subjectSchema,
  grades: z.array(z.number().int().min(1).max(11)).min(1).max(11),
  authors: z.array(z.string().min(2).max(120)).max(12),
  publisher: z.string().max(120).nullable(),
  series: z.string().max(120).nullable(),
  level: z.enum(['basic', 'advanced', 'profile']).nullable(),
  year: z.number().int().min(1950).max(2100).nullable(),
  edition: z.string().max(80).nullable(),
  isbn: z.string().max(40).nullable(),
  inFederalList: z.boolean().nullable(),
  sources: z.array(z.object({ title: z.string().min(1).max(160), url: z.string().url().max(600) })).min(1).max(4),
  notes: z.string().max(500).nullable(),
  parts: z.number().int().min(2).max(4).nullable().optional(),
}) satisfies z.ZodType<Textbook>;

const rangeSchema = z
  .object({
    part: z.number().int().min(1).max(4).nullable(),
    chapter: z.number().int().min(1).max(60).nullable(),
    from: z.number().int().min(1).max(5000),
    to: z.number().int().min(1).max(5000),
  })
  .refine((r) => r.from <= r.to, 'from is greater than to');

/** data/numbering.json: how many numbers each textbook has, and the pages the ranges were read from. */
export const numberingFileSchema = z.object({
  about: z.string().max(1000).optional(),
  retrieved: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z.record(
    z.string(),
    z.object({
      ranges: z.array(rangeSchema).min(1).max(60),
      sources: z.array(z.object({ title: z.string().min(1).max(160), url: z.string().url().max(600).startsWith('https://') })).min(1).max(4),
      note: z.string().max(300).nullable(),
    }),
  ),
});

/** data/covers.json: where the cover of each textbook can be fetched from (the images themselves are not stored). */
export const coverEntrySchema = z.object({
  url: z.string().url().max(600).startsWith('https://'),
  small: z.string().url().max(600).startsWith('https://').nullable(),
  source: z.string().url().max(600),
  pageTitle: z.string().max(300).nullable(),
});
export const coverFileSchema = z.object({
  about: z.string().max(1000).optional(),
  retrieved: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z.record(z.string(), coverEntrySchema),
  missing: z.record(z.string(), z.string().max(400)).default({}),
});
export type CoverEntry = z.infer<typeof coverEntrySchema>;

const EXTERNAL_IDS = ['gdz-ru', 'reshak', 'reshutka', 'euroki', 'dzmen', 'gdzolo', 'pomogalka', 'megaresheba', 'resh-edu', 'prosv-media', 'rosuchebnik'] as const;

export const aiPrefsSchema = z.object({
  profile: z.enum(['school', 'simple', 'detailed', 'advanced']),
  detail: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  length: z.enum(['short', 'medium', 'long']),
  variants: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  difficulty: z.enum(['auto', 'easier', 'standard', 'harder']),
  style: z.enum(['friendly', 'neutral', 'formal', 'notebook']),
  autoCheck: z.boolean(),
  autoShort: z.boolean(),
  showAlternatives: z.boolean(),
  externalSearch: z.boolean(),
  preferExact: z.boolean(),
  userNote: z.string().max(400),
  provider: z.string().max(40).nullable(),
  model: z.string().max(80).nullable(),
  externalSources: z.array(z.enum(EXTERNAL_IDS)).max(EXTERNAL_IDS.length),
  searchEngine: z.enum(['yandex', 'google', 'duckduckgo']),
}) satisfies z.ZodType<AiPrefs>;

export const solveRequestSchema = z.object({
  text: z.string().trim().min(2, 'Введите условие задания').max(MAX_TEXT_CHARS),
  subject: subjectSchema,
  grade: z.number().int().min(1).max(11).nullable(),
  textbookId: z.string().max(90).nullable(),
  exerciseNumber: z.string().trim().max(24).nullable(),
  origin: z.enum(['manual', 'ocr', 'catalog']),
  taskType: z.enum(['auto', 'solve', 'writing']),
  prefs: aiPrefsSchema,
  contribute: z.boolean(),
}) satisfies z.ZodType<SolveRequest>;

export const ocrRequestSchema = z.object({
  /** base64 (no data: prefix) */
  image: z.string().min(100).max(8_000_000),
  mime: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  engine: z.enum(['auto', 'tesseract', 'vision']).default('auto'),
  provider: z.string().max(40).nullable().default(null),
  model: z.string().max(80).nullable().default(null),
  subjectHint: subjectSchema.nullable().default(null),
});

export const registerSchema = z.object({
  login: z.string().trim().toLowerCase().regex(/^[a-z0-9_.-]{3,32}$/, 'Логин: 3–32 символа, латиница, цифры, _ . -'),
  password: z.string().min(8, 'Пароль не короче 8 символов').max(200),
  displayName: z.string().trim().max(40).nullable().optional(),
  /** an invitation from the owner; required only when the server is set to accept nobody without one */
  accessKey: z.string().trim().max(64).optional(),
});

export const accessKeySchema = z.object({ key: z.string().trim().min(1, 'Введите ключ').max(64, 'Ключ слишком длинный') });

export const loginSchema = z.object({
  login: z.string().trim().toLowerCase().min(1).max(64),
  password: z.string().min(1).max(200),
});

export const changePasswordSchema = z.object({
  current: z.string().min(1).max(200),
  next: z.string().min(8).max(200),
});

export const profileUpdateSchema = z.object({ displayName: z.string().trim().max(40).nullable() });

export const deleteAccountSchema = z.object({ password: z.string().min(1).max(200) });

export const favoriteSchema = z.object({
  kind: z.enum(['textbook', 'task']),
  refId: z.string().min(1).max(120),
});

export const exerciseLookupSchema = z.object({
  textbookId: z.string().min(1).max(90),
  number: z.string().trim().min(1).max(24),
});

/** Settings blob stored on the account (opaque to the server, validated by the client registry). */
export const settingsBlobSchema = z.object({
  v: z.number().int().min(1).max(1000),
  updatedAt: z.number().int().min(0),
  values: z.record(z.string().max(80), z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(80)).max(60), z.null()])),
  profiles: z.array(z.object({ id: z.string().max(40), name: z.string().max(40), values: z.record(z.string(), z.unknown()) })).max(20).optional(),
  themes: z.array(z.object({ id: z.string().max(40), name: z.string().max(40), colors: z.record(z.string().max(30), z.string().max(40)) })).max(20).optional(),
});
