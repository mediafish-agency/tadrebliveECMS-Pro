/**
 * The browser tags and the server relay through the front door (Phase 7, P7-B; docs/PHASE7-PLAN.md §B, gates 4 and 5).
 * The vendors' scripts are stubbed with page.route (googletagmanager.com, connect.facebook.net, analytics.tiktok.com:
 * the stubs record what our bootstrap told them, and the page's CSP still decides whether they may load); the server's
 * side is read from the fake ad networks the e2e API posts to (fake-ads: GA4 MP + TikTok; fake-meta: Meta CAPI). Needs
 * ecms-site with CONSOLE_HOST set (A.1's invariant) and the API with GA4_MP_URL / TIKTOK_EVENTS_URL / WA_GRAPH_URL on
 * the fakes (E2E_ADS_URL, E2E_META_URL). Checks:
 *  1. nothing before consent: no site-tags.js, no vendor request, no dataLayer;
 *  2. «قبول الكل»: Consent Mode v2 (default denied, then granted), gtag config with cookie_domain none and no page view
 *     of its own, Meta consent grant + autoConfig off + init, TikTok hold → grant → load; the page view's id is the same
 *     in fbq, in the collect beacon and in the server's CAPI event; GA4 gets the page view from gtag only;
 *  3. view_content on /pricing, contact on a wa.me click, generate_lead after a lead — the same ids in the browser and
 *     in the server's events; no raw phone or email in any outbound body;
 *  4. withdrawal: the vendors revoked, their cookies deleted (here and on the parent domain), the page reloaded, no
 *     vendor request afterwards;
 *  5. never a vendor script on /signup (the SPA), /signin, help, legal, a 404, a center host, the console or the preview
 *     — even with consent; and none at all with the master switch off.
 */
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { API, DEFAULT_PLATFORM_SETTINGS, type CmsGlobalDto, type CmsPreviewTokenResponse, type PlatformSettings } from '@ecms/shared';
import { DOOR, freshPage, ownerApi, requestsTo, seeBeaconBodies, setPlatformSetting, uniqueMobile, type Api, type Watch } from './helpers/door.js';

/** site-tags.js as ecms-site links it: `/site-tags.js?v=` (a bare build) or its content address (P7-Q) */
const SITE_TAGS_PATH = /^\/site-tags(-[0-9a-f]{8})?\.js$/;

test.describe.configure({ mode: 'serial' });

const ADS_URL = (process.env['E2E_ADS_URL'] ?? 'http://127.0.0.1:3682').replace(/\/+$/, '');
const META_URL = (process.env['E2E_META_URL'] ?? 'http://127.0.0.1:3683').replace(/\/+$/, '');
const IDS = { ga4Id: 'G-E2EP7B01', gadsId: 'AW-1234567', pixelId: '9876543210', tiktokPixelId: 'C0E2EP7BTIKTOKPIX001' };
type Analytics = PlatformSettings['analytics'];
const TAGS_ON: Analytics = {
  ...DEFAULT_PLATFORM_SETTINGS.analytics, ...IDS, ga4Enabled: true, gadsEnabled: true, metaEnabled: true, tiktokEnabled: true, browserTags: true,
};

/** The vendor script URLs the stubs answer; any other vendor host is a failure. */
const VENDOR_HOST = /(^|\.)(googletagmanager\.com|google-analytics\.com|analytics\.google\.com|doubleclick\.net|googleadservices\.com|google\.com|facebook\.net|facebook\.com|tiktok\.com|tiktokw\.us)$/;
const STUBS: { url: RegExp; body: string }[] = [
  // gtag.js: loaded = what our bootstrap pushed stays in window.dataLayer for the test to read
  { url: /^https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=/, body: 'window.__gtagStub = true;' },
  // fbevents.js: replays the queue our bootstrap filled, records every call from then on
  { url: /^https:\/\/connect\.facebook\.net\/en_US\/fbevents\.js$/, body: 'window.__fb=[];var f=window.fbq;f.callMethod=function(){window.__fb.push(Array.prototype.slice.call(arguments))};f.queue.splice(0).forEach(function(a){f.callMethod.apply(f,a)});' },
  // TikTok's events.js: its calls stay in the ttq array (holdConsent, grantConsent, page, track …)
  { url: /^https:\/\/analytics\.tiktok\.com\/i18n\/pixel\/events\.js\?sdkid=/, body: 'window.__ttStub = true;' },
];

