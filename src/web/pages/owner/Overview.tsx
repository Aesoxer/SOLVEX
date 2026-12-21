/** Overview: the numbers, the state of the server, the AI providers (with a live check), the latest errors, the owner's own key. Real data, asked again every 15 seconds. */
import { useState } from 'react';
import type { OwnerStatus } from '../../../shared/owner.ts';
import { api, humanError } from '../../lib/api.ts';
import { fmtBytes, fmtDate } from '../../lib/format.ts';
import { toast } from '../../store/toast.ts';
import { ownerFailure } from '../../store/owner.ts';
import { Icon } from '../../ui/Icon.tsx';
import { Button, ErrorBox, Group, Label, Notice, Row, Skeleton, Spinner } from '../../ui/kit.tsx';
import { useOwnerData } from './hooks.ts';
import { State, Stat, fmtMs, fmtUptime } from './parts.tsx';
import { RotateKey } from './Security.tsx';

const POLL_MS = 15_000;

const FAIL_KIND: Record<string, string> = {
  auth: 'ключ не принят',
  rate: 'слишком много запросов',
  quota: 'лимит исчерпан',
  timeout: 'не ответил вовремя',
  bad_output: 'ответ не разобран',
  unavailable: 'недоступен',
  upstream: 'ошибка на стороне провайдера',
  unsupported: 'не поддерживается',
};
const kindText = (k: string | null): string => (k ? (FAIL_KIND[k] ?? k) : 'причина неизвестна');

const STORAGE_KIND = { 'cloudflare-kv': 'Cloudflare KV', file: 'файл', disk: 'диск сервера' } as const;
const RESTORED: Record<OwnerStatus['storage']['restored'], string> = {
  none: '',
  restored: 'При запуске данные восстановлены из копии.',
  fresh: 'При запуске копии не было, база создана заново.',
  failed: 'При запуске восстановить данные из копии не удалось.',
};

function providerSub(p: OwnerStatus['ai'][number]): string {
  if (p.state === 'off') return p.reason ?? 'не настроен';
  const parts = [`успешно ${p.ok}`, `сбоев ${p.fail}`];
  if (p.avgMs !== null) parts.push(`ответ ${fmtMs(p.avgMs)}`);
  if (p.avgTtftMs !== null) parts.push(`первый токен ${fmtMs(p.avgTtftMs)}`);
  if (p.lastSpeed !== null) parts.push(`${p.lastSpeed} ток/с`);
  let s = parts.join(' · ');
  if ((p.state === 'error' || p.state === 'warn') && p.lastFailAt) s += `. Последний сбой: ${kindText(p.lastKind)}, ${fmtDate(p.lastFailAt, true)}.`;
  if (p.state === 'unknown') s += '. С запуска сервера запросов не было: нажмите «проверить».';
  return s;
}

