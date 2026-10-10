/**
 * Theme tokens of the public sites (docs/SAAS-DESIGN.md §5.2 "Signal Pro", §6 themes). Token values are validated as
 * hex colors and enums only (site-kit/themes.ts turns them into CSS custom properties; nothing free-form reaches CSS),
 * and every text / background pair must meet WCAG AA contrast. Center themes and the center token editor are Phase 3;
 * the staff app keeps its fixed identity (core/theme/brands.ts).
 */
import { z } from 'zod';
import type { L } from '../i18n.js';

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const hexColorSchema = z.string().regex(HEX_COLOR_RE);

export const SITE_THEME_KEYS = ['signal', 'academic', 'fresh', 'minimal'] as const;
export type SiteThemeKey = (typeof SITE_THEME_KEYS)[number];

/** Self-hosted font pairs (woff2 subsets, OFL). */
export const SITE_FONT_PAIRS = ['rubik', 'ibm-plex-sans-arabic', 'tajawal'] as const;
export type SiteFontPair = (typeof SITE_FONT_PAIRS)[number];

export const SITE_RADII = ['none', 's', 'm', 'l', 'pill'] as const;
export type SiteRadius = (typeof SITE_RADII)[number];

/** What a center (Phase 3) may choose; the rest of the palette comes from the theme. */
export const siteThemeChoiceSchema = z.object({
  primary: hexColorSchema,
  accent: hexColorSchema,
  radius: z.enum(SITE_RADII),
  fontPair: z.enum(SITE_FONT_PAIRS),
});
export type SiteThemeChoice = z.infer<typeof siteThemeChoiceSchema>;

/** The full token set a theme renders with (`--s-*` custom properties). `onPrimary` is computed (onColorFor). */
export interface SiteThemeTokens extends SiteThemeChoice {
  surface: string;
  surface2: string;
  ink: string;
  muted: string;
}

/** "Signal Pro" (the platform site): tadreb.live charcoal and red; red only for one primary CTA per section. */
export const SIGNAL_PRO_COLORS = { charcoal: '#444444', ink: '#2B2B2B', red: '#DC0022', surface: '#FFFFFF', surface2: '#F5F5F4', muted: '#6B6B6B' } as const;

/** How a theme draws its header, buttons and cards (fixed per theme; the center does not choose them). */
export const SITE_HEADER_STYLES = ['solid', 'light', 'brand'] as const;
export type SiteHeaderStyle = (typeof SITE_HEADER_STYLES)[number];
export const SITE_BUTTON_SHAPES = ['square', 'rounded', 'pill'] as const;
export type SiteButtonShape = (typeof SITE_BUTTON_SHAPES)[number];
export const SITE_SHADOWS = ['none', 'soft', 'lifted'] as const;
export type SiteShadow = (typeof SITE_SHADOWS)[number];

/**
 * A center theme (docs/SAAS-DESIGN.md §6): the token set it renders with by default, its look, and how it draws the
 * header, buttons and cards. A center picks one, then may change `primary`, `accent`, `radius` (the corner style) and
 * `fontPair` (SiteThemeChoice; refused when checkCenterTheme() finds a contrast issue). Center colours apply only to the
 * public site and the portal chrome; the staff app keeps its fixed identity (core/theme/brands.ts).
 */
export interface SiteThemeDef {
  label: L;
  /** the theme gallery's one-line description */
  description: L;
  tokens: SiteThemeTokens;
  headerStyle: SiteHeaderStyle;
  buttonShape: SiteButtonShape;
  shadow: SiteShadow;
}

