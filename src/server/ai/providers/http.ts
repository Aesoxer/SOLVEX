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

/** POST JSON to a provider. Errors are mapped to ProviderError and never contain the response body or the key. */
export async function postJson(fetchImpl: FetchLike, url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal });
  } catch (e) {
    const name = (e as Error).name;
    if (signal.aborted || name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('timeout', 'ИИ-провайдер не ответил вовремя');
    throw new ProviderError('unavailable', 'Не удалось связаться с ИИ-провайдером');
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    const s = res.status;
    if (s === 401 || s === 403) throw new ProviderError('auth', 'Ключ ИИ-провайдера недействителен или у него нет доступа к модели', s);
    if (s === 402) throw new ProviderError('auth', 'У ИИ-провайдера закончились средства на счёте', s);
    if (s === 429) throw new ProviderError('rate', 'ИИ-провайдер временно ограничил число запросов', s, retryAfterMs(res));
    if (s === 413) throw new ProviderError('upstream', 'Запрос слишком велик для лимитов ИИ-провайдера (413): уменьшите изображение или текст', s);
    if (s === 400 || s === 404 || s === 422) throw new ProviderError('upstream', `ИИ-провайдер отклонил запрос (${s}): проверьте название модели в настройках`, s);
    throw new ProviderError('upstream', `ИИ-провайдер вернул ошибку ${s}`, s, s >= 500 ? retryAfterMs(res) : undefined);
  }
  try {
    return await res.json();
  } catch {
    throw new ProviderError('bad_output', 'ИИ-провайдер вернул не JSON');
  }
}
