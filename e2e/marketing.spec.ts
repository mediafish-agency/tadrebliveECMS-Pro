/**
 * The marketing site through the front door (docs/SAAS-DESIGN.md §1.5–1.7, §9 Phase 1 tests; docs/SITE.md):
 *  1. every URL of /sitemap.xml, Arabic and English, answers 200 from ecms-site (`X-ECMS-Renderer: site`) with the
 *     production CSP and loads in Chromium with 0 console errors (CSP violations included); `<html lang dir>`, the
 *     canonical (the sitemap's own URL), hreflang ar-EG / en / x-default, and every JSON-LD block is valid JSON with a
 *     schema.org context;
 *  2. real 404s (ecms-site's own page, never cached), a trailing slash → 301, `www` → 308 to the apex;
 *  3. consent: «رفض الكل» → no `_ecms_cid` and no /api/public/collect; «قبول الكل» → `_ecms_cid` and a page_view;
 *     withdrawal from the footer link deletes `_ecms_cid` again (the platform's analytics switched on for this file);
 *  4. no request to a Google or Meta host, ever (and nothing third-party at all);
 *  5. the lead form creates a lead: with JS (the time trap and its retry, the success panel, the lead's `generate_lead`
 *     id in the answer — Phase 7: the server sends that event itself; no collect beacon for it any more — after
 *     consent) and without JS (the 303 back to `?sent=1`).
 */
import { expect, test, type Page } from '@playwright/test';
import { API, CONSENT_COOKIE, ANALYTICS_CID_COOKIE, SITE_RENDERER_HEADER, type LeadKind, type PlatformBadges } from '@ecms/shared';
import { DOOR, freshPage, ownerApi, requestsTo, seeBeaconBodies, setPlatformSetting, shownMobile, uniqueMobile, type Watch } from './helpers/door.js';

test.describe.configure({ mode: 'serial' });

/** Production renders canonical URLs at https://<PLATFORM_HOST>; the door serves the same paths on plain http. */
const atDoor = (loc: string): string => DOOR.url + new URL(loc).pathname + new URL(loc).search;
const PROD_ORIGIN = `https://${new URL(DOOR.url).hostname}`;

/** The JSON-LD a page type must carry (§1.5): the home, pricing, blog posts and help articles. */
function jsonLdTypesFor(path: string): string[] {
  const p = path.replace(/^\/en(?=\/|$)/, '') || '/';
  if (p === '/') return ['Organization', 'WebSite', 'SoftwareApplication'];
  if (p === '/pricing') return ['SoftwareApplication'];
  if (/^\/blog\/(?!tag\/)[^/]+$/.test(p)) return ['BlogPosting', 'BreadcrumbList'];
  if (/^\/help\/[^/]+\/[^/]+$/.test(p)) return ['BreadcrumbList'];
  return [];
}

interface Analytics { ga4Id: string | null; pixelId: string | null; ga4Enabled: boolean; metaEnabled: boolean }
let analyticsBefore: Analytics | null = null;
const watches: Watch[] = [];

/** The page's site.js config (`#ecms-site`). */
const siteConfig = (page: Page) => page.locator('#ecms-site').evaluate((el) => JSON.parse(el.textContent ?? '{}') as { collect: boolean; lang: string; pageType: string; consent: { version: number } });

interface CollectBody { event: string; page: string; cid: string | null; consent: { analytics: boolean; marketing: boolean } }

const cookie = async (page: Page, name: string) => (await page.context().cookies()).find((c) => c.name === name)?.value;

test.afterAll(async () => {
  if (analyticsBefore) {
    const owner = await ownerApi();
    await setPlatformSetting<Analytics>(owner, 'analytics', () => analyticsBefore!);
  }
  const google = watches.flatMap((w) => w.googleOrMeta);
  expect(google, 'requests to Google / Meta hosts').toEqual([]);
});

