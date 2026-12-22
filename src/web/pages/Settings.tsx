import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { PLATFORM } from '../lib/platform.ts';
import { download, fmtBytes } from '../lib/format.ts';
import { useAsync } from '../lib/hooks.ts';
import { checkForUpdate, clearAppCaches, applyUpdate, pwa } from '../lib/pwa.ts';
import { navigate } from '../lib/router.tsx';
import { useStore } from '../lib/store.ts';
import { clearHistory, localHistory, localUsage, wipeLocalData } from '../store/local.ts';
import { CATEGORIES, SETTINGS, optionsOf, sliderMax } from '../store/registry.ts';
import type { CategoryId, SettingDef, SettingValue, SettingsCtx } from '../store/registry.ts';
import { session } from '../store/session.ts';
import {
  BUILTIN_PROFILES, allProfiles, applyProfile, deleteCustomTheme, deleteProfile, exportSettingsJson, importSettingsJson, isChangedSince, resetAll, resetCategory, resetSetting,
  restore, saveCustomTheme, saveProfile, setSetting, snapshot, supportedHere, useCtx, useSetting, useSettings,
} from '../store/settings.ts';
import type { Snapshot } from '../store/settings.ts';
import { THEMES } from '../store/themes.ts';
import type { CustomTheme } from '../store/themes.ts';
import { toast } from '../store/toast.ts';
import { DotText } from '../ui/dots.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Button, Chips, Empty, Group, Label, Notice, OrderList, Page, Row, SelectBox, Segmented, Sheet, Slider, Switch, TextField, confirmIf, cx } from '../ui/kit.tsx';

/** What the settings looked like when the app started: "back to how it was". */
const startSnap: Snapshot = snapshot();

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// ── theme picker and editor ────────────────────────────────────────────────────
function ThemeEditor({ open, onClose, editing }: { open: boolean; onClose: () => void; editing: CustomTheme | null }) {
  const [name, setName] = useState('Моя тема');
  const [colors, setColors] = useState<Record<string, string>>({ scheme: 'dark', bg: '#000000', surface: '#0c0c0e', text: '#f5f5f7', accent: '#f5f5f7' });
  useEffect(() => {
    if (!open) return;
    setName(editing?.name ?? 'Моя тема');
    setColors(editing ? { scheme: 'dark', bg: '#000000', surface: '#0c0c0e', text: '#f5f5f7', accent: '#f5f5f7', ...editing.colors } : { scheme: 'dark', bg: '#000000', surface: '#0c0c0e', text: '#f5f5f7', accent: '#f5f5f7' });
  }, [open, editing]);
  const set = (k: string, v: string): void => setColors((c) => ({ ...c, [k]: v }));
  const field = (k: string, label: string) => (
    <label className="color-field">
      <input type="color" value={colors[k] ?? '#000000'} onChange={(e) => set(k, e.target.value)} aria-label={label} />
      <span>{label}</span>
      <code>{colors[k]}</code>
    </label>
  );
  return (
    <Sheet open={open} onClose={onClose} title={editing ? 'Изменить тему' : 'Новая тема'} footer={<Button size="lg" full onClick={() => { saveCustomTheme({ id: editing?.id ?? `c${Date.now().toString(36)}`, name: name.trim().slice(0, 40) || 'Моя тема', colors }); toast('Тема сохранена и включена'); onClose(); }}>Сохранить и включить</Button>}>
      <div className="form">
        <TextField label="Название" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        <div className="field"><label>Основа</label><Segmented label="Основа" value={colors.scheme ?? 'dark'} onChange={(v) => set('scheme', v)} options={[{ value: 'dark', label: 'Тёмная' }, { value: 'light', label: 'Светлая' }]} /></div>
        <div className="color-grid">{field('bg', 'Фон')}{field('surface', 'Карточки')}{field('text', 'Текст')}{field('accent', 'Акцент')}</div>
        <div className="theme-sample" style={{ background: colors.bg, color: colors.text }}>
          <div style={{ background: colors.surface }}><b>Пример карточки</b><span style={{ color: colors.accent }}>Акцентный текст</span></div>
        </div>
      </div>
    </Sheet>
  );
}

