/**
 * Pure data of the content screens (menu order, the footer's social profiles, the signup texts' fields), kept apart
 * from the components so specs read them without Angular.
 */
import type { CmsPageKind, SignupTextsGlobal, SocialGlobal } from '@ecms/shared';

export interface ContentNavItem {
  key: string;
  icon: string;
  /** the permission that shows the item */
  perm: string;
}

/** The content screens in menu order (docs/SAAS-DESIGN.md §9 Phase 1 SPA pages: /admin/content/…). */
export const CONTENT_NAV: readonly ContentNavItem[] = [
  { key: 'pages', icon: 'file-text', perm: 'cms:edit' },
  { key: 'blog', icon: 'newspaper', perm: 'cms:edit' },
  { key: 'help', icon: 'life-buoy', perm: 'cms:edit' },
  { key: 'media', icon: 'images', perm: 'media:manage' },
  { key: 'navigation', icon: 'menu', perm: 'cms:edit' },
  { key: 'announcement', icon: 'megaphone', perm: 'cms:edit' },
  { key: 'seo', icon: 'search', perm: 'cms:edit' },
  { key: 'redirects', icon: 'corner-up-right', perm: 'cms:edit' },
  { key: 'legal', icon: 'scale', perm: 'cms:edit' },
  { key: 'signup-texts', icon: 'user-plus', perm: 'cms:edit' },
  { key: 'consent-analytics', icon: 'cookie', perm: 'cms:edit' },
  { key: 'system-pages', icon: 'file-warning', perm: 'cms:edit' },
];

/** The social profiles in the footer, with their icons (Lucide has no brand marks: neutral icons + the name). */
export const SOCIAL_KEYS: readonly { key: keyof SocialGlobal; icon: string; example: string }[] = [
  { key: 'facebook', icon: 'thumbs-up', example: 'https://www.facebook.com/…' },
  { key: 'instagram', icon: 'camera', example: 'https://www.instagram.com/…' },
  { key: 'youtube', icon: 'circle-play', example: 'https://www.youtube.com/@…' },
  { key: 'linkedin', icon: 'briefcase-business', example: 'https://www.linkedin.com/company/…' },
  { key: 'tiktok', icon: 'music', example: 'https://www.tiktok.com/@…' },
  { key: 'x', icon: 'at-sign', example: 'https://x.com/…' },
];

export interface TextField {
  key: keyof SignupTextsGlobal;
  max: number;
  kind: 'text' | 'textarea';
  /** a hint under the field (i18n key) */
  hint?: string;
}

/** The fields in the order the wizard shows them, grouped (the API's limits: cms/globals-schema.ts). */
export const SIGNUP_TEXT_GROUPS: readonly { key: string; fields: readonly TextField[] }[] = [
  { key: 'header', fields: [{ key: 'headline', max: 120, kind: 'text' }, { key: 'subheadline', max: 300, kind: 'textarea' }] },
  {
    key: 'consents',
    fields: [
      { key: 'termsLabel', max: 200, kind: 'text', hint: 'cms.signupTexts.termsHint' },
      { key: 'privacyLabel', max: 200, kind: 'text', hint: 'cms.signupTexts.privacyHint' },
      { key: 'marketingLabel', max: 200, kind: 'text', hint: 'cms.signupTexts.marketingHint' },
    ],
  },
  {
    key: 'done',
    fields: [
      { key: 'successTitle', max: 120, kind: 'text' },
      { key: 'successText', max: 400, kind: 'textarea', hint: 'cms.signupTexts.successHint' },
      { key: 'assistedSuccessText', max: 400, kind: 'textarea', hint: 'cms.signupTexts.assistedHint' },
    ],
  },
];

/* ------------------------------------------------------------------ SEO defaults: the title template */

/** «{{page}} | {{site}}» with the two placeholders the renderer fills (an empty template = that default). */
export const TITLE_TEMPLATE_DEFAULT = '{{page}} | {{site}}';

/** A template keeps `{{page}}` (else every page would get the same title). */
export const titleTemplateOk = (t: string): boolean => !t.trim() || t.includes('{{page}}');

/**
 * The placeholders the site and the signup wizard fill in a text the owner writes: the SEO title template's
 * `{{page}}` / `{{site}}`, a consent label's `{{terms}}` / `{{privacy}}` (where the legal page's link goes) and the
 * assisted message's `{{phone}}`.
 */
export const CONTENT_TOKENS = ['page', 'site', 'terms', 'privacy', 'phone'] as const;

/**
 * The cms texts write those placeholders as `[page]`, `[terms]`…: Transloco would take `{{page}}` for its own param
 * (and a param whose value holds `{{page}}` is interpolated again and again: its transpiler re-scans what it
 * replaced), so the tokens are put in after translating.
 */
export const withTemplateTokens = (text: string): string =>
  text.replace(new RegExp(`\\[(${CONTENT_TOKENS.join('|')})\\]`, 'g'), (_, k: string) => `{{${k}}}`);

/** A text cut at its `{{terms}}` / `{{privacy}}` / `{{link}}` placeholder (the signup wizard puts the legal link there). */
export function linkSegments(text: string): { text: string; link: 'terms' | 'privacy' | 'link' | null }[] {
  const out: { text: string; link: 'terms' | 'privacy' | 'link' | null }[] = [];
  let last = 0;
  for (const m of text.matchAll(/\{\{\s*(terms|privacy|link)\s*\}\}/g)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), link: null });
    out.push({ text: '', link: m[1] as 'terms' | 'privacy' | 'link' });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), link: null });
  return out;
}

/* ------------------------------------------------------------------ page addresses on the platform site */

/**
 * Kinds a new page may have, with the address prefix ecms-site routes them under (@ecms/shared PLATFORM_SITE_PATHS:
 * a free page lives under /p/, a feature under /features/, a legal page under /legal/; the API refuses any other
 * address with cms_slug_invalid). The home, pricing, contact… pages exist once and are not created here.
 */
export const NEW_PAGE_KINDS: readonly { kind: CmsPageKind; prefix: string }[] = [
  { kind: 'standard', prefix: 'p/' },
  { kind: 'landing', prefix: 'p/' },
  { kind: 'feature', prefix: 'features/' },
  { kind: 'legal', prefix: 'legal/' },
];

/**
 * The address rule of a platform page (SiteEditorApi.pageAddress): the pages that exist once (home, the features
 * overview, pricing, demo, contact, about) and the error pages keep theirs; the others choose a slug under their prefix.
 */
export function platformPageAddress(kind: CmsPageKind): { fixed: true } | { fixed: false; prefix: string } {
  const p = NEW_PAGE_KINDS.find((k) => k.kind === kind);
  return p ? { fixed: false, prefix: p.prefix } : { fixed: true };
}
