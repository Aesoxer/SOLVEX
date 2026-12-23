import type { AiPrefs, ExerciseMatch, OcrResult, ProviderInfo, SubjectId, TaskInfo, Textbook, VariantKind, VerificationInfo } from '../../shared/types.ts';
import type { VariantSlot } from '../../shared/subjects.ts';

/** What a provider receives for one solve call. */
export interface SolveInput {
  task: TaskInfo;
  textbook: Textbook | null;
  /** Variants that must be produced, in display order */
  plan: VariantSlot[];
  prefs: AiPrefs;
  /** Chosen model id, or null for the provider default */
  model: string | null;
}

export interface RawVariant {
  kind: VariantKind;
  title: string | null;
  body: string;
}

export interface RawSolution {
  answer: string | null;
  variants: RawVariant[];
  selfCheck: { verdict: 'ok' | 'doubt' | 'error'; note: string | null } | null;
  warnings: string[];
  model: string | null;
  /** Set only by solvers that verify their own result exactly (the built-in solver) */
  verification?: VerificationInfo;
}

export interface OcrInput {
  image: Buffer;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  model: string | null;
  subjectHint: SubjectId | null;
}

export type RawOcr = Omit<OcrResult, 'provider'>;

/** quota: the provider's allowance for the day is spent (a pause of a minute does not help); rate: slow down for a moment */
export type ProviderErrorKind = 'auth' | 'rate' | 'quota' | 'timeout' | 'bad_output' | 'unavailable' | 'upstream' | 'unsupported';

export class ProviderError extends Error {
  kind: ProviderErrorKind;
  status: number | undefined;
  /** how long the provider asked to wait before the next request (Retry-After), when it said */
  retryAfterMs: number | undefined;
  constructor(kind: ProviderErrorKind, message: string, status?: number, retryAfterMs?: number) {
    super(message);
    this.name = 'ProviderError';
    this.kind = kind;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/** The seam that keeps the app independent of one vendor: add a file implementing this and register it. */
export interface AiProvider {
  id: string;
  name: string;
  info(): ProviderInfo;
  solve(input: SolveInput, signal: AbortSignal): Promise<RawSolution>;
  /**
   * The same, with the answer handed over in pieces while it is being written. `onText` is also called with an empty string
   * for pieces that carry no text (a model that is still thinking), so that a waiting caller knows the connection lives.
   */
  solveStream?(input: SolveInput, signal: AbortSignal, onText: (delta: string) => void): Promise<RawSolution>;
  ocr?(input: OcrInput, signal: AbortSignal): Promise<RawOcr>;
  /** One tiny real request (one token of answer) that shows whether the key, the account and the model work: the owner's "check" button. */
  ping?(signal: AbortSignal): Promise<{ model: string }>;
}

export type { ExerciseMatch };
