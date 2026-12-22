/**
 * The settings store. Values live here, are validated through the registry, persisted on the device,
 * synced to the account (last write wins) and applied to the document (CSS variables + data attributes).
 */
import type { AiPrefs, AppConfig, ProviderInfo } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { PLATFORM } from '../lib/platform.ts';
import { mine, onScopeChange, scopeGuard } from '../lib/scope.ts';
import { createStore, useStore } from '../lib/store.ts';
import { CATEGORIES, SETTINGS, coerce, defaultValues, settingDef } from './registry.ts';
import type { CategoryId, SettingDef, SettingValue, SettingsCtx, Values } from './registry.ts';
import { ACCENTS, ANSWER_COLORS, findTheme, hexToRgb, mix, onColor, resolveTheme, withAlpha } from './themes.ts';
import type { CustomTheme } from './themes.ts';
import { useMemo } from 'react';

export interface SavedProfile {
  id: string;
  name: string;
  values: Values;
  blurb?: string;
  builtIn?: boolean;
}

export interface SettingsState {
  /** effective values: every registry id is present */
  eff: Values;
  themes: CustomTheme[];
  profiles: SavedProfile[];
  activeProfile: string | null;
  updatedAt: number;
}

const KEY = 'solvex.settings.v1';
const BOOT_KEY = 'solvex.boot';
const DEFAULTS = defaultValues();

// ── environment the registry needs (server config, sign-in state) ──────────────
export const env = createStore<{ config: AppConfig | null; loggedIn: boolean }>({ config: null, loggedIn: false });

export function resolveProvider(config: AppConfig | null, id: string): ProviderInfo | null {
  if (!config) return null;
  const wanted = id && id !== 'auto' ? config.providers.find((p) => p.id === id) : undefined;
  return wanted ?? config.providers.find((p) => p.id === config.defaultProvider) ?? config.providers.find((p) => p.available) ?? null;
}

export function ctxFor(eff: Values, e = env.get()): SettingsCtx {
  return { platform: PLATFORM.platform, config: e.config, values: eff, loggedIn: e.loggedIn, provider: resolveProvider(e.config, String(eff['ai.provider'])) };
}

const same = (a: SettingValue | undefined, b: SettingValue | undefined): boolean => JSON.stringify(a) === JSON.stringify(b);

const sanitizeThemes = (raw: unknown): CustomTheme[] =>
  (Array.isArray(raw) ? raw : [])
    .filter((t): t is CustomTheme => !!t && typeof t === 'object' && typeof (t as CustomTheme).id === 'string' && typeof (t as CustomTheme).name === 'string' && typeof (t as CustomTheme).colors === 'object' && (t as CustomTheme).colors !== null)
    .slice(0, 20)
    .map((t) => ({ id: t.id.slice(0, 40), name: t.name.slice(0, 40), colors: Object.fromEntries(Object.entries(t.colors).filter(([k, v]) => k.length < 30 && typeof v === 'string' && v.length < 40)) }));

const sanitizeProfiles = (raw: unknown): SavedProfile[] =>
  (Array.isArray(raw) ? raw : [])
    .filter((p): p is SavedProfile => !!p && typeof p === 'object' && typeof (p as SavedProfile).id === 'string' && typeof (p as SavedProfile).name === 'string' && typeof (p as SavedProfile).values === 'object' && (p as SavedProfile).values !== null)
    .slice(0, 20)
    .map((p) => ({ id: p.id.slice(0, 40), name: p.name.slice(0, 40), values: cleanValues(p.values as Record<string, unknown>) }));

/** Keeps only known ids with valid values (unknown or broken data never reaches the app). */
function cleanValues(raw: Record<string, unknown>, base: Values = {}): Values {
  const out: Values = { ...base };
  const ctx = ctxFor({ ...DEFAULTS, ...out });
  for (const def of SETTINGS) if (def.id in raw) out[def.id] = coerce(def, raw[def.id], ctx);
  return out;
}

function fullValues(raw: Record<string, unknown> | undefined): Values {
  const eff: Values = { ...DEFAULTS };
  if (!raw) return eff;
  const ctx = ctxFor(eff);
  for (const def of SETTINGS) if (def.id in raw) eff[def.id] = coerce(def, raw[def.id], ctx);
  return eff;
}

