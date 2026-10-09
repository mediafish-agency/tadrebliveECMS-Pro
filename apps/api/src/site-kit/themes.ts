/**
 * Theme tokens → CSS custom properties (docs/SAAS-DESIGN.md §1.1 "themes.ts": hex and enum values only). The platform
 * site renders with Signal Pro (site.scss `--sp-*` defaults, no inline theme); center sites (Phase 3) pass their
 * validated `SiteThemeTokens` and get one `:root{…}` rule. Nothing free-form ever reaches CSS: a value that is not a
 * `#rrggbb` colour or a listed enum is refused, and so is a palette whose text / background pairs miss WCAG AA.
 */
import {
  HEX_COLOR_RE, SITE_FONT_PAIRS, SITE_RADII, contrastRatio, meetsAA, type SiteFontPair, type SiteRadius, type SiteThemeTokens,
} from '@ecms/shared';

/** The text colour on `bg`: white or the theme's ink, whichever contrasts more (shared onColorFor, for any ink). */
const onColor = (bg: string, ink: string): string => (contrastRatio('#FFFFFF', bg) >= contrastRatio(ink, bg) ? '#FFFFFF' : ink);

const RADIUS_PX: Record<SiteRadius, string> = { none: '0px', s: '6px', m: '12px', l: '18px', pill: '999px' };
const FONT_STACKS: Record<SiteFontPair, string> = {
  rubik: "'Rubik Variable', 'Rubik', system-ui, sans-serif",
  'ibm-plex-sans-arabic': "'IBM Plex Sans Arabic', system-ui, sans-serif",
  tajawal: "'Tajawal', system-ui, sans-serif",
};

export interface ThemeIssue {
  token: keyof SiteThemeTokens | 'onPrimary';
  problem: 'invalid' | 'contrast';
}

/** Validation: every colour a hex, the enums known, text pairs AA (body text 4.5:1, the primary button 4.5:1). */
export function themeIssues(t: SiteThemeTokens): ThemeIssue[] {
  const issues: ThemeIssue[] = [];
  for (const k of ['primary', 'accent', 'surface', 'surface2', 'ink', 'muted'] as const) {
    if (typeof t[k] !== 'string' || !HEX_COLOR_RE.test(t[k])) issues.push({ token: k, problem: 'invalid' });
  }
  if (!(SITE_RADII as readonly string[]).includes(t.radius)) issues.push({ token: 'radius', problem: 'invalid' });
  if (!(SITE_FONT_PAIRS as readonly string[]).includes(t.fontPair)) issues.push({ token: 'fontPair', problem: 'invalid' });
  if (issues.length) return issues;
  if (!meetsAA(t.ink, t.surface)) issues.push({ token: 'ink', problem: 'contrast' });
  if (!meetsAA(t.muted, t.surface)) issues.push({ token: 'muted', problem: 'contrast' });
  if (contrastRatio(onColor(t.primary, t.ink), t.primary) < 4.5) issues.push({ token: 'onPrimary', problem: 'contrast' });
  return issues;
}

/** The `:root{…}` rule of a valid theme; null when themeIssues() finds anything. */
export function themeCss(t: SiteThemeTokens): string | null {
  if (themeIssues(t).length) return null;
  const vars: [string, string][] = [
    ['--s-primary', t.primary], ['--s-on-primary', onColor(t.primary, t.ink)], ['--s-accent', t.accent], ['--s-surface', t.surface],
    ['--s-surface-2', t.surface2], ['--s-ink', t.ink], ['--s-muted', t.muted], ['--s-radius', RADIUS_PX[t.radius]], ['--s-font', FONT_STACKS[t.fontPair]],
  ];
  return `:root{${vars.map(([k, v]) => `${k}:${v}`).join(';')}}`;
}
