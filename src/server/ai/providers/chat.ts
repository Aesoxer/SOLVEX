import { createSseParser } from '../../../shared/sse.ts';
import type { ProviderInfo } from '../../../shared/types.ts';
import type { Config, ProviderConfig } from '../../config.ts';
import { OCR_SYSTEM_PROMPT, buildSolvePrompt } from '../prompt.ts';
import { extractJson, normalizeOcr, normalizeSolution, stripReasoning } from '../parse.ts';
import type { AiProvider, OcrInput, RawOcr, RawSolution, SolveInput } from '../types.ts';
import { ProviderError } from '../types.ts';
import type { FetchLike } from './http.ts';
import { connectionError, postJson, send } from './http.ts';

interface ChatReply {
  choices?: Array<{ message?: { content?: string | null }; finish_reason?: string }>;
  model?: string;
}

/** One piece of a streamed answer. */
interface ChatChunk {
  choices?: Array<{ delta?: { content?: string | null }; finish_reason?: string | null }>;
  model?: string;
  /** Workers AI's own shape, for gateways that answer with it */
  response?: string;
  error?: unknown;
  success?: boolean;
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

interface Reply {
  text: string;
  truncated: boolean;
  model: string | null;
}

function checked(text: string, truncated: boolean, model: string | null): Reply {
  // a reasoning model may leave its chain of thought in the text: it is not part of the answer
  const answer = stripReasoning(text);
  if (!answer) throw new ProviderError('bad_output', truncated ? 'Ответ модели оборвался из-за лимита длины' : 'Модель вернула пустой ответ');
  return { text: answer, truncated, model };
}

function textOf(reply: unknown): Reply {
  const r = reply as ChatReply;
  return checked(r.choices?.[0]?.message?.content ?? '', r.choices?.[0]?.finish_reason === 'length', r.model ?? null);
}

/** Reads an event stream of chat completion chunks to its end. */
async function readStream(res: Response, signal: AbortSignal, onText: (delta: string) => void): Promise<Reply> {
  let text = '';
  let truncated = false;
  let model: string | null = null;
  let done = false;
  let failed = false;
  const sse = createSseParser(({ data }) => {
    if (data === '[DONE]') done = true;
    if (done || failed) return;
    let chunk: ChatChunk;
    try {
      chunk = JSON.parse(data) as ChatChunk;
    } catch {
      return; // a line that is not a chunk says nothing
    }
    if (chunk.error !== undefined || chunk.success === false) {
      failed = true;
      return;
    }
    const choice = chunk.choices?.[0];
    const delta = choice?.delta?.content ?? (typeof chunk.response === 'string' ? chunk.response : '');
    if (choice?.finish_reason === 'length') truncated = true;
    if (chunk.model) model = chunk.model;
    text += delta;
    onText(delta);
  });
  const reader = res.body?.getReader();
  if (!reader) throw new ProviderError('bad_output', 'ИИ-провайдер вернул пустой ответ');
  const decoder = new TextDecoder();
  try {
    while (!done && !failed) {
      const part = await reader.read();
      if (part.done) break;
      sse.push(decoder.decode(part.value, { stream: true }));
    }
    sse.push(decoder.decode());
    sse.end();
  } catch (e) {
    throw connectionError(e, signal);
  } finally {
    reader.cancel().catch(() => undefined);
  }
  // the provider's own words are not repeated: they can quote what was sent
  if (failed) throw new ProviderError('upstream', 'ИИ-провайдер прервал ответ ошибкой');
  return checked(text, truncated, model);
}

/**
 * Any OpenAI-compatible Chat Completions endpoint: OpenAI, Groq, Gemini (through Google's compatibility layer),
 * OpenRouter, Together, a local Ollama... One implementation, a thin wrapper per vendor.
 */
export function createChatProvider(spec: ChatSpec, cfg: Config, fetchImpl: FetchLike = fetch): AiProvider {
  const c = spec.conf;
  const url = `${c.baseUrl}/chat/completions`;
  const limit = c.maxOutputTokens ?? cfg.ai.maxOutputTokens;
  const auth = { authorization: `Bearer ${c.apiKey}` };

  /**
   * The optional fields (answer length, JSON mode, vendor extras) go first. A model that refuses them answers 400/422;
   * it then gets exactly one more try with the plain request, because the answer format is also enforced by the prompt
   * and read tolerantly. A wrong key or model name fails both tries and is reported as it is.
   */
  async function optionally<T>(body: Record<string, unknown>, optional: Record<string, unknown>, go: (b: Record<string, unknown>) => Promise<T>): Promise<T> {
    try {
      return await go({ ...body, ...optional });
    } catch (e) {
      if (e instanceof ProviderError && e.kind === 'upstream' && (e.status === 400 || e.status === 422)) return go(body);
      throw e;
    }
  }
  const vendor = (model: unknown): Record<string, unknown> => (!spec.extraApplies || spec.extraApplies(String(model ?? '')) ? (c.extraBody ?? {}) : {});

  function call(body: Record<string, unknown>, json: boolean, signal: AbortSignal, tokens = limit): Promise<unknown> {
    const optional = { [spec.tokensField]: tokens, ...(json && c.jsonMode ? { response_format: { type: 'json_object' } } : {}), ...vendor(body.model) };
    return optionally(body, optional, (b) => postJson(fetchImpl, url, auth, b, signal));
  }

  function request(input: SolveInput): { model: string; body: Record<string, unknown> } {
    const { system, user } = buildSolvePrompt(input);
    const model = input.model ?? c.defaultModel;
    if (!model) throw new ProviderError('unavailable', 'Модель не выбрана');
    return { model, body: { model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] } };
  }

  function solution(reply: Reply, input: SolveInput, model: string): RawSolution {
    try {
      return normalizeSolution(extractJson(reply.text), input.plan, reply.model ?? model);
    } catch (e) {
      if (reply.truncated && e instanceof ProviderError) throw new ProviderError('bad_output', 'Ответ модели оборвался из-за лимита длины: уменьшите число вариантов или подробность');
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
      const { model, body } = request(input);
      return solution(textOf(await call(body, true, signal)), input, model);
    },
    async solveStream(input: SolveInput, signal: AbortSignal, onText: (delta: string) => void): Promise<RawSolution> {
      const { model, body } = request(input);
      // no JSON mode here: Workers AI and several others cannot stream it; the prompt asks for JSON and it is read tolerantly
      const res = await optionally({ ...body, stream: true }, { [spec.tokensField]: limit, ...vendor(model) }, (b) => send(fetchImpl, url, { ...auth, accept: 'text/event-stream' }, b, signal));
      if (!(res.headers.get('content-type') ?? '').includes('text/event-stream')) {
        // a gateway that ignores "stream" answers in one piece
        const reply = textOf(await res.json().catch((e: unknown) => {
          if (signal.aborted) throw connectionError(e, signal);
          throw new ProviderError('bad_output', 'ИИ-провайдер вернул не JSON');
        }));
        onText(reply.text);
        return solution(reply, input, model);
      }
      return solution(await readStream(res, signal, onText), input, model);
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