function load(): SettingsState {
  const raw = mine.json<Record<string, unknown> | null>(KEY, null);
  if (!raw || typeof raw !== 'object') return { eff: { ...DEFAULTS }, themes: [], profiles: [], activeProfile: null, updatedAt: 0 };
  return {
    eff: fullValues(raw.values as Record<string, unknown> | undefined),
    themes: sanitizeThemes(raw.themes),
    profiles: sanitizeProfiles(raw.profiles),
    activeProfile: typeof raw.activeProfile === 'string' ? raw.activeProfile : null,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
  };
}

export const settings = createStore<SettingsState>(load());

// another person's settings (or the guest's) are shown from now on: read them, put them on screen, and drop a push that was waiting for the person who left
onScopeChange(() => {
  clearTimeout(pushTimer);
  pushWaiting = false;
  const next = load();
  settings.set(next);
  applyAppearance(next);
});

/** Values that differ from the defaults: this is what is stored and synced. */
export function overrides(eff: Values): Values {
  const out: Values = {};
  for (const def of SETTINGS) if (!same(eff[def.id], def.default)) out[def.id] = eff[def.id] as SettingValue;
  return out;
}

function persist(s: SettingsState): void {
  mine.set(KEY, JSON.stringify({ v: 1, updatedAt: s.updatedAt, values: overrides(s.eff), themes: s.themes, profiles: s.profiles, activeProfile: s.activeProfile }));
}

// ── reading ────────────────────────────────────────────────────────────────────
export function getSetting<T extends SettingValue = SettingValue>(id: string): T {
  return settings.get().eff[id] as T;
}
export function useSetting<T extends SettingValue = SettingValue>(id: string): T {
  return useStore(settings, (s) => s.eff[id] as T);
}
export function useSettings(): SettingsState {
  return useStore(settings);
}
export function useCtx(): SettingsCtx {
  const s = useStore(settings);
  const e = useStore(env);
  return useMemo(() => ctxFor(s.eff, e), [s.eff, e]);
}
export const supportedHere = (def: SettingDef): boolean => !def.platforms || def.platforms.includes(PLATFORM.platform);
/** a switch that is on AND works on this device */
export const isOn = (id: string): boolean => {
  const def = settingDef(id);
  return getSetting(id) === true && (!def || supportedHere(def));
};

// ── writing ────────────────────────────────────────────────────────────────────
function commit(mutate: (s: SettingsState) => SettingsState): void {
  const next = mutate(settings.get());
  const stamped = { ...next, updatedAt: Date.now() };
  settings.set(stamped);
  persist(stamped);
  applyAppearance(stamped);
  schedulePush();
}

export function setSetting(id: string, value: SettingValue): void {
  const def = settingDef(id);
  if (!def) return;
  commit((s) => {
    const eff: Values = { ...s.eff };
    const ctx = ctxFor(eff);
    eff[id] = coerce(def, value, ctx);
    if (def.apply) Object.assign(eff, cleanValues(def.apply(eff[id] as SettingValue), eff));
    return { ...s, eff, activeProfile: null };
  });
}

export function setMany(patch: Values): void {
  commit((s) => ({ ...s, eff: cleanValues(patch, s.eff), activeProfile: null }));
}

export function resetCategory(cat: CategoryId): void {
  commit((s) => {
    const eff: Values = { ...s.eff };
    for (const def of SETTINGS) if (def.category === cat) eff[def.id] = def.default;
    return { ...s, eff, activeProfile: null, themes: cat === 'appearance' ? s.themes : s.themes };
  });
}

export function resetAll(): void {
  commit((s) => ({ ...s, eff: { ...DEFAULTS }, activeProfile: null }));
}

export function resetSetting(id: string): void {
  const def = settingDef(id);
  if (def) setSetting(id, def.default);
}

export interface Snapshot {
  eff: Values;
  themes: CustomTheme[];
}
export const snapshot = (): Snapshot => ({ eff: { ...settings.get().eff }, themes: [...settings.get().themes] });
export function restore(snap: Snapshot): void {
  commit((s) => ({ ...s, eff: { ...snap.eff }, themes: [...snap.themes], activeProfile: null }));
}
export const isChangedSince = (snap: Snapshot): boolean => SETTINGS.some((d) => !same(settings.get().eff[d.id], snap.eff[d.id])) || settings.get().themes.length !== snap.themes.length;

// ── custom themes ──────────────────────────────────────────────────────────────
export function saveCustomTheme(t: CustomTheme): void {
  commit((s) => ({ ...s, themes: [...s.themes.filter((x) => x.id !== t.id), t].slice(-20), eff: { ...s.eff, 'appearance.theme': t.id } }));
}
export function deleteCustomTheme(id: string): void {
  commit((s) => ({ ...s, themes: s.themes.filter((x) => x.id !== id), eff: s.eff['appearance.theme'] === id ? { ...s.eff, 'appearance.theme': DEFAULTS['appearance.theme'] as string } : s.eff }));
}