test('every sitemap URL, Arabic and English: 200 from ecms-site, the production CSP, 0 console errors, SEO tags', async ({ browser, request }) => {
  test.setTimeout(5 * 60_000);
  const xml = await (await request.get(`${DOOR.url}/sitemap.xml`)).text();
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
  expect(locs.length, 'sitemap URLs').toBeGreaterThan(20);
  expect(locs.some((l) => new URL(l).pathname === '/en'), 'the English home in the sitemap').toBe(true);
  for (const loc of locs) expect(loc.startsWith(`${PROD_ORIGIN}/`), `sitemap loc ${loc} on the platform origin`).toBe(true);

  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  const failures: string[] = [];
  for (const loc of locs) {
    const path = new URL(loc).pathname;
    const before = w.errors.length;
    const res = await page.goto(atDoor(loc), { waitUntil: 'load' });
    const h = res?.headers() ?? {};
    const en = path === '/en' || path.startsWith('/en/');
    const problems: string[] = [];
    if (res?.status() !== 200) problems.push(`status ${res?.status()}`);
    if (h[SITE_RENDERER_HEADER.toLowerCase()] !== 'site') problems.push('no X-ECMS-Renderer: site');
    const csp = h['content-security-policy'] ?? '';
    if (!csp.includes("script-src 'self'") || !csp.includes("default-src 'self'") || /unsafe-eval/.test(csp)) problems.push(`CSP «${csp}»`);
    const seo = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      dir: document.documentElement.dir,
      canonical: document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.getAttribute('href') ?? null,
      alternates: [...document.querySelectorAll<HTMLLinkElement>('link[rel="alternate"][hreflang]')].map((l) => `${l.hreflang} ${l.getAttribute('href')}`),
      jsonld: [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? ''),
      title: document.title,
      description: document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content ?? '',
      // a template placeholder left in what a visitor reads, hidden panels included (the forms' success texts)
      placeholders: [...document.body.querySelectorAll('*:not(script):not(style):not(template)')].flatMap((el) => [...el.childNodes])
        .filter((n) => n.nodeType === 3 && /\{\{\s*\w+\s*\}\}/.test(n.textContent ?? '')).map((n) => (n.textContent ?? '').trim().slice(0, 80)),
    }));
    if (seo.placeholders.length) problems.push(`unfilled placeholders: ${seo.placeholders.join(' | ')}`);
    if (seo.lang !== (en ? 'en' : 'ar') || seo.dir !== (en ? 'ltr' : 'rtl')) problems.push(`html lang=${seo.lang} dir=${seo.dir}`);
    if (seo.canonical !== loc) problems.push(`canonical ${seo.canonical}`);
    const langs = seo.alternates.map((a) => a.split(' ')[0]);
    for (const l of ['ar-EG', 'en', 'x-default']) if (!langs.includes(l)) problems.push(`no hreflang ${l}`);
    if (!seo.alternates.some((a) => a === `${en ? 'en' : 'ar-EG'} ${loc}`)) problems.push(`no hreflang naming the page itself (${seo.alternates.join(' | ')})`);
    if (!seo.title.trim() || !seo.description.trim()) problems.push('empty title or description');
    const types: string[] = [];
    for (const block of seo.jsonld) {
      try {
        const data = JSON.parse(block) as { '@context'?: string; '@type'?: string; '@graph'?: { '@type'?: string }[] };
        if (data['@context'] !== 'https://schema.org') problems.push(`JSON-LD @context ${String(data['@context'])}`);
        for (const item of data['@graph'] ?? [data]) if (item['@type']) types.push(item['@type']);
      } catch (e) {
        problems.push(`JSON-LD is not JSON: ${String(e)}`);
      }
    }
    for (const t of jsonLdTypesFor(path)) if (!types.includes(t)) problems.push(`no JSON-LD ${t} (has ${types.join(', ') || 'none'})`);
    if (w.errors.length > before) problems.push(`console: ${w.errors.slice(before).join(' / ')}`);
    if (problems.length) failures.push(`${path}: ${problems.join('; ')}`);
  }
  expect(failures, `${failures.length} of ${locs.length} sitemap pages`).toEqual([]);
  expect(w.thirdParty, 'third-party requests').toEqual([]);
  await ctx.close();
});

