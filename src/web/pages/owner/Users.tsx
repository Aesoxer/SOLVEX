/** People: the list with search and a status filter, one record in a sheet, blocking, unblocking and deleting (the login has to be typed). */
import { useEffect, useState } from 'react';
import type { OwnerUserItem } from '../../../shared/owner.ts';
import { api } from '../../lib/api.ts';
import { fmtDate } from '../../lib/format.ts';
import { useDebounced } from '../../lib/hooks.ts';
import { plural } from '../../lib/format.ts';
import { ownerFailure } from '../../store/owner.ts';
import { toast } from '../../store/toast.ts';
import { DataTable } from '../../ui/DataTable.tsx';
import type { Column } from '../../ui/DataTable.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { Button, Empty, ErrorBox, Group, Notice, Row, Segmented, Sheet, TextField, ask } from '../../ui/kit.tsx';
import { useOwnerPaged } from './hooks.ts';
import { UserTag } from './parts.tsx';

type Filter = 'all' | 'active' | 'blocked';
const FILTERS = [
  { value: 'all', label: 'Все' },
  { value: 'active', label: 'Активные' },
  { value: 'blocked', label: 'Заблокированные' },
];

const COLUMNS: Array<Column<OwnerUserItem>> = [
  {
    id: 'login',
    header: 'Пользователь',
    primary: true,
    width: 'minmax(0, 1.7fr)',
    cell: (u) => (
      <>
        <span className="o-login">@{u.login}{u.isOwner ? <span className="tag accent o-owner-tag">владелец</span> : null}</span>
        {u.displayName ? <span className="o-sub">{u.displayName}</span> : null}
      </>
    ),
  },
  { id: 'status', header: 'Статус', badge: true, width: '8.5rem', cell: (u) => <UserTag status={u.status} /> },
  { id: 'created', header: 'Регистрация', width: '1fr', cell: (u) => fmtDate(u.createdAt, false) },
  { id: 'seen', header: 'Был в сети', width: '1.2fr', cell: (u) => (u.lastSeenAt ? fmtDate(u.lastSeenAt) : 'не заходил') },
  { id: 'history', header: 'Задач', width: '4.5rem', align: 'end', cell: (u) => u.historyCount },
  { id: 'sessions', header: 'Сеансы', width: '4.5rem', align: 'end', wideOnly: true, cell: (u) => u.sessions },
  { id: 'access', header: 'Ключ', width: '4.5rem', wideOnly: true, cell: (u) => (u.hasAccess ? <span className="tag accent">есть</span> : <span className="muted">—</span>) },
];

export function Users() {
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 300);
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<OwnerUserItem | null>(null);
  const list = useOwnerPaged<OwnerUserItem>((o, signal) => api.owner.users({ ...(dq ? { q: dq } : {}), ...(filter === 'all' ? {} : { status: filter }), ...o }, signal), [dq, filter]);

  return (
    <div className="o-tab">
      <div className="searchbox">
        <Icon name="search" size={18} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск по логину или имени" aria-label="Поиск пользователей" autoComplete="off" autoCapitalize="none" spellCheck={false} />
        {q ? <button type="button" aria-label="Очистить" onClick={() => setQ('')}><Icon name="close" size={16} /></button> : null}
      </div>
      <Segmented label="Фильтр по статусу" options={FILTERS} value={filter} onChange={(v) => setFilter(v as Filter)} />

      {list.error ? <ErrorBox message={list.error} onRetry={list.reload} /> : null}
      <p className="hint o-count" aria-live="polite">
        {list.loading && list.items.length === 0 ? 'Загрузка…' : `${list.total} ${plural(list.total, 'аккаунт', 'аккаунта', 'аккаунтов')}${dq || filter !== 'all' ? ' по запросу' : ''}`}
      </p>
      <DataTable
        label="Пользователи"
        columns={COLUMNS}
        rows={list.items}
        rowKey={(u) => u.id}
        onOpen={setOpen}
        loading={list.loading}
        empty={<Empty icon="users" title={dq || filter !== 'all' ? 'Никого не нашлось' : 'Пока никого нет'} text={dq || filter !== 'all' ? 'Измените поиск или фильтр.' : 'Аккаунты появятся, когда люди зарегистрируются.'} />}
      />
      {list.more ? (
        <Button variant="glass" size="lg" full loading={list.loadingMore} onClick={list.loadMore}>Показать ещё</Button>
      ) : null}

      <UserSheet user={open} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); list.reload(); }} />
    </div>
  );
}

