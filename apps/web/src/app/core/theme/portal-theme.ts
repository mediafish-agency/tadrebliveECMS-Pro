import { DOCUMENT, Injectable, inject } from '@angular/core';
import { TUI_DARK_MODE } from '@taiga-ui/core';
import type { CenterThemeTokens, SiteButtonShape, SiteFontPair, SiteRadius, SiteShadow } from '@ecms/shared';

/**
 * OWNER: W6 (Phase 4). The student and guardian portal looks like the center's website (docs/SAAS-DESIGN.md §7,
 * docs/CONTRACTS.md «Phase 4» deviation 11): `PortalAuthConfig.theme` — the website's resolved theme tokens (Phase 3,
 * the default «إشارة» when the center never chose one) — becomes the portal's colours, font, corner style, button
 * shape and shadows. Applied ONLY while the portal shell is on screen (PortalTheme.apply → the returned release on the
 * shell's destroy): the staff app keeps its fixed tadreb.live identity (theme.service.ts, brands.ts) and never sees a
 * center colour.
 *
 * How: the values are set as inline custom properties on `<html>` — the element that declares Taiga's and the app's
 * tokens (`:root`) — so every token derived there (`--tui-typography-*`, `--ecms-font-*`) re-resolves with the
 * center's font, and Taiga's overlays (rendered under `<tui-root>`, outside the shell) get the same look. The center
 * websites are light: the portal forces Taiga's light mode while it is shown (a dark preference of a staff member's
 * device comes back when the shell goes).
 *
 * Plain values only: hex colours (the API validated them: checkCenterTheme at save, resolveCenterTheme at read) and the
 * listed enums mapped through the tables below — nothing free-form ever reaches CSS. The values of @ecms/shared
 * site/themes.ts are mirrored here on purpose: that module builds zod schemas at load, and the portal's chunks carry no
 * zod (site-kit/themes/center.ts and src/site/themes/_tokens.scss are the same tables, for the website).
 */

/** The corner radius per corner style (site-kit/themes/center.ts CENTER_RADIUS_PX); cards stop at 24px, controls at 12px. */
export const PORTAL_RADIUS_PX: Readonly<Record<SiteRadius, number>> = { none: 0, s: 6, m: 12, l: 18, pill: 999 };

/** The buttons' corners per the theme's button shape (src/site/themes/_variants.scss `[data-buttons]`). */
const BUTTON_RADIUS: Readonly<Record<SiteButtonShape, (r: number) => number>> = {
  square: (r) => Math.min(r, 4),
  rounded: (r) => Math.min(r, 14),
  pill: () => 999,
};

/** The font stacks of the website's font pairs (@ecms/shared SITE_FONT_STACKS). */
export const PORTAL_FONT_STACKS: Readonly<Record<SiteFontPair, string>> = {
  rubik: "'Rubik Variable', 'Rubik', system-ui, sans-serif",
  'ibm-plex-sans-arabic': "'IBM Plex Sans Arabic', system-ui, sans-serif",
  tajawal: "'Tajawal', system-ui, sans-serif",
};

/** Heading weight per font pair (site-kit CENTER_DISPLAY_WEIGHT: Tajawal reads best heavier). */
const DISPLAY_WEIGHT: Readonly<Record<SiteFontPair, number>> = { rubik: 600, 'ibm-plex-sans-arabic': 600, tajawal: 700 };

const HEX = /^#[0-9a-fA-F]{6}$/;

