/**
 * SOLVEX shared domain types.
 * Pure TypeScript with no runtime dependencies: imported by the server, the web app and the tests.
 */

export const SUBJECT_IDS = [
  'math',
  'algebra',
  'geometry',
  'russian',
  'literature',
  'english',
  'history',
  'social',
  'geography',
  'biology',
  'physics',
  'chemistry',
  'informatics',
] as const;
export type SubjectId = (typeof SUBJECT_IDS)[number];

export type TextbookLevel = 'basic' | 'advanced' | 'profile';

export interface SourceRef {
  title: string;
  url: string;
}

/** One physical textbook (one grade or a combined book). Unknown values are always `null`, never guessed. */
/** A run of exercise numbers in a textbook. */
export interface NumberRange {
  /** textbook part; null when the source does not split the numbers by part */
  part: number | null;
  /** the prefix of «3.41» style numbers; null for plain numbers */
  chapter: number | null;
  from: number;
  to: number;
}

/** How many numbers a textbook has. Only the ranges were read from the cited pages: never a task or an answer. */
export interface Numbering {
  ranges: NumberRange[];
  sources: SourceRef[];
  note: string | null;
}

export interface Textbook {
  id: string;
  title: string;
  subtitle: string | null;
  subject: SubjectId;
  grades: number[];
  authors: string[];
  publisher: string | null;
  series: string | null;
  level: TextbookLevel | null;
  year: number | null;
  edition: string | null;
  isbn: string | null;
  inFederalList: boolean | null;
  sources: SourceRef[];
  notes: string | null;
  /** Number of volumes, when a cited page states it. */
  parts?: number | null;
  /** Added by the server from data/numbering.json. */
  numbering?: Numbering | null;
  /** Added by the server when a cover is known: the page it comes from. The image itself is served from /api/covers/:id. */
  cover?: { source: string } | null;
}

// ─── Tasks and solutions ────────────────────────────────────────────────────

export type TaskCategory = 'computational' | 'russian' | 'english' | 'writing' | 'knowledge';
export type TaskTypeHint = 'auto' | 'solve' | 'writing';
export type TaskOrigin = 'manual' | 'ocr' | 'catalog';

export type VariantKind =
  | 'detailed'
  | 'short'
  | 'alternative'
  | 'check'
  | 'full'
  | 'rule'
  | 'phrasing'
  | 'simple'
  | 'natural'
  | 'extended'
  | 'translation'
  | 'structure';

export interface SolutionVariant {
  id: string;
  kind: VariantKind;
  title: string;
  /** Plain text with a tiny markdown subset (**bold**, lists) and LaTeX math in $...$ / $$...$$ */
  body: string;
}

export type ResultOrigin = 'ai' | 'local' | 'catalog' | 'mixed';

export interface Provenance {
  origin: ResultOrigin;
  provider: string;
  model: string | null;
  note: string | null;
}

export interface VerificationInfo {
  performed: boolean;
  method: 'local-solver' | 'model' | 'none';
  verdict: 'match' | 'mismatch' | 'unknown';
  note: string | null;
}

export interface TaskInfo {
  text: string;
  subject: SubjectId;
  grade: number | null;
  textbookId: string | null;
  exerciseNumber: string | null;
  origin: TaskOrigin;
  category: TaskCategory;
}

export interface ExerciseMatch {
  id: string;
  textbookId: string;
  number: string;
  text: string;
  /** Where the stored text came from. Nothing here is the publisher's original unless an operator imported it. */
  source: 'user' | 'ocr' | 'import';
  verified: boolean;
  confirmations: number;
  match: 'exact' | 'similar';
  score: number;
}

export interface ExternalLink {
  sourceId: string;
  name: string;
  kind: 'gdz' | 'official';
  url: string;
  /** We only build a search link: whether the page really contains this task is not checked. */
  match: 'not-checked';
  confidence: null;
  note: string;
}

export interface SolveResult {
  id: string;
  createdAt: string;
  task: TaskInfo;
  answer: string | null;
  variants: SolutionVariant[];
  provenance: Provenance;
  verification: VerificationInfo;
  exactMatch: ExerciseMatch | null;
  similar: ExerciseMatch[];
  externalLinks: ExternalLink[];
  warnings: string[];
}

// ─── AI preferences sent with each request (derived from settings) ──────────

