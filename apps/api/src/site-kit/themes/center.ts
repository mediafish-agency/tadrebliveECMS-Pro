/**
 * Center themes → CSS (docs/SAAS-DESIGN.md §6 «Themes», docs/DESIGN.md §9.14; work package S2). A center site renders
 * with one of the four themes «إشارة» «أكاديمي» «نضارة» «هادئ» (@ecms/shared SITE_THEMES) and the center's choice over
 * it (primary, accent, corner style, font pair — checkCenterTheme passed at save). Nothing free-form ever reaches CSS:
 * the published tokens are re-validated here (hex colours, listed enums) and a palette that is malformed or misses the
 * AA rules (THEME_CONTRAST_RULES) falls back to the theme's own tokens, so a bad snapshot can never make a page
 * unreadable. The result is ONE `:root{…}` rule of `--s-*` custom properties (inline `<style>`: CSP style-src allows
 * it, there is no inline script) and the `<html data-*>` attributes center.css keys the theme's fixed look on (header
 * style, button shape, shadow, font pair, the theme's ornaments). Center colours never reach the staff app.
 */
import {
  HEX_COLOR_RE, SITE_FONT_PAIRS, SITE_FONT_STACKS, SITE_RADII, SITE_THEMES, SITE_THEME_KEYS, onColorFor, themeContrastIssues,
  type CenterThemeTokens, type SiteButtonShape, type SiteFontPair, type SiteHeaderStyle, type SiteRadius, type SiteShadow, type SiteThemeKey,
} from '@ecms/shared';

/** The corner radius of cards and controls per corner style (`pill` rounds buttons fully; cards stop at 24px in CSS). */
export const CENTER_RADIUS_PX: Readonly<Record<SiteRadius, string>> = { none: '0px', s: '6px', m: '12px', l: '18px', pill: '999px' };

/** The weight of headings per font pair (Tajawal reads best heavier; Rubik and Plex at their semibold). */
export const CENTER_DISPLAY_WEIGHT: Readonly<Record<SiteFontPair, number>> = { rubik: 600, 'ibm-plex-sans-arabic': 600, tajawal: 700 };

/**
 * The woff2 files a page preloads per font pair and language: the body weight and, for a pair without a variable file,
 * the headings' weight too (it arrives with the first batch, so the hero never re-flows when it swaps in). The base
 * names of the @fontsource files center.css references (the build adds a hash: `media/<name>-<HASH>.woff2`).
 */
export const CENTER_FONT_FILES: Readonly<Record<SiteFontPair, { ar: readonly string[]; en: readonly string[] }>> = {
  rubik: { ar: ['rubik-arabic-wght-normal'], en: ['rubik-latin-wght-normal'] },
  'ibm-plex-sans-arabic': {
    ar: ['ibm-plex-sans-arabic-arabic-400-normal', 'ibm-plex-sans-arabic-arabic-600-normal'],
    en: ['ibm-plex-sans-arabic-latin-400-normal', 'ibm-plex-sans-arabic-latin-600-normal'],
  },
  // Arabic pages carry Western digits and Latin names (prices, dates, phones): with Tajawal (no shared file) the Latin
  // files load late and re-flow the page (CLS 0.2 on a course page) unless they come with the first batch.
  tajawal: {
    ar: ['tajawal-arabic-400-normal', 'tajawal-arabic-700-normal', 'tajawal-latin-400-normal', 'tajawal-latin-700-normal'],
    en: ['tajawal-latin-400-normal', 'tajawal-latin-700-normal'],
  },
};

export interface CenterThemeRender {
  key: SiteThemeKey;
  tokens: CenterThemeTokens;
  /** the tokens came from the snapshot (false: they failed validation and the theme's own were used) */
  fromSnapshot: boolean;
  /** `:root{--s-*:…}` */
  css: string;
  /** `<html>` attributes: data-theme, data-header, data-buttons, data-shadow, data-font */
  attrs: { 'data-theme': SiteThemeKey; 'data-header': SiteHeaderStyle; 'data-buttons': SiteButtonShape; 'data-shadow': SiteShadow; 'data-font': SiteFontPair };
}

const isHex = (v: unknown): v is string => typeof v === 'string' && HEX_COLOR_RE.test(v);
const isKey = (v: unknown): v is SiteThemeKey => typeof v === 'string' && (SITE_THEME_KEYS as readonly string[]).includes(v);

/**
 * The validated theme of a snapshot: `key` (unknown → «إشارة») and the published tokens. The center may only have
 * chosen primary, accent, radius and font pair; surface, surface-2, ink and muted are the theme's (always taken from
 * SITE_THEMES), the header style / button shape / shadow are fixed per theme, and the text colours on primary / accent
 * are recomputed here. A token set that fails any check is replaced by the theme's own as a whole.
 */
