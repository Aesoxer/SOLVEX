import type { ProviderInfo } from '../../../shared/types.ts';
import type { Config, ProviderConfig } from '../../config.ts';
import { OCR_SYSTEM_PROMPT, buildSolvePrompt } from '../prompt.ts';
import { extractJson, normalizeOcr, normalizeSolution, stripReasoning } from '../parse.ts';
import type { AiProvider, OcrInput, RawOcr, RawSolution, SolveInput } from '../types.ts';
import { ProviderError } from '../types.ts';
import type { FetchLike } from './http.ts';
import { postJson } from './http.ts';

interface ChatReply {
  choices?: Array<{ message?: { content?: string | null }; finish_reason?: string }>;
  model?: string;
}

export interface ChatSpec {
  id: string;
  name: string;
  /** prefix of the environment variables, used in the "not configured" messages: GROQ → GROQ_API_KEY */
  envPrefix: string;
  conf: ProviderConfig;
  /** the field that limits the answer length: OpenAI itself wants max_completion_tokens, most others max_tokens */
  tokensField: 'max_tokens' | 'max_completion_tokens';
  /** vendor extras (conf.extraBody) are sent only for models this returns true for; default: every model */
  extraApplies?: (model: string) => boolean;
}

function textOf(reply: unknown): { text: string; truncated: boolean; model: string | null } {
  const r = reply as ChatReply;
  const truncated = r.choices?.[0]?.finish_reason === 'length';
  // a reasoning model may leave its chain of thought in the text: it is not part of the answer
  const text = stripReasoning(r.choices?.[0]?.message?.content ?? '');
  if (!text) throw new ProviderError('bad_output', truncated ? 'Ответ модели оборвался из-за лимита длины' : 'Модель вернула пустой ответ');
  return { text, truncated, model: r.model ?? null };
}

/**
 * Any OpenAI-compatible Chat Completions endpoint: OpenAI, Groq, Gemini (through Google's compatibility layer),
 * OpenRouter, Together, a local Ollama... One implementation, a thin wrapper per vendor.
 */
export function createChatProvider(spec: ChatSpec, cfg: Config, fetchImpl: FetchLike = fetch): AiProvider {
  const c = spec.conf;
  const url = `${c.baseUrl}/chat/completions`;
  const limit = c.maxOutputTokens ?? cfg.ai.maxOutputTokens;

  /**
   * The optional fields (answer length, JSON mode, vendor extras) go first. A model that refuses them answers 400/422;
   * it then gets exactly one more try with the plain request, because the answer format is also enforced by the prompt
   * and read tolerantly. A wrong key or model name fails both tries and is reported as it is.
   */
  async function call(body: Record<string, unknown>, json: boolean, signal: AbortSignal, tokens = limit): Promise<unknown> {
    const vendor = !spec.extraApplies || spec.extraApplies(String(body.model ?? '')) ? (c.extraBody ?? {}) : {};
    const optional: Record<string, unknown> = { [spec.tokensField]: tokens, ...(json && c.jsonMode ? { response_format: { type: 'json_object' } } : {}), ...vendor };
    const send = (extra: Record<string, unknown>) => postJson(fetchImpl, url, { authorization: `Bearer ${c.apiKey}` }, { ...body, ...extra }, signal);
    try {
      return await send(optional);
    } catch (e) {
      if (e instanceof ProviderError && e.kind === 'upstream' && (e.status === 400 || e.status === 422)) return send({});
      throw e;
    }
  }

  return {
    id: spec.id,
    name: spec.name,
    info(): ProviderInfo {
      const ready = c.apiKey.length > 0 && c.defaultModel !== null;
      return {
        id: spec.id,
        name: spec.name,
        available: ready,
        reason: ready ? null : !c.apiKey ? `Ключ ${spec.envPrefix}_API_KEY не задан на сервере` : `Не задана модель (${spec.envPrefix}_DEFAULT_MODEL)`,
        models: c.models.length ? c.models : c.defaultModel ? [c.defaultModel] : [],
        defaultModel: c.defaultModel,
        capabilities: { vision: c.vision, json: c.jsonMode, maxVariants: 4, offline: false, general: true },
      };
    },
    async solve(input: SolveInput, signal: AbortSignal): Promise<RawSolution> {
      const { system, user } = buildSolvePrompt(input);
      const model = input.model ?? c.defaultModel;
      if (!model) throw new ProviderError('unavailable', 'Модель не выбрана');
      const reply = await call({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }, true, signal);
      const { text, truncated, model: used } = textOf(reply);
      try {
        return normalizeSolution(extractJson(text), input.plan, used ?? model);
      } catch (e) {
        if (truncated && e instanceof ProviderError) throw new ProviderError('bad_output', 'Ответ модели оборвался из-за лимита длины: уменьшите число вариантов или подробность');
        throw e;
      }
    },
    /** One tiny request: it proves the key, the account and the model, which is all the owner's check needs. What the model says is not looked at. */
    async ping(signal: AbortSignal): Promise<{ model: string }> {
      const model = c.defaultModel;
      if (!model) throw new ProviderError('unavailable', 'Модель не выбрана');
      const reply = await call({ model, messages: [{ role: 'user', content: 'Ответь одним словом: ок' }] }, false, signal, 16);
      return { model: (reply as ChatReply).model ?? model };
    },
    async ocr(input: OcrInput, signal: AbortSignal): Promise<RawOcr> {
      if (!c.vision) throw new ProviderError('unsupported', `Выбранная модель не принимает изображения (${spec.envPrefix}_VISION=false)`);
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
        },
        true,
        signal,
      );
      const { text, model: used } = textOf(reply);
      return normalizeOcr(extractJson(text), used ?? model);
    },
  };
}
