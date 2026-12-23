import type { ProviderInfo } from '../../../shared/types.ts';
import type { Config } from '../../config.ts';
import type { AiProvider, OcrInput, RawOcr, RawSolution, SolveInput } from '../types.ts';
import { ProviderError } from '../types.ts';
import { createChatProvider } from './chat.ts';
import type { FetchLike } from './http.ts';

/** An account id is 32 hex digits. Anything else never reaches a URL. */
const ACCOUNT_ID = /^[0-9a-f]{32}$/i;

const NEED_ACCOUNT = 'Не удалось определить Account ID Cloudflare: задайте переменную CLOUDFLARE_ACCOUNT_ID (Cloudflare → Workers & Pages → справа «Account ID»)';

/**
 * Cloudflare Workers AI through its OpenAI-compatible endpoint
 * (https://api.cloudflare.com/client/v4/accounts/<account id>/ai/v1/chat/completions): the same request shape as Groq and
 * Gemini, an API token as the bearer. Unlike them the address holds the account id: it is taken from CLOUDFLARE_ACCOUNT_ID,
 * or, when that is empty, asked from Cloudflare with the same token (GET /accounts) on the first request and remembered.
 * Models are Workers AI ids such as @cf/google/gemma-4-26b-a4b-it. The free plan gives 10 000 neurons a day; when they are
 * spent Cloudflare answers 429 (error 3036), reported as the "quota" kind instead of a minute's pause.
 */
export function createCloudflareProvider(cfg: Config, fetchImpl: FetchLike = fetch): AiProvider {
  const c = cfg.ai.cloudflare;
  let ready: AiProvider | null = null;

  const build = (accountId: string): AiProvider =>
    createChatProvider(
      {
        id: 'cloudflare',
        name: 'Cloudflare Workers AI',
        envPrefix: 'CLOUDFLARE',
        conf: { ...c, baseUrl: `${c.baseUrl}/accounts/${accountId}/ai/v1` },
        tokensField: 'max_tokens',
        // the thinking switch is Qwen's; other models are not sent fields they may not know
        extraApplies: (model) => /qwen/i.test(model),
      },
      cfg,
      fetchImpl,
    );

  /** The one account the token can see. Needs no permission beyond reading the account list; if it has none, the id must be given. */
  async function discover(signal: AbortSignal): Promise<string> {
    let res: Response;
    try {
      res = await fetchImpl(`${c.baseUrl}/accounts?per_page=10`, { headers: { authorization: `Bearer ${c.apiKey}`, accept: 'application/json' }, signal });
    } catch (e) {
      const name = (e as Error).name;
      if (signal.aborted || name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('timeout', 'ИИ-провайдер не ответил вовремя');
      throw new ProviderError('unavailable', 'Не удалось связаться с Cloudflare');
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 401) throw new ProviderError('auth', 'Токен Cloudflare недействителен', 401);
      throw new ProviderError('unavailable', NEED_ACCOUNT, res.status);
    }
    const json = (await res.json().catch(() => null)) as { result?: Array<{ id?: unknown }> } | null;
    const ids = (json?.result ?? []).map((a) => a.id).filter((id): id is string => typeof id === 'string' && ACCOUNT_ID.test(id));
    if (ids.length === 0) throw new ProviderError('unavailable', NEED_ACCOUNT);
    if (ids.length > 1) throw new ProviderError('unavailable', 'У токена Cloudflare несколько аккаунтов: задайте CLOUDFLARE_ACCOUNT_ID, чтобы выбрать нужный');
    return ids[0] as string;
  }

  async function chat(signal: AbortSignal): Promise<AiProvider> {
    if (ready) return ready;
    if (c.accountId && !ACCOUNT_ID.test(c.accountId)) throw new ProviderError('unavailable', 'CLOUDFLARE_ACCOUNT_ID задан неверно: это 32 символа 0–9 и a–f (Cloudflare → Workers & Pages → «Account ID»)');
    ready = build(c.accountId || (await discover(signal)));
    return ready;
  }

  // answers info() before any account is known: the address is not used there
  const preview = build(ACCOUNT_ID.test(c.accountId ?? '') ? (c.accountId as string) : '0'.repeat(32));

  return {
    id: 'cloudflare',
    name: 'Cloudflare Workers AI',
    info(): ProviderInfo {
      const info = preview.info();
      return c.apiKey ? info : { ...info, reason: 'Токен CLOUDFLARE_API_TOKEN не задан на сервере' };
    },
    async solve(input: SolveInput, signal: AbortSignal): Promise<RawSolution> {
      return (await chat(signal)).solve(input, signal);
    },
    async solveStream(input: SolveInput, signal: AbortSignal, onText: (delta: string) => void): Promise<RawSolution> {
      const p = await chat(signal);
      if (!p.solveStream) throw new ProviderError('unsupported', 'Этот провайдер не умеет отвечать по частям');
      return p.solveStream(input, signal, onText);
    },
    async ping(signal: AbortSignal): Promise<{ model: string }> {
      const p = await chat(signal);
      if (!p.ping) throw new ProviderError('unsupported', 'Этот провайдер не умеет проверяться');
      return p.ping(signal);
    },
    async ocr(input: OcrInput, signal: AbortSignal): Promise<RawOcr> {
      if (!c.vision) throw new ProviderError('unsupported', 'Выбранная модель не принимает изображения (CLOUDFLARE_VISION=false)');
      const p = await chat(signal);
      if (!p.ocr) throw new ProviderError('unsupported', 'Этот провайдер не умеет читать изображения');
      return p.ocr(input, signal);
    },
  };
}
