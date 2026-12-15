import type { Config } from '../../config.ts';
import type { AiProvider } from '../types.ts';
import { createChatProvider } from './chat.ts';
import type { FetchLike } from './http.ts';

/**
 * Google Gemini through the OpenAI-compatible endpoint of the Gemini API
 * (https://generativelanguage.googleapis.com/v1beta/openai/): the same request shape, a Gemini key as the bearer token.
 */
export function createGeminiProvider(cfg: Config, fetchImpl: FetchLike = fetch): AiProvider {
  return createChatProvider({ id: 'gemini', name: 'Google Gemini', envPrefix: 'GEMINI', conf: cfg.ai.gemini, tokensField: 'max_tokens' }, cfg, fetchImpl);
}