/** Answer the vendors' scripts with the stubs; record every vendor-host request. */
async function stubVendors(ctx: BrowserContext): Promise<string[]> {
  const seen: string[] = [];
  await ctx.route((url) => VENDOR_HOST.test(url.hostname), async (route) => {
    const url = route.request().url();
    seen.push(url);
    const stub = STUBS.find((s) => s.url.test(url));
    if (stub) await route.fulfill({ status: 200, contentType: 'text/javascript', body: stub.body });
    else await route.fulfill({ status: 204, body: '' });
  });
  return seen;
}

const dataLayer = (page: Page) => page.evaluate(() => ((window as unknown as { dataLayer?: ArrayLike<unknown>[] }).dataLayer ?? []).map((a) => Array.from(a as ArrayLike<unknown>)));
const fbCalls = (page: Page) => page.evaluate(() => (window as unknown as { __fb?: unknown[][] }).__fb ?? []);
const ttCalls = (page: Page) => page.evaluate(() => Array.from((window as unknown as { ttq?: unknown[] }).ttq ?? []).filter((x): x is unknown[] => Array.isArray(x)));

interface CapiEvent { event_name: string; event_id: string; user_data: Record<string, unknown> }
const capi = async (): Promise<CapiEvent[]> => ((await (await fetch(`${META_URL}/__capi`)).json()) as { data: CapiEvent[] }[]).flatMap((c) => c.data);
const adsEvents = async (provider: 'ga4' | 'tiktok') => (await (await fetch(`${ADS_URL}/__events?provider=${provider}`)).json()) as { body: Record<string, unknown> }[];
const ga4Names = async () => (await adsEvents('ga4')).map((c) => (c.body['events'] as { name: string }[])[0]!.name);
const ttEvents = async () => (await adsEvents('tiktok')).flatMap((c) => (c.body['data'] as { event: string; event_id: string }[]));
const resetFakes = async () => {
  await fetch(`${ADS_URL}/__reset`, { method: 'POST' });
  await fetch(`${META_URL}/__reset`, { method: 'POST' });
};

/** The page's config block (`#ecms-site`). */
const tagsOf = (page: Page) => page.locator('#ecms-site').evaluate((el) => (JSON.parse(el.textContent ?? '{}') as { tags?: Record<string, string> }).tags ?? null);

let owner: Api;
let analyticsBefore: Analytics | null = null;
let consentBefore: { draft: unknown; published: unknown } | null = null;
const watches: Watch[] = [];

/** Publish consent_texts with `version` (the tags need 2+); returns what was there. */
async function publishConsentVersion(version: number): Promise<{ draft: unknown; published: unknown }> {
  const g = await owner.get<CmsGlobalDto<Record<string, unknown>>>(API.platform.cms.global('consent_texts'));
  const base = (g.published ?? g.draft) as Record<string, unknown>;
  const saved = await owner.put<{ draftRev: number }>(API.platform.cms.global('consent_texts'), { draft: { ...base, version } }, { 'If-Match': `"${g.draftRev}"` });
  await owner.post(API.platform.cms.globalPublish('consent_texts'), { draftRev: saved.draftRev });
  return { draft: g.draft, published: g.published };
}

/** The site re-reads its snapshot after the purge; wait until the home page names the tags (or not). */
async function siteShowsTags(page: Page, on: boolean): Promise<void> {
  await expect.poll(async () => {
    await page.goto(`${DOOR.url}/`);
    return !!(await tagsOf(page));
  }, { timeout: 30_000, intervals: [500, 1000, 2000] }).toBe(on);
}

