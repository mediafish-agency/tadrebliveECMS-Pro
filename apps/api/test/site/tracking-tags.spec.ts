/**
 * The browser tags in the renderer (Phase 7, P7-B; docs/PHASE7-PLAN.md §B.4, §A.6, gates 1 and 4):
 *  - csp.ts: every non-tag policy is byte for byte the one before Phase 7 (pinned literally); a tag page adds exactly
 *    its enabled vendors' origins and `report-uri`;
 *  - the config block names tags only on the live platform site's TAG_PAGE_TYPES, while the settings carry ids
 *    (browserTags + A.1's invariant: store.ts) and the consent texts are version 2 or later — never in the preview,
 *    never on help / legal / signin / 404 / 500;
 *  - a tag page's headers (Permissions-Policy, report-only Trusted Types), none elsewhere; SRI on site.js;
 *  - the snapshot names tag ids only with browserTags on AND `tagsAllowed`;
 *  - site-tags.js's own event names equal the shared event map; site.js and site-tags.js stay within their budgets.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { transformSync } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLATFORM_SETTINGS, SITE_CONFIG_SCRIPT_ID, TAG_PAGE_TYPES, TRACKING_EVENT_MAP, emptyPageDoc, newSection, parsePageDoc, type CmsPageKind, type SitePageDoc,
  type SiteClientConfig,
} from '@ecms/shared';
import { renderPlatformPage, renderPlatformView, renderPreviewDocument, type PlatformRenderInput, type SitePageView, type SiteView } from '../../src/site-kit/api.js';
import { TAG_ORIGINS, buildCsp, tagPageHeaders } from '../../src/site-kit/csp.js';
import type { SiteSettingsView } from '../../src/site-kit/types.js';
import { loadWebAssets } from '../../src/site/assets.js';
import { buildSnapshot, tagIdsOf, type SiteData } from '../../src/site/store.js';

const S = DEFAULT_PLATFORM_SETTINGS;
const IDS = { ga4: 'G-ABC1234', gads: 'AW-1234567', meta: '1234567890', tiktok: 'C0TIKTOKPIXEL0000001' };
const SETTINGS: SiteSettingsView = { brand: S.brand, signupMode: S.signup.mode, lifecycle: S.lifecycle, collect: true, tags: IDS };
const CONSENT_V2 = {
  version: 2, title: { ar: 'ك', en: 'C' }, body: { ar: 'ك', en: 'C' }, acceptAll: { ar: 'ق', en: 'A' }, rejectAll: { ar: 'ر', en: 'R' }, customize: { ar: 'ت', en: 'C' },
  save: { ar: 'ح', en: 'S' }, necessary: { ar: 'ض', en: 'N' }, analytics: { ar: 'ق', en: 'A' }, marketing: { ar: 'إ', en: 'M' }, settingsLink: { ar: 'إ', en: 'S' },
};
const GLOBALS = { nav: null, footer: null, seoDefaults: null, announcement: null, consentTexts: CONSENT_V2, contact: null, social: null } as PlatformRenderInput['globals'];
const ASSETS = { css: '/site.css?v=11111111', js: '/site.js?v=22222222', jsIntegrity: 'sha384-SITEJS', tagsJs: '/site-tags.js?v=33333333', tagsJsIntegrity: 'sha384-TAGSJS' };

function doc(): SitePageDoc {
  const hero = newSection('hero', 'hero01');
  hero.data.title = { ar: 'مركزك التعليمي في نظام واحد', en: 'Your center, in one system' };
  const r = parsePageDoc({ ...emptyPageDoc(), sections: [hero] });
  if (!r.success) throw new Error(r.error.message);
  return r.data;
}
const page = (kind: CmsPageKind, slug = kind === 'home' ? 'home' : kind): SitePageView => ({ id: 1, slug, kind, title: { ar: 'ص', en: 'P' }, langs: ['ar'], doc: doc(), legalVersion: null, publishedAt: null });
const input = (p: SitePageView, over: Partial<PlatformRenderInput> = {}): PlatformRenderInput => ({
  lang: 'ar', path: '/', origin: 'https://ecms.tadreb.live', page: p, globals: GLOBALS, plans: { plans: [], vatRate: 0.14, currency: 'EGP' }, settings: SETTINGS,
  media: new Map(), assets: ASSETS, preview: false, csp: 'site', ...over,
});
const configOf = (html: string): SiteClientConfig => JSON.parse(new RegExp(`<script type="application/json" id="${SITE_CONFIG_SCRIPT_ID}">(.*?)</script>`).exec(html)![1]!) as SiteClientConfig;

describe('csp.ts: the non-tag policies are pinned (byte for byte Phase 6)', () => {
  const BASE = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'";
  const PINNED: [string, Parameters<typeof buildCsp>[1], string][] = [
    ['none', {}, `${BASE}; frame-ancestors 'none'; upgrade-insecure-requests`],
    ['youtube', { youtube: true }, `${BASE}; frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'; upgrade-insecure-requests`],
    ['map', { map: true }, `${BASE}; frame-src https://www.google.com; frame-ancestors 'none'; upgrade-insecure-requests`],
    ['both', { youtube: true, map: true }, `${BASE}; frame-src https://www.youtube-nocookie.com https://www.google.com; frame-ancestors 'none'; upgrade-insecure-requests`],
    ['signin', { formRedirect: 'https://*.ecms.tadreb.live' }, "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self' https://*.ecms.tadreb.live; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; upgrade-insecure-requests"],
    ['media', { mediaOrigin: 'https://bucket.fra1.cdn.digitaloceanspaces.com/ecms/media' }, "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://bucket.fra1.cdn.digitaloceanspaces.com; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; upgrade-insecure-requests"],
    ['http', { plainHttp: true }, `${BASE}; frame-ancestors 'none'`],
    ['all', { youtube: true, map: true, formRedirect: 'http://*.ecms.localhost:*', mediaOrigin: 'https://cdn.example', plainHttp: true },
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://cdn.example; font-src 'self'; connect-src 'self'; form-action 'self' http://*.ecms.localhost:*; base-uri 'none'; object-src 'none'; frame-src https://www.youtube-nocookie.com https://www.google.com; frame-ancestors 'none'"],
    // Phase 7 (P7-C): a self-hosted video file adds media-src only (the media CDN's origin when there is one)
    ['video file', { videoFile: true }, "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; upgrade-insecure-requests"],
    ['video file + media', { videoFile: true, mediaOrigin: 'https://cdn.example/ecms/media' }, "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://cdn.example; media-src 'self' https://cdn.example; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; upgrade-insecure-requests"],
    // tags named but none enabled: still a non-tag page
    ['no vendor', { tags: { ga4: false, gads: false, meta: false, tiktok: false } }, `${BASE}; frame-ancestors 'none'; upgrade-insecure-requests`],
    // Phase 9b («The CSP decision»): a /learn/<slug> page with a preview from another platform — the https scheme, alone
    ['embed', { embed: true }, `${BASE}; frame-src https:; frame-ancestors 'none'; upgrade-insecure-requests`],
    ['embed + youtube + map', { embed: true, youtube: true, map: true }, `${BASE}; frame-src https:; frame-ancestors 'none'; upgrade-insecure-requests`],
    ['embed: false', { embed: false, youtube: true }, `${BASE}; frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'; upgrade-insecure-requests`],
  ];
  it.each(PINNED)('%s', (_name, needs, expected) => {
    expect(buildCsp('site', needs)).toBe(expected);
    expect(tagPageHeaders(needs ?? {})).toEqual({});
  });
  it('preview', () => expect(buildCsp('preview')).toBe("sandbox allow-scripts allow-popups; frame-ancestors 'self'"));
});

describe('csp.ts: a tag page adds its enabled vendors only', () => {
  const directive = (csp: string, name: string) => csp.split('; ').find((d) => d.startsWith(`${name} `)) ?? '';
  it('Meta only: connect.facebook.net to scripts, www.facebook.com to connect / img, the report-uri; nothing of Google or TikTok', () => {
    const csp = buildCsp('site', { tags: { meta: true } });
    expect(directive(csp, 'script-src')).toBe("script-src 'self' https://connect.facebook.net");
    expect(directive(csp, 'connect-src')).toBe("connect-src 'self' https://www.facebook.com https://connect.facebook.net");
    expect(directive(csp, 'img-src')).toBe("img-src 'self' data: https://www.facebook.com");
    expect(csp).not.toMatch(/google|tiktok|frame-src/);
    expect(csp.endsWith('; report-uri /api/public/csp-report')).toBe(true);
    expect(csp).toContain("frame-ancestors 'none'");
  });
  it('every vendor: each directive the union of the table, deduplicated; frames merge with a facade\'s', () => {
    const csp = buildCsp('site', { tags: { ga4: true, gads: true, meta: true, tiktok: true }, youtube: true, mediaOrigin: 'https://cdn.example' });
    for (const [vendor, dirs] of Object.entries(TAG_ORIGINS)) {
      for (const [d, origins] of Object.entries(dirs)) for (const o of origins) expect(directive(csp, `${d}-src`), `${vendor} ${d} ${o}`).toContain(o);
    }
    const script = directive(csp, 'script-src').split(' ');
    expect(new Set(script).size).toBe(script.length);
    expect(directive(csp, 'frame-src')).toBe('frame-src https://www.youtube-nocookie.com https://td.doubleclick.net https://www.googletagmanager.com');
    expect(directive(csp, 'img-src').startsWith("img-src 'self' data: https://cdn.example ")).toBe(true);
    expect(csp).not.toMatch(/unsafe-eval|'unsafe-inline' https/);
    expect(directive(csp, 'script-src')).not.toContain('unsafe');
  });
  it('Phase 9b: a tag page with an embed preview — frame-src https: covers the vendors\' frames; nothing else changes', () => {
    const tags = { ga4: true, gads: true, meta: true, tiktok: true } as const;
    const withEmbed = buildCsp('site', { tags, youtube: true, embed: true, mediaOrigin: 'https://cdn.example' });
    const without = buildCsp('site', { tags, youtube: true, mediaOrigin: 'https://cdn.example' });
    expect(directive(withEmbed, 'frame-src')).toBe('frame-src https:');
    expect(withEmbed.replace('frame-src https:', 'X')).toBe(without.replace(directive(without, 'frame-src'), 'X'));
  });
  it('a tag page with a video file (P7-Q merge): media-src is the media origin only, never a vendor', () => {
    const csp = buildCsp('site', { tags: { ga4: true, gads: true, meta: true, tiktok: true }, videoFile: true, mediaOrigin: 'https://cdn.example' });
    expect(directive(csp, 'media-src')).toBe("media-src 'self' https://cdn.example");
    expect(directive(csp, 'script-src')).toContain('https://connect.facebook.net');
    expect(csp.endsWith('; report-uri /api/public/csp-report')).toBe(true);
  });
  it('the tag-page headers', () => {
    expect(tagPageHeaders({ tags: { tiktok: true } })).toEqual({
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      'Content-Security-Policy-Report-Only': "require-trusted-types-for 'script'; report-uri /api/public/csp-report",
    });
  });
});

describe('the config block names tags only where they may run', () => {
  it('a tag page: the ids, the SRI-pinned script, its CSP and headers', () => {
    const r = renderPlatformPage(input(page('pricing'), { path: '/pricing' }));
    expect(configOf(r.html).tags).toEqual({ src: '/site-tags.js?v=33333333', integrity: 'sha384-TAGSJS', ...IDS });
    expect(r.headers['Content-Security-Policy']).toContain('https://connect.facebook.net');
    expect(r.headers['Content-Security-Policy']).toContain('report-uri /api/public/csp-report');
    expect(r.headers['Permissions-Policy']).toBeDefined();
    expect(r.html).toContain('<script src="/site.js?v=22222222" defer integrity="sha384-SITEJS"></script>');
    // no vendor script in the HTML itself: site.js injects site-tags.js after consent
    expect(r.html).not.toMatch(/googletagmanager|fbevents|analytics\.tiktok|<script src="\/site-tags/);
  });

  it('every TAG_PAGE_TYPES kind carries them; legal, 404 and 500 never', () => {
    const kinds: [CmsPageKind, boolean][] = [
      ['home', true], ['features', true], ['feature', true], ['pricing', true], ['about', true], ['landing', true], ['standard', true], ['demo', true], ['contact', true],
      ['legal', false], ['system_404', false], ['system_500', false],
    ];
    for (const [kind, tags] of kinds) {
      const r = renderPlatformPage(input(page(kind)));
      expect(!!configOf(r.html).tags, kind).toBe(tags);
      expect(r.headers['Content-Security-Policy'].includes('report-uri'), kind).toBe(tags);
      expect('Permissions-Policy' in r.headers, kind).toBe(tags);
    }
    expect(TAG_PAGE_TYPES).not.toContain('legal');
  });

  it('the site\'s own views: blog yes; help, signin, find, 404, 500 never', () => {
    const { page: _p, ...rest } = input(page('home'));
    const views: [SiteView, boolean][] = [
      [{ kind: 'blog-index', page: 1 }, true], [{ kind: 'help-hub' }, false], [{ kind: 'signin', find: false, baseDomain: 'ecms.tadreb.live' }, false],
      [{ kind: 'signin', find: true, baseDomain: 'ecms.tadreb.live' }, false], [{ kind: 'not-found' }, false], [{ kind: 'error' }, false],
      [{ kind: 'help-search', q: 'x', results: [] }, false],
    ];
    for (const [view, tags] of views) {
      const r = renderPlatformView({ ...rest, view, baseDomain: 'ecms.tadreb.live' });
      expect(!!configOf(r.html).tags, view.kind).toBe(tags);
      expect(r.headers['Content-Security-Policy'].includes('facebook'), view.kind).toBe(tags);
    }
  });

  it('never in the preview; never without ids (browserTags off, or the console still on this host); never under consent texts before v2', () => {
    const p = page('home');
    const preview = renderPreviewDocument({ ...input(p), preview: true, csp: 'preview' });
    expect(configOf(preview.html).tags).toBeUndefined();
    expect(preview.html).not.toContain('site-tags');
    expect(configOf(renderPlatformPage(input(p, { settings: { ...SETTINGS, tags: null } })).html).tags).toBeUndefined();
    const v1 = renderPlatformPage(input(p, { globals: { ...GLOBALS, consentTexts: { ...CONSENT_V2, version: 1 } } }));
    expect(configOf(v1.html).tags).toBeUndefined();
    expect(v1.headers['Content-Security-Policy']).not.toContain('facebook');
    // the built-in texts (no published consent_texts) are version 2: they name the vendors
    const builtIn = renderPlatformPage(input(p, { globals: { ...GLOBALS, consentTexts: null } }));
    expect(configOf(builtIn.html)).toMatchObject({ consent: { version: 2 }, tags: { meta: IDS.meta } });
  });

  it('only the enabled vendors\' ids and origins', () => {
    const r = renderPlatformPage(input(page('home'), { settings: { ...SETTINGS, tags: { ga4: IDS.ga4 } } }));
    expect(configOf(r.html).tags).toEqual({ src: ASSETS.tagsJs, integrity: ASSETS.tagsJsIntegrity, ga4: IDS.ga4 });
    expect(r.headers['Content-Security-Policy']).toContain('googletagmanager');
    expect(r.headers['Content-Security-Policy']).not.toMatch(/facebook|tiktok|doubleclick/);
  });
});

describe('the snapshot: tag ids only with browserTags on AND the process allowing tags (A.1)', () => {
  const data = (analytics: unknown): SiteData => ({ epoch: 1, pages: [], globals: [], posts: [], categories: [], redirects: [], media: [], plans: [], settings: [{ key: 'analytics', value: analytics }] });
  const on = { ...S.analytics, ga4Id: IDS.ga4, ga4Enabled: true, pixelId: IDS.meta, metaEnabled: true, tiktokPixelId: IDS.tiktok, tiktokEnabled: false, browserTags: true };
  it('browserTags + tagsAllowed → the enabled ids', () => {
    expect(buildSnapshot(data(on), 0, { tagsAllowed: true }).settings.tags).toEqual({ ga4: IDS.ga4, meta: IDS.meta });
    expect(buildSnapshot(data(on), 0, { tagsAllowed: false }).settings.tags).toBeNull();
    expect(buildSnapshot(data(on), 0).settings.tags).toBeNull();
    expect(buildSnapshot(data({ ...on, browserTags: false }), 0, { tagsAllowed: true }).settings.tags).toBeNull();
    // a Phase 6 row (no Phase 7 field) parses with the defaults: no tags
    expect(buildSnapshot(data({ ga4Id: IDS.ga4, pixelId: null, ga4Enabled: true, metaEnabled: false }), 0, { tagsAllowed: true }).settings).toMatchObject({ tags: null, collect: true });
    expect(tagIdsOf({ ...on, ga4Enabled: false, metaEnabled: false }, true)).toBeNull();
  });
});

describe('site-tags.js and site.js', () => {
  const src = (f: string) => readFileSync(fileURLToPath(new URL(`../../../web/src/site/${f}`, import.meta.url)), 'utf8');
  it('site-tags.js names every browser event as the shared map does', () => {
    const block = /const NAMES = (\{[\s\S]*?\n {2}\});/.exec(src('site-tags.js'))![1]!;
    const names = Function(`return (${block});`)() as Record<string, { gtag: string | null; meta: string | null; tiktok: string | null }>;
    const expected = Object.fromEntries(Object.entries(TRACKING_EVENT_MAP).filter(([, s]) => s.browser).map(([k, s]) => [k, s.browser]));
    expect(names).toEqual(expected);
  });
  it('no vendor bootstrap outside site-tags.js; consent mode default denied; cookie_domain none; no automatic Meta events', () => {
    const tags = src('site-tags.js');
    expect(tags).toContain("cookie_domain: 'none'");
    expect(tags).toMatch(/'consent', 'default', \{ ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied'/);
    expect(tags).toContain("n('set', 'autoConfig', false, tags.meta)");
    expect(tags).toContain('send_page_view: false');
    expect(src('site.js')).not.toMatch(/googletagmanager|fbevents|analytics\.tiktok/);
  });
  it('the gzip budgets (§1.7, gate 6): site.js ≤ 15 KB, site-tags.js ≤ 6 KB — the built bundle, else the source minified as the build does', () => {
    const dist = fileURLToPath(new URL('../../../web/dist/web/browser/', import.meta.url));
    for (const [f, max] of [['site.js', 15 * 1024], ['site-tags.js', 6 * 1024]] as const) {
      const path = `${dist}${f}`;
      const bytes = existsSync(path) ? readFileSync(path) : Buffer.from(transformSync(src(f), { minify: true, target: 'es2022' }).code);
      expect(gzipSync(bytes).byteLength, f).toBeLessThanOrEqual(max);
    }
  });
});

describe('the SRI-pinned bundles under their content address (P7-Q: no deploy window serves other bytes than the SRI)', () => {
  const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
  const web = () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecms-web-'));
    writeFileSync(join(dir, 'site.css'), 'body{}');
    writeFileSync(join(dir, 'site.js'), 'console.log("site v2");');
    writeFileSync(join(dir, 'site-tags.js'), 'console.log("tags v2");');
    return dir;
  };
  const h8 = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 8);
  const sri384 = (s: string) => `sha384-${createHash('sha384').update(s).digest('base64')}`;

  it('a bare build links ?v= (as before); after scripts/site-bundles.mjs, the addresses with the same SRI', () => {
    const dir = web();
    try {
      let a = loadWebAssets(dir).urls;
      expect(a.js).toBe(`/site.js?v=${h8('console.log("site v2");')}`);
      expect(a.tagsJs).toBe(`/site-tags.js?v=${h8('console.log("tags v2");')}`);
      const r = spawnSync(process.execPath, [join(ROOT, 'scripts/site-bundles.mjs'), dir], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      a = loadWebAssets(dir).urls;
      expect(a.js).toBe(`/site-${h8('console.log("site v2");')}.js`);
      expect(a.tagsJs).toBe(`/site-tags-${h8('console.log("tags v2");')}.js`);
      // the address's bytes are the ones its integrity names
      expect(sri384(readFileSync(join(dir, a.js.slice(1)), 'utf8'))).toBe(a.jsIntegrity);
      expect(sri384(readFileSync(join(dir, a.tagsJs!.slice(1)), 'utf8'))).toBe(a.tagsJsIntegrity);
      // the centers link the same site.js
      expect(loadWebAssets(dir).center?.js).toBe(a.js);
      // a copy whose bytes differ (never made by the script) is not trusted: back to ?v=
      writeFileSync(join(dir, a.js.slice(1)), 'tampered');
      expect(loadWebAssets(dir).urls.js).toBe(`/site.js?v=${h8('console.log("site v2");')}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('site.js\'s Trusted Types policy admits the address of site-tags.js (and only same-origin site-tags paths)', () => {
    const re = /createScriptURL: \(\/\*\* @type \{string\} \*\/ u\) => \((\/.*\/)\.test\(u\)/.exec(readFileSync(join(ROOT, 'apps/web/src/site/site.js'), 'utf8'))![1]!;
    const policy = Function(`return ${re};`)() as RegExp;
    for (const ok of ['/site-tags.js', '/site-tags.js?v=0a1b2c3d', '/site-tags-0a1b2c3d.js']) expect(policy.test(ok), ok).toBe(true);
    for (const bad of ['/site-tags-0a1b2c3.js', 'https://x.test/site-tags-0a1b2c3d.js', '/site-tags-0a1b2c3d.js?x', '//evil/site-tags.js', '/site.js']) expect(policy.test(bad), bad).toBe(false);
  });

  it('deploy.sh carries the live release\'s pair by the same address (sha256, first 8 hex)', () => {
    const deploy = readFileSync(join(ROOT, 'scripts/deploy.sh'), 'utf8');
    expect(deploy).toContain('h=$(sha256sum "$from/web/$f" | cut -c1-8); name=${f%.js}-$h.js');
    expect(deploy).toMatch(/activate\(\) \{\n {2}carry_bundles "\$1"\n {2}ln -sfn "\$1" "\$CUR_LINK"/);
  });
});