export type AiProfileId = 'school' | 'simple' | 'detailed' | 'advanced';

export interface AiPrefs {
  profile: AiProfileId;
  /** 1 (very brief) … 5 (every micro-step) */
  detail: 1 | 2 | 3 | 4 | 5;
  length: 'short' | 'medium' | 'long';
  /** Maximum number of variants to return (1…4) */
  variants: 1 | 2 | 3 | 4;
  difficulty: 'auto' | 'easier' | 'standard' | 'harder';
  style: 'friendly' | 'neutral' | 'formal' | 'notebook';
  autoCheck: boolean;
  autoShort: boolean;
  showAlternatives: boolean;
  externalSearch: boolean;
  preferExact: boolean;
  /** Free-text personal study preferences (max 400 chars), added to the prompt as a hint. */
  userNote: string;
  provider: string | null;
  model: string | null;
  /** Which sites get search links */
  externalSources: string[];
  searchEngine: 'yandex' | 'google' | 'duckduckgo';
}

export interface SolveRequest {
  text: string;
  subject: SubjectId;
  grade: number | null;
  textbookId: string | null;
  exerciseNumber: string | null;
  origin: TaskOrigin;
  taskType: TaskTypeHint;
  prefs: AiPrefs;
  /** true: also store the task text for other students (textbook + number lookups) */
  contribute: boolean;
}

export interface UsageInfo {
  day: string;
  used: number;
  limit: number;
}

export interface SolveResponse {
  result: SolveResult;
  /** true when the result was also stored in the account history */
  saved: boolean;
  usage: UsageInfo;
}

export interface OcrResult {
  text: string;
  exerciseNumber: string | null;
  subject: SubjectId | null;
  grade: number | null;
  textbookHint: string | null;
  hasFormulas: boolean;
  confidence: 'low' | 'medium' | 'high';
  warnings: string[];
  provider: string;
  model: string | null;
}

// ─── Accounts, history, favorites ───────────────────────────────────────────

export interface UserPublic {
  id: string;
  login: string;
  displayName: string | null;
  createdAt: string;
}

export interface SessionInfo {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  userAgent: string;
  current: boolean;
}

export interface HistoryItem {
  id: string;
  createdAt: string;
  favorite: boolean;
  result: SolveResult;
}

export type FavoriteKind = 'textbook' | 'task';

// ─── Server configuration visible to the client (never contains secrets) ───

export interface ProviderInfo {
  id: string;
  name: string;
  available: boolean;
  /** Why the provider is unavailable (e.g. "API key is not configured") */
  reason: string | null;
  models: string[];
  defaultModel: string | null;
  capabilities: {
    vision: boolean;
    json: boolean;
    maxVariants: number;
    /** works without network access to a third-party API */
    offline: boolean;
    /** can solve arbitrary school tasks (the local solver cannot) */
    general: boolean;
  };
}

export interface AppConfig {
  version: string;
  providers: ProviderInfo[];
  defaultProvider: string | null;
  features: {
    registration: boolean;
    ocr: boolean;
    accounts: boolean;
    covers: boolean;
    /** an owner is set up on this server, so the owner's sign-in page exists */
    owner: boolean;
    /** the panel opens only from one named account (OWNER_LOGIN); the page shows the entry to that account alone */
    ownerBound: boolean;
    /** accounts can only be created with an access key (an invitation from the owner) */
    registrationKey: boolean;
  };
  /** false: the server keeps accounts only on its own disk, which a restart of the hosting may wipe */
  durableStorage: boolean;
  /** Which engines can read photos on this server */
  ocrEngines: { tesseract: boolean; vision: boolean };
  limits: { maxImageBytes: number; maxTextChars: number };
}

export type ApiErrorCode =
  | 'bad_request'
  | 'unauthorized'
  /** the owner's own addresses without the owner's session (the panel then shows the key screen again) */
  | 'owner_required'
  /** the copy of the database cannot be reached or restored: accounts and history are not written until it can (see storage.ts) */
  | 'storage_unavailable'
  /** the server is still starting (waiting for the previous run to hand the data over) */
  | 'starting'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'payload_too_large'
  | 'unsupported_media'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'ai_unavailable'
  | 'ai_failed'
  | 'unsupported_task'
  | 'internal';

export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string; retryAfterSec?: number; details?: unknown };
}