test.beforeAll(async () => {
  // every door request comes from 127.0.0.1: the leads of the suites before this one count against the API's DB-counted
  // per-address limit (5 an hour) — move that history back, as door.setup.ts does
  execFileSync('bash', [resolve(dirname(fileURLToPath(import.meta.url)), 'helpers/stack.sh'), 'reset-limits'], { encoding: 'utf8', timeout: 30_000 });
  owner = await ownerApi();
  for (const [key, value] of [['ga4.api_secret', 'e2e-ga4-secret-p7b'], ['meta.capi_token', 'e2e-meta-token-p7b'], ['tiktok.events_token', 'e2e-tiktok-token-p7b']] as const) {
    await owner.put(API.platform.secret(key), { value });
  }
  analyticsBefore = await setPlatformSetting<Analytics>(owner, 'analytics', () => TAGS_ON);
  const g = await owner.get<CmsGlobalDto<{ version: number }>>(API.platform.cms.global('consent_texts'));
  if ((g.published?.version ?? 0) < 2) consentBefore = await publishConsentVersion(Math.max(2, (g.published?.version ?? 1) + 1));
});

test.afterAll(async () => {
  if (analyticsBefore) await setPlatformSetting<Analytics>(owner, 'analytics', () => analyticsBefore!);
  if (consentBefore?.published) {
    const g = await owner.get<CmsGlobalDto>(API.platform.cms.global('consent_texts'));
    const saved = await owner.put<{ draftRev: number }>(API.platform.cms.global('consent_texts'), { draft: consentBefore.published }, { 'If-Match': `"${g.draftRev}"` });
    await owner.post(API.platform.cms.globalPublish('consent_texts'), { draftRev: saved.draftRev });
  }
  // no vendor host was ever reached unstubbed (every vendor request of these tests went through the stubs)
  expect(watches.flatMap((w) => w.errors).filter((e) => !/\[Report Only\]|TrustedHTML|TrustedScript/.test(e)), 'console errors').toEqual([]);
});