export function centerTheme(key: unknown, tokens: unknown): CenterThemeRender {
  const k: SiteThemeKey = isKey(key) ? key : 'signal';
  const def = SITE_THEMES[k];
  const t = (tokens && typeof tokens === 'object' ? tokens : {}) as Partial<Record<string, unknown>>;
  const chosen = {
    primary: t['primary'], accent: t['accent'], radius: t['radius'], fontPair: t['fontPair'],
  };
  const valid = isHex(chosen.primary) && isHex(chosen.accent)
    && typeof chosen.radius === 'string' && (SITE_RADII as readonly string[]).includes(chosen.radius)
    && typeof chosen.fontPair === 'string' && (SITE_FONT_PAIRS as readonly string[]).includes(chosen.fontPair);
  const base = def.tokens;
  let resolved: CenterThemeTokens = withComputed(base, def);
  let fromSnapshot = false;
  if (valid) {
    const candidate = withComputed({
      ...base, primary: chosen.primary as string, accent: chosen.accent as string, radius: chosen.radius as SiteRadius, fontPair: chosen.fontPair as SiteFontPair,
    }, def);
    if (themeContrastIssues(candidate).length === 0) {
      resolved = candidate;
      fromSnapshot = true;
    }
  }
  return { key: k, tokens: resolved, fromSnapshot, css: rootRule(resolved), attrs: attrsOf(k, resolved) };
}

function withComputed(t: CenterThemeTokens | (typeof SITE_THEMES)[SiteThemeKey]['tokens'], def: (typeof SITE_THEMES)[SiteThemeKey]): CenterThemeTokens {
  return {
    primary: t.primary, accent: t.accent, radius: t.radius, fontPair: t.fontPair, surface: def.tokens.surface, surface2: def.tokens.surface2,
    ink: def.tokens.ink, muted: def.tokens.muted, onPrimary: onColorFor(t.primary, def.tokens.ink), onAccent: onColorFor(t.accent, def.tokens.ink),
    headerStyle: def.headerStyle, buttonShape: def.buttonShape, shadow: def.shadow,
  };
}

/** The `:root{…}` rule (every value validated: hex colours, enum-mapped lengths and font stacks). */
function rootRule(t: CenterThemeTokens): string {
  const stack = SITE_FONT_STACKS[t.fontPair].stack;
  const vars: [string, string][] = [
    ['--s-primary', t.primary], ['--s-on-primary', t.onPrimary], ['--s-accent', t.accent], ['--s-on-accent', t.onAccent],
    ['--s-surface', t.surface], ['--s-surface-2', t.surface2], ['--s-ink', t.ink], ['--s-muted', t.muted],
    ['--s-radius', CENTER_RADIUS_PX[t.radius]], ['--s-font-display', stack], ['--s-font-body', stack],
    ['--s-weight-display', String(CENTER_DISPLAY_WEIGHT[t.fontPair])],
  ];
  return `:root{${vars.map(([k, v]) => `${k}:${v}`).join(';')}}`;
}

function attrsOf(key: SiteThemeKey, t: CenterThemeTokens): CenterThemeRender['attrs'] {
  return { 'data-theme': key, 'data-header': t.headerStyle, 'data-buttons': t.buttonShape, 'data-shadow': t.shadow, 'data-font': t.fontPair };
}

/** The `theme-color` of the browser bar: the header's own background. */
export function themeColor(t: CenterThemeTokens): string {
  return t.headerStyle === 'brand' ? t.primary : t.headerStyle === 'light' ? t.surface2 : t.surface;
}

/** The URL of one font file in the built center.css (`url(./media/tajawal-arabic-400-normal-AB12CD.woff2)`), or null. */
function fontFileUrl(css: string, name: string): string | null {
  const m = new RegExp(`url\\(["']?\\.?/?(media/${name}(?:-[A-Za-z0-9_-]+)?\\.woff2)["']?\\)`).exec(css);
  return m ? `/${m[1]}` : null;
}

/** The font files a page of `pair` in `lang` preloads, read from the built center.css (those it does not reference left out). */
export function centerFontUrls(css: string, pair: SiteFontPair, lang: 'ar' | 'en'): string[] {
  return CENTER_FONT_FILES[pair][lang].map((name) => fontFileUrl(css, name)).filter((u): u is string => !!u);
}

/** The body font file of `pair` in `lang` (the first preload), or null. */
export const centerFontUrl = (css: string, pair: SiteFontPair, lang: 'ar' | 'en'): string | null => centerFontUrls(css, pair, lang)[0] ?? null;
