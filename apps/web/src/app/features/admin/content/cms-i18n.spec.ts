/**
 * The `cms` translation scope (public/i18n/cms/{ar,en}.json) covers every key the CMS screens and the site editor use:
 * the literal keys found in the sources, and the keys they build at run time (status chips, save states, tabs,
 * page kinds, publish issue codes…). Arabic and English have the same keys.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_SETTABLE_SECRET_KEYS, CMS_PAGE_KINDS, CMS_PUBLISH_STATES, MARKDOWN_TOOLBAR, SECTION_BACKGROUNDS, SECTION_SPACINGS, VERIFICATION_META_NAMES,
} from '@ecms/shared';
import { PREVIEW_DEVICES } from '../../../shared/site-editor/preview';
import { CONTENT_NAV, CONTENT_TOKENS, SIGNUP_TEXT_GROUPS, SOCIAL_KEYS, linkSegments, withTemplateTokens } from './content-meta';

const APP = resolve(__dirname, '../../..');
const I18N = resolve(APP, '../../public/i18n/cms');
const load = (lang: string) => JSON.parse(readFileSync(join(I18N, `${lang}.json`), 'utf8')) as Record<string, unknown>;

function flatten(o: unknown, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out.set(key, v);
    else for (const [kk, vv] of flatten(v, key)) out.set(kk, vv);
  }
  return out;
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? sources(p) : n.endsWith('.ts') && !n.endsWith('.spec.ts') ? [p] : [];
  });
}

/** `'cms.x.y'` literals of the sources (a key ending with '.' or '_' is a prefix completed at run time). */
function literalKeys(): Set<string> {
  const keys = new Set<string>();
  for (const f of [...sources(join(APP, 'shared/site-editor')), ...sources(join(APP, 'features/admin/content'))]) {
    for (const m of readFileSync(f, 'utf8').matchAll(/'cms\.([A-Za-z0-9_.-]+)'/g)) {
      if (!/[._]$/.test(m[1]!)) keys.add(m[1]!);
    }
  }
  return keys;
}

/** The keys built at run time from a prefix and a value. */
function builtKeys(): string[] {
  const langs = ['ar', 'en'];
  return [
    ...CONTENT_NAV.map((n) => `nav.${n.key}`),
    ...CMS_PUBLISH_STATES.map((s) => `status.${s}`),
    ...['idle', 'dirty', 'saving', 'saved', 'error', 'stale', 'invalid'].map((s) => `save.${s}`),
    ...langs.flatMap((l) => ['complete', 'missing'].map((s) => `dots.${l}.${s}`)),
    ...['outline', 'preview', 'inspector'].map((p) => `editor.pane.${p}`),
    ...langs.flatMap((l) => [`outline.hiddenIn.${l}`, `inspector.in.${l}`, `inspector.showIn.${l}`]),
    'inspector.in.both',
    ...['content', 'design', 'visibility', 'page', 'seo'].map((t) => `inspector.tab.${t}`),
    ...SECTION_BACKGROUNDS.map((b) => `inspector.bg_${b}`),
    ...SECTION_SPACINGS.map((s) => `inspector.spacing_${s}`),
    ...CMS_PAGE_KINDS.map((k) => `kinds.${k}`),
    ...['header', 'footer', 'both'].map((k) => `pages.inMenus.${k}`),
    ...PREVIEW_DEVICES.map((d) => `preview.devices.${d}`),
    ...['page', 'url', 'anchor'].map((t) => `link.tab.${t}`),
    ...['signup', 'signin', 'blog', 'help'].map((b) => `link.builtIn.${b}`),
    ...MARKDOWN_TOOLBAR.map((a) => `md.${a}`),
    ...['unsupported', 'unreadable', 'too_large'].map((c) => `media.prepare.${c}`),
    ...['required', 'too_long', 'alt_missing', 'link_broken', 'link_unsafe', 'seo_title_long', 'seo_description_long'].map((c) => `publish.issue.${c}`),
    ...['header', 'footer', 'contact', 'social'].map((t) => `navigation.tab.${t}`),
    ...SOCIAL_KEYS.map((s) => `social.${s.key}`),
    ...SIGNUP_TEXT_GROUPS.flatMap((g) => [`signupTexts.group.${g.key}`, ...g.fields.flatMap((f) => [`signupTexts.f.${f.key}`, ...(f.hint ? [f.hint.slice(4)] : [])])]),
    ...['consent', 'analytics'].map((t) => `consent.tab.${t}`),
    ...['title', 'body', 'acceptAll', 'rejectAll', 'customize', 'save', 'necessary', 'analytics', 'marketing', 'settingsLink'].map((f) => `consent.f.${f}`),
    ...ADMIN_SETTABLE_SECRET_KEYS.map((k) => `analytics.secret.${k.replace(/[^a-z0-9]/g, '_')}`),
    ...VERIFICATION_META_NAMES.map((n) => `seoDefaults.tag.${n.replace(/[^a-z]/g, '')}`),
    ...['301', '302'].flatMap((c) => [`redirects.codeName.${c}`, `redirects.codeHint.${c}`]),
    ...['required', 'invalid', 'home'].map((e) => `redirects.fromError.${e}`),
    ...['required', 'invalid', 'same'].map((e) => `redirects.toError.${e}`),
    ...['404', '500'].map((c) => `system.when.${c}`),
    ...['blog', 'help'].flatMap((k) => [`posts.title.${k}`, `posts.subtitle.${k}`, `posts.new.${k}`, `post.kind.${k}`]),
    ...['posts', 'categories'].map((t) => `posts.tab.${t}`),
    ...['content', 'settings', 'seo'].map((t) => `post.tab.${t}`),
    ...['edit', 'preview'].map((p) => `post.pane.${p}`),
  ];
}

describe('cms translation scope', () => {
  const ar = flatten(load('ar'));
  const en = flatten(load('en'));

  it('Arabic and English have the same keys', () => {
    expect([...ar.keys()].filter((k) => !en.has(k))).toEqual([]);
    expect([...en.keys()].filter((k) => !ar.has(k))).toEqual([]);
  });

  it('every key the sources use exists', () => {
    const missing = [...literalKeys(), ...builtKeys()].filter((k) => !ar.has(k));
    expect(missing).toEqual([]);
  });

  it('writes the content placeholders as [page], [terms]…: Transloco would take {{page}} for its own param (and loop on it)', () => {
    const re = new RegExp(`\\{\\{\\s*(${CONTENT_TOKENS.join('|')})\\s*\\}\\}`);
    for (const [k, v] of [...ar, ...en]) expect(re.test(v), k).toBe(false);
    expect(withTemplateTokens(ar.get('seoDefaults.titleTemplateInvalid')!)).toContain('{{page}}');
    expect(withTemplateTokens(en.get('signupTexts.termsHint')!)).toContain('{{terms}}');
  });

  it('cuts a consent label at its legal link placeholder', () => {
    expect(linkSegments('أوافق على {{terms}}.')).toEqual([{ text: 'أوافق على ', link: null }, { text: '', link: 'terms' }, { text: '.', link: null }]);
    expect(linkSegments('{{ privacy }}')).toEqual([{ text: '', link: 'privacy' }]);
    expect(linkSegments('بدون رابط')).toEqual([{ text: 'بدون رابط', link: null }]);
  });

  it('no empty texts, and the same {{params}} in both languages', () => {
    for (const [k, v] of ar) {
      expect(v.trim(), k).not.toBe('');
      const params = (s: string) => [...s.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();
      expect(params(v), k).toEqual(params(en.get(k) ?? ''));
    }
  });
});
