/**
 * Pure data of the content screens (menu order, the footer's social profiles, the signup texts' fields), kept apart
 * from the components so specs read them without Angular.
 */
import type { SignupTextsGlobal, SocialGlobal } from '@ecms/shared';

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
      { key: 'termsLabel', max: 200, kind: 'text', hint: 'cms.signupTexts.legalHint' },
      { key: 'privacyLabel', max: 200, kind: 'text', hint: 'cms.signupTexts.legalHint' },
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
 * The cms texts write the placeholders as `[page]` / `[site]`: a Transloco param whose value holds `{{page}}` is
 * interpolated again and again (its transpiler re-scans what it replaced), so the tokens are put in after translating.
 */
export const withTemplateTokens = (text: string): string => text.replace(/\[(page|site)\]/g, (_, k: string) => `{{${k}}}`);
