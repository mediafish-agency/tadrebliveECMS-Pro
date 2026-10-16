/**
 * The theme gallery's state, pure (docs/SAAS-DESIGN.md §6 «Themes»): the four themes «إشارة» «أكاديمي» «نضارة» «هادئ»,
 * the center's choice over the chosen one (primary and accent colours, corner style, font pair) and the live WCAG AA
 * check (`checkCenterTheme`, the same function the API refuses a save with: 422 site_theme_contrast).
 */
import {
  HEX_COLOR_RE, SITE_FONT_STACKS, SITE_THEMES, SITE_THEME_KEYS, checkCenterTheme, resolveCenterTheme,
  type CenterSitePageListItem, type CenterSiteSettingsDto, type CenterThemeTokens, type SiteRadius, type SiteThemeChoice, type SiteThemeKey, type ThemeContrastIssue,
} from '@ecms/shared';

export interface ThemeDraft {
  key: SiteThemeKey;
  choice: SiteThemeChoice;
}

/** The theme's own choice (what picking it in the gallery starts from). */
export function themeDefaults(key: SiteThemeKey): SiteThemeChoice {
  const t = SITE_THEMES[key].tokens;
  return { primary: t.primary, accent: t.accent, radius: t.radius, fontPair: t.fontPair };
}

/** What the settings hold (an unknown theme key falls back to «إشارة»). */
export function themeDraftOf(s: Pick<CenterSiteSettingsDto, 'themeKey' | 'tokens'> | null): ThemeDraft {
  const key = s && (SITE_THEME_KEYS as readonly string[]).includes(s.themeKey) ? s.themeKey : 'signal';
  return { key, choice: { ...themeDefaults(key), ...(s?.tokens ?? {}) } };
}

/** Picking another theme starts from its own colours, corners and font (the center may change them after). */
export const pickTheme = (key: SiteThemeKey): ThemeDraft => ({ key, choice: themeDefaults(key) });

/**
 * «التصميم» is editable only once the saved settings are known: the draft follows them (a linkedSignal), so a colour
 * typed or a theme picked while they were still loading was silently replaced when they arrived (the final follow-up's
 * door gate: website.spec «the design…» lost its colour under load).
 */
export const themeEditable = (canEditSite: boolean, settings: object | null | undefined): boolean => canEditSite && !!settings;

export const sameChoice = (a: ThemeDraft, b: ThemeDraft): boolean =>
  a.key === b.key && a.choice.primary.toUpperCase() === b.choice.primary.toUpperCase() && a.choice.accent.toUpperCase() === b.choice.accent.toUpperCase()
  && a.choice.radius === b.choice.radius && a.choice.fontPair === b.choice.fontPair;

/** «#1f3a68», «1F3A68», «#abc» → «#1F3A68» / «#AABBCC»; anything else → null (the field keeps the text and says why). */
export function normalizeHex(input: string): string | null {
  const s = input.trim().replace(/^#/, '');
  const full = /^[0-9a-f]{3}$/i.test(s) ? s.split('').map((c) => c + c).join('') : s;
  const hex = `#${full.toUpperCase()}`;
  return HEX_COLOR_RE.test(hex) ? hex : null;
}

export interface ThemeCheck {
  ok: boolean;
  tokens: CenterThemeTokens | null;
  issues: ThemeContrastIssue[];
}

/** The live AA check of a draft (the save is refused while it fails). */
export const checkDraft = (d: ThemeDraft): ThemeCheck => checkCenterTheme(d.key, d.choice);

/** The full palette a draft renders with (the preview), even while its contrast fails. */
export const previewTokens = (d: ThemeDraft): CenterThemeTokens => resolveCenterTheme(d.key, d.choice);

/** The corner radius of a corner style, in px, for the previews (S2's center.css draws the real one). */
export function radiusPx(r: SiteRadius): number {
  return { none: 0, s: 4, m: 8, l: 14, pill: 999 }[r];
}

/** The CSS font stack of the draft's font pair. */
export const fontStack = (d: ThemeDraft): string => SITE_FONT_STACKS[d.choice.fontPair].stack;

/**
 * The i18n key of a contrast problem («لون النص على اللون الأساسي غير واضح بما يكفي») and its numbers; the measured
 * ratio and the minimum go in as `ratio` / `min`.
 */
export function contrastIssueKey(issue: ThemeContrastIssue): { key: string; params: { ratio: string; min: string } } {
  return { key: `website.theme.contrast.${issue.pair}`, params: { ratio: issue.ratio.toFixed(2), min: String(issue.min) } };
}

/** The center has pages the starter would keep (archived ones do not count; unknown = none). */
export const starterPagesExist = (pages: readonly Pick<CenterSitePageListItem, 'status'>[] | null): boolean =>
  !!pages?.some((p) => p.status !== 'archived');

/**
 * «إنشاء موقع مبدئي»: whether the theme picked in its dialog becomes the site's — the server's rule
 * (cms/center/starter.ts starterSettings): always when the center has no pages (the starter writes every page itself),
 * else only when their drafts are replaced too («استبدال مسودات الصفحات الموجودة أيضًا»).
 */
export const starterAppliesTheme = (pages: readonly Pick<CenterSitePageListItem, 'status'>[] | null, overwrite: boolean): boolean =>
  !starterPagesExist(pages) || overwrite;