test('real 404s, a trailing slash → 301, www → 308; robots.txt keeps the console out', async ({ request }) => {
  for (const path of ['/this-page-does-not-exist', '/en/this-page-does-not-exist', '/blog/no-such-post', '/features/nope']) {
    const res = await request.get(`${DOOR.url}${path}`, { maxRedirects: 0 });
    expect(res.status(), path).toBe(404);
    expect(res.headers()[SITE_RENDERER_HEADER.toLowerCase()], path).toBe('site');
    expect(res.headers()['cache-control'], `${path} is never cached`).toMatch(/no-store/);
    const html = await res.text();
    expect(html, path).toContain(`lang="${path.startsWith('/en/') ? 'en' : 'ar'}"`);
    expect(html, `${path}: noindex`).toContain('<meta name="robots" content="noindex">');
  }
  const slash = await request.get(`${DOOR.url}/pricing/?utm_source=e2e`, { maxRedirects: 0 });
  expect(slash.status()).toBe(301);
  expect(slash.headers()['location']).toMatch(/\/pricing\?utm_source=e2e$/);

  const www = new URL(DOOR.url);
  www.hostname = `www.${www.hostname}`;
  const wwwRes = await request.get(`${www.toString().replace(/\/$/, '')}/pricing?x=1`, { maxRedirects: 0 });
  expect(wwwRes.status()).toBe(308);
  expect(wwwRes.headers()['location']).toBe(`${DOOR.url}/pricing?x=1`);

  // noindex pages (the legal drafts until the lawyer's review, the find view) say so and stay out of the sitemap
  const sitemap = await (await request.get(`${DOOR.url}/sitemap.xml`)).text();
  for (const path of ['/legal/privacy', '/legal/terms', '/en/legal/cookies', '/signin?find=1']) {
    const res = await request.get(`${DOOR.url}${path}`);
    expect(res.status(), path).toBe(200);
    expect(res.headers()['x-robots-tag'], path).toMatch(/noindex/);
    expect(await res.text(), path).toContain('<meta name="robots" content="noindex">');
    expect(sitemap, `${path} not in the sitemap`).not.toContain(`<loc>${PROD_ORIGIN}${path}</loc>`);
  }
  const robots = await (await request.get(`${DOOR.url}/robots.txt`)).text();
  for (const line of ['Disallow: /admin', 'Disallow: /signup', 'Disallow: /api', 'Disallow: /__preview']) expect(robots).toContain(line);
  expect(robots).toContain(`Sitemap: ${PROD_ORIGIN}/sitemap.xml`);
});

/** R5 (2026-10-22): the seed publishes the consent texts version 2 (the vendors named); a stored choice names its version. */
const CONSENT_VERSION = 2;

