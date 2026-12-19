/**
 * Access keys: make one (a lifetime from the list, or an exact moment, or none; how many accounts may use it), see all of them with their
 * state, revoke. The key is shown once, at creation: afterwards the server has only its hash, so a list can show only the first group.
 */
import { useEffect, useState } from 'react';
import type { AccessKeyStatus, KeyPreset, OwnerKeyItem } from '../../../shared/owner.ts';
import { KEY_PRESETS } from '../../../shared/owner.ts';
import { api } from '../../lib/api.ts';
import { copyText, fmtDate, plural } from '../../lib/format.ts';
import { ownerFailure } from '../../store/owner.ts';
import { toast } from '../../store/toast.ts';
import { DataTable } from '../../ui/DataTable.tsx';
import type { Column } from '../../ui/DataTable.tsx';
import { Button, Empty, ErrorBox, Group, Notice, Row, Segmented, Sheet, Skeleton, TextField, ask } from '../../ui/kit.tsx';
import { useOwnerData, useOwnerPaged } from './hooks.ts';
import { KeyTag, keyMask } from './parts.tsx';

type Filter = 'all' | AccessKeyStatus;
const FILTERS = [
  { value: 'all', label: 'Все' },
  { value: 'active', label: 'Активные' },
  { value: 'used', label: 'Использованные' },
  { value: 'expired', label: 'Истёкшие' },
  { value: 'revoked', label: 'Отозванные' },
];

const until = (k: OwnerKeyItem): string => (k.expiresAt ? fmtDate(k.expiresAt) : 'бессрочный');
const uses = (k: OwnerKeyItem): string => `${k.activations} из ${k.maxActivations}`;

const COLUMNS: Array<Column<OwnerKeyItem>> = [
  {
    id: 'key',
    header: 'Ключ',
    primary: true,
    width: 'minmax(0, 2fr)',
    cell: (k) => (
      <>
        <span className="o-mono">{keyMask(k.hint)}</span>
        {k.label ? <span className="o-sub">{k.label}</span> : null}
      </>
    ),
  },
  { id: 'status', header: 'Статус', badge: true, width: '8.5rem', cell: (k) => <KeyTag status={k.status} /> },
  { id: 'created', header: 'Создан', width: '1fr', cell: (k) => fmtDate(k.createdAt, false) },
  { id: 'until', header: 'Действует до', width: '1.3fr', cell: until },
  { id: 'uses', header: 'Активаций', width: '5.5rem', align: 'end', cell: uses },
];

export function Keys() {
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<OwnerKeyItem | null>(null);
  const [making, setMaking] = useState(false);
  const [created, setCreated] = useState<{ key: string; item: OwnerKeyItem } | null>(null);
  const [showCreated, setShowCreated] = useState(false);
  const list = useOwnerPaged<OwnerKeyItem>((o, signal) => api.owner.keys({ ...(filter === 'all' ? {} : { status: filter }), ...o }, signal), [filter]);

  const closeCreated = (): void => {
    setShowCreated(false);
    // the key leaves the page a moment after the window is gone (not before: the window would slide away empty)
    setTimeout(() => setCreated(null), 450);
  };

  return (
    <div className="o-tab">
      <Button size="lg" full icon="plus" onClick={() => setMaking(true)}>Создать ключ</Button>
      <Segmented label="Фильтр по статусу" options={FILTERS} value={filter} onChange={(v) => setFilter(v as Filter)} />

      {list.error ? <ErrorBox message={list.error} onRetry={list.reload} /> : null}
      <p className="hint o-count" aria-live="polite">
        {list.loading && list.items.length === 0 ? 'Загрузка…' : `${list.total} ${plural(list.total, 'ключ', 'ключа', 'ключей')}`}
      </p>
      <DataTable
        label="Ключи доступа"
        columns={COLUMNS}
        rows={list.items}
        rowKey={(k) => k.id}
        onOpen={setOpen}
        loading={list.loading}
        empty={<Empty icon="key" title={filter === 'all' ? 'Ключей ещё нет' : 'Таких ключей нет'} text={filter === 'all' ? 'Создайте ключ и передайте его человеку: с ним лимит запросов к ИИ выше обычного.' : 'Попробуйте другой фильтр.'} />}
      />
      {list.more ? <Button variant="glass" size="lg" full loading={list.loadingMore} onClick={list.loadMore}>Показать ещё</Button> : null}
      <p className="hint">Полный ключ виден только в момент создания: на сервере хранится лишь его хэш, поэтому в списке показана только первая группа символов.</p>

      <MakeKey
        open={making}
        onClose={() => setMaking(false)}
        onMade={(r) => {
          setMaking(false);
          setCreated(r);
          setShowCreated(true);
          list.reload();
        }}
      />
      <CreatedKey open={showCreated} made={created} onClose={closeCreated} />
      <KeySheet item={open} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); list.reload(); }} />
    </div>
  );
}