function UserSheet({ user, onClose, onChanged }: { user: OwnerUserItem | null; onClose: () => void; onChanged: () => void }) {
  // the record stays on the screen while the sheet slides away
  const [kept, setKept] = useState<OwnerUserItem | null>(user);
  useEffect(() => {
    if (user) setKept(user);
  }, [user]);
  const u = user ?? kept;
  const [busy, setBusy] = useState<'block' | 'unblock' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (user) setError(null);
  }, [user]);

  if (!u) return null;

  const block = async (): Promise<void> => {
    const ok = await ask({
      title: `Заблокировать @${u.login}?`,
      text: 'Он сразу выйдет из аккаунта на всех устройствах и не сможет войти, пока вы его не разблокируете. Его данные сохранятся.',
      confirm: 'Заблокировать',
    });
    if (!ok) return;
    setBusy('block');
    setError(null);
    try {
      await api.owner.blockUser(u.id);
      toast(`@${u.login} заблокирован`, 'ok', true);
      onChanged();
    } catch (e) {
      setError(ownerFailure(e));
    } finally {
      setBusy(null);
    }
  };

  const unblock = async (): Promise<void> => {
    setBusy('unblock');
    setError(null);
    try {
      await api.owner.unblockUser(u.id);
      toast(`@${u.login} разблокирован`, 'ok', true);
      onChanged();
    } catch (e) {
      setError(ownerFailure(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Sheet open={!!user} onClose={onClose} title={`@${u.login}`}>
        <div className="stack">
          <Group>
            <Row title="Статус" value={<UserTag status={u.status} />} />
            {u.displayName ? <Row title="Имя" value={u.displayName} /> : null}
            <Row title="Регистрация" value={fmtDate(u.createdAt)} />
            <Row title="Был в сети" value={u.lastSeenAt ? fmtDate(u.lastSeenAt) : 'не заходил'} />
            {u.blockedAt ? <Row title="Заблокирован" value={fmtDate(u.blockedAt)} /> : null}
            <Row title="Решений в истории" value={String(u.historyCount)} />
            <Row title="Открытых сеансов" value={String(u.sessions)} />
            <Row title="Ключ доступа" value={u.hasAccess ? 'есть' : 'нет'} />
          </Group>
          {error ? <Notice kind="error">{error}</Notice> : null}
          {u.isOwner ? (
            <Notice kind="info">Это аккаунт владельца: панель открывается только из него, поэтому заблокировать или удалить его здесь нельзя.</Notice>
          ) : (
            <>
              {u.status === 'active' ? (
                <Button variant="glass" size="lg" full icon="lock" loading={busy === 'block'} onClick={() => void block()}>Заблокировать</Button>
              ) : (
                <Button size="lg" full icon="ok" loading={busy === 'unblock'} onClick={() => void unblock()}>Разблокировать</Button>
              )}
              <Button variant="danger" size="lg" full icon="trash" onClick={() => setDeleting(true)}>Удалить аккаунт…</Button>
            </>
          )}
        </div>
      </Sheet>
      <DeleteUser user={deleting ? u : null} onClose={() => setDeleting(false)} onDone={() => { setDeleting(false); onChanged(); }} />
    </>
  );
}

/** An account is deleted for good, with its history and keys: the person has to type the login, and the server checks it again. */
function DeleteUser({ user, onClose, onDone }: { user: OwnerUserItem | null; onClose: () => void; onDone: () => void }) {
  const [kept, setKept] = useState<OwnerUserItem | null>(user);
  useEffect(() => {
    if (user) setKept(user);
  }, [user]);
  const u = user ?? kept;
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (user) {
      setTyped('');
      setError(null);
    }
  }, [user]);
  if (!u) return null;
  const match = typed.trim().toLowerCase() === u.login;

  const submit = async (): Promise<void> => {
    if (!match || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.owner.deleteUser(u.id, typed.trim());
      toast(`Аккаунт @${u.login} удалён`, 'ok', true);
      onDone();
    } catch (e) {
      setError(ownerFailure(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={!!user} onClose={onClose} title="Удалить аккаунт?">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Notice kind="warn">Аккаунт @{u.login}, его история, избранное, настройки и активации ключей будут удалены навсегда. Отменить это нельзя.</Notice>
        <TextField label="Логин" placeholder={u.login} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} hint={`Введите «${u.login}», чтобы подтвердить.`} />
        {error ? <Notice kind="error">{error}</Notice> : null}
        <Button type="submit" variant="danger" size="lg" full icon="trash" loading={busy} disabled={!match}>Удалить навсегда</Button>
        <Button variant="glass" size="lg" full onClick={onClose}>Отмена</Button>
      </form>
    </Sheet>
  );
}