// ── profiles ───────────────────────────────────────────────────────────────────
const ALL_SECTIONS = ['condition', 'textbook', 'check', 'similar', 'sources', 'provenance'];
/** Switching a profile never touches these: they are about privacy, the account and the person, not about looks */
const PROFILE_KEEP = ['study.grade', 'ai.provider', 'ai.model', 'privacy.saveHistory', 'privacy.syncHistory', 'privacy.contribute', 'notify.reminder', 'notify.reminderTime', 'notify.haptics', 'notify.toasts'];

export const BUILTIN_PROFILES: SavedProfile[] = [
  { id: 'minimal', name: 'Минимал', builtIn: true, blurb: 'Чёрный экран, только поиск и предметы', values: {
    'appearance.theme': 'pureblack', 'appearance.glassIntensity': 25, 'appearance.glassTransparency': 35, 'appearance.radius': 20, 'appearance.animStyle': 'snappy',
    'fx.gloss': false, 'fx.glow': false, 'fx.shadows': false, 'fx.dots': false, 'home.hero': 'title', 'home.blocks': ['search', 'subjects', 'recent'], 'home.quickActions': ['photo', 'text'],
    'nav.items': ['home', 'catalog', 'history'], 'task.sections': ['condition', 'check', 'sources'] } },
  { id: 'blackgloss', name: 'Black Gloss', builtIn: true, blurb: 'Глубокий чёрный, стекло и блики', values: {
    'appearance.theme': 'blackgloss', 'appearance.glassIntensity': 85, 'appearance.glassTransparency': 55, 'appearance.glassBlur': 30, 'appearance.radius': 24,
    'fx.blur': true, 'fx.gloss': true, 'fx.shadows': true, 'fx.glow': true, 'fx.dots': true, 'nav.content': 'both' } },
  { id: 'study', name: 'Режим учёбы', builtIn: true, blurb: 'Подробно, с проверкой, ответ скрыт до нажатия', values: {
    'study.hideAnswer': true, 'study.dailyGoal': 5, 'ai.profile': 'detailed', 'ai.detail': 5, 'ai.length': 'long', 'ai.difficulty': 'standard', 'ai.style': 'neutral',
    'ai.variants': 4, 'ai.autoCheck': true, 'ai.alternatives': true, 'ai.autoShort': true, 'task.sections': ALL_SECTIONS, 'home.blocks': ['search', 'goal', 'subjects', 'theory', 'lab', 'recent', 'favorites'] } },
  { id: 'performance', name: 'Производительность', builtIn: true, blurb: 'Без размытия, бликов и анимаций', values: {
    'adv.perf': true, 'fx.blur': false, 'fx.gloss': false, 'fx.shadows': false, 'fx.glow': false, 'fx.dots': false, 'fx.pageTransitions': false, 'fx.stagger': false, 'fx.themeFade': false,
    'appearance.animStyle': 'none', 'list.pageSize': '10', 'home.blocks': ['search', 'subjects', 'recent'] } },
];

export const allProfiles = (s: SettingsState): SavedProfile[] => [...BUILTIN_PROFILES, ...s.profiles];

export function applyProfile(id: string): boolean {
  const p = allProfiles(settings.get()).find((x) => x.id === id);
  if (!p) return false;
  commit((s) => {
    const eff: Values = { ...DEFAULTS };
    for (const k of PROFILE_KEEP) eff[k] = s.eff[k] as SettingValue;
    return { ...s, eff: cleanValues(p.values, eff), activeProfile: id };
  });
  return true;
}

export function saveProfile(name: string): SavedProfile {
  const clean = name.trim().slice(0, 40) || 'Мой профиль';
  const values: Values = {};
  const eff = settings.get().eff;
  for (const def of SETTINGS) if (!PROFILE_KEEP.includes(def.id)) values[def.id] = eff[def.id] as SettingValue;
  const p: SavedProfile = { id: `p${Date.now().toString(36)}`, name: clean, values };
  commit((s) => ({ ...s, profiles: [...s.profiles, p].slice(-20), activeProfile: p.id }));
  return p;
}
export function deleteProfile(id: string): void {
  commit((s) => ({ ...s, profiles: s.profiles.filter((p) => p.id !== id), activeProfile: s.activeProfile === id ? null : s.activeProfile }));
}

