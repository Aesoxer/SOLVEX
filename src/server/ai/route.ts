/**
 * Which model a task deserves, when the person did not pick one. Proofs and long or senior problems get the stronger model
 * (when the server has one), very short and simple questions the quicker one; everything else the ordinary model.
 */
import type { AiPrefs, TaskInfo } from '../../shared/types.ts';
import type { Config, ProviderConfig } from '../config.ts';

export type Tier = 'fast' | 'default' | 'strong';

/** a task that asks for a proof (also used to write the solution down as one, see prompt.ts) */
export const PROOF = /(докаж(?:и|ите)|доказать|доказательств|выведите\s+формулу|\bprove\b|\bproof\b)/iu;
const OLYMPIAD = /олимпиад/iu;

export function tierFor(task: Pick<TaskInfo, 'text' | 'subject' | 'grade' | 'category'>, prefs: Pick<AiPrefs, 'profile' | 'difficulty'>): Tier {
  const { text, grade, category, subject } = task;
  const len = text.length;
  if (category === 'writing') return 'default';
  if (OLYMPIAD.test(text)) return 'strong';
  if (category === 'computational' && subject !== 'informatics') {
    const senior = grade !== null && grade >= 10;
    const deeper = prefs.profile === 'advanced' || prefs.difficulty === 'harder';
    if (PROOF.test(text)) return 'strong';
    if (len >= 500 || (subject === 'geometry' && len >= 160) || (senior && len >= 120) || (deeper && len >= 80)) return 'strong';
    if (len <= 50 && grade !== null && grade <= 6) return 'fast';
    return 'default';
  }
  if (category === 'knowledge' && len <= 80 && !PROOF.test(text)) return 'fast';
  return 'default';
}

/** The model of that tier for this provider, or null when the ordinary model is to be used. */
export function modelFor(config: Config, providerId: string, tier: Tier): string | null {
  if (tier === 'default') return null;
  const conf = (config.ai as unknown as Record<string, unknown>)[providerId];
  if (!conf || typeof conf !== 'object') return null; // the built-in solver and providers added by a test have no tiers
  const p = conf as Partial<ProviderConfig>;
  const model = (tier === 'strong' ? p.strongModel : p.fastModel) ?? null;
  return model && model !== p.defaultModel ? model : null;
}