test.describe('consent and the first-party analytics relay', () => {
  test.beforeAll(async ({ request }) => {
    const owner = await ownerApi();
    analyticsBefore = await setPlatformSetting<Analytics>(owner, 'analytics', (v) => ({ ...v, ga4Id: 'G-E2ETEST01', ga4Enabled: true }));
    // the settings write bumps the site epoch and purges ecms-site: the pages say `collect: true` within seconds
    await expect.poll(async () => {
      const html = await (await request.get(`${DOOR.url}/pricing`)).text();
      return /"collect":true/.test(html);
    }, { timeout: 20_000, message: 'ecms-site picks up the analytics switch' }).toBe(true);
  });

  test('«رفض الكل»: the choice is stored, no _ecms_cid, nothing collected on this page or the next', async ({ browser }) => {
    const { page, ctx, w } = await freshPage(browser);
    watches.push(w);
    await page.goto(`${DOOR.url}/`);
    expect((await siteConfig(page)).collect).toBe(true);
    expect((await siteConfig(page)).consent.version).toBe(CONSENT_VERSION);
    const banner = page.locator('[data-consent-banner]');
    await expect(banner).toBeVisible();
    // three choices of equal weight
    const buttons = banner.locator('[data-consent]');
    await expect(buttons).toHaveCount(3);
    const classes = await buttons.evaluateAll((bs) => bs.map((b) => b.className));
    expect(new Set(classes).size, 'the three consent buttons look the same').toBe(1);

    await banner.locator('[data-consent="reject"]').click();
    await expect(banner).toBeHidden();
    expect(await cookie(page, CONSENT_COOKIE)).toMatch(new RegExp(`^v${CONSENT_VERSION}\\.00\\.\\d+$`));
    expect(await cookie(page, ANALYTICS_CID_COOKIE)).toBeUndefined();

    await page.goto(`${DOOR.url}/pricing`);
    await expect(page.locator('[data-consent-banner]')).toBeHidden();
    await page.waitForTimeout(1_000);
    expect(requestsTo(w, API.publicSite.collect), 'collect calls after «رفض الكل»').toEqual([]);
    expect(await cookie(page, ANALYTICS_CID_COOKIE)).toBeUndefined();
    expect(w.errors).toEqual([]);
    expect(w.thirdParty).toEqual([]);
    await ctx.close();
  });

  test('R5: a choice stored under the version-1 texts asks again — the banner shows, nothing is collected until the visitor answers', async ({ browser }) => {
    const { page, ctx, w } = await freshPage(browser);
    watches.push(w);
    const host = new URL(DOOR.url).hostname;
    await ctx.addCookies([{ name: CONSENT_COOKIE, value: `v1.11.${Math.floor(Date.now() / 1000)}`, domain: host, path: '/' }]);
    await page.goto(`${DOOR.url}/pricing`);
    await expect(page.locator('[data-consent-banner]')).toBeVisible();
    await expect(page.locator('[data-consent-banner]')).toContainText('Google Analytics');
    await expect(page.locator('[data-consent-banner]')).toContainText('TikTok');
    await page.waitForTimeout(1_000);
    expect(requestsTo(w, API.publicSite.collect), 'collect under a version-1 choice').toEqual([]);
    expect(await cookie(page, ANALYTICS_CID_COOKIE)).toBeUndefined();
    expect(w.thirdParty).toEqual([]);
    await ctx.close();
  });

  test('«قبول الكل»: _ecms_cid, a page_view per page; withdrawal from the footer deletes it and stops collecting', async ({ browser }) => {
    const { page, ctx, w } = await freshPage(browser);
    watches.push(w);
    await seeBeaconBodies(ctx, API.publicSite.collect);
    await page.goto(`${DOOR.url}/en/pricing`);
    // nothing before consent
    await page.waitForTimeout(500);
    expect(requestsTo(w, API.publicSite.collect), 'collect before consent').toEqual([]);

    const collected = page.waitForResponse((r) => new URL(r.url()).pathname === API.publicSite.collect && r.request().method() === 'POST');
    await page.locator('[data-consent-banner] [data-consent="accept"]').click();
    expect((await collected).status()).toBe(204);
    // the beacon's body as the browser sent it (the request event carries it; a beacon's response object does not)
    const all = () => requestsTo(w, API.publicSite.collect).map((r) => JSON.parse(r.postData ?? '{}') as CollectBody);
    // Phase 7: the product pages also send `view_content` (Meta / TikTok, marketing consent); the page views are counted here
    const sent = () => all().filter((b) => b.event === 'page_view');
    await expect.poll(() => sent().length).toBe(1);
    expect(sent()[0]).toMatchObject({ event: 'page_view', page: '/en/pricing', consent: { analytics: true, marketing: true } });
    await expect.poll(() => all().filter((b) => b.event === 'view_content').length).toBe(1);
    expect(await cookie(page, CONSENT_COOKIE)).toMatch(new RegExp(`^v${CONSENT_VERSION}\\.11\\.\\d+$`));
    const cid = await cookie(page, ANALYTICS_CID_COOKIE);
    expect(cid).toMatch(/^[0-9a-f]{16,64}$/);
    expect(sent()[0]!.cid).toBe(cid);
    expect(await cookie(page, '_fbp'), 'marketing consent: _fbp').toMatch(/^fb\.1\.\d+\.\d+$/);

    // the next page: a page_view of its own, no banner
    await page.goto(`${DOOR.url}/en/features`);
    await expect.poll(() => sent().length).toBe(2);
    expect(sent()[1]).toMatchObject({ event: 'page_view', page: '/en/features', cid });
    await expect(page.locator('[data-consent-banner]')).toBeHidden();

    // withdrawal: the footer link reopens the dialog; analytics off → _ecms_cid deleted, nothing collected after
    await page.locator('[data-consent-open]').first().click();
    const dialog = page.locator('[data-consent-dialog]');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('input[name="analytics"]')).toBeChecked();
    await dialog.locator('input[name="analytics"]').uncheck();
    await dialog.locator('input[name="marketing"]').uncheck();
    await dialog.locator('[data-consent="save"]').click();
    await expect(dialog).toBeHidden();
    expect(await cookie(page, CONSENT_COOKIE)).toMatch(new RegExp(`^v${CONSENT_VERSION}\\.00\\.\\d+$`));
    expect(await cookie(page, ANALYTICS_CID_COOKIE)).toBeUndefined();
    expect(await cookie(page, '_fbp')).toBeUndefined();
    const calls = requestsTo(w, API.publicSite.collect).length;
    await page.goto(`${DOOR.url}/en`);
    await page.waitForTimeout(1_000);
    expect(requestsTo(w, API.publicSite.collect).length, 'collect calls after withdrawal').toBe(calls);
    expect(w.errors).toEqual([]);
    expect(w.thirdParty).toEqual([]);
    await ctx.close();
  });
});

