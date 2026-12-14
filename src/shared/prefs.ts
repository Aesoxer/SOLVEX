import type { AiPrefs } from './types.ts';

/** Defaults for every AI preference. The settings registry on the client starts from the same values. */
export const DEFAULT_AI_PREFS: AiPrefs = {
  profile: 'school',
  detail: 3,
  length: 'medium',
  variants: 4,
  difficulty: 'auto',
  style: 'friendly',
  autoCheck: true,
  autoShort: true,
  showAlternatives: true,
  externalSearch: true,
  preferExact: false,
  userNote: '',
  provider: null,
  model: null,
  externalSources: [],
  searchEngine: 'yandex',
};

/** Missing or undefined fields fall back to the defaults. */
export function mergePrefs(partial: Partial<AiPrefs> | undefined): AiPrefs {
  const out: Record<string, unknown> = { ...DEFAULT_AI_PREFS };
  for (const [k, v] of Object.entries(partial ?? {})) if (v !== undefined) out[k] = v;
  return out as unknown as AiPrefs;
}
