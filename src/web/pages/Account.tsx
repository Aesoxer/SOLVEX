import { useState } from 'react';
import { deviceName } from '../../shared/device.ts';
import type { SessionInfo } from '../../shared/types.ts';
import { api, humanError } from '../lib/api.ts';
import { download, fmtDate } from '../lib/format.ts';
import { useAsync } from '../lib/hooks.ts';
import { navigate } from '../lib/router.tsx';
import { useStore } from '../lib/store.ts';
import { localOnlyCount } from '../store/local.ts';
import { redeemAccessKey, session, setUser, signIn, signOut, signUp } from '../store/session.ts';
import { toast } from '../store/toast.ts';
import { Button, Empty, Group, Label, Notice, Page, Row, Segmented, Sheet, Skeleton, TextField, ask, confirmIf } from '../ui/kit.tsx';

function AuthForm() {
  const config = useStore(session, (s) => s.config);
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accounts = config?.features.accounts !== false;
  const canRegister = config?.features.registration !== false;
  // keys exist when the server has an owner; on some servers an account can be made only with one (an invitation)
  const keyRequired = config?.features.registrationKey === true;
  const keyField = mode === 'up' && (keyRequired || config?.features.owner === true);

  const submit = async (): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      if (mode === 'in') await signIn(login.trim(), password);
      else await signUp(login.trim(), password, name.trim() || null, accessKey.trim() || undefined);
      toast(mode === 'in' ? 'Вы вошли' : 'Аккаунт создан');
      navigate('/settings', { replace: true });
    } catch (e) {
      setError(humanError(e));
    } finally {
      setBusy(false);
    }
  };

  if (!accounts) return <Empty icon="user" title="Аккаунты выключены" text="Администратор сервера отключил вход. Приложение работает без аккаунта: история и настройки хранятся на этом устройстве." />;
  return (
    <>
      <p className="muted">Аккаунт нужен только для синхронизации истории, избранного и настроек между устройствами. Без него всё работает так же.</p>
      {canRegister ? <Segmented label="Режим" value={mode} onChange={(v) => { setMode(v as 'in' | 'up'); setError(null); }} options={[{ value: 'in', label: 'Вход' }, { value: 'up', label: 'Регистрация' }]} /> : <Notice icon="lock">Регистрация новых аккаунтов сейчас закрыта на этом сервере. Войти можно в уже созданный аккаунт.</Notice>}
      <form className="form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="fields">
        <TextField label="Логин" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={64} value={login} onChange={(e) => setLogin(e.target.value)} hint={mode === 'up' ? '3–32 символа: латиница, цифры, _ . -' : undefined} />
        {mode === 'up' ? <TextField label="Имя (необязательно)" name="name" autoComplete="nickname" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /> : null}
        <TextField label="Пароль" name="password" type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} hint={mode === 'up' ? 'Не короче 8 символов' : undefined} />
        {keyField ? <TextField label={keyRequired ? 'Ключ доступа' : 'Ключ доступа (необязательно)'} name="access-key" autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} maxLength={60} value={accessKey} onChange={(e) => setAccessKey(e.target.value)} hint={keyRequired ? 'Регистрация по приглашению: ключ выдаёт владелец сервиса' : 'Если владелец дал вам ключ, введите его: лимит запросов к ИИ будет выше'} /> : null}
        </div>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <Button type="submit" size="lg" full loading={busy} disabled={!login.trim() || !password || (keyField && keyRequired && !accessKey.trim())}>{mode === 'in' ? 'Войти' : 'Создать аккаунт'}</Button>
        {mode === 'in' && config?.features.ownerBound ? <p className="hint">Владелец сервиса входит так же: логином владельца, а вместо пароля вводит ключ владельца.</p> : null}
      </form>
    </>
  );
}

function PasswordSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.changePassword(cur, next);
      toast(r.otherSessionsClosed ? `Пароль изменён, на других устройствах вышли: ${r.otherSessionsClosed}` : 'Пароль изменён');
      setCur('');
      setNext('');
      onClose();
    } catch (e) {
      setError(humanError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Смена пароля" footer={<Button size="lg" full loading={busy} disabled={!cur || next.length < 8} onClick={() => void go()}>Сменить пароль</Button>}>
      <form className="form" onSubmit={(e) => e.preventDefault()}>
        <div className="fields">
          <TextField label="Текущий" type="password" aria-label="Текущий пароль" autoComplete="current-password" maxLength={200} value={cur} onChange={(e) => setCur(e.target.value)} />
          <TextField label="Новый" type="password" aria-label="Новый пароль" autoComplete="new-password" maxLength={200} value={next} onChange={(e) => setNext(e.target.value)} hint="Не короче 8 символов" />
        </div>
        {error ? <Notice kind="error">{error}</Notice> : null}
      </form>
    </Sheet>
  );
}