// ── export / import ────────────────────────────────────────────────────────────
export function settingsBlob(): { v: 1; updatedAt: number; values: Values; themes: CustomTheme[]; profiles: Array<{ id: string; name: string; values: Values }> } {
  const s = settings.get();
  return { v: 1, updatedAt: s.updatedAt, values: overrides(s.eff), themes: s.themes, profiles: s.profiles.map((p) => ({ id: p.id, name: p.name, values: p.values })) };
}
export const exportSettingsJson = (): string => JSON.stringify({ app: 'solvex', ...settingsBlob(), exportedAt: new Date().toISOString() }, null, 2);

export function importSettingsJson(text: string): { ok: true; applied: number } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Файл не похож на настройки SOLVEX: это не JSON.' };
  }
  if (!raw || typeof raw !== 'object' || (raw as { app?: unknown }).app !== 'solvex' || typeof (raw as { values?: unknown }).values !== 'object' || (raw as { values?: unknown }).values === null) {
    return { ok: false, error: 'Файл не похож на настройки SOLVEX.' };
  }
  const r = raw as { values: Record<string, unknown>; themes?: unknown; profiles?: unknown };
  const known = SETTINGS.filter((d) => d.id in r.values).length;
  commit((s) => ({ ...s, eff: fullValues(r.values), themes: sanitizeThemes(r.themes), profiles: sanitizeProfiles(r.profiles), activeProfile: null }));
  return { ok: true, applied: known };
}

// ── account sync ───────────────────────────────────────────────────────────────
let pushTimer: ReturnType<typeof setTimeout> | undefined;
let pushWaiting = false;
function schedulePush(): void {
  if (!env.get().loggedIn) return;
  clearTimeout(pushTimer);
  pushWaiting = true;
  pushTimer = setTimeout(() => void pushSettings(), 1500);
}
export async function pushSettings(): Promise<void> {
  clearTimeout(pushTimer);
  pushWaiting = false;
  if (!env.get().loggedIn) return;
  const same = scopeGuard();
  if (!same()) return; // another tab has changed who is signed in: these are not sent with that person's session
  try {
    const res = await api.putSettings(settingsBlob());
    // the answer belongs to the person who sent it: if somebody else is on screen now, it is not put on their settings
    if (!res.applied && same()) adoptRemote(res.settings);
  } catch {
    /* offline: the next change tries again */
  }
}
/** Before signing out: a change made a moment ago (it is sent 1.5 s after the last one) must reach the account first. */
export async function flushSettings(): Promise<void> {
  if (pushWaiting) await pushSettings();
}
function adoptRemote(remote: unknown): void {
  if (!remote || typeof remote !== 'object') return;
  const r = remote as { updatedAt?: number; values?: Record<string, unknown>; themes?: unknown; profiles?: unknown };
  const next: SettingsState = { eff: fullValues(r.values), themes: sanitizeThemes(r.themes), profiles: sanitizeProfiles(r.profiles), activeProfile: null, updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : Date.now() };
  settings.set(next);
  persist(next);
  applyAppearance(next);
}
/** On sign-in / start: the newer of the two copies wins. */
export async function pullSettings(): Promise<void> {
  const same = scopeGuard();
  try {
    const { settings: remote } = await api.getSettings();
    if (!same()) return;
    const local = settings.get();
    const remoteAt = remote && typeof remote === 'object' && typeof (remote as { updatedAt?: unknown }).updatedAt === 'number' ? (remote as { updatedAt: number }).updatedAt : 0;
    if (remote && remoteAt > local.updatedAt) adoptRemote(remote);
    else if (local.updatedAt > remoteAt) await pushSettings();
  } catch {
    /* offline */
  }
}

