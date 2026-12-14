/** Colour themes (section 17: Black Gloss, Midnight, Graphite, Deep Violet, Arctic, Pure Black + custom ones). */
export type Scheme = 'dark' | 'light';

export interface ThemeDef {
  id: string;
  name: string;
  scheme: Scheme;
  blurb: string;
  /** background, surface, accent: for the preview swatch */
  swatch: [string, string, string];
  vars: Record<string, string>;
  custom?: boolean;
}

const dark = (v: Record<string, string>): Record<string, string> => ({
  '--text': '#f5f5fa', '--text-2': 'rgba(245,245,250,.68)', '--text-3': 'rgba(245,245,250,.42)', '--line': 'rgba(255,255,255,.09)',
  '--glass-rgb': '255,255,255', '--shadow-rgb': '0,0,0', '--ok': '#3ddc97', '--warn': '#ffb454', '--danger': '#ff6b7a', ...v,
});

export const THEMES: ThemeDef[] = [
  { id: 'blackgloss', name: 'Black Gloss', scheme: 'dark', blurb: 'Глубокий чёрный с фиолетовым отблеском', swatch: ['#09090d', '#1b1b24', '#8b7cff'],
    vars: dark({ '--bg': '#09090d', '--bg-2': '#101016', '--surface': '#1a1a22', '--surface-2': '#25252f', '--accent': '#8b7cff', '--glow-1': 'rgba(120,96,255,.30)', '--glow-2': 'rgba(60,140,255,.16)' }) },
  { id: 'midnight', name: 'Midnight', scheme: 'dark', blurb: 'Тёмно-синяя полночь', swatch: ['#070b16', '#141f37', '#5b8cff'],
    vars: dark({ '--bg': '#070b16', '--bg-2': '#0c1322', '--surface': '#121d33', '--surface-2': '#1b2a47', '--accent': '#5b8cff', '--glow-1': 'rgba(60,110,255,.30)', '--glow-2': 'rgba(40,200,220,.14)' }) },
  { id: 'graphite', name: 'Graphite', scheme: 'dark', blurb: 'Нейтральный графит без цветных бликов', swatch: ['#131315', '#222227', '#9aa4ff'],
    vars: dark({ '--bg': '#131315', '--bg-2': '#18181b', '--surface': '#222227', '--surface-2': '#2d2d33', '--accent': '#9aa4ff', '--glow-1': 'rgba(150,160,255,.12)', '--glow-2': 'rgba(255,255,255,.05)' }) },
  { id: 'deepviolet', name: 'Deep Violet', scheme: 'dark', blurb: 'Насыщенный фиолетовый вечер', swatch: ['#0e0718', '#21143a', '#a06bff'],
    vars: dark({ '--bg': '#0e0718', '--bg-2': '#150b24', '--surface': '#1f1233', '--surface-2': '#2b1b4b', '--accent': '#a06bff', '--glow-1': 'rgba(160,80,255,.34)', '--glow-2': 'rgba(255,90,200,.16)' }) },
  { id: 'arctic', name: 'Arctic', scheme: 'light', blurb: 'Светлая холодная тема', swatch: ['#eef3fb', '#ffffff', '#4f6bff'],
    vars: { '--bg': '#eef3fb', '--bg-2': '#e6edf8', '--surface': '#ffffff', '--surface-2': '#f3f6fc', '--text': '#0d1424', '--text-2': 'rgba(13,20,36,.68)', '--text-3': 'rgba(13,20,36,.45)', '--line': 'rgba(20,40,90,.12)', '--glass-rgb': '255,255,255', '--shadow-rgb': '30,50,100', '--accent': '#4f6bff', '--glow-1': 'rgba(90,130,255,.26)', '--glow-2': 'rgba(120,220,255,.22)', '--ok': '#12a672', '--warn': '#c77700', '--danger': '#d93a4b' } },
  { id: 'pureblack', name: 'Pure Black', scheme: 'dark', blurb: 'Чёрный и белый, без цвета: для OLED', swatch: ['#000000', '#1c1c1e', '#f5f5f7'],
    vars: dark({ '--bg': '#000000', '--bg-2': '#050505', '--surface': '#1c1c1e', '--surface-2': '#2c2c2e', '--line': 'rgba(255,255,255,.14)', '--accent': '#f5f5f7', '--glow-1': 'rgba(255,255,255,.045)', '--glow-2': 'rgba(0,0,0,0)' }) },
];