function ThemeGrid() {
  const value = useSetting<string>('appearance.theme');
  const { themes } = useSettings();
  const [edit, setEdit] = useState<{ open: boolean; theme: CustomTheme | null }>({ open: false, theme: null });
  const all = [...THEMES.map((t) => ({ id: t.id, name: t.name, swatch: t.swatch, custom: false })), ...themes.map((t) => ({ id: t.id, name: t.name, swatch: [t.colors.bg ?? '#000', t.colors.surface ?? '#111', t.colors.accent ?? '#fff'] as [string, string, string], custom: true }))];
  return (
    <>
      <div className="themes">
        {all.map((t) => (
          <div key={t.id} className={cx('theme-card', value === t.id && 'on')}>
            <button type="button" aria-pressed={value === t.id} aria-label={`Тема ${t.name}`} onClick={() => setSetting('appearance.theme', t.id)}>
              <span className="theme-sw" style={{ background: t.swatch[0] }}><i style={{ background: t.swatch[1] }} /><i style={{ background: t.swatch[2] }} /></span>
              <span className="theme-name">{t.name}</span>
            </button>
            {t.custom ? (
              <span className="theme-tools">
                <button type="button" aria-label="Изменить тему" onClick={() => setEdit({ open: true, theme: themes.find((x) => x.id === t.id) ?? null })}><Icon name="pen" size={14} /></button>
                <button type="button" aria-label="Удалить тему" onClick={async () => { if (await confirmIf({ title: `Удалить тему «${t.name}»?` })) deleteCustomTheme(t.id); }}><Icon name="trash" size={14} /></button>
              </span>
            ) : null}
          </div>
        ))}
        <button type="button" className="theme-card add" onClick={() => setEdit({ open: true, theme: null })}><Icon name="plus" size={22} /><span className="theme-name">Своя тема</span></button>
      </div>
      <ThemeEditor open={edit.open} editing={edit.theme} onClose={() => setEdit({ open: false, theme: null })} />
    </>
  );
}

function Swatches({ def, value, disabled }: { def: SettingDef & { control: { type: 'swatches'; options: Array<{ id: string; name: string; color: string | null }> } }; value: string; disabled: boolean }) {
  return (
    <div className="swatches" role="group" aria-label={def.label}>
      {def.control.options.map((o) => (
        <button key={o.id} type="button" disabled={disabled} className={cx('swatch', value === o.id && 'on', !o.color && 'none', o.id === 'custom' && 'rainbow')} style={o.color ? { background: o.color } : undefined} aria-pressed={value === o.id} aria-label={o.name} title={o.name} onClick={() => setSetting(def.id, o.id)}>
          {value === o.id ? <Icon name="check" size={15} strokeWidth={3} /> : null}
        </button>
      ))}
    </div>
  );
}