/** "2026-12-31T18:30" in the local time zone: the value of a datetime-local input */
function localInput(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function MakeKey({ open, onClose, onMade }: { open: boolean; onClose: () => void; onMade: (r: { key: string; item: OwnerKeyItem }) => void }) {
  const [preset, setPreset] = useState<KeyPreset>('30d');
  const [at, setAt] = useState('');
  const [count, setCount] = useState('1');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPreset('30d');
    setAt(localInput(new Date(Date.now() + 30 * 86400_000)));
    setCount('1');
    setLabel('');
    setError(null);
  }, [open]);

  const n = Number(count);
  const countOk = Number.isInteger(n) && n >= 1 && n <= 10000;
  const atMs = at ? new Date(at).getTime() : NaN;
  const atOk = preset !== 'custom' || (Number.isFinite(atMs) && atMs > Date.now() + 60_000);
  const problem = !countOk ? 'Число активаций: от 1 до 10 000' : !atOk ? 'Выберите дату и время в будущем' : null;

  const submit = async (): Promise<void> => {
    if (busy) return;
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api.owner.createKey({
        preset,
        ...(preset === 'custom' ? { expiresAt: new Date(atMs).toISOString() } : {}),
        maxActivations: n,
        ...(label.trim() ? { label: label.trim() } : {}),
      });
      onMade(r);
    } catch (e) {
      setError(ownerFailure(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Новый ключ доступа">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div>
          <span className="label o-lab">Срок действия</span>
          <div className="chips o-presets" role="group" aria-label="Срок действия ключа">
            {KEY_PRESETS.map((p) => (
              <button key={p.id} type="button" className="chip" aria-pressed={preset === p.id} onClick={() => setPreset(p.id)}>{p.label}</button>
            ))}
          </div>
        </div>
        {preset === 'custom' ? (
          <TextField label="Действует до" type="datetime-local" value={at} min={localInput(new Date())} onChange={(e) => setAt(e.target.value)} hint="По времени вашего устройства." />
        ) : null}
        <TextField
          label="Активаций"
          type="number"
          inputMode="numeric"
          min={1}
          max={10000}
          step={1}
          value={count}
          onChange={(e) => setCount(e.target.value)}
          hint="Сколько аккаунтов смогут активировать ключ. 1 — ключ для одного человека."
        />
        <TextField label="Заметка" maxLength={60} placeholder="Например, 8«Б» или Маша" value={label} onChange={(e) => setLabel(e.target.value)} hint="Необязательно. Видна только вам." />
        {error ? <Notice kind="error">{error}</Notice> : null}
        <Button type="submit" size="lg" full icon="key" loading={busy}>Создать ключ</Button>
      </form>
    </Sheet>
  );
}

/** The only moment the key exists in readable form. */
function CreatedKey({ open, made, onClose }: { open: boolean; made: { key: string; item: OwnerKeyItem } | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (open) setCopied(false);
  }, [open]);
  const copy = async (): Promise<void> => {
    if (!made) return;
    if (await copyText(made.key)) {
      setCopied(true);
      toast('Ключ скопирован', 'ok', true);
    } else toast('Не удалось скопировать: выделите ключ и скопируйте вручную', 'error');
  };
  return (
    <Sheet open={open} onClose={onClose} title="Ключ создан">
      {made ? (
        <div className="stack">
          <div className="o-secret" data-testid="created-key">{made.key}</div>
          <Button size="lg" full icon={copied ? 'check' : 'copy'} onClick={() => void copy()}>{copied ? 'Скопировано' : 'Скопировать ключ'}</Button>
          <Notice kind="warn">Сохраните ключ сейчас: он показывается один раз. На сервере остаётся только хэш, восстановить ключ нельзя. Если потеряете, создайте новый.</Notice>
          <Group>
            <Row title="Действует до" value={until(made.item)} />
            <Row title="Активаций" value={String(made.item.maxActivations)} />
            {made.item.label ? <Row title="Заметка" value={made.item.label} /> : null}
          </Group>
          <p className="hint">Человек вводит ключ в «Настройки → Аккаунт → Ключ доступа» (или при регистрации).</p>
          <Button variant="glass" size="lg" full onClick={onClose}>Готово</Button>
        </div>
      ) : null}
    </Sheet>
  );
}

