import { ProviderError } from '../types.ts';

export type FetchLike = typeof fetch;

/** Retry-After as milliseconds (seconds or an HTTP date), or undefined when the provider did not say. */
function retryAfterMs(res: Response): number | undefined {
  const v = res.headers.get('retry-after');
  if (!v) return undefined;
  const sec = Number(v);
  if (Number.isFinite(sec) && sec >= 0) return Math.round(sec * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

/** What a broken or aborted connection means: an answer that was not waited for is a timeout, anything else is "no connection". */
export function connectionError(e: unknown, signal: AbortSignal): ProviderError {
  const name = (e as Error)?.name;
  if (signal.aborted || name === 'TimeoutError' || name === 'AbortError') return new ProviderError('timeout', 'ИИ-провайдер не ответил вовремя');
  return new ProviderError('unavailable', 'Не удалось связаться с ИИ-провайдером');
}

/** The error behind a status that is not a success. The response body is never part of the message. */
async function failure(res: Response): Promise<ProviderError> {
  const s = res.status;
  // Only a 429 body is read, to tell "the allowance of the day is spent" (Cloudflare Workers AI: error 3036, 10 000 neurons a day
  // on the free plan) from "slow down". It is matched, never quoted: no message contains any of it.
  const spent = s === 429 && /daily free allocation|"code"\s*:\s*3036\b/i.test(await res.text().then((t) => t.slice(0, 2000), () => ''));
  if (s !== 429) await res.body?.cancel().catch(() => undefined);
  if (spent) return new ProviderError('quota', 'Дневной бесплатный лимит ИИ-провайдера исчерпан и обновится позже', s);
  if (s === 401 || s === 403) return new ProviderError('auth', 'Ключ ИИ-провайдера недействителен или у него нет доступа к модели', s);
  if (s === 402) return new ProviderError('auth', 'У ИИ-провайдера закончились средства на счёте', s);
  if (s === 429) return new ProviderError('rate', 'ИИ-провайдер временно ограничил число запросов', s, retryAfterMs(res));
  if (s === 413) return new ProviderError('upstream', 'Запрос слишком велик для лимитов ИИ-провайдера (413): уменьшите изображение или текст', s);
  if (s === 400 || s === 404 || s === 410 || s === 422) return new ProviderError('upstream', `ИИ-провайдер отклонил запрос (${s}): проверьте название модели в настройках`, s);
  return new ProviderError('upstream', `ИИ-провайдер вернул ошибку ${s}`, s, s >= 500 ? retryAfterMs(res) : undefined);
}

/** POST to a provider; a successful answer is returned unread. Errors are ProviderError and never contain the response body or the key. */
export async function send(fetchImpl: FetchLike, url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal });
  } catch (e) {
    throw connectionError(e, signal);
  }
  if (!res.ok) throw await failure(res);
  return res;
}

/** POST JSON to a provider and read the JSON it answers with. */
export async function postJson(fetchImpl: FetchLike, url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal): Promise<unknown> {
  const res = await send(fetchImpl, url, headers, body, signal);
  try {
    return await res.json();
  } catch (e) {
    if (signal.aborted) throw connectionError(e, signal);
    throw new ProviderError('bad_output', 'ИИ-провайдер вернул не JSON');
  }
}