export function Overview() {
  const stats = useOwnerData((s) => api.owner.stats(s), [], POLL_MS);
  const status = useOwnerData((s) => api.owner.status(s), [], POLL_MS);
  const [checking, setChecking] = useState<string | null>(null);
  const [rotate, setRotate] = useState(false);
  const [saving, setSaving] = useState(false);

  const saveCopy = async (): Promise<void> => {
    if (saving) return;
    setSaving(true);
    try {
      const r = await api.owner.snapshot();
      toast(`Копия сохранена и проверена (${fmtBytes(r.snapshot.rawBytes)})`, 'ok');
      status.reload();
    } catch (e) {
      toast(ownerFailure(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  const check = async (id: string, name: string): Promise<void> => {
    setChecking(id);
    try {
      const r = await api.owner.checkAi(id);
      toast(r.state === 'ok' ? `${name}: отвечает` : `${name}: ${kindText(r.lastKind)}`, r.state === 'ok' ? 'ok' : 'error');
      status.reload();
    } catch (e) {
      const text = ownerFailure(e);
      toast(text === humanError(e) ? `${name}: ${text}` : text, 'error');
    } finally {
      setChecking(null);
    }
  };

  const s = stats.data;
  const st = status.data;
  const at = status.at ?? stats.at;

  return (
    <div className="o-tab">
      {stats.error && !s ? <ErrorBox message={stats.error} onRetry={stats.reload} /> : null}
      <div className="o-stats">
        {s ? (
          <>
            <Stat id="o-users" icon="users" label="Пользователей" value={s.users.total} sub={s.users.newToday > 0 ? `+${s.users.newToday} за сутки` : 'новых за сутки нет'} />
            <Stat id="o-active" icon="pulse" label="Активных" value={s.users.active} sub={`были в сети за ${s.users.activeDays} дн.`} />
            <Stat id="o-blocked" icon="lock" label="Заблокировано" value={s.users.blocked} tone={s.users.blocked > 0 ? 'warn' : undefined} sub={s.users.blocked > 0 ? 'не могут войти в аккаунт' : 'таких нет'} />
            <Stat id="o-keys" icon="key" label="Ключей создано" value={s.keys.created} sub={`сейчас действуют: ${s.keys.active}`} />
            <Stat id="o-keys-used" icon="ok" label="Ключей использовано" value={s.keys.used} sub={`отозвано ${s.keys.revoked} · истекло ${s.keys.expired}`} />
            <Stat id="o-ai" icon="cpu" label="Запросов к ИИ" value={s.ai.total} sub={`решений ${s.ai.solveTotal} · фото ${s.ai.ocrTotal}`} />
            <Stat id="o-ai-today" icon="zap" label="Запросов сегодня" value={s.ai.today} sub="день считается по UTC" />
            <Stat id="o-errors" icon="alert" label="Ошибок за сутки" value={s.errors24h} tone={s.errors24h > 0 ? 'bad' : undefined} sub="сбои сервера и ИИ-провайдеров" />
          </>
        ) : (
          Array.from({ length: 8 }, (_, i) => <div key={i} className="o-stat o-stat-skel"><Skeleton h={78} r={18} /></div>)
        )}
      </div>

      <section className="o-sec">
        <Label
          right={
            <button type="button" className="o-refresh" onClick={() => { stats.reload(); status.reload(); }} aria-label="Обновить данные">
              {stats.loading || status.loading ? <Spinner size={14} /> : <Icon name="refresh" size={14} />}
              <span>{at ? `обновлено ${new Date(at).toLocaleTimeString('ru-RU')}` : 'обновить'}</span>
            </button>
          }
        >
          Состояние сервера
        </Label>
        {status.error && !st ? <ErrorBox message={status.error} onRetry={status.reload} /> : null}
        {st ? (
          <>
            {st.storage.blocked ? (
              <Notice kind="error">
                Запись приостановлена: сервер не может прочитать или проверить копию данных, поэтому входы, регистрация и сохранения отключены, чтобы ничего не затереть. Решения задач работают как обычно.
              </Notice>
            ) : st.storage.mode === 'ephemeral' ? (
              <Notice kind="warn">
                Данные хранятся только на диске сервера: на бесплатном Render они пропадут при перезапуске или обновлении. Чтобы этого не было, включите копию в Cloudflare KV: в Render → Environment добавьте CLOUDFLARE_ACCOUNT_ID и токен STORAGE_KV_API_TOKEN с правом «Workers KV Storage: Edit» (подробно в README, раздел «Хранение данных»).
              </Notice>
            ) : null}
            {st.storage.note ? <Notice kind="info">{st.storage.note}</Notice> : null}
            <Group>
              <Row
                icon="cpu"
                title="Сервер"
                value={<State s={st.server.state} />}
                sub={`работает ${fmtUptime(st.server.uptimeSec)} · ${st.server.platform === 'render' ? `Render${st.server.service ? ` (${st.server.service})` : ''}` : 'не Render'} · Node ${st.server.node.replace(/^v/, '')} · память ${st.server.memoryMb} МБ · версия ${st.server.version}${st.server.commit ? ` · ${st.server.commit.slice(0, 7)}` : ''}`}
              />
              <Row
                icon="pulse"
                title="API"
                value={<State s={st.api.state} />}
                sub={`за ${st.api.windowMin} мин: ${st.api.requests} запросов, ошибок ${st.api.errors} · p50 ${fmtMs(st.api.p50Ms)} · p95 ${fmtMs(st.api.p95Ms)}${st.api.lastErrorAt ? ` · последняя ошибка ${fmtDate(st.api.lastErrorAt, true)}` : ''}`}
              />
              <Row
                icon="database"
                title="База данных"
                value={<State s={st.database.state} />}
                sub={`отклик ${fmtMs(st.database.pingMs)} · ${st.database.sizeBytes === null ? 'размер неизвестен' : fmtBytes(st.database.sizeBytes)} · журнал ${st.database.journal} · аккаунтов ${st.database.users}`}
              />
              <Row
                icon="download"
                title="Постоянное хранилище"
                value={<State s={st.storage.state} text={st.storage.blocked ? 'сбой' : st.storage.mode === 'durable' ? 'есть' : 'нет'} />}
                sub={[
                  st.storage.kind ? STORAGE_KIND[st.storage.kind] : 'копия вне сервера не настроена',
                  RESTORED[st.storage.restored] || null,
                  st.storage.lastError ? `Ошибка: ${st.storage.lastError}` : null,
                ].filter(Boolean).join(' · ')}
              />
              {st.storage.mode === 'durable' && !st.storage.blocked ? (
                <Row
                  icon="database"
                  title="Копия данных"
                  sub={[
                    st.storage.lastSnapshotAt ? `последняя ${fmtDate(st.storage.lastSnapshotAt, true)}${st.storage.lastSnapshotBytes ? ` (${fmtBytes(st.storage.lastSnapshotBytes)})` : ''}` : 'своей копии с этого запуска ещё нет',
                    st.storage.generation ? `код копии ${st.storage.generation.slice(0, 8)}` : null,
                    st.storage.pending ? `есть изменения, которых в копии ещё нет${st.storage.nextSnapshotAt ? `, следующая копия около ${fmtDate(st.storage.nextSnapshotAt, true)}` : ''}` : 'все изменения в копии',
                    st.storage.writesToday !== null && st.storage.writeBudget !== null ? `записей в хранилище сегодня ${st.storage.writesToday} из ${st.storage.writeBudget} (день по UTC)` : null,
                  ].filter(Boolean).join(' · ')}
                />
              ) : null}
              {st.storage.mode === 'durable' && !st.storage.blocked ? (
                <Row
                  icon="download"
                  title="Сохранить копию сейчас"
                  sub="Записывает данные в хранилище и сразу читает копию обратно, чтобы убедиться, что она целая. Не чаще 6 раз в минуту."
                  trailing={saving ? <Spinner size={18} /> : undefined}
                  onClick={() => void saveCopy()}
                  chevron={!saving}
                />
              ) : null}
            </Group>
          </>
        ) : (
          !status.error && <Skeleton h={230} r={20} />
        )}
      </section>

      <section className="o-sec">
        <Label>ИИ-провайдеры</Label>
        {st ? (
          <Group>
            {st.ai.length === 0 ? <Row icon="cpu" title="Провайдеров нет" sub="На сервере не включён ни один ИИ-провайдер." /> : null}
            {st.ai.map((p) => (
              <Row
                key={p.id}
                icon="cpu"
                title={p.name}
                sub={providerSub(p)}
                value={<State s={p.state} />}
                trailing={
                  p.state === 'off' ? undefined : (
                    <span className="o-check">
                      {checking === p.id ? (
                        <Spinner size={18} />
                      ) : (
                        <button type="button" className="o-check-btn" onClick={() => void check(p.id, p.name)} disabled={checking !== null} aria-label={`Проверить: ${p.name}`}>
                          <Icon name="refresh" size={16} />
                        </button>
                      )}
                    </span>
                  )
                }
              />
            ))}
          </Group>
        ) : (
          !status.error && <Skeleton h={120} r={20} />
        )}
        <p className="hint">«Проверить» отправляет провайдеру один настоящий короткий запрос: так видно, что ключ, аккаунт и модель работают прямо сейчас. Не чаще 6 раз в минуту.</p>
      </section>

      <section className="o-sec">
        <Label right={st ? `${st.errors.length}` : undefined}>Последние ошибки</Label>
        {st ? (
          <Group>
            {st.errors.length === 0 ? <Row icon="ok" title="Журнал ошибок пуст" sub="Сюда попадают ответы сервера 5xx и сбои ИИ-провайдеров." /> : null}
            {st.errors.map((e) => (
              <Row key={e.id} icon="alert" title={e.message} sub={`${fmtDate(e.at, true)} · ${e.area} · ${e.code}${e.detail ? ` · ${e.detail}` : ''}`} />
            ))}
          </Group>
        ) : (
          !status.error && <Skeleton h={80} r={20} />
        )}
      </section>

      <section className="o-sec">
        <Label>Безопасность</Label>
        <Group>
          <Row icon="key" title="Сменить ключ владельца" sub="Нужен текущий ключ. Остальные сеансы владельца закроются." onClick={() => setRotate(true)} chevron />
        </Group>
        <p className="hint">Ключ владельца хранится на сервере только в виде хэша. Все действия в панели проверяются на сервере и записываются в журнал.</p>
      </section>

      <RotateKey open={rotate} onClose={() => setRotate(false)} />
    </div>
  );
}