// ── one control ────────────────────────────────────────────────────────────────
function ControlView({ def, ctx, disabled }: { def: SettingDef; ctx: SettingsCtx; disabled: boolean }) {
  const value = useSetting(def.id);
  const set = (v: SettingValue): void => setSetting(def.id, v);
  const c = def.control;
  switch (c.type) {
    case 'switch': return <Switch label={def.label} checked={value === true} disabled={disabled} onChange={set} />;
    case 'slider': return <Slider label={def.label} value={Number(value)} min={c.min} max={sliderMax(c, ctx)} step={c.step} {...(c.unit ? { unit: c.unit } : {})} disabled={disabled} onChange={set} />;
    case 'segmented': return <Segmented label={def.label} options={optionsOf(def, ctx)} value={String(value)} disabled={disabled} onChange={set} />;
    case 'select': return <SelectBox label={def.label} options={optionsOf(def, ctx)} value={String(value)} disabled={disabled} onChange={set} />;
    case 'swatches': return <Swatches def={def as never} value={String(value)} disabled={disabled} />;
    case 'chips': return <Chips options={optionsOf(def, ctx)} value={(value as string[]) ?? []} {...(c.min ? { min: c.min } : {})} disabled={disabled} onToggle={set} />;
    case 'order': return <OrderList options={c.options} value={(value as string[]) ?? []} {...(c.min ? { min: c.min } : {})} onChange={set} />;
    case 'text': return c.multiline
      ? <textarea className="plain" rows={3} maxLength={c.max} placeholder={c.placeholder} value={String(value ?? '')} aria-label={def.label} disabled={disabled} onChange={(e) => set(e.target.value)} />
      : <input className="plain" maxLength={c.max} placeholder={c.placeholder} value={String(value ?? '')} aria-label={def.label} disabled={disabled} onChange={(e) => set(e.target.value)} />;
    case 'color': return (
      <label className="color-field solo">
        <input type="color" value={String(value)} disabled={disabled} aria-label={def.label} onChange={(e) => set(e.target.value)} />
        <code>{String(value)}</code>
      </label>
    );
    case 'time': return <input type="time" className="time" value={String(value)} disabled={disabled} aria-label={def.label} onChange={(e) => e.target.value && set(e.target.value)} />;
    case 'theme': return <ThemeGrid />;
  }
}

function SettingRow({ def, ctx }: { def: SettingDef; ctx: SettingsCtx }) {
  const value = useSetting(def.id);
  const unsupported = !supportedHere(def);
  const inline = def.control.type === 'switch' || def.control.type === 'time';
  const changed = !same(value, def.default);
  return (
    <div className={cx('set', inline && 'inline', unsupported && 'unsupported')}>
      <div className="set-head">
        <div className="set-text">
          <span className="set-label">{def.label}</span>
          <span className="set-desc">{unsupported ? (def.unsupported ?? 'Не поддерживается на этом устройстве.') : def.description}</span>
        </div>
        {inline ? <ControlView def={def} ctx={ctx} disabled={unsupported} /> : null}
        {changed && !unsupported ? <button type="button" className="reset-btn" aria-label={`Сбросить: ${def.label}`} title="Вернуть по умолчанию" onClick={() => resetSetting(def.id)}><Icon name="reset" size={14} /></button> : null}
      </div>
      {inline ? null : <div className="set-ctl"><ControlView def={def} ctx={ctx} disabled={unsupported} /></div>}
    </div>
  );
}

// ── live preview ───────────────────────────────────────────────────────────────
function Preview() {
  return (
    <div className="preview" aria-hidden="true">
      <div className="preview-art"><i /><i /><i /></div>
      <div className="preview-screen">
        <DotText text="SOLVEX" animate={false} className="preview-dots" />
        <div className="ask compact"><span className="ask-main"><span className="ask-fake">Задание или учебник</span></span><span className="ask-go"><Icon name="arrow-up" size={16} strokeWidth={2.4} /></span></div>
        <div className="preview-row"><span className="drop mini"><span className="drop-name">Алгебра</span></span><span className="drop mini"><span className="drop-name">Физика</span></span><span className="btn btn-primary btn-sm"><span>Решить</span></span></div>
        <div className="preview-nav glass"><span className="on">Главная</span><span>Каталог</span><span>История</span></div>
      </div>
    </div>
  );
}

