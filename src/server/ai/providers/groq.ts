import type { Config } from '../../config.ts';
import type { AiProvider } from '../types.ts';
import { createChatProvider } from './chat.ts';
import type { FetchLike } from './http.ts';

/**
 * Groq (https://console.groq.com): an OpenAI-compatible API. The main model is qwen/qwen3.8-27b, a multimodal Qwen:
 * it reads photos as well, so the same key serves the solver and the photo recognition.
 * reasoning_format / reasoning_effort are Qwen's own fields: they are sent only for qwen/* models, and a model that
 * refuses them is asked again without (see chat.ts).
 */
export function createGroqProvider(cfg: Config, fetchImpl: FetchLike = fetch): AiProvider {
  return createChatProvider({ id: 'groq', name: 'Groq', envPrefix: 'GROQ', conf: cfg.ai.groq, tokensField: 'max_completion_tokens', extraApplies: (model) => /^qwen\//i.test(model) }, cfg, fetchImpl);
}