/** The four center themes of v1: «إشارة» «أكاديمي» «نضارة» «هادئ» (each passes checkCenterTheme with its own tokens). */
export const SITE_THEMES: Record<SiteThemeKey, SiteThemeDef> = {
  signal: {
    label: { ar: 'إشارة', en: 'Signal' },
    description: { ar: 'الفحمي والأحمر بهوية tadreb.live، واضح ومباشر', en: 'Charcoal and red, the tadreb.live identity: clear and direct' },
    tokens: { primary: '#DC0022', accent: '#444444', radius: 'm', fontPair: 'rubik', surface: '#FFFFFF', surface2: '#F5F5F4', ink: '#2B2B2B', muted: '#6B6B6B' },
    headerStyle: 'solid', buttonShape: 'rounded', shadow: 'soft',
  },
  academic: {
    label: { ar: 'أكاديمي', en: 'Academic' },
    description: { ar: 'الكحلي والذهبي، رصين ويناسب المرحلة الثانوية', en: 'Navy and gold: formal, suits secondary school' },
    tokens: { primary: '#1F3A68', accent: '#B8892D', radius: 's', fontPair: 'ibm-plex-sans-arabic', surface: '#FFFFFF', surface2: '#F4F6FA', ink: '#1B2233', muted: '#5D6576' },
    headerStyle: 'brand', buttonShape: 'square', shadow: 'none',
  },
  fresh: {
    label: { ar: 'نضارة', en: 'Fresh' },
    description: { ar: 'الأخضر المائي والمرجاني، مبهج ويناسب المرحلة الابتدائية', en: 'Teal and coral: cheerful, suits primary grades' },
    tokens: { primary: '#0F766E', accent: '#E8634A', radius: 'l', fontPair: 'tajawal', surface: '#FFFFFF', surface2: '#F1F8F7', ink: '#17302D', muted: '#58706D' },
    headerStyle: 'light', buttonShape: 'pill', shadow: 'lifted',
  },
  minimal: {
    label: { ar: 'هادئ', en: 'Minimal' },
    description: { ar: 'الأبيض والأسود مع لون واحد مميز، بسيط وهادئ', en: 'Black and white with one accent: simple and calm' },
    tokens: { primary: '#222222', accent: '#2563EB', radius: 'none', fontPair: 'rubik', surface: '#FFFFFF', surface2: '#F6F6F6', ink: '#1A1A1A', muted: '#666666' },
    headerStyle: 'light', buttonShape: 'square', shadow: 'none',
  },
};

/** The CSS font stacks of the font pairs (self-hosted woff2, OFL; S2 bundles IBM Plex Sans Arabic and Tajawal). */
export const SITE_FONT_STACKS: Record<SiteFontPair, { label: L; stack: string }> = {
  rubik: { label: { ar: 'روبيك', en: 'Rubik' }, stack: "'Rubik Variable', 'Rubik', system-ui, sans-serif" },
  'ibm-plex-sans-arabic': { label: { ar: 'آي بي إم بلكس العربي', en: 'IBM Plex Sans Arabic' }, stack: "'IBM Plex Sans Arabic', system-ui, sans-serif" },
  tajawal: { label: { ar: 'تجوال', en: 'Tajawal' }, stack: "'Tajawal', system-ui, sans-serif" },
};

/** The corner styles a center chooses from (SITE_RADII), as the theme gallery names them. */
export const SITE_RADIUS_LABELS: Record<SiteRadius, L> = {
  none: { ar: 'زوايا حادة', en: 'Square corners' },
  s: { ar: 'استدارة خفيفة', en: 'Slightly rounded' },
  m: { ar: 'استدارة متوسطة', en: 'Rounded' },
  l: { ar: 'استدارة واضحة', en: 'Very rounded' },
  pill: { ar: 'دائرية بالكامل', en: 'Pill' },
};