// ── categories ─────────────────────────────────────────────────────────────────
function CategoryBody({ cat }: { cat: CategoryId }) {
  const ctx = useCtx();
  const defs = SETTINGS.filter((d) => d.category === cat);
  const shown = defs.filter((d) => !d.visible || d.visible(ctx));
  const hidden = defs.filter((d) => d.visible && !d.visible(ctx) && d.hiddenWhy);
  const groups = [...new Set(shown.map((d) => d.group ?? ''))];
  return (
    <>
      {cat === 'appearance' ? <Preview /> : null}
      {groups.map((g) => (
        <section key={g}>
          {g ? <Label>{g}</Label> : null}
          <div className="group sets">{shown.filter((d) => (d.group ?? '') === g).map((d) => <SettingRow key={d.id} def={d} ctx={ctx} />)}</div>
        </section>
      ))}
      {hidden.length > 0 ? (
        <details className="hidden-sets">
          <summary>Недоступно для выбранной модели ({hidden.length})</summary>
          <ul>{hidden.map((d) => <li key={d.id}><b>{d.label}</b><span>{d.hiddenWhy}</span></li>)}</ul>
        </details>
      ) : null}
    </>
  );
}

function ProfilesPanel() {
  const state = useSettings();
  const [undo, setUndo] = useState<Snapshot | null>(null);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const apply = (id: string, title: string): void => {
    const before = snapshot();
    if (applyProfile(id)) {
      setUndo(before);
      toast(`Профиль «${title}» применён`);
    }
  };
  const card = (p: { id: string; name: string; blurb?: string; builtIn?: boolean }) => (
    <div key={p.id} className={cx('profile card', state.activeProfile === p.id && 'on')}>
      <div className="profile-text"><b>{p.name}</b><span>{p.blurb ?? 'Сохранённые вами настройки'}</span></div>
      {state.activeProfile === p.id ? <span className="tag ok">включён</span> : <Button size="sm" variant="glass" onClick={() => apply(p.id, p.name)}>Применить</Button>}
      {!p.builtIn ? <button type="button" className="icon-btn small" aria-label={`Удалить профиль ${p.name}`} onClick={async () => { if (await confirmIf({ title: `Удалить профиль «${p.name}»?` })) deleteProfile(p.id); }}><Icon name="trash" size={15} /></button> : null}
    </div>
  );
  return (
    <>
      <p className="muted">Профиль меняет внешний вид, главный экран и поведение ИИ. Класс, провайдер ИИ, приватность и уведомления он не трогает.</p>
      {undo ? <Notice kind="ok">Профиль применён. <button type="button" className="link-btn" onClick={() => { restore(undo); setUndo(null); toast('Вернули прежние настройки'); }}>Отменить</button></Notice> : null}
      <section><Label>Готовые</Label><div className="stack">{BUILTIN_PROFILES.map(card)}</div></section>
      <section>
        <Label>Мои профили</Label>
        {state.profiles.length === 0 ? <p className="hint">Настройте приложение под себя и сохраните набор как профиль.</p> : <div className="stack">{state.profiles.map(card)}</div>}
        <Button variant="glass" full icon="plus" onClick={() => { setName(''); setSaving(true); }}>Сохранить текущие настройки</Button>
      </section>
      <Sheet open={saving} onClose={() => setSaving(false)} title="Новый профиль" footer={<Button size="lg" full onClick={() => { saveProfile(name); setSaving(false); toast('Профиль сохранён'); }}>Сохранить</Button>}>
        <TextField label="Название" placeholder="Например, «Для школы»" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
      </Sheet>
    </>
  );
}