/** An access key from the owner of the service: raises the daily limit of AI requests while it lives. */
function AccessKeySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const access = useStore(session, (s) => s.access);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async (): Promise<void> => {
    if (busy || !key.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const a = await redeemAccessKey(key.trim());
      toast(`Ключ принят: ${a.dailyLimit} запросов к ИИ в день`);
      setKey('');
      onClose();
    } catch (e) {
      setError(humanError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Ключ доступа">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <p className="muted">Ключ выдаёт владелец сервиса. Пока он действует, лимит запросов к ИИ в день выше обычного.</p>
        {access?.active ? <Notice kind="ok">Сейчас ключ действует {access.until ? `до ${fmtDate(access.until)}` : 'без срока'}. Лимит: {access.dailyLimit} запросов в день.</Notice> : null}
        <TextField label="Ключ" name="access-key" autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} maxLength={60} placeholder="SVX-XXXX-XXXX-XXXX-XXXX-XXXX" value={key} onChange={(e) => setKey(e.target.value)} />
        {error ? <Notice kind="error">{error}</Notice> : null}
        <Button type="submit" size="lg" full loading={busy} disabled={!key.trim()}>Активировать</Button>
      </form>
    </Sheet>
  );
}

function Profile() {
  const user = useStore(session, (s) => s.user);
  const config = useStore(session, (s) => s.config);
  const access = useStore(session, (s) => s.access);
  const ownerPanel = useStore(session, (s) => s.ownerPanel);
  const [keyOpen, setKeyOpen] = useState(false);
  const [name, setName] = useState(user?.displayName ?? '');
  const [pw, setPw] = useState(false);
  const [del, setDel] = useState(false);
  const [delPw, setDelPw] = useState('');
  const [delErr, setDelErr] = useState<string | null>(null);
  const sessions = useAsync(() => api.sessions(), []);
  if (!user) return null;

  const saveName = async (): Promise<void> => {
    try {
      setUser((await api.updateProfile(name.trim() || null)).user);
      toast('Имя сохранено');
    } catch (e) {
      toast(humanError(e), 'error');
    }
  };
  const closeOthers = async (): Promise<void> => {
    try {
      const r = await api.closeOtherSessions();
      toast(`Завершено сеансов: ${r.closed}`);
      sessions.reload();
    } catch (e) {
      toast(humanError(e), 'error');
    }
  };
  const closeOne = async (s: SessionInfo): Promise<void> => {
    try {
      await api.closeSession(s.id);
      sessions.reload();
    } catch (e) {
      toast(humanError(e), 'error');
    }
  };
  const leave = async (): Promise<void> => {
    // a solution that exists only on this device would go with the sign-out: that is asked, not done silently (this one is not turned off by «Спрашивать перед удалением»)
    const only = localOnlyCount();
    if (only > 0 && !(await ask({ title: 'Выйти из аккаунта?', text: `Решений, которых нет в аккаунте: ${only}. Они хранятся только на этом устройстве и при выходе будут удалены.`, confirm: 'Выйти и удалить' }))) return;
    const { closedOnServer } = await signOut();
    toast(closedOnServer ? 'Вы вышли' : 'Вы вышли. Связи с сервером нет: сеанс на нём закроется, как только она появится', closedOnServer ? 'ok' : 'info', !closedOnServer);
    navigate('/settings', { replace: true });
  };
  const deleteAccount = async (): Promise<void> => {
    try {
      await api.deleteAccount(delPw);
      toast('Аккаунт удалён');
      await signOut();
      navigate('/', { replace: true });
    } catch (e) {
      setDelErr(humanError(e));
    }
  };

  return (
    <>
      <Group>
        <Row title="Логин" value={`@${user.login}`} />
        <Row title="Создан" value={fmtDate(user.createdAt, false)} />
      </Group>
      {ownerPanel ? (
        <Group>
          <Row icon="shield" title="Панель владельца" sub={ownerPanel === 'no_key' ? 'Выключена: на сервере не задан OWNER_KEY. Нажмите, чтобы узнать, как включить' : 'Пользователи, ключи доступа, состояние сервера. Пароля у этого аккаунта нет: вход по ключу владельца'} to="/owner" />
        </Group>
      ) : null}
      <form className="numform" onSubmit={(e) => { e.preventDefault(); void saveName(); }}>
        <TextField label="Имя" maxLength={40} placeholder="Как к вам обращаться" value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" size="lg" variant="glass" disabled={(name.trim() || null) === (user.displayName ?? null)}>Сохранить</Button>
      </form>

      <section>
        <Label right={<button type="button" className="link-btn" onClick={() => void closeOthers()}>Завершить остальные</button>}>Устройства</Label>
        {sessions.error ? <Notice kind="error">{sessions.error}</Notice> : null}
        {!sessions.data && sessions.loading ? <Skeleton h={120} /> : null}
        {sessions.data ? (
          <Group>
            {/* this device first, the others by when they were last seen */}
            {[...sessions.data.sessions].sort((a, b) => Number(b.current) - Number(a.current)).map((s) => {
              const device = deviceName(s.userAgent);
              return (
                <Row key={s.id} icon={device.mobile ? 'phone' : 'laptop'} title={device.name} sub={s.current ? 'Это устройство' : `Был(а) в сети: ${fmtDate(s.lastSeenAt)}`} {...(s.current ? {} : { onClick: () => void closeOne(s), chevron: false, trailing: <span className="tag">выйти</span> })} />
              );
            })}
          </Group>
        ) : null}
      </section>

      <Group>
        {config?.features.owner ? (
          <Row
            icon="zap"
            title="Ключ доступа"
            sub={access?.active ? `Действует ${access.until ? `до ${fmtDate(access.until, false)}` : 'без срока'} · ${access.dailyLimit} запросов к ИИ в день` : 'Есть ключ от владельца? Введите его, лимит запросов станет выше'}
            onClick={() => setKeyOpen(true)}
            chevron
          />
        ) : null}
        {ownerPanel === null ? <Row icon="key" title="Сменить пароль" onClick={() => setPw(true)} chevron /> : null}
        <Row icon="download" title="Скачать мои данные" sub="Всё, что хранится на сервере, одним файлом" onClick={async () => { try { download('solvex-account.json', JSON.stringify(await api.exportAccount(), null, 2)); toast('Файл сохранён'); } catch (e) { toast(humanError(e), 'error'); } }} />
        <Row icon="logout" title="Выйти" sub="Данные аккаунта уйдут с этого устройства, на сервере они останутся" onClick={() => void leave()} />
        <Row icon="trash" title="Удалить аккаунт" sub="История и настройки на сервере будут стёрты" danger onClick={() => { setDelPw(''); setDelErr(null); setDel(true); }} />
      </Group>

      <PasswordSheet open={pw} onClose={() => setPw(false)} />
      <AccessKeySheet open={keyOpen} onClose={() => setKeyOpen(false)} />
      <Sheet open={del} onClose={() => setDel(false)} title="Удалить аккаунт?" footer={<Button variant="danger" size="lg" full disabled={!delPw} onClick={async () => { if (await confirmIf({ title: 'Точно удалить?', text: 'Это нельзя отменить.', confirm: 'Удалить навсегда' })) void deleteAccount(); }}>Удалить навсегда</Button>}>
        <p className="muted">{ownerPanel === null ? 'Введите пароль, чтобы подтвердить.' : 'У аккаунта владельца нет пароля: введите ключ владельца, чтобы подтвердить.'} Данные этого аккаунта на устройстве тоже будут удалены.</p>
        <TextField label={ownerPanel === null ? 'Пароль' : 'Ключ владельца'} name={ownerPanel === null ? 'password' : 'owner-key'} type="password" autoComplete={ownerPanel === null ? 'current-password' : 'off'} maxLength={200} value={delPw} onChange={(e) => setDelPw(e.target.value)} error={delErr} />
      </Sheet>
    </>
  );
}

export function AccountPage() {
  const { user, userLoaded } = useStore(session);
  return (
    <Page title={user ? 'Аккаунт' : 'Вход'} back="/settings">
      {!userLoaded ? <Skeleton h={160} /> : user ? <Profile /> : <AuthForm />}
    </Page>
  );
}