export const ACCENTS: Array<{ id: string; name: string; color: string | null }> = [
  { id: 'theme', name: 'Как в теме', color: null },
  { id: 'mono', name: 'Белый', color: '#f5f5f7' },
  { id: 'violet', name: 'Фиолетовый', color: '#8b7cff' },
  { id: 'blue', name: 'Синий', color: '#4f9dff' },
  { id: 'cyan', name: 'Бирюзовый', color: '#27c9d6' },
  { id: 'green', name: 'Зелёный', color: '#3ddc97' },
  { id: 'pink', name: 'Розовый', color: '#ff6fb1' },
  { id: 'orange', name: 'Оранжевый', color: '#ff9f43' },
  { id: 'custom', name: 'Свой цвет', color: null },
];

export const ANSWER_COLORS: Array<{ id: string; name: string; color: string | null }> = [
  { id: 'accent', name: 'Акцент', color: null },
  { id: 'green', name: 'Зелёный', color: '#3ddc97' },
  { id: 'cyan', name: 'Бирюзовый', color: '#27c9d6' },
  { id: 'yellow', name: 'Жёлтый', color: '#ffd166' },
];

export interface CustomTheme {
  id: string;
  name: string;
  colors: Record<string, string>;
}

// ── colour helpers ──────────────────────────────────────────────────────────
export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1] as string;
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
export const rgbToHex = (r: number, g: number, b: number): string => `#${[r, g, b].map((x) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, '0')).join('')}`;
export function mix(a: string, b: string, t: number): string {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  if (!x || !y) return a;
  return rgbToHex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t);
}
export function luminance(hex: string): number {
  const c = hexToRgb(hex);
  if (!c) return 0;
  const f = (v: number): number => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
export const onColor = (hex: string): string => (luminance(hex) > 0.42 ? '#0b0b10' : '#ffffff');
export const withAlpha = (hex: string, a: number): string => {
  const c = hexToRgb(hex);
  return c ? `rgba(${c[0]},${c[1]},${c[2]},${a})` : hex;
};

/** A saved custom theme → a full theme definition (the unspecified colours are derived). */
export function customToTheme(t: CustomTheme): ThemeDef {
  const scheme: Scheme = t.colors.scheme === 'light' ? 'light' : 'dark';
  const bg = hexToRgb(t.colors.bg ?? '') ? (t.colors.bg as string) : scheme === 'dark' ? '#0b0b10' : '#eef3fb';
  const surface = hexToRgb(t.colors.surface ?? '') ? (t.colors.surface as string) : mix(bg, scheme === 'dark' ? '#ffffff' : '#ffffff', scheme === 'dark' ? 0.06 : 0.7);
  const text = hexToRgb(t.colors.text ?? '') ? (t.colors.text as string) : scheme === 'dark' ? '#f5f5fa' : '#0d1424';
  const accent = hexToRgb(t.colors.accent ?? '') ? (t.colors.accent as string) : '#8b7cff';
  const vars: Record<string, string> = {
    '--bg': bg, '--bg-2': mix(bg, text, 0.04), '--surface': surface, '--surface-2': mix(surface, text, 0.07),
    '--text': text, '--text-2': withAlpha(text, 0.68), '--text-3': withAlpha(text, 0.44), '--line': withAlpha(text, scheme === 'dark' ? 0.09 : 0.12),
    '--glass-rgb': '255,255,255', '--shadow-rgb': scheme === 'dark' ? '0,0,0' : '30,50,100', '--accent': accent,
    '--glow-1': withAlpha(accent, 0.28), '--glow-2': withAlpha(mix(accent, '#4f9dff', 0.5), 0.14),
    '--ok': scheme === 'dark' ? '#3ddc97' : '#12a672', '--warn': scheme === 'dark' ? '#ffb454' : '#c77700', '--danger': scheme === 'dark' ? '#ff6b7a' : '#d93a4b',
  };
  return { id: t.id, name: t.name, scheme, blurb: 'Своя тема', swatch: [bg, surface, accent], vars, custom: true };
}

export function findTheme(id: string, custom: CustomTheme[]): ThemeDef {
  const c = custom.find((x) => x.id === id);
  if (c) return customToTheme(c);
  return THEMES.find((t) => t.id === id) ?? (THEMES[0] as ThemeDef);
}

/** Section 17: "dark / light / system" on top of the chosen theme. */
export function resolveTheme(themeId: string, mode: string, systemDark: boolean, custom: CustomTheme[]): ThemeDef {
  const chosen = findTheme(themeId, custom);
  const want: Scheme | null = mode === 'dark' ? 'dark' : mode === 'light' ? 'light' : mode === 'system' ? (systemDark ? 'dark' : 'light') : null;
  if (!want || want === chosen.scheme) return chosen;
  return want === 'light' ? (THEMES.find((t) => t.id === 'arctic') as ThemeDef) : (THEMES.find((t) => t.id === 'blackgloss') as ThemeDef);
}
