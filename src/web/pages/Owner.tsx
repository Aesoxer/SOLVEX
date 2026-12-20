/**
 * The owner's panel: /owner. The server decides everything: this page only shows what the owner's session lets it read, and the key is
 * typed here but kept nowhere (not in storage, not in a store: it goes to the server once and the field is emptied).
 */
import { useEffect, useState } from 'react';
import { humanError } from '../lib/api.ts';
import { navigate, useLoc } from '../lib/router.tsx';
import { useStore } from '../lib/store.ts';
import { loadOwner, owner, ownerSignIn, ownerSignOut } from '../store/owner.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Empty, ErrorBox, Label, Notice, Page, Segmented, Skeleton, TextField } from '../ui/kit.tsx';
import { Journal } from './owner/Journal.tsx';
import { Keys } from './owner/Keys.tsx';
import { Overview } from './owner/Overview.tsx';
import { Users } from './owner/Users.tsx';

const TABS = [
  { value: 'overview', label: 'Обзор' },
  { value: 'users', label: 'Пользователи' },
  { value: 'keys', label: 'Ключи' },
  { value: 'journal', label: 'Журнал' },
];

export function OwnerPage() {
  const o = useStore(owner);
  const loc = useLoc();
  const asked = loc.query.get('tab');
  const tab = TABS.some((t) => t.value === asked) ? (asked as string) : 'overview';

  useEffect(() => {
    void loadOwner();
  }, []);

  const leave = async (): Promise<void> => {
    await ownerSignOut();
  };

  return (
    <Page
      title="Владелец"
      kicker="Администрирование"
      back="/settings"
      className="owner-page"
      right={o.view === 'in' ? <Button variant="glass" size="sm" icon="logout" onClick={() => void leave()}>Выйти</Button> : undefined}
    >
      {o.view === 'loading' ? (
        o.error ? (
          <ErrorBox message={o.error} onRetry={() => { owner.set((s) => ({ ...s, error: null })); void loadOwner(); }} />
        ) : (
          <div className="stack">
            <Skeleton h={120} r={22} />
            <Skeleton h={220} r={22} />
          </div>
        )
      ) : null}

      {o.view === 'off' ? (
        <>
          <Empty
            icon="shield"
            title="Панель владельца выключена"
            text="На этом сервере не задан ключ владельца, поэтому входа нет."
            action={<Button variant="glass" onClick={() => navigate('/settings')}>В настройки</Button>}
          />
          <section className="o-howto">
            <Label>Как включить</Label>
            <ol className="steps">
              <li>Откройте Render → сервис SOLVEX → Environment. Если сервис создан кнопкой «Deploy to Render», переменная <code>OWNER_KEY</code> там уже есть: Render придумал длинный случайный ключ сам.</li>
              <li>Если её нет, нажмите Add Environment Variable: имя <code>OWNER_KEY</code>, значение — длинная фраза от 16 символов. Сохраните: сервис перезапустится сам.</li>
              <li>Скопируйте значение <code>OWNER_KEY</code> (кнопка с глазом показывает его, рядом — копирование).</li>
              <li>Вернитесь сюда: введите ключ (а если сервер привязан к аккаунту владельца, войдите на вкладке «Аккаунт» логином владельца, а вместо пароля вставьте ключ).</li>
            </ol>
          </section>
        </>
      ) : null}

      {o.view === 'account' ? (
        <Empty
          icon="user"
          title={o.account === 'none' ? 'Войдите в аккаунт владельца' : 'Это не аккаунт владельца'}
          text={o.account === 'none'
            ? 'Панель открывается только из аккаунта владельца сервиса. Войдите в него на вкладке «Аккаунт»: логин владельца, а вместо пароля — ключ владельца. Панель откроется сразу.'
            : 'Сейчас открыт другой аккаунт. Панель открывается только из аккаунта владельца: выйдите и войдите в него (логин владельца, а вместо пароля — ключ владельца).'}
          action={<Button variant="glass" onClick={() => navigate('/account')}>{o.account === 'none' ? 'Войти' : 'К аккаунту'}</Button>}
        />
      ) : null}

      {o.view === 'out' ? <KeyScreen /> : null}

      {o.view === 'in' ? (
        <>
          <Segmented className="seg-tight" label="Раздел панели" options={TABS} value={tab} onChange={(v) => navigate(`/owner?tab=${v}`, { replace: true })} />
          <div className="o-body" key={tab}>
            {tab === 'overview' ? <Overview /> : null}
            {tab === 'users' ? <Users /> : null}
            {tab === 'keys' ? <Keys /> : null}
            {tab === 'journal' ? <Journal /> : null}
          </div>
        </>
      ) : null}
    </Page>
  );
}

function KeyScreen() {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    if (busy || !key.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await ownerSignIn(key.trim());
      setKey('');
    } catch (e) {
      setError(humanError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="o-login-card glass" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <span className="o-login-icon"><Icon name="shield" size={26} /></span>
      <h2>Вход для владельца</h2>
      <p className="muted">Введите ключ владельца: это значение переменной <code>OWNER_KEY</code> на сервере (на Render — Environment). Здесь он нигде не сохраняется.</p>
      <TextField
        label="Ключ"
        type="password"
        name="owner-key"
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        value={key}
        onChange={(e) => setKey(e.target.value)}
        autoFocus
      />
      {error ? <Notice kind="error">{error}</Notice> : null}
      <Button type="submit" size="lg" full loading={busy} disabled={!key.trim()}>Войти</Button>
      <p className="hint">После нескольких неверных попыток подряд вход закрывается на 15 минут.</p>
    </form>
  );
}