/** The lead the owner sees for this phone (engine model `lead`). */
async function leadFor(e164: string): Promise<{ kind: LeadKind; name: string; sourcePath: string | null; lang: string; status: string } | null> {
  const owner = await ownerApi();
  const r = await owner.search<{ kind: LeadKind; name: string; sourcePath: string | null; lang: string; status: string }>('lead', {
    domain: ['phoneE164', '=', e164], fields: ['kind', 'name', 'sourcePath', 'lang', 'status'], limit: 2,
  });
  return r.records[0] ?? null;
}

async function fillLead(page: Page, name: string, phone: string): Promise<void> {
  const form = page.locator('form[data-lead-form]');
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="phone"]').fill(phone);
  const center = form.locator('input[name="centerName"]');
  if (await center.count()) await center.fill('مركز التجربة التعليمي');
  const gov = form.locator('select[name="governorate"]');
  if (await gov.count()) await gov.selectOption('giza');
  const students = form.locator('select[name="studentsRange"]');
  if (await students.count()) await students.selectOption('150_400');
  const message = form.locator('textarea[name="message"]');
  if (await message.count()) await message.fill('نريد معرفة طريقة نقل بيانات الطلاب من الدفتر.');
}

test('the lead form with JS, at a person\'s pace: one post, the success panel with the number, a lead in /admin, generate_lead', async ({ browser }) => {
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  const phone = uniqueMobile();
  await seeBeaconBodies(ctx, API.publicSite.collect);
  await page.goto(`${DOOR.url}/demo`);
  const shownAt = Date.now();
  await page.locator('[data-consent-banner] [data-consent="accept"]').click();
  await fillLead(page, 'سارة الإمام', phone.local);
  // the time trap counts from the form token fetched when the form is shown: a person takes more than its 3 s
  await page.waitForTimeout(Math.max(0, shownAt + 3_500 - Date.now()));
  const leadAnswer = page.waitForResponse((r) => new URL(r.url()).pathname === API.publicSite.leads).then((r) => r.json() as Promise<unknown>);
  await page.locator('form[data-lead-form] button[type="submit"]').click();
  const success = page.locator('[data-form-success]');
  await expect(success).toBeVisible({ timeout: 10_000 });
  // «على رقم {{phone}}»: the number just sent, never the template
  await expect(success).toContainText(shownMobile(phone.local));
  await expect(success).not.toContainText('{{');
  expect(requestsTo(w, API.publicSite.leads), 'one lead post').toHaveLength(1);
  // Phase 7 (P7-B): the answer carries the lead's generate_lead id — the server relay sends the event itself (GA4 never
  // twice), so site.js posts no `generate_lead` beacon any more
  expect((await leadAnswer)).toMatchObject({ ok: true, eventId: expect.stringMatching(/^ld\.[A-Za-z0-9_-]{22}$/) });
  expect(requestsTo(w, API.publicSite.collect).some((r) => (JSON.parse(r.postData ?? '{}') as CollectBody).event === 'generate_lead')).toBe(false);

  const lead = await leadFor(phone.e164);
  expect(lead).toMatchObject({ kind: 'demo', name: 'سارة الإمام', sourcePath: '/demo', lang: 'ar', status: 'new' });
  // «Leads from /demo and /contact appear with a badge» (the console's menu counter)
  expect((await (await ownerApi()).get<PlatformBadges>(API.platform.badges)).leadsNew).toBeGreaterThanOrEqual(1);
  expect(w.errors).toEqual([]);
  expect(w.thirdParty).toEqual([]);
  await ctx.close();
});