function DataPanel() {
  const user = useStore(session, (s) => s.user);
  const history = useStore(localHistory);
  const [tick, setTick] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  const usage = localUsage();
  const total = usage.reduce((a, b) => a + b.bytes, 0);
  const est = useAsync(async () => {
    const e = (await navigator.storage?.estimate?.()) ?? null;
    const caches = 'caches' in window ? (await window.caches.keys()).length : 0;
    return { quota: e?.quota ?? null, used: e?.usage ?? null, caches };
  }, [tick]);
  const acct = useAsync(() => (user ? api.storage() : Promise.resolve(null)), [user?.id, tick]);

  const onImport = async (f: File | undefined): Promise<void> => {
    if (!f) return;
    if (f.size > 512 * 1024) return toast('Файл слишком большой для настроек', 'error');
    const r = importSettingsJson(await f.text());
    toast(r.ok ? `Настройки загружены (${r.applied})` : r.error, r.ok ? 'ok' : 'error');
  };

  return (
    <>
      <section>
        <Label right={fmtBytes(total)}>На этом устройстве</Label>
        <Group>
          {usage.map((u) => <Row key={u.id} title={u.label} value={fmtBytes(u.bytes)} />)}
          <Row title="Решений в истории" value={String(history.length)} />
          {est.data?.used != null ? <Row title="Занято сайтом (с кэшем)" value={`${fmtBytes(est.data.used)}${est.data.quota ? ` из ${fmtBytes(est.data.quota)}` : ''}`} /> : null}
        </Group>
      </section>
      {user ? (
        <section>
          <Label>В аккаунте</Label>
          <Group>
            <Row title="История" value={acct.data ? `${acct.data.history.count} · ${fmtBytes(acct.data.history.bytes)}` : '…'} />
            <Row title="Избранное" value={acct.data ? String(acct.data.favorites) : '…'} />
            <Row icon="download" title="Скачать данные аккаунта" sub="Всё, что хранится о вас на сервере, одним файлом" onClick={async () => { try { download('solvex-account.json', JSON.stringify(await api.exportAccount(), null, 2)); toast('Файл сохранён'); } catch { toast('Не удалось получить данные', 'error'); } }} />
          </Group>
        </section>
      ) : null}
      <section>
        <Label>Настройки</Label>
        <Group>
          <Row icon="download" title="Экспорт настроек" sub="Файл с вашими настройками, темами и профилями" onClick={() => { download('solvex-settings.json', exportSettingsJson()); toast('Файл сохранён'); }} />
          <Row icon="upload" title="Импорт настроек" sub="Загрузить файл, сохранённый ранее" onClick={() => file.current?.click()} />
        </Group>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { void onImport(e.target.files?.[0]); e.target.value = ''; }} />
      </section>
      <section>
        <Label>Очистка</Label>
        <Group>
          <Row icon="history" title="Очистить историю" sub="Избранные решения останутся" danger onClick={async () => { if (await confirmIf({ title: 'Очистить историю?', text: 'Избранное сохранится.', confirm: 'Очистить' })) { toast(`Удалено: ${await clearHistory(true)}`); setTick((t) => t + 1); } }} />
          <Row icon="refresh" title="Очистить кэш приложения" sub="Страницы и каталог загрузятся заново" danger onClick={async () => { const n = await clearAppCaches(); toast(n ? 'Кэш очищен' : 'Кэш уже пуст'); setTick((t) => t + 1); }} />
          <Row icon="reset" title="Сбросить все настройки" sub="Данные и история останутся" danger onClick={async () => { if (await confirmIf({ title: 'Сбросить все настройки?', confirm: 'Сбросить' })) { resetAll(); toast('Настройки сброшены'); } }} />
          <Row icon="trash" title="Удалить все данные на устройстве" sub="История, избранное, настройки, кэш: и гостя, и аккаунтов. Сам аккаунт на сервере не затрагивается, его данные вернутся при входе" danger onClick={async () => { if (await confirmIf({ title: 'Удалить все данные на устройстве?', text: 'Решения, которых нет в аккаунте, пропадут насовсем.', confirm: 'Удалить всё' })) { wipeLocalData(); await clearAppCaches(); location.assign('/'); } }} />
        </Group>
      </section>
    </>
  );
}