// ── turning the values into AI preferences for a request ───────────────────────
export function aiPrefs(provider: ProviderInfo | null): AiPrefs {
  const g = <T extends SettingValue>(id: string): T => getSetting<T>(id);
  const num = (id: string, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Math.round(Number(g(id)))));
  const max = Math.min(4, provider?.capabilities.maxVariants ?? 4);
  const prov = String(g('ai.provider'));
  const model = String(g('ai.model'));
  return {
    profile: String(g('ai.profile')) as AiPrefs['profile'],
    detail: num('ai.detail', 1, 5) as AiPrefs['detail'],
    length: String(g('ai.length')) as AiPrefs['length'],
    variants: Math.max(1, Math.min(max, num('ai.variants', 1, 4))) as AiPrefs['variants'],
    difficulty: String(g('ai.difficulty')) as AiPrefs['difficulty'],
    style: String(g('ai.style')) as AiPrefs['style'],
    autoCheck: g('ai.autoCheck') === true,
    autoShort: g('ai.autoShort') === true,
    showAlternatives: g('ai.alternatives') === true,
    externalSearch: g('ai.externalSearch') === true,
    preferExact: g('ai.preferExact') === true,
    userNote: String(g('ai.userNote')).slice(0, 400),
    provider: prov && prov !== 'auto' ? prov : null,
    model: model && model !== 'auto' ? model : null,
    externalSources: (g<string[]>('ai.externalSources') ?? []) as AiPrefs['externalSources'],
    searchEngine: String(g('ai.searchEngine')) as AiPrefs['searchEngine'],
  };
}

// ── applying the look ──────────────────────────────────────────────────────────
const root = document.documentElement;
const mqDark = matchMedia('(prefers-color-scheme: dark)');
const mqReduce = matchMedia('(prefers-reduced-motion: reduce)');

const FONTS: Record<string, string> = {
  system: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", Inter, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  rounded: 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", Nunito, system-ui, sans-serif',
  serif: 'ui-serif, "New York", "Iowan Old Style", Georgia, "Times New Roman", serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace',
};

const BOOT_VARS = ['--bg', '--bg-2', '--surface', '--surface-2', '--text', '--text-2', '--text-3', '--line', '--accent', '--on-accent'];
const attr = (name: string, value: string): void => root.setAttribute(name, value);

export function isReducedMotion(eff: Values = settings.get().eff): boolean {
  const m = eff['adv.reduceMotion'];
  return m === 'on' || (m === 'system' && mqReduce.matches);
}

/** Motion is off: the performance mode, animations set to "off", or the phone's own "reduce motion". */
export function isMotionOff(eff: Values = settings.get().eff): boolean {
  return eff['adv.perf'] === true || eff['appearance.animStyle'] === 'none' || isReducedMotion(eff);
}

let lastLook = '';
let fadeTimer = 0;