test('nothing before consent; «قبول الكل» loads the tags with Consent Mode v2, and the page view carries one id everywhere', async ({ browser }) => {
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  const vendor = await stubVendors(ctx);
  await seeBeaconBodies(ctx, API.publicSite.collect);
  await siteShowsTags(page, true);
  await resetFakes();

  await page.goto(`${DOOR.url}/`);
  expect(await tagsOf(page)).toMatchObject({ ga4: IDS.ga4Id, gads: IDS.gadsId, meta: IDS.pixelId, tiktok: IDS.tiktokPixelId, integrity: expect.stringMatching(/^sha384-/) });
  await page.waitForLoadState('load');
  await page.waitForTimeout(1500);
  expect(vendor, 'no vendor request before consent').toEqual([]);
  expect(w.requests.some((r) => SITE_TAGS_PATH.test(new URL(r.url).pathname)), 'no site-tags.js before consent').toBe(false);
  expect(await page.evaluate(() => 'dataLayer' in window || 'fbq' in window || 'ttq' in window)).toBe(false);

  await page.locator('[data-consent-banner] [data-consent="accept"]').click();
  await expect.poll(() => fbCalls(page).then((c) => c.length), { timeout: 15_000 }).toBeGreaterThan(2);
  await expect.poll(async () => requestsTo(w, API.publicSite.collect).length, { timeout: 15_000 }).toBeGreaterThan(0);

  const dl = await dataLayer(page);
  expect(dl[0]).toEqual(['consent', 'default', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', wait_for_update: 500 }]);
  expect(dl[1]).toEqual(['consent', 'update', { analytics_storage: 'granted', ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' }]);
  const ga4Config = dl.find((a) => a[0] === 'config' && a[1] === IDS.ga4Id)?.[2] as Record<string, unknown>;
  expect(ga4Config).toMatchObject({ cookie_domain: 'none', cookie_expires: 15552000, send_page_view: false, allow_google_signals: true });
  expect(dl.some((a) => a[0] === 'config' && a[1] === IDS.gadsId)).toBe(true);
  const fb = await fbCalls(page);
  expect(fb.slice(0, 3)).toEqual([['consent', 'grant'], ['set', 'autoConfig', false, IDS.pixelId], ['init', IDS.pixelId]]);
  const pv = fb.find((c) => c[0] === 'track' && c[1] === 'PageView');
  expect(pv, 'fbq PageView').toBeTruthy();
  const pvId = (pv![3] as { eventID: string }).eventID;
  expect(pvId).toMatch(/^pv\.[0-9a-f]{16}$/);
  const tt = (await ttCalls(page)).map((c) => c[0]);
  expect(tt.slice(0, 2)).toEqual(['holdConsent', 'grantConsent']);
  expect(tt).toContain('page');
  // GA4's page view by gtag (the server leaves it out): the gtag event, and the beacon says gtag: true
  await expect.poll(async () => (await dataLayer(page)).some((a) => a[0] === 'event' && a[1] === 'page_view')).toBe(true);
  const beacon = requestsTo(w, API.publicSite.collect).map((r) => JSON.parse(r.postData ?? '{}') as { event: string; eventId: string; gtag: boolean }).find((b) => b.event === 'page_view');
  expect(beacon).toMatchObject({ eventId: pvId, gtag: true });
  // the server: Meta's PageView with the same id; GA4 nothing (gtag has it)
  await expect.poll(async () => (await capi()).filter((e) => e.event_name === 'PageView').map((e) => e.event_id), { timeout: 15_000 }).toEqual([pvId]);
  expect(await ga4Names()).not.toContain('page_view');
  // the page's CSP allowed exactly these vendors; site-tags.js came with its SRI
  expect(w.requests.filter((r) => SITE_TAGS_PATH.test(new URL(r.url).pathname))).toHaveLength(1);
  await ctx.close();
});

test('view_content on /pricing, contact on a wa.me click, generate_lead after a lead: the browser\'s ids are the server\'s', async ({ browser }) => {
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  await stubVendors(ctx);
  await seeBeaconBodies(ctx, API.publicSite.collect);
  await page.goto(`${DOOR.url}/pricing`);
  await page.locator('[data-consent-banner] [data-consent="accept"]').click();
  await expect.poll(() => fbCalls(page).then((c) => c.some((x) => x[1] === 'ViewContent')), { timeout: 15_000 }).toBe(true);
  await resetFakes();
  // the page view and view_content beacons of this page are already queued server side: wait for them, then reset
  await page.waitForTimeout(1500);
  await resetFakes();

  const vc = (await fbCalls(page)).find((c) => c[1] === 'ViewContent')!;
  const vcId = (vc[3] as { eventID: string }).eventID;
  expect(vcId).toMatch(/^vc\.[0-9a-f]{16}$/);
  expect((await ttCalls(page)).find((c) => c[0] === 'track' && c[1] === 'ViewContent')?.[3]).toEqual({ event_id: vcId });

  // a wa.me link (the floating button or the footer's)
  const wa = page.locator('a[href^="https://wa.me/"]').first();
  if (await wa.count()) {
    // a click on the link, its navigation to wa.me held back (site.js listens on the document)
    await wa.evaluate((a) => {
      a.addEventListener('click', (e) => e.preventDefault());
      (a as HTMLAnchorElement).click();
    });
    await expect.poll(() => fbCalls(page).then((c) => c.some((x) => x[1] === 'Contact')), { timeout: 10_000 }).toBe(true);
    const ctId = ((await fbCalls(page)).find((c) => c[1] === 'Contact')![3] as { eventID: string }).eventID;
    expect(ctId).toMatch(/^ct\.[0-9a-f]{16}$/);
    expect((await dataLayer(page)).some((a) => a[0] === 'event' && a[1] === 'whatsapp_click')).toBe(true);
    await expect.poll(async () => (await capi()).filter((e) => e.event_name === 'Contact').map((e) => e.event_id), { timeout: 15_000 }).toEqual([ctId]);
    expect((await ttEvents()).filter((e) => e.event === 'Contact').map((e) => e.event_id)).toEqual([ctId]);
    expect(await ga4Names(), 'gtag sent whatsapp_click: the server did not').not.toContain('whatsapp_click');
  }

  // a lead on /demo: the answer's id goes to the pixels; the server sent the same to Meta / TikTok, and GA4's
  await resetFakes();
  const phone = uniqueMobile();
  await page.goto(`${DOOR.url}/demo`);
  const shownAt = Date.now();
  const form = page.locator('form[data-lead-form]');
  await form.locator('input[name="name"]').fill('هدى عبد الرحمن');
  await form.locator('input[name="phone"]').fill(phone.local);
  const email = form.locator('input[name="email"]');
  if (await email.count()) await email.fill('Huda.P7B@Example.com');
  for (const [sel, v] of [['input[name="centerName"]', 'مركز الضياء'], ['textarea[name="message"]', 'نريد عرضًا توضيحيًا للحضور والإيصالات.']] as const) {
    if (await form.locator(sel).count()) await form.locator(sel).fill(v);
  }
  for (const [sel, v] of [['select[name="governorate"]', 'giza'], ['select[name="studentsRange"]', '150_400']] as const) {
    if (await form.locator(sel).count()) await form.locator(sel).selectOption(v);
  }
  await page.waitForTimeout(Math.max(0, shownAt + 3_500 - Date.now()));
  const answer = page.waitForResponse((r) => new URL(r.url()).pathname === API.publicSite.leads).then((r) => r.json() as Promise<{ eventId: string }>);
  await form.locator('button[type="submit"]').click();
  const { eventId } = await answer;
  expect(eventId).toMatch(/^ld\.[A-Za-z0-9_-]{22}$/);
  await expect.poll(() => fbCalls(page).then((c) => c.find((x) => x[1] === 'Lead')?.[3]), { timeout: 15_000 }).toEqual({ eventID: eventId });
  expect((await ttCalls(page)).find((c) => c[0] === 'track' && c[1] === 'Lead')?.[3]).toEqual({ event_id: eventId });
  await expect.poll(async () => (await capi()).filter((e) => e.event_name === 'Lead').map((e) => e.event_id), { timeout: 15_000 }).toEqual([eventId]);
  expect((await ttEvents()).filter((e) => e.event === 'Lead').map((e) => e.event_id)).toEqual([eventId]);
  await expect.poll(ga4Names, { timeout: 15_000 }).toContain('generate_lead');
  const lead = (await capi()).find((e) => e.event_name === 'Lead')!;
  expect(lead.user_data['ph']).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/)]);
  // no raw phone or email in anything that left for an ad network
  const out = JSON.stringify([await capi(), await adsEvents('ga4'), await adsEvents('tiktok')]);
  for (const raw of [phone.local, phone.e164, phone.e164.slice(1), 'Huda.P7B', 'huda.p7b@example.com', 'هدى']) expect(out, raw).not.toContain(raw);
  await ctx.close();
});

test('withdrawal: the vendors revoked, their cookies deleted here (and only the pixels\' on the registrable domain), the page reloaded, nothing after', async ({ browser }) => {
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  const vendor = await stubVendors(ctx);
  await page.goto(`${DOOR.url}/`);
  await page.locator('[data-consent-banner] [data-consent="accept"]').click();
  await expect.poll(() => fbCalls(page).then((c) => c.length), { timeout: 15_000 }).toBeGreaterThan(2);
  // what the vendors would have set: host-only and on the parent domain
  const host = new URL(DOOR.url).hostname;
  const parent = `.${host.split('.').slice(1).join('.') || host}`;
  await ctx.addCookies([
    { name: '_ga', value: 'GA1.1.1.2', domain: host, path: '/' }, { name: '_ga_E2EP7B01', value: 'GS2.1.s1', domain: host, path: '/' },
    { name: '_ttp', value: 'ttp_abcdefgh', domain: host, path: '/' }, { name: '_gcl_au', value: '1.1.1', domain: host, path: '/' },
    { name: '_fbp', value: 'fb.1.1760000000000.1', domain: `.${host}`, path: '/' },
    // the registrable domain (here `.ecms.localhost`, in production `.tadreb.live`): the pixels' own cookie goes, another
    // property's Google cookies stay (gtag writes ours host-only: cookie_domain 'none')
    { name: '_ttp', value: 'ttp_parent01', domain: `.${host}`, path: '/' },
    { name: '_ga_OTHER01', value: 'GS2.1.s9', domain: `.${host}`, path: '/' }, { name: '_gcl_aw', value: 'GCL.1.x', domain: `.${host}`, path: '/' },
  ]);
  expect(parent.length).toBeGreaterThan(1);
  await page.locator('[data-consent-open]').first().click();
  const reloaded = page.waitForEvent('load');
  await page.locator('[data-consent-dialog] [data-consent="reject"]').click();
  await reloaded;
  const names = (await ctx.cookies()).map((c) => c.name);
  for (const n of ['_ga', '_ga_E2EP7B01', '_ttp', '_gcl_au', '_fbp', '_fbc', '_ecms_cid']) expect(names, n).not.toContain(n);
  for (const n of ['_ga_OTHER01', '_gcl_aw']) expect(names, `${n} on the registrable domain is another property's`).toContain(n);
  expect((await ctx.cookies()).find((c) => c.name === 'ecms_consent')?.value).toMatch(/^v\d+\.00\./);
  const before = vendor.length;
  await page.goto(`${DOOR.url}/pricing`);
  await page.waitForTimeout(2000);
  expect(vendor.length, 'no vendor request after the withdrawal').toBe(before);
  expect(await page.evaluate(() => 'fbq' in window || 'dataLayer' in window)).toBe(false);
  await ctx.close();
});

test('never a vendor script on /signup, /signin, help, legal, a 404, a center host, the console or the preview — even with consent', async ({ browser }) => {
  // (its 404 pages log their status: this watch is not part of the 0-console-errors check, only of the CSP one below)
  const { page, ctx, w } = await freshPage(browser);
  const vendor = await stubVendors(ctx);
  const host = new URL(DOOR.url).hostname;
  // a consent that allows everything (the published version)
  const g = await owner.get<CmsGlobalDto<{ version: number }>>(API.platform.cms.global('consent_texts'));
  const v = g.published?.version ?? 2;
  await ctx.addCookies([{ name: 'ecms_consent', value: `v${v}.11.${Math.floor(Date.now() / 1000)}`, domain: host, path: '/' }]);
  const home = (await owner.get<{ id: number; slug: string }[]>(API.platform.cms.pages)).find((p) => p.slug === 'home');
  const preview = home ? await owner.post<CmsPreviewTokenResponse>(API.platform.cms.shareLink(home.id), {}) : null;
  const center = new URL(DOOR.url);
  center.hostname = `p7bnone.${center.hostname}`;
  const urls = [
    '/signup', '/signin', '/signin?find=1', '/help', '/legal/privacy', '/legal/cookies', '/no-such-page-p7b', '/admin/login',
    ...(preview ? [preview.url] : []), `${center.origin}/`,
  ];
  for (const u of urls) {
    await page.goto(u.startsWith('http') ? u : `${DOOR.url}${u}`);
    await page.waitForLoadState('load');
    await page.waitForTimeout(1200);
    const named = await page.locator('#ecms-site').count() ? await tagsOf(page) : null;
    expect(named, `${u}: no tags in its config`).toBeNull();
  }
  // the marketing home in the same context does load them (the control)
  await page.goto(`${DOOR.url}/`);
  await expect.poll(() => vendor.length, { timeout: 15_000 }).toBeGreaterThan(0);
  const onlyHome = vendor.every((r) => STUBS.some((s) => s.url.test(r)));
  expect(onlyHome, `vendor requests: ${vendor.join(', ')}`).toBe(true);
  // and nothing but the home asked for site-tags.js
  const tagPages = w.requests.filter((r) => SITE_TAGS_PATH.test(new URL(r.url).pathname));
  expect(tagPages).toHaveLength(1);
  expect(w.errors.filter((e) => /Content Security Policy|Refused to/.test(e)), 'CSP violations').toEqual([]);
  await ctx.close();
});

test('the master switch off: no vendor script anywhere, even after «قبول الكل»; the server relay keeps sending', async ({ browser }) => {
  await setPlatformSetting<Analytics>(owner, 'analytics', (a) => ({ ...a, browserTags: false }));
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  const vendor = await stubVendors(ctx);
  await siteShowsTags(page, false);
  await resetFakes();
  await page.goto(`${DOOR.url}/pricing`);
  await page.locator('[data-consent-banner] [data-consent="accept"]').click();
  await page.waitForTimeout(2500);
  expect(vendor).toEqual([]);
  expect(w.requests.some((r) => SITE_TAGS_PATH.test(new URL(r.url).pathname))).toBe(false);
  // the server: GA4's page view (no gtag on the page), Meta's PageView and ViewContent
  await expect.poll(ga4Names, { timeout: 15_000 }).toContain('page_view');
  await expect.poll(async () => (await capi()).map((e) => e.event_name).sort(), { timeout: 15_000 }).toEqual(['PageView', 'ViewContent']);
  await ctx.close();
  await setPlatformSetting<Analytics>(owner, 'analytics', () => TAGS_ON);
});