function KeySheet({ item, onClose, onChanged }: { item: OwnerKeyItem | null; onClose: () => void; onChanged: () => void }) {
  const [kept, setKept] = useState<OwnerKeyItem | null>(item);
  useEffect(() => {
    if (item) setKept(item);
  }, [item]);
  const k = item ?? kept;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (item) setError(null);
  }, [item]);

  if (!k) return null;

  const revoke = async (): Promise<void> => {
    const ok = await ask({
      title: 'Отозвать ключ?',
      text: 'Ключ сразу перестанет работать, а все, кто его активировал, потеряют повышенный лимит. Вернуть ключ будет нельзя.',
      confirm: 'Отозвать',
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await api.owner.revokeKey(k.id);
      toast('Ключ отозван', 'ok', true);
      onChanged();
    } catch (e) {
      setError(ownerFailure(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={!!item} onClose={onClose} title="Ключ доступа">
      <div className="stack">
        <Group>
          <Row title="Ключ" value={<span className="o-mono">{keyMask(k.hint)}</span>} />
          {k.label ? <Row title="Заметка" value={k.label} /> : null}
          <Row title="Статус" value={<KeyTag status={k.status} />} />
          <Row title="Создан" value={fmtDate(k.createdAt)} />
          <Row title="Действует до" value={until(k)} />
          <Row title="Активаций" value={uses(k)} />
          {k.revokedAt ? <Row title="Отозван" value={fmtDate(k.revokedAt)} /> : null}
        </Group>
        <Activations id={k.id} />
        {error ? <Notice kind="error">{error}</Notice> : null}
        {k.status !== 'revoked' ? <Button variant="danger" size="lg" full icon="close" loading={busy} onClick={() => void revoke()}>Отозвать ключ</Button> : null}
        <p className="hint">Полный ключ не хранится на сервере, поэтому скопировать можно только что созданный ключ.</p>
      </div>
    </Sheet>
  );
}

function Activations({ id }: { id: string }) {
  const a = useOwnerData(() => api.owner.keyActivations(id), [id]);
  return (
    <div>
      <span className="label o-lab">Кто активировал</span>
      {a.error ? <ErrorBox message={a.error} onRetry={a.reload} /> : null}
      {a.loading && !a.data ? (
        <Skeleton h={52} r={16} />
      ) : (
        <Group>
          {(a.data?.items ?? []).length === 0 ? <Row title="Пока никто" sub="Ключ ещё не активировали." /> : null}
          {(a.data?.items ?? []).map((x) => (
            <Row key={`${x.login}${x.activatedAt}`} title={`@${x.login}`} value={fmtDate(x.activatedAt)} />
          ))}
        </Group>
      )}
    </div>
  );
}
