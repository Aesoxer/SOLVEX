import type { ProviderInfo } from '../../../shared/types.ts';
import type { Config } from '../../config.ts';
import { OCR_SYSTEM_PROMPT, buildSolvePrompt } from '../prompt.ts';
import { extractJson, normalizeOcr, normalizeSolution } from '../parse.ts';
import type { AiProvider, OcrInput, RawOcr, RawSolution, SolveInput } from '../types.ts';
import { ProviderError } from '../types.ts';
import type { FetchLike } from './http.ts';
import { postJson } from './http.ts';

interface ChatReply {
  choices?: Array<{ message?: { content?: string | null }; finish_reason?: string }>;
  model?: string;
}

function textOf(reply: unknown): { text: string; truncated: boolean; model: string | null } {
  const r = reply as ChatReply;
  const text = r.choices?.[0]?.message?.content ?? '';
  if (!text) throw new ProviderError('bad_output', 'Модель вернула пустой ответ');
  return { text, truncated: r.choices?.[0]?.finish_reason === 'length', model: r.model ?? null };
}

/** Any OpenAI-compatible Chat Completions endpoint: OpenAI, OpenRouter, Groq, Together, a local Ollama... */
export function createOpenAiProvider(cfg: Config, fetchImpl: FetchLike = fetch): AiProvider {
  const c = cfg.ai.openai;
  const isOpenAi = /(^|\.)api\.openai\.com$/.test(safeHost(c.baseUrl));
  const call = (body: Record<string, unknown>, signal: AbortSignal) =>
    postJson(fetchImpl, `${c.baseUrl}/chat/completions`, { authorization: `Bearer ${c.apiKey}` }, { [isOpenAi ? 'max_completion_tokens' : 'max_tokens']: cfg.ai.maxOutputTokens, ...body }, signal);
  return {
    id: 'openai',
    name: 'OpenAI-совместимый API',
    info(): ProviderInfo {
      const ready = c.apiKey.length > 0 && c.defaultModel !== null;
      return {
        id: 'openai',
        name: 'OpenAI-совместимый API',
        available: ready,
        reason: ready ? null : !c.apiKey ? 'Ключ OPENAI_API_KEY не задан на сервере' : 'Не задана модель (OPENAI_DEFAULT_MODEL)',
        models: c.models.length ? c.models : c.defaultModel ? [c.defaultModel] : [],
        defaultModel: c.defaultModel,
        capabilities: { vision: c.vision, json: c.jsonMode, maxVariants: 4, offline: false, general: true },
      };
    },
    async solve(input: SolveInput, signal: AbortSignal): Promise<RawSolution> {
      const { system, user } = buildSolvePrompt(input);
      const model = input.model ?? c.defaultModel;
      if (!model) throw new ProviderError('unavailable', 'Модель не выбрана');
      const reply = await call({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], ...(c.jsonMode ? { response_format: { type: 'json_object' } } : {}) }, signal);
      const { text, truncated, model: used } = textOf(reply);
      try {
        return normalizeSolution(extractJson(text), input.plan, used ?? model);
      } catch (e) {
        if (truncated && e instanceof ProviderError) throw new ProviderError('bad_output', 'Ответ модели оборвался из-за лимита длины: уменьшите число вариантов или подробность');
        throw e;
      }
    },
    async ocr(input: OcrInput, signal: AbortSignal): Promise<RawOcr> {
      if (!c.vision) throw new ProviderError('unsupported', 'Выбранная модель не принимает изображения (OPENAI_VISION=false)');
      const model = input.model ?? c.defaultModel;
      if (!model) throw new ProviderError('unavailable', 'Модель не выбрана');
      const hint = input.subjectHint ? ` Предмет, скорее всего: ${input.subjectHint}.` : '';
      const reply = await call(
        {
          model,
          messages: [
            { role: 'system', content: OCR_SYSTEM_PROMPT },
            { role: 'user', content: [{ type: 'text', text: `Распознай задание на изображении.${hint}` }, { type: 'image_url', image_url: { url: `data:${input.mime};base64,${input.image.toString('base64')}` } }] },
          ],
          ...(c.jsonMode ? { response_format: { type: 'json_object' } } : {}),
        },
        signal,
      );
      const { text, model: used } = textOf(reply);
      return normalizeOcr(extractJson(text), used ?? model);
    },
  };
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