/** WCAG relative luminance of `#rrggbb` (@ecms/shared relativeLuminance). */
function luminance(hex: string): number {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

/** WCAG contrast ratio of two `#rrggbb` colours (1–21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** `a` mixed with `b` (`t` = the share of `b`, 0–1), as `#rrggbb`. */
export function mixHex(a: string, b: string, t: number): string {
  const c = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => Math.round(c(a, i) * (1 - t) + c(b, i) * t).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The primary colour as small TEXT on the page (links, the active tab's label, a number in a KPI): the website allows a
 * primary down to 3:1 on its surface (large text and icons), so for 13–16px text it is darkened toward the theme's ink
 * until it reaches AA 4.5:1 (most palettes are already there and stay exactly as chosen).
 */
export function readablePrimary(primary: string, surface: string, ink: string): string {
  if (contrast(primary, surface) >= 4.5) return primary;
  for (let t = 0.1; t < 1; t += 0.1) {
    const c = mixHex(primary, ink, t);
    if (contrast(c, surface) >= 4.5) return c;
  }
  return ink;
}

export interface PortalThemeLook {
  header: CenterThemeTokens['headerStyle'];
  buttons: SiteButtonShape;
  shadow: SiteShadow;
  font: SiteFontPair;
}

/** Whether the tokens are usable (hex colours + listed enums); anything else falls back to the staff identity. */
export function validPortalTheme(t: CenterThemeTokens | null | undefined): t is CenterThemeTokens {
  if (!t) return false;
  const colours = [t.primary, t.accent, t.surface, t.surface2, t.ink, t.muted, t.onPrimary, t.onAccent];
  return colours.every((c) => typeof c === 'string' && HEX.test(c))
    && t.radius in PORTAL_RADIUS_PX && t.fontPair in PORTAL_FONT_STACKS && t.buttonShape in BUTTON_RADIUS
    && ['solid', 'light', 'brand'].includes(t.headerStyle) && ['none', 'soft', 'lifted'].includes(t.shadow);
}

/**
 * The custom properties of a theme: Taiga's palette (accent-2 = the center's primary: the ONE call to action per screen,
 * `appearance="accent"`; accent-1 = the theme's ink: neutral buttons, checked controls; links in the readable primary),
 * the app's semantic tokens (`--ecms-*`, so shared widgets follow), the typography re-declared with the center's font,
 * the corners, and the portal's own `--portal-*` (header, primary text, tints).
 */
export function portalThemeVars(t: CenterThemeTokens): Record<string, string> {
  const r = PORTAL_RADIUS_PX[t.radius];
  const card = Math.min(r, 24);
  const ctl = Math.min(r, 12);
  const btn = BUTTON_RADIUS[t.buttonShape](r);
  const px = (n: number) => `${n}px`;
  const font = PORTAL_FONT_STACKS[t.fontPair];
  const weight = DISPLAY_WEIGHT[t.fontPair];
  const link = readablePrimary(t.primary, t.surface, t.ink);
  // the primary's 9% tint (avatars, icon tiles) and the primary as text on it, AA there too
  const tint = mixHex(t.surface, t.primary, 0.09);
  const onTint = readablePrimary(t.primary, tint, t.ink);
  const header = t.headerStyle === 'brand'
    ? { bg: t.primary, ink: t.onPrimary, line: 'transparent' }
    : t.headerStyle === 'light'
      ? { bg: t.surface2, ink: t.ink, line: 'transparent' }
      : { bg: t.surface, ink: t.ink, line: `color-mix(in srgb, ${t.ink} 12%, transparent)` };
  const ring = `0 0 0 1px color-mix(in srgb, ${t.ink} 8%, transparent)`;
  const elev1 = `${ring}, 0 1px 2px rgb(24 24 24 / 4%), 0 2px 8px -4px rgb(24 24 24 / 6%)`;
  const elev2 = `${ring}, 0 10px 28px -10px rgb(24 24 24 / 18%), 0 2px 6px -2px rgb(24 24 24 / 6%)`;
  const elev3 = `${ring}, 0 18px 44px -12px rgb(24 24 24 / 24%), 0 4px 12px -4px rgb(24 24 24 / 8%)`;
  const cardShadow = t.shadow === 'none' ? `0 0 0 1px color-mix(in srgb, ${t.ink} 12%, transparent)` : t.shadow === 'lifted' ? elev2 : elev1;
  return {
    // Taiga's palette
    '--tui-background-base': t.surface,
    '--tui-background-base-alt': t.surface2,
    '--tui-background-accent-1': t.ink,
    '--tui-background-accent-1-hover': mixHex(t.ink, '#ffffff', 0.15),
    '--tui-background-accent-1-pressed': mixHex(t.ink, '#000000', 0.15),
    '--tui-text-primary-on-accent-1': contrast('#ffffff', t.ink) >= contrast(t.surface, t.ink) ? '#ffffff' : t.surface,
    '--tui-background-accent-2': t.primary,
    '--tui-background-accent-2-hover': mixHex(t.primary, '#000000', 0.14),
    '--tui-background-accent-2-pressed': mixHex(t.primary, '#000000', 0.26),
    '--tui-text-primary-on-accent-2': t.onPrimary,
    '--tui-background-accent-opposite': t.ink,
    '--tui-text-primary': t.ink,
    '--tui-text-secondary': `color-mix(in srgb, ${t.ink} 72%, ${t.surface})`,
    '--tui-text-tertiary': t.muted,
    '--tui-text-action': link,
    '--tui-text-action-hover': mixHex(link, '#000000', 0.15),
    '--tui-border-normal': `color-mix(in srgb, ${t.ink} 16%, transparent)`,
    '--tui-border-hover': `color-mix(in srgb, ${t.ink} 30%, transparent)`,
    '--tui-border-focus': `color-mix(in srgb, ${t.ink} 75%, transparent)`,
    '--tui-service-selection-background': `color-mix(in srgb, ${t.primary} 16%, transparent)`,
    // typography: the family, and every token built on it (declared on :root, so they are declared again here)
    '--tui-typography-family-text': font,
    '--tui-typography-family-display': font,
    '--ecms-font': font,
    '--ecms-font-display': `${weight} 28px / 1.3 ${font}`,
    '--ecms-font-title': `${weight} 22px / 1.35 ${font}`,
    '--ecms-font-heading': `${weight} 16px / 1.5 ${font}`,
    '--ecms-font-subheading': `${weight} 14px / 1.5 ${font}`,
    '--ecms-font-body': `400 14px / 1.6 ${font}`,
    '--ecms-font-label': `500 13px / 1.5 ${font}`,
    '--ecms-font-caption': `400 12px / 1.5 ${font}`,
    '--ecms-font-overline': `500 12px / 1.4 ${font}`,
    '--ecms-font-kpi': `${weight} 28px / 1.2 ${font}`,
    // corners
    '--tui-radius-s': px(Math.min(ctl, 8)),
    '--tui-radius-m': px(btn === 999 ? 999 : ctl),
    '--tui-radius-l': px(card),
    '--ecms-radius-s': px(Math.min(ctl, 8)),
    '--ecms-radius-m': px(ctl),
    '--ecms-radius-l': px(card),
    '--ecms-radius-xl': px(Math.min(r, 24)),
    // the app's semantic tokens (shared widgets: empty states, skeletons, the number pipes' boxes)
    '--ecms-canvas': t.surface2,
    '--ecms-surface': t.surface,
    '--ecms-surface-2': `color-mix(in srgb, ${t.ink} 5%, ${t.surface})`,
    '--ecms-surface-3': `color-mix(in srgb, ${t.ink} 9%, ${t.surface})`,
    '--ecms-text': t.ink,
    '--ecms-text-2': `color-mix(in srgb, ${t.ink} 78%, ${t.surface})`,
    '--ecms-text-3': t.muted,
    '--ecms-border': `color-mix(in srgb, ${t.ink} 12%, transparent)`,
    '--ecms-border-strong': `color-mix(in srgb, ${t.ink} 26%, transparent)`,
    '--ecms-ink': t.ink,
    '--ecms-ink-soft': `color-mix(in srgb, ${t.ink} 8%, transparent)`,
    '--ecms-signal': t.primary,
    '--ecms-on-signal': t.onPrimary,
    '--ecms-signal-soft': `color-mix(in srgb, ${t.primary} 10%, ${t.surface})`,
    '--ecms-signal-ink': link,
    '--ecms-link': link,
    '--ecms-focus': `color-mix(in srgb, ${t.ink} 82%, transparent)`,
    '--ecms-ring': ring,
    '--ecms-elevation-1': elev1,
    '--ecms-elevation-2': elev2,
    '--ecms-elevation-3': elev3,
    // the portal's own
    '--portal-primary': t.primary,
    '--portal-on-primary': t.onPrimary,
    '--portal-primary-text': link,
    '--portal-primary-tint': tint,
    '--portal-primary-on-tint': onTint,
    '--portal-accent': t.accent,
    '--portal-on-accent': t.onAccent,
    '--portal-accent-tint': `color-mix(in srgb, ${t.accent} 14%, ${t.surface})`,
    '--portal-header-bg': header.bg,
    '--portal-header-ink': header.ink,
    '--portal-header-line': header.line,
    '--portal-btn-radius': px(btn),
    '--portal-card-radius': px(card),
    '--portal-card-shadow': cardShadow,
    '--portal-card-shadow-hover': t.shadow === 'none' ? `0 0 0 1px color-mix(in srgb, ${t.ink} 26%, transparent)` : t.shadow === 'lifted' ? elev3 : elev2,
    '--portal-display-weight': String(weight),
  };
}

/** The theme's fixed look (the `data-*` attributes the portal's own styles key on, like the website's `<html data-*>`). */
export function portalThemeLook(t: CenterThemeTokens): PortalThemeLook {
  return { header: t.headerStyle, buttons: t.buttonShape, shadow: t.shadow, font: t.fontPair };
}

/** Applies a center theme to the document while the portal is shown. */
@Injectable({ providedIn: 'root' })
export class PortalTheme {
  private doc = inject(DOCUMENT);
  private dark = inject(TUI_DARK_MODE);

  /**
   * Sets the theme (an invalid one is ignored: the portal keeps the app's look) and forces light mode. Returns the
   * release: every property removed, the previous colour scheme and dark mode back. Idempotent per call.
   */
  apply(tokens: CenterThemeTokens | null | undefined): () => void {
    const html = this.doc.documentElement;
    const vars = validPortalTheme(tokens) ? portalThemeVars(tokens) : {};
    for (const [k, v] of Object.entries(vars)) html.style.setProperty(k, v);
    const wasDark = this.dark();
    const scheme = html.style.colorScheme;
    if (wasDark) this.dark.set(false);
    html.style.colorScheme = 'light';
    html.classList.add('ecms-portal');
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const k of Object.keys(vars)) html.style.removeProperty(k);
      html.style.colorScheme = scheme;
      html.classList.remove('ecms-portal');
      if (wasDark) this.dark.set(true);
    };
  }
}