test('the lead form with JS, sent within the 3 s time trap: refused once (too_fast), sent again after 3 s, one lead', async ({ browser }) => {
  const { page, ctx, w } = await freshPage(browser, { locale: 'en-US' });
  watches.push(w);
  const phone = uniqueMobile();
  await page.goto(`${DOOR.url}/en/demo`);
  await fillLead(page, 'Mona Farid', phone.local);
  const refused = page.waitForResponse((r) => new URL(r.url()).pathname === API.publicSite.leads);
  await page.locator('form[data-lead-form] button[type="submit"]').click();
  const first = await refused;
  expect(first.status()).toBe(422);
  expect(await first.json()).toMatchObject({ code: 'form_rejected', details: { reason: 'too_fast' } });
  await expect(page.locator('[data-form-success]')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-form-success]')).toContainText(shownMobile(phone.local));
  expect(requestsTo(w, API.publicSite.leads), 'the refused post, then the one sent after 3 s').toHaveLength(2);
  expect(await leadFor(phone.e164)).toMatchObject({ kind: 'demo', name: 'Mona Farid', lang: 'en' });
  // the refusal is the browser's own network line, the only console error expected here
  expect(w.errors.filter((e) => !/status of 422/.test(e))).toEqual([]);
  await ctx.close();
});

test('the lead form without JS: a plain POST, 303 back to ?sent=1, the success panel, a lead in /admin', async ({ browser }) => {
  const { page, ctx, w } = await freshPage(browser, { javaScriptEnabled: false });
  watches.push(w);
  const phone = uniqueMobile();
  await page.goto(`${DOOR.url}/en/contact`);
  await expect(page.locator('form[data-lead-form]')).toHaveAttribute('action', API.publicSite.leadsForm);
  await fillLead(page, 'Omar Hassan', phone.local);
  const posted = page.waitForResponse((r) => new URL(r.url()).pathname === API.publicSite.leadsForm);
  await page.locator('form[data-lead-form] button[type="submit"]').click();
  const res = await posted;
  expect(res.status()).toBe(303);
  expect(res.headers()['location']).toMatch(/^\/en\/contact\?sent=1$/);
  await page.waitForURL(/\/en\/contact\?sent=1$/);
  await expect(page.locator('[data-form-success]')).toBeVisible();

  const lead = await leadFor(phone.e164);
  expect(lead).toMatchObject({ kind: 'contact', name: 'Omar Hassan', sourcePath: '/en/contact', lang: 'en' });
  // the demo form's success text names the number; without JS the page cannot, so it says «المحمول الذي أدخلته»
  await page.goto(`${DOOR.url}/demo?sent=1`);
  await expect(page.locator('[data-form-success]')).toBeVisible();
  await expect(page.locator('[data-form-success]')).toContainText('على رقم المحمول الذي أدخلته');
  await expect(page.locator('[data-form-success]')).not.toContainText('{{');
  expect(w.errors).toEqual([]);
  expect(w.thirdParty).toEqual([]);
  await ctx.close();
});
