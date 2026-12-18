import type { ProviderInfo } from '../../../shared/types.ts';
import type { Config } from '../../config.ts';
import { OCR_SYSTEM_PROMPT, buildSolvePrompt } from '../prompt.ts';
import { extractJson, normalizeOcr, normalizeSolution } from '../parse.ts';
import type { AiProvider, OcrInput, RawOcr, RawSolution, SolveInput } from '../types.ts';
import { ProviderError } from '../types.ts';
import type { FetchLike } from './http.ts';
import { postJson } from './http.ts';

interface AnthropicReply {
  content?: Array<{ type: string; text?: string }>;
  stop_reason?: string;
  model?: string;
}

function textOf(reply: unknown): { text: string; truncated: boolean; model: string | null } {
  const r = reply as AnthropicReply;
  const text = (r.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
  if (!text) throw new ProviderError('bad_output', 'Модель вернула пустой ответ');
  return { text, truncated: r.stop_reason === 'max_tokens', model: r.model ?? null };
}

/** Anthropic Messages API (also works with compatible gateways via ANTHROPIC_BASE_URL). */
export function createAnthropicProvider(cfg: Config, fetchImpl: FetchLike = fetch): AiProvider {
  const c = cfg.ai.anthropic;
  const call = (body: Record<string, unknown>, signal: AbortSignal) =>
    postJson(fetchImpl, `${c.baseUrl}/v1/messages`, { 'x-api-key': c.apiKey, 'anthropic-version': '2023-06-01' }, { max_tokens: cfg.ai.maxOutputTokens, ...body }, signal);
  return {
    id: 'anthropic',
    name: 'Anthropic Claude',
    info(): ProviderInfo {
      return {
        id: 'anthropic',
        name: 'Anthropic Claude',
        available: c.apiKey.length > 0,
        reason: c.apiKey ? null : 'Ключ ANTHROPIC_API_KEY не задан на сервере',
        models: c.models,
        defaultModel: c.defaultModel,
        capabilities: { vision: true, json: true, maxVariants: 4, offline: false, general: true },
      };
    },
    async solve(input: SolveInput, signal: AbortSignal): Promise<RawSolution> {
      const { system, user } = buildSolvePrompt(input);
      const model = input.model ?? c.defaultModel;
      if (!model) throw new ProviderError('unavailable', 'Модель не выбрана');
      const reply = await call({ model, system, messages: [{ role: 'user', content: user }] }, signal);
      const { text, truncated, model: used } = textOf(reply);
      try {
        return normalizeSolution(extractJson(text), input.plan, used ?? model);
      } catch (e) {
        if (truncated && e instanceof ProviderError) throw new ProviderError('bad_output', 'Ответ модели оборвался из-за лимита длины: уменьшите число вариантов или подробность');
        throw e;
      }
    },
    async ping(signal: AbortSignal): Promise<{ model: string }> {
      const model = c.defaultModel;
      if (!model) throw new ProviderError('unavailable', 'Модель не выбрана');
      const reply = await call({ model, max_tokens: 16, messages: [{ role: 'user', content: 'Ответь одним словом: ок' }] }, signal);
      return { model: (reply as AnthropicReply).model ?? model };
    },
    async ocr(input: OcrInput, signal: AbortSignal): Promise<RawOcr> {
      const model = input.model ?? c.defaultModel;
      if (!model) throw new ProviderError('unavailable', 'Модель не выбрана');
      const hint = input.subjectHint ? ` Предмет, скорее всего: ${input.subjectHint}.` : '';
      const reply = await call(
        {
          model,
          system: OCR_SYSTEM_PROMPT,
          messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: input.mime, data: input.image.toString('base64') } }, { type: 'text', text: `Распознай задание на изображении.${hint}` }] }],
        },
        signal,
      );
      const { text, model: used } = textOf(reply);
      return normalizeOcr(extractJson(text), used ?? model);
    },
  };
}