function AdvancedPanel() {
  const diag = useSetting<boolean>('adv.diagnostics');
  const p = useStore(pwa);
  const [checking, setChecking] = useState(false);
  const health = useAsync(async () => {
    const r = await fetch('/api/health', { cache: 'no-store' });
    return (await r.json()) as { ok: boolean; version: string; commit?: string | null; time: string };
  }, [diag]);
  const check = async (): Promise<void> => {
    setChecking(true);
    const r = await checkForUpdate();
    setChecking(false);
    toast(r === 'ready' ? 'Есть новая версия' : r === 'current' ? 'Установлена последняя версия' : r === 'offline' ? 'Нет сети: проверить не получилось' : 'Не удалось проверить', r === 'ready' || r === 'current' ? 'ok' : 'info');
  };
  const install = PLATFORM.standalone
    ? 'Приложение запущено с экрана «Домой».'
    : PLATFORM.platform === 'ios'
      ? 'В Safari нажмите «Поделиться» → «На экран “Домой”». Тогда приложение откроется без адресной строки.'
      : 'В меню браузера выберите «Установить приложение» или «Добавить на главный экран».';
  return (
    <>
      <section>
        <Label>Версия и обновления</Label>
        <Group>
          <Row title="Версия" value={p.version ?? '—'} />
          <Row title="Сборка" value={p.build ?? '—'} />
          <Row icon="refresh" title={p.updateReady ? 'Обновить сейчас' : 'Проверить обновление'} sub={p.updateReady ? 'Новая версия уже скачана' : undefined} onClick={() => (p.updateReady ? applyUpdate() : void check())} trailing={checking ? <span className="muted">…</span> : undefined} />
        </Group>
      </section>
      <section>
        <Label>Установка на телефон</Label>
        <Notice kind="info" icon="phone">{install}</Notice>
      </section>
      {diag ? (
        <section>
          <Label>Диагностика</Label>
          <Group>
            <Row title="Устройство" value={PLATFORM.label} />
            <Row title="Режим" value={PLATFORM.standalone ? 'установлено на экран' : 'в браузере'} />
            <Row title="Работа офлайн" value={!p.supported ? 'не поддерживается' : p.controlled ? 'включена' : 'после перезапуска'} />
            <Row title="Сеть" value={navigator.onLine ? 'есть' : 'нет'} />
            <Row title="Сервер" value={health.data ? `v${health.data.version}${health.data.commit ? ` · ${health.data.commit}` : ''}` : health.error ? 'не отвечает' : '…'} />
            <Row title="Экран" value={`${innerWidth}×${innerHeight} @${devicePixelRatio}×`} />
          </Group>
        </section>
      ) : null}
      <section>
        <Group><Row icon="reset" title="Сбросить все настройки" danger onClick={async () => { if (await confirmIf({ title: 'Сбросить все настройки?', confirm: 'Сбросить' })) { resetAll(); toast('Настройки сброшены'); } }} /></Group>
      </section>
    </>
  );
}

function PrivacyExtra() {
  const user = useStore(session, (s) => s.user);
  return (
    <section>
      <Label>Аккаунт</Label>
      <Group><Row icon="user" title={user ? (user.displayName ?? user.login) : 'Войти или создать аккаунт'} sub={user ? 'Сеансы, пароль, удаление аккаунта' : 'Нужен только для синхронизации истории и настроек'} to="/account" /></Group>
      <p className="hint">Ключи доступа к ИИ хранятся только на сервере. В приложении их нет и быть не может. Пароли хранятся в виде хэша.</p>
    </section>
  );
}

function SearchResults({ q }: { q: string }) {
  const ctx = useCtx();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = SETTINGS.filter((d) => (!d.visible || d.visible(ctx)) && words.every((w) => `${d.label} ${d.description} ${d.keywords ?? ''} ${CATEGORIES.find((c) => c.id === d.category)?.title ?? ''}`.toLowerCase().includes(w)));
  if (found.length === 0) return <Empty icon="search" title="Такой настройки нет" text="Попробуйте другое слово: «тема», «размытие», «ответ», «подсказки»." />;
  return (
    <>
      {CATEGORIES.filter((c) => found.some((d) => d.category === c.id)).map((c) => (
        <section key={c.id}>
          <Label>{c.title}</Label>
          <div className="group sets">{found.filter((d) => d.category === c.id).map((d) => <SettingRow key={d.id} def={d} ctx={ctx} />)}</div>
        </section>
      ))}
    </>
  );
}