export function applyAppearance(s: SettingsState = settings.get()): void {
  const v = s.eff;
  const n = (id: string): number => Number(v[id]);
  const perf = v['adv.perf'] === true;
  const theme = resolveTheme(String(v['appearance.theme']), String(v['appearance.mode']), mqDark.matches, s.themes);
  const dark = theme.scheme === 'dark';
  const vars: Record<string, string> = { ...theme.vars };

  let accent = theme.vars['--accent'] as string;
  const accentId = String(v['appearance.accent']);
  if (accentId === 'custom') accent = String(v['appearance.accentCustom']);
  else {
    const a = ACCENTS.find((x) => x.id === accentId);
    if (a?.color) accent = a.color;
  }
  vars['--accent'] = accent;
  vars['--on-accent'] = onColor(accent);
  vars['--accent-soft'] = withAlpha(accent, dark ? 0.16 : 0.12);
  const answerId = String(v['appearance.answerColor']);
  const answer = ANSWER_COLORS.find((x) => x.id === answerId)?.color ?? accent;
  vars['--answer'] = answer;
  vars['--answer-soft'] = withAlpha(answer, dark ? 0.12 : 0.1);
  vars['--on-answer'] = onColor(answer);

  const blurOn = !perf && v['fx.blur'] !== false;
  const glossOn = !perf && v['fx.gloss'] !== false;
  const shadowOn = !perf && v['fx.shadows'] !== false;
  const glowOn = !perf && v['fx.glow'] !== false;
  const animStyle = perf ? 'none' : String(v['appearance.animStyle']);
  const reduce = isReducedMotion(v);
  const motionOff = animStyle === 'none' || reduce;

  const intensity = n('appearance.glassIntensity') / 100;
  const transp = n('appearance.glassTransparency') / 100;
  let alpha = dark ? 0.66 - transp * 0.5 : 0.88 - transp * 0.5;
  if (!blurOn) alpha = Math.max(alpha, dark ? 0.9 : 0.94); // without blur a thin glass would be unreadable: it turns matte
  const base = hexToRgb(mix(theme.vars['--surface-2'] as string, dark ? '#ffffff' : '#ffffff', dark ? 0.04 : 0.4)) ?? [30, 30, 34];
  vars['--glass-bg'] = `rgba(${base.join(',')},${alpha.toFixed(2)})`;
  vars['--glass-blur'] = `${blurOn ? n('appearance.glassBlur') : 0}px`;
  vars['--glass-edge'] = dark ? `rgba(255,255,255,${(0.05 + 0.26 * intensity).toFixed(2)})` : `rgba(255,255,255,${(0.55 + 0.4 * intensity).toFixed(2)})`;
  vars['--glass-border'] = dark ? `rgba(255,255,255,${(0.09 + 0.12 * intensity).toFixed(2)})` : `rgba(20,40,90,${(0.1 + 0.07 * intensity).toFixed(2)})`;
  vars['--glass-gloss'] = glossOn ? (0.03 + 0.17 * intensity).toFixed(3) : '0';
  vars['--shadow-panel'] = shadowOn ? `0 14px 40px rgba(${theme.vars['--shadow-rgb']},${dark ? 0.55 : 0.18})` : 'none';
  vars['--shadow-card'] = shadowOn ? `0 6px 22px rgba(${theme.vars['--shadow-rgb']},${dark ? 0.35 : 0.1})` : 'none';

  const r = n('appearance.radius');
  vars['--r'] = `${r}px`;
  vars['--r-sm'] = `${Math.round(r * 0.6)}px`;
  vars['--r-lg'] = `${Math.round(r * 1.5)}px`;
  vars['--sp'] = { compact: '0.84', comfortable: '1', spacious: '1.16' }[String(v['appearance.density'])] ?? '1';
  vars['--fs'] = String(n('appearance.fontScale') / 100);
  vars['--font'] = FONTS[String(v['appearance.font'])] ?? (FONTS.system as string);
  const speed = Math.max(0.3, n('appearance.animSpeed') / 100);
  vars['--k'] = motionOff ? '0' : String(((animStyle === 'snappy' ? 0.55 : 1) / speed).toFixed(3));

  // a new theme or accent fades in (the colours are registered properties, see motion.css); the very first call and plain sliders do not
  const look = [vars['--bg'], vars['--surface'], vars['--text'], vars['--accent'], vars['--answer']].join('|');
  if (lastLook && look !== lastLook && !motionOff && v['fx.themeFade'] !== false) {
    root.classList.add('theming');
    window.clearTimeout(fadeTimer);
    fadeTimer = window.setTimeout(() => root.classList.remove('theming'), 520 * Number(vars['--k']));
  }
  lastLook = look;

  for (const [k, val] of Object.entries(vars)) root.style.setProperty(k, val);
  root.style.fontSize = `${(16 * n('appearance.uiScale')) / 100}px`;
  root.style.colorScheme = theme.scheme;
  attr('data-scheme', theme.scheme);
  attr('data-density', String(v['appearance.density']));
  attr('data-blur', blurOn ? '1' : '0');
  attr('data-gloss', glossOn ? '1' : '0');
  attr('data-shadows', shadowOn ? '1' : '0');
  attr('data-glow', glowOn ? '1' : '0');
  attr('data-trans', !motionOff && v['fx.pageTransitions'] !== false ? '1' : '0');
  attr('data-stagger', !motionOff && v['fx.stagger'] !== false ? '1' : '0');
  attr('data-dots', !motionOff && v['fx.dots'] !== false ? '1' : '0');
  attr('data-anim', motionOff ? 'none' : animStyle);
  attr('data-perf', perf ? '1' : '0');
  attr('data-nav', String(v['nav.position']));
  attr('data-nav-style', String(v['nav.style']));
  attr('data-nav-content', String(v['nav.content']));
  attr('data-font', String(v['appearance.font']));

  const bg = theme.vars['--bg'] as string;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
  mine.set(BOOT_KEY, JSON.stringify({ scheme: theme.scheme, bg, vars: Object.fromEntries(BOOT_VARS.map((k) => [k, vars[k]])) }));
}

/** Theme the user currently sees (for previews). */
export const currentTheme = (s: SettingsState = settings.get()) => resolveTheme(String(s.eff['appearance.theme']), String(s.eff['appearance.mode']), mqDark.matches, s.themes);
export { findTheme };

/** React to the phone's own light/dark and "reduce motion" switches. */
export function watchSystem(): void {
  const again = (): void => applyAppearance();
  mqDark.addEventListener('change', again);
  mqReduce.addEventListener('change', again);
}

export const categoriesWithCount = (): Array<{ id: CategoryId; title: string; count: number }> => CATEGORIES.map((c) => ({ id: c.id, title: c.title, count: SETTINGS.filter((d) => d.category === c.id).length }));
