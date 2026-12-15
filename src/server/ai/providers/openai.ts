import type { Config } from '../../config.ts';
import type { AiProvider } from '../types.ts';
import { createChatProvider } from './chat.ts';
import type { FetchLike } from './http.ts';

/** Any OpenAI-compatible Chat Completions endpoint: OpenAI, OpenRouter, Together, a local Ollama... (Groq and Gemini have their own entries.) */
export function createOpenAiProvider(cfg: Config, fetchImpl: FetchLike = fetch): AiProvider {
  const isOpenAi = /(^|\.)api\.openai\.com$/.test(safeHost(cfg.ai.openai.baseUrl));
  return createChatProvider({ id: 'openai', name: 'OpenAI-совместимый API', envPrefix: 'OPENAI', conf: cfg.ai.openai, tokensField: isOpenAi ? 'max_completion_tokens' : 'max_tokens' }, cfg, fetchImpl);
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