/** WCAG 2.x relative luminance of a #rrggbb color. */
export function relativeLuminance(hex: string): number {
  if (!HEX_COLOR_RE.test(hex)) throw new Error(`invalid color '${hex}'`);
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

/** WCAG contrast ratio of two colors (1–21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** AA: 4.5 for body text, 3 for large text (≥ 24 px, or 18.66 px bold) and UI components. */
export const meetsAA = (fg: string, bg: string, large = false): boolean => contrastRatio(fg, bg) >= (large ? 3 : 4.5);

/** The text color on a background: white or the theme ink, whichever contrasts more. */
export function onColorFor(bg: string, ink: string = SIGNAL_PRO_COLORS.ink): string {
  return contrastRatio('#FFFFFF', bg) >= contrastRatio(ink, bg) ? '#FFFFFF' : ink;
}

/* ------------------------------------------------------------------ center themes: the save check (Phase 3, p3-0) */

/**
 * The colour pairs a center's palette must pass (WCAG 2.x AA) — the save of `site_settings.tokens` is refused otherwise
 * (A5: 422 `site_theme_contrast` with the issues; W5 shows them beside the colour pickers before saving):
 *  - `on-primary`: the text on a primary button / band (white or the ink, whichever contrasts more) ≥ 4.5 (body text);
 *  - `primary-surface`: primary-coloured headings, links and icons on the page background ≥ 3 (large text, UI);
 *  - `accent-surface`: accent icons, borders and badges on the page background ≥ 3 (UI components);
 *  - `on-accent`: the text on an accent badge ≥ 3 (the accent only ever carries large or bold text).
 * The theme's own `ink` / `muted` / `surface*` are fixed, so they pass by construction (site.spec / center-site.spec).
 */
export const THEME_CONTRAST_RULES = [
  { pair: 'on-primary', min: 4.5 },
  { pair: 'primary-surface', min: 3 },
  { pair: 'accent-surface', min: 3 },
  { pair: 'on-accent', min: 3 },
] as const;
export type ThemeContrastPair = (typeof THEME_CONTRAST_RULES)[number]['pair'];

export interface ThemeContrastIssue {
  pair: ThemeContrastPair;
  /** the measured ratio, 2 decimals */
  ratio: number;
  min: number;
}

/** The full token set a center's site renders with: the theme's, the center's choice applied, the text colours computed. */
export interface CenterThemeTokens extends SiteThemeTokens {
  onPrimary: string;
  onAccent: string;
  headerStyle: SiteHeaderStyle;
  buttonShape: SiteButtonShape;
  shadow: SiteShadow;
}

/** The theme `key` with the center's `choice` (primary, accent, radius, fontPair) applied; null choice = the theme's own. */
export function resolveCenterTheme(key: SiteThemeKey, choice?: Partial<SiteThemeChoice> | null): CenterThemeTokens {
  const def = SITE_THEMES[key] ?? SITE_THEMES.signal;
  const t: SiteThemeTokens = { ...def.tokens, ...(choice ?? {}) };
  return { ...t, onPrimary: onColorFor(t.primary, t.ink), onAccent: onColorFor(t.accent, t.ink), headerStyle: def.headerStyle, buttonShape: def.buttonShape, shadow: def.shadow };
}

/** The AA issues of a resolved palette (THEME_CONTRAST_RULES); [] = it may be saved. Invalid hex values throw. */
export function themeContrastIssues(t: Pick<CenterThemeTokens, 'primary' | 'accent' | 'surface' | 'onPrimary' | 'onAccent'>): ThemeContrastIssue[] {
  const ratios: Record<ThemeContrastPair, number> = {
    'on-primary': contrastRatio(t.onPrimary, t.primary),
    'primary-surface': contrastRatio(t.primary, t.surface),
    'accent-surface': contrastRatio(t.accent, t.surface),
    'on-accent': contrastRatio(t.onAccent, t.accent),
  };
  return THEME_CONTRAST_RULES.filter((r) => ratios[r.pair] < r.min).map((r) => ({ pair: r.pair, ratio: Math.floor(ratios[r.pair] * 100) / 100, min: r.min }));
}

/**
 * The save check of a center's theme (A5 refuses, W5 warns live): the choice must be well-formed (hex colours, a
 * listed corner style and font pair) and the resolved palette must pass THEME_CONTRAST_RULES.
 */
export function checkCenterTheme(key: SiteThemeKey, choice: SiteThemeChoice): { ok: boolean; tokens: CenterThemeTokens | null; issues: ThemeContrastIssue[] } {
  if (!(SITE_THEME_KEYS as readonly string[]).includes(key) || !siteThemeChoiceSchema.safeParse(choice).success) return { ok: false, tokens: null, issues: [] };
  const tokens = resolveCenterTheme(key, choice);
  const issues = themeContrastIssues(tokens);
  return { ok: issues.length === 0, tokens, issues };
}