export function SettingsPage({ cat }: { cat?: string }) {
  const user = useStore(session, (s) => s.user);
  // The entry is for the owner. A server that ties the panel to an account shows it to that account only; a server without a key shows it
  // to everybody, because the page behind it is the instruction how to switch the panel on (nobody can be "the owner" yet).
  const ownerPanel = useStore(session, (s) => s.ownerPanel);
  const ownerOn = useStore(session, (s) => s.config?.features.owner === true);
  const hasOwner = useStore(session, (s) => (s.config === null ? false : !s.config.features.owner || !s.config.features.ownerBound || s.ownerPanel !== null));
  const p = useStore(pwa);
  const state = useSettings();
  const [q, setQ] = useState('');
  const def = CATEGORIES.find((c) => c.id === cat);

  if (cat && !def) return <Page title="Настройки" back="/settings"><Empty icon="help" title="Такого раздела нет" action={<Button onClick={() => navigate('/settings')}>К настройкам</Button>} /></Page>;

  if (def) {
    const clearable = SETTINGS.some((d) => d.category === def.id);
    return (
      <Page title={def.title} back="/settings" right={clearable ? <Button size="sm" variant="ghost" onClick={async () => { if (await confirmIf({ title: `Сбросить раздел «${def.title}»?`, confirm: 'Сбросить' })) { resetCategory(def.id); toast('Раздел сброшен'); } }}>Сбросить</Button> : undefined}>
        <p className="muted">{def.description}</p>
        {def.id === 'profiles' ? <ProfilesPanel /> : def.id === 'data' ? <DataPanel /> : <CategoryBody cat={def.id} />}
        {def.id === 'privacy' ? <PrivacyExtra /> : null}
        {def.id === 'advanced' ? <AdvancedPanel /> : null}
        {def.id === 'notifications' ? <p className="hint">Напоминания работают, пока приложение открыто: фонового сервера уведомлений у нас нет. На iPhone вибрация в браузере недоступна.</p> : null}
      </Page>
    );
  }

  const changed = isChangedSince(startSnap);
  return (
    <Page title="Настройки" back="/">
      <div className="searchbox">
        <Icon name="search" size={18} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Найти настройку" aria-label="Поиск по настройкам" autoComplete="off" autoCorrect="off" spellCheck={false} />
        {q ? <button type="button" aria-label="Очистить" onClick={() => setQ('')}><Icon name="close" size={16} /></button> : null}
      </div>
      {q.trim() ? <SearchResults q={q.trim()} /> : (
        <>
          <Group><Row icon="user" title={user ? (user.displayName ?? user.login) : 'Войти в аккаунт'} sub={user ? `@${user.login}` : 'Синхронизация истории и настроек'} to="/account" /></Group>
          {/* right under the account, not at the bottom of a long list: it was the one thing nobody could find */}
          {hasOwner ? <Group><Row icon="shield" title="Панель владельца" sub={ownerPanel === 'no_key' || !ownerOn ? 'Выключена: на сервере не задан OWNER_KEY. Нажмите, чтобы узнать, как включить' : 'Пользователи, ключи доступа, состояние сервера. Вход по ключу'} to="/owner" /></Group> : null}
          <Group>
            {CATEGORIES.map((c) => <Row key={c.id} icon={c.icon} title={c.title} sub={c.description} to={`/settings/${c.id}`} />)}
          </Group>
          {changed ? <Group><Row icon="reset" title="Вернуть настройки, как при запуске" sub="Отменить все изменения за этот сеанс" onClick={() => { restore(startSnap); toast('Настройки возвращены'); }} /></Group> : null}
          {state.activeProfile ? <p className="hint center">Профиль: {allProfiles(state).find((x) => x.id === state.activeProfile)?.name}</p> : null}
          <p className="hint center">SOLVEX {p.version ? `v${p.version}` : ''}{p.build ? ` · ${p.build.slice(0, 7)}` : ''}</p>
        </>
      )}
    </Page>
  );
}
