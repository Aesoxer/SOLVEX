import { ProviderError } from '../types.ts';

export type FetchLike = typeof fetch;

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
    if (s === 429) throw new ProviderError('rate', 'ИИ-провайдер временно ограничил число запросов', s);
    if (s === 400 || s === 404 || s === 422) throw new ProviderError('upstream', `ИИ-провайдер отклонил запрос (${s}): проверьте название модели в настройках`, s);
    throw new ProviderError('upstream', `ИИ-провайдер вернул ошибку ${s}`, s);
  }
  try {
    return await res.json();
  } catch {
    throw new ProviderError('bad_output', 'ИИ-провайдер вернул не JSON');
  }
}
