/**
 * Q3 — the centers' websites through the front door in production's Phase 3 state (docs/SAAS-DESIGN.md §6, §9
 * «Phase 3»; docs/CONTRACTS.md «Phase 3»; docs/OPS.md §4.7 / §12.5). Needs the door in `center_site` mode:
 *
 *   ECMS_CENTER=center_site E2E_PLATFORM_DB=… ECMS_DOOR_PORT=… bash e2e/helpers/stack.sh up
 *   npx playwright test --project=front-door e2e/center-site.spec.ts      (same env: the spec restarts ecms-site)
 *
 * On a center whose website is built and published through the real API (helpers/center-site.ts):
 *  1. every page, Arabic and English, in each of the 4 themes (switched through the API + «نشر الموقع»): 200 from
 *     ecms-site, the theme applied, `<html lang dir>`, 0 console errors, 0 CSP violations, NO request to any other host
 *     (Google, Facebook, YouTube…) — the published 404 too;
 *  2. the map and the video load only after a click (and their frames are allowed by the page's CSP);
 *  3. the contact phones read as Egyptians write them («010 1234 5678», left to right) and dial E.164;
 *  4. the inquiry form with JS (time trap, JSON) and without JS (form post → 303 `?sent=1`), both in «طلبات الالتحاق»;
 *     `/login` signs in to `/admin/`;
 *  5. the staff and public links unchanged: /pos, /kiosk, /r/<token>, /s/<token>, /print/* (Caddy's SPA);
 *  6. a center WITHOUT a published site (fresh; switched on but never published): its `/` and every site path are the
 *     SPA's index.html byte for byte, robots `Disallow: /` — also with ecms-site STOPPED (Caddy's fail-open; the test
 *     brings it back through stack.sh with helpers/pool-probe.mjs preloaded) and, on a published center, when the
 *     renderer THROWS (the probe's fault: `<probe dir>/faults.json`) or the snapshot is one it refuses;
 *  7. a locked (access billing_only) and a suspended center → the 503 page (Retry-After, noindex, the center's text);
 *  8. `/__site/*` is a 404 on center hosts and a custom domain; robots / sitemap per host;
 *  9. a custom domain serves the site; «تعيينه نطاقًا أساسيًا للموقع» in the builder + «نشر الموقع» moves the
 *     canonical to it, and the center's own subdomain still cannot be removed; SEO-B: the subdomain then 301s its site
 *     paths (robots.txt and sitemap.xml too) to the main domain while the staff, portal, POS and results paths stay,
 *     robots / sitemap per host, a renamed course's old address answers 301, and every SPA answer (soft-404 paths
 *     included, an unpublished center's `/`) says `X-Robots-Tag: noindex, nofollow` while the site's pages do not;
 * 10. the XSS corpus over the center editor's input (the center's name, page sections, Markdown, FAQ JSON-LD, teacher
 *     and course texts, footer, 404 / 503 texts): unsafe links refused at save; on the published pages and in the
 *     editor's preview nothing runs (no dialog, no CSP violation, no inline handler, no `javascript:` link);
 * 11. SEO-B in the browser: opening the builder makes the logo's icons (128 / 180 / 256 PNG) and the older images' 320 px
 *     thumbnails; the publish carries the icons (favicon, apple-touch-icon) and the srcsets gain the thumbnails.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import {
  API, CMS_IF_MATCH_HEADER, SITE_RENDERER_HEADER, TID, cmsRevTag, newCenterSection,
  type CenterMediaDto, type CenterSection, type CenterSitePageDto, type CenterSiteStatus, type CmsPreviewTokenResponse, type TenantDomainInfo,
} from '@ecms/shared';
import { logoPng } from './helpers/png.js';
import { Api, DOOR, freshPage, ownerApi, provisionCenter, runStamp, signIn, uniqueMobile, type DoorCenter, type Watch } from './helpers/door.js';
import { CENTER_SITE_DOOR_HINT, SITE_PHONES, THEMES, buildCenterSite, centerSiteDoor, putSettings, savePublishPage, setSiteTheme, sitePaths, type CenterSite } from './helpers/center-site.js';

test.describe.configure({ mode: 'serial' });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STACK = resolve(ROOT, 'e2e/helpers/stack.sh');
const STATE = resolve(ROOT, '.tmp/e2e-stack');
/** Q3's probe (helpers/pool-probe.mjs): preloaded into ecms-site when the stopped-site test brings it back up */
const PROBE = resolve(ROOT, 'e2e/helpers/pool-probe.mjs');
const PROBE_DIR = process.env['E2E_POOL_PROBE_DIR'] ?? resolve(ROOT, '.tmp/q3-probe');
mkdirSync(PROBE_DIR, { recursive: true });
const PLATFORM_DB = process.env['E2E_PLATFORM_DB'] ?? 'ecms_platform_e2e';
/** the SPA's index.html — what a center without a published site answers on every site path */
const INDEX = readFileSync(resolve(ROOT, 'apps/web/dist/web/browser/index.html'));
const RENDERER = SITE_RENDERER_HEADER.toLowerCase();

let owner: Api;
let site: CenterSite;
let fresh: DoorCenter;
let switchedOn: DoorCenter;
let customHost = '';
let customOrigin = '';
let customDomainId = 0;
const watches: Watch[] = [];

/** SQL on the e2e platform DB (the stack's own throw-away database; never `ecms_platform`). */
function platformSql(sql: string): string {
  if (!/^ecms_platform_[a-z0-9_]+$/.test(PLATFORM_DB)) throw new Error(`E2E_PLATFORM_DB ${PLATFORM_DB}`);
  return execFileSync('docker', ['compose', '-f', resolve(ROOT, 'docker-compose.yml'), 'exec', '-T', 'db', 'psql', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', 'ecms_app', '-d', PLATFORM_DB, '-c', sql],
    { encoding: 'utf8', timeout: 30_000 }).trim();
}

/** Records the page's CSP violations (the console reports them too; this sees every one, frames included). */
async function recordCsp(ctx: BrowserContext): Promise<void> {
  await ctx.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => w.__csp.push(`${e.violatedDirective} ${e.blockedURI} @ ${location.pathname}`));
  });
}
const cspOf = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);

/** The third-party frames the facades load, answered locally (the suite never reaches the internet). */
async function stubThirdParty(ctx: BrowserContext): Promise<void> {
  await ctx.route(/^https:\/\/(www\.google\.com|www\.youtube-nocookie\.com)\//, (r) =>
    r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>stub</title><p>stub</p>' }));
}

/**
 * The UI sign-in. On a center whose website is on, the app moves to /admin with ONE full page load right after the
 * login answers, and Chromium may drop that response's body; the sign-in itself went through (the helper saw the side
 * menu), so only that read is forgiven (as e2e/website.spec.ts does).
 */
async function signInUi(page: Page, url: string, login: string, password: string): Promise<void> {
  await signIn(page, url, login, password).catch((e: unknown) => {
    if (!/getResponseBody|Response body is not available/.test(String(e))) throw e;
  });
}

const sameBytes = async (res: { body(): Promise<Buffer> }, label: string) => {
  const body = await res.body();
  expect(body.equals(INDEX), `${label}: the SPA's index.html byte for byte (${body.length} vs ${INDEX.length} bytes)`).toBe(true);
};

test.beforeAll(async () => {
  test.setTimeout(4 * 60_000);
  test.skip(!(await centerSiteDoor()), CENTER_SITE_DOOR_HINT);
  owner = await ownerApi();
  site = await buildCenterSite(owner, { theme: 'signal', nameAr: 'مركز المستقبل التعليمي', nameEn: 'Al-Mostaqbal Learning Center' });
  fresh = await provisionCenter(owner, { nameAr: 'مركز بلا موقع' });
  // switched on («تفعيل الموقع») but never published: still the SPA at `/`
  switchedOn = await provisionCenter(owner, { nameAr: 'مركز لم ينشر موقعه' });
  const on = await Api.login(switchedOn.url, switchedOn.ownerPhone, switchedOn.ownerPassword);
  await putSettings(on, { enabled: true });
  await on.dispose();

  // a custom domain: *.localhost passes the DNS check in development (dns-check.ts); Chromium and Node resolve it
  customHost = `q${runStamp()}.localhost`;
  const domain = await site.api.post<TenantDomainInfo>(API.settings.domains, { domain: customHost });
  const verified = await site.api.post<TenantDomainInfo>(API.settings.verifyDomain(domain.id));
  expect(verified.verifiedAt).not.toBeNull();
  customDomainId = domain.id;
  const door = new URL(DOOR.url);
  customOrigin = `${door.protocol}//${customHost}:${door.port}`;
});

test.afterAll(async () => {
  for (const w of watches) {
    expect(w.errors, 'console errors').toEqual([]);
  }
  await site?.api.dispose();
});

/* ================================================================ 1. every page × language × theme */

for (const theme of THEMES) {
  test(`every page in Arabic and English, theme «${theme}»: 200, the theme, 0 console errors, 0 CSP violations, no third party`, async ({ browser, request }) => {
    test.setTimeout(3 * 60_000);
    await setSiteTheme(site.api, theme);
    await expect.poll(async () => (await (await request.get(`${site.center.url}/`)).text()).match(/data-theme="([a-z]+)"/)?.[1], {
      message: `the published theme reaches ${site.center.url}/`, timeout: 20_000,
    }).toBe(theme);

    const { page, ctx, w } = await freshPage(browser);
    await recordCsp(ctx);
    const csp: string[] = [];
    for (const lang of ['ar', 'en'] as const) {
      for (const path of sitePaths(site, lang)) {
        const res = await page.goto(`${site.center.url}${path}`);
        expect(res?.status(), `${theme} ${path}`).toBe(200);
        expect(res?.headers()[RENDERER], `${path} from ecms-site`).toBe('site');
        expect(res?.headers()['content-security-policy'], `${path} has the site's CSP`).toMatch(/script-src 'self'/);
        const html = page.locator('html');
        await expect(html).toHaveAttribute('lang', lang);
        await expect(html).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
        await expect(html).toHaveAttribute('data-theme', theme);
        await expect(page.locator('main')).toBeVisible();
        csp.push(...await cspOf(page));
      }
    }
    // the published site's own 404: a real 404, never indexed, never stored
    for (const path of ['/p/no-such-page', '/en/courses/no-such-course', '/teachers/no-such-teacher']) {
      const missing = await request.get(`${site.center.url}${path}`);
      expect(missing.status(), path).toBe(404);
      expect(missing.headers()[RENDERER]).toBe('site');
      expect(missing.headers()['cache-control']).toMatch(/no-store/);
      expect(await missing.text()).toMatch(/<meta name="robots" content="[^"]*noindex/);
    }

    expect(w.errors, 'console errors').toEqual([]);
    expect(csp, 'CSP violations').toEqual([]);
    expect(w.thirdParty, 'requests to other hosts').toEqual([]);
    await ctx.close();
  });
}

/* ================================================================ 2. the facades */

test('the map and the video load only after a click (Google / YouTube never before)', async ({ browser }) => {
  const { page, ctx, w } = await freshPage(browser);
  await recordCsp(ctx);
  await stubThirdParty(ctx);
  watches.push(w);

  await page.goto(`${site.center.url}/contact`);
  const load = page.locator('[data-map-load]').first();
  await expect(load).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(w.thirdParty, 'third party before the click (contact)').toEqual([]);
  await expect(page.locator('iframe')).toHaveCount(0);
  await load.click();
  await expect(page.locator('[data-map] iframe')).toHaveAttribute('src', /^https:\/\/www\.google\.com\/maps\?/);
  await expect.poll(() => w.thirdParty.filter((r) => r.includes('www.google.com/maps')).length).toBeGreaterThan(0);

  const before = w.thirdParty.length;
  await page.goto(`${site.center.url}/en/gallery`);
  await page.waitForLoadState('networkidle');
  expect(w.thirdParty.slice(before), 'third party before the click (gallery)').toEqual([]);
  await page.locator('a.video-facade[data-youtube]').first().click();
  await expect(page.locator('iframe[src*="youtube-nocookie.com/embed/"]')).toHaveCount(1);
  await expect.poll(() => w.thirdParty.filter((r) => r.includes('youtube-nocookie.com/embed/')).length).toBeGreaterThan(0);
  expect(w.thirdParty.every((r) => /^GET https:\/\/www\.(google\.com\/maps\?|youtube-nocookie\.com\/embed\/)/.test(r)), w.thirdParty.join('\n')).toBe(true);
  expect(await cspOf(page), 'CSP violations (the frame is allowed)').toEqual([]);
  await ctx.close();
});

/* ================================================================ 3. the phones */

test('the contact phones read as an Egyptian writes them (010 1234 5678, left to right) and dial E.164', async ({ browser }) => {
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  for (const path of ['/contact', '/en/contact']) {
    await page.goto(`${site.center.url}${path}`);
    for (const p of SITE_PHONES) {
      const links = page.locator(`a[href="tel:${p.e164}"]`);
      expect(await links.count(), `${path}: links to tel:${p.e164}`).toBeGreaterThan(0);
      for (const a of await links.all()) {
        await expect(a, `${path} ${p.e164}`).toHaveText(p.shown);
        // the number is an LTR isolate (its own dir, or a <bdi dir="ltr"> inside the link)
        expect(await a.evaluate((el) => el.closest('[dir="ltr"]') !== null || el.querySelector('bdi[dir="ltr"]') !== null)).toBe(true);
      }
    }
    expect(await page.locator('body').innerText(), `${path}: no E.164 number shown as text`).not.toMatch(/\+20\d/);
  }
  await ctx.close();
});

/* ================================================================ 4. inquiries, /login → /admin */

test('the inquiry form with JS and without JS: both reach «طلبات الالتحاق»; /login signs in to /admin/', async ({ browser }) => {
  test.setTimeout(2 * 60_000);
  const withJs = `يوسف ${runStamp().slice(-4)}`;
  const noJs = `مريم ${runStamp().slice(-4)}`;

  // with JS: site.js fetches the time-trap token, posts JSON once the person took their time, shows the success in place
  {
    const { page, ctx, w } = await freshPage(browser, { viewport: { width: 390, height: 844 } });
    watches.push(w);
    await page.goto(`${site.center.url}/contact`);
    const form = page.locator('form[data-inquiry-form]').first();
    await form.locator('input[name="studentName"]').fill(withJs);
    await form.locator('input[name="phone"]').fill(uniqueMobile().local);
    await form.locator('input[name="consent"]').check();
    await page.waitForTimeout(3_500);
    const posted = page.waitForResponse((r) => new URL(r.url()).pathname === API.publicSite.inquiries && r.request().method() === 'POST');
    await form.locator('button[type="submit"]').click();
    expect((await posted).status()).toBeLessThan(300);
    await expect(page.locator('[data-form-success]').first()).toBeVisible();
    expect(w.thirdParty).toEqual([]);
    await ctx.close();
  }
  // without JS: the plain form post, 303 back to the page with ?sent=1
  {
    const { page, ctx } = await freshPage(browser, { javaScriptEnabled: false });
    await page.goto(`${site.center.url}/register`);
    const form = page.locator('form[data-inquiry-form]').first();
    await form.locator('input[name="studentName"]').fill(noJs);
    await form.locator('input[name="phone"]').fill(uniqueMobile().local);
    await form.locator('input[name="consent"]').check();
    await form.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/\/register\?sent=1$/);
    await expect(page.locator('[data-form-success]').first()).toBeVisible();
    await ctx.close();
  }

  // the staff: /login on a center whose website is on → signed in under /admin
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  await signInUi(page, site.center.url, site.center.ownerPhone, site.center.ownerPassword);
  await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/admin(\/|$)/);
  await page.goto(`${site.center.url}/admin/m/site-inquiry`);
  await expect(page.getByTestId(TID.list.table)).toContainText(withJs);
  await expect(page.getByTestId(TID.list.table)).toContainText(noJs);
  await ctx.close();
});

/* ================================================================ 5. staff and public links */

test('the staff and public links are unchanged: /admin/login, /pos, /kiosk, /r/<token>, /s/<token>, /print/*', async ({ browser, request }) => {
  const paths = ['/login', '/admin/login', '/pos', '/kiosk', `/r/${site.receiptToken}`, `/s/${site.resultsToken}`, `/print/receipt/${site.paymentId}`, `/print/cards?ids=${site.studentId}`, '/admin/m/student'];
  for (const path of paths) {
    const res = await request.get(`${site.center.url}${path}`, { maxRedirects: 0 });
    expect(res.status(), path).toBe(200);
    expect(res.headers()[RENDERER], `${path} is Caddy's SPA, not ecms-site`).toBeUndefined();
    expect(await res.text(), `${path} is the SPA`).toContain('<base href="/">');
  }
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  await page.goto(`${site.center.url}/r/${site.receiptToken}`);
  await expect(page.getByTestId(TID.payment.receiptDoc)).toContainText('نورهان سامح الشافعي');
  await page.goto(`${site.center.url}/s/${site.resultsToken}`);
  await expect(page.getByTestId(TID.marks.results.student)).toHaveText('نورهان سامح الشافعي');
  await signInUi(page, `${site.center.url}/admin`, site.center.ownerPhone, site.center.ownerPassword);
  await page.goto(`${site.center.url}/pos`);
  await expect(page.getByTestId(TID.pos.page)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/pos');
  await page.goto(`${site.center.url}/print/receipt/${site.paymentId}`);
  await expect(page.getByTestId(TID.payment.receiptDoc)).toContainText('نورهان سامح الشافعي');
  await page.goto(`${site.center.url}/print/cards?ids=${site.studentId}`);
  await expect(page.locator('ecms-student-card')).toHaveCount(1);
  await page.goto(`${site.center.url}/kiosk`);
  await expect(page.getByTestId(TID.kiosk.page)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/kiosk');
  await ctx.close();
});

/* ================================================================ 6. no published site: the SPA, byte for byte */

const SITE_SAMPLE = ['/', '/en', '/about', '/courses', '/courses/x', '/teachers', '/contact', '/register', '/p/x', '/sitemap.xml'];

async function expectSpaEverywhere(request: APIRequestContext, c: DoorCenter, viaSite: boolean): Promise<void> {
  for (const path of SITE_SAMPLE) {
    const res = await request.get(`${c.url}${path}`, { maxRedirects: 0 });
    // SEO-A: ecms-site answers an unpublished center's sitemap with a plain 404 (noindex), never the SPA under that name;
    // with ecms-site down, Caddy's fail-open still serves the SPA there
    if (path === '/sitemap.xml' && viaSite) {
      expect(res.status(), `${c.slug} ${path}`).toBe(404);
      expect(res.headers()['x-robots-tag'], `${c.slug} ${path}`).toBe('noindex');
      continue;
    }
    expect(res.status(), `${c.slug} ${path}`).toBe(200);
    await sameBytes(res, `${c.slug} ${path}`);
    expect(res.headers()['cache-control'], `${path} no-cache`).toMatch(/no-cache/);
    if (viaSite) expect(res.headers()[RENDERER], `${path}: ecms-site's fail-open answer`).toBe('site');
    expect(res.headers()['x-frame-options'], `${path}: the SPA's headers`).toBe('DENY');
  }
  const robots = await request.get(`${c.url}/robots.txt`);
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toMatch(/Disallow: \/\s*$/m);
}

test('a center without a published site: every site path is the SPA\'s index.html byte for byte (fresh, and switched on but never published)', async ({ request, browser }) => {
  for (const c of [fresh, switchedOn]) await expectSpaEverywhere(request, c, true);
  // the same bytes Caddy serves for the SPA's own routes
  await sameBytes(await request.get(`${fresh.url}/login`), `${fresh.slug} /login (Caddy)`);
  // and the app works there: the sign-in page renders
  const { page, ctx, w } = await freshPage(browser);
  watches.push(w);
  await page.goto(`${fresh.url}/`);
  await expect(page.getByTestId(TID.login.form)).toBeVisible();
  await ctx.close();
});

test('ecms-site stopped: Caddy fails open — the SPA\'s index.html on every center\'s site paths, robots Disallow', async ({ request }) => {
  test.setTimeout(4 * 60_000);
  const pid = Number(readFileSync(resolve(STATE, 'site.pid'), 'utf8'));
  expect(pid, 'ecms-site was started by stack.sh').toBeGreaterThan(0);
  process.kill(pid, 'SIGTERM');
  await expect.poll(() => { try { process.kill(pid, 0); return true; } catch { return false; } }, { timeout: 15_000 }).toBe(false);
  try {
    for (const c of [fresh, site.center]) {
      for (const path of ['/', '/about', '/en', '/courses']) {
        const res = await request.get(`${c.url}${path}`, { maxRedirects: 0 });
        expect(res.status(), `${c.slug} ${path} with ecms-site down`).toBe(200);
        await sameBytes(res, `${c.slug} ${path} (ecms-site down)`);
        expect(res.headers()[RENDERER], 'Caddy answered').toBeUndefined();
        expect(res.headers()['cache-control'], `${path} no-cache`).toMatch(/no-cache/);
      }
      expect(await (await request.get(`${c.url}/robots.txt`)).text()).toMatch(/Disallow: \/\s*$/m);
      // the staff app never touched ecms-site
      expect((await request.get(`${c.url}/admin/login`)).status()).toBe(200);
    }
  } finally {
    // back up through stack.sh, with Q3's probe preloaded (pool counters + the render fault of the next test)
    execFileSync('bash', [STACK, 'up'], { encoding: 'utf8', timeout: 120_000, env: { ...process.env, NODE_OPTIONS: `--import=${PROBE}`, E2E_POOL_PROBE_DIR: PROBE_DIR } });
  }
  await expect.poll(async () => (await request.get(`${site.center.url}/`)).headers()[RENDERER], { timeout: 30_000 }).toBe('site');
});

test('the renderer throws on a published center: its `/` and site paths fall open to the SPA\'s index.html', async ({ request }) => {
  test.setTimeout(2 * 60_000);
  const sitePid = readFileSync(resolve(STATE, 'site.pid'), 'utf8').trim();
  const probe = JSON.parse(readFileSync(resolve(PROBE_DIR, 'site.json'), 'utf8')) as { pid: number };
  expect(String(probe.pid), 'ecms-site runs with the Q3 probe (restarted by the previous test)').toBe(sitePid);
  const broken = await buildCenterSite(owner, { rich: false, english: false, nameAr: 'مركز تعطل عرض موقعه', nameEn: 'Render Fault Center' });
  expect(await (await request.get(`${broken.center.url}/`)).text()).toContain('data-theme=');
  writeFileSync(resolve(PROBE_DIR, 'faults.json'), JSON.stringify({ renderThrows: [broken.center.tenantId] }));
  try {
    await expect.poll(async () => (await (await request.get(`${broken.center.url}/`)).body()).equals(INDEX), { timeout: 10_000 }).toBe(true);
    for (const path of ['/', '/courses', '/contact']) {
      const res = await request.get(`${broken.center.url}${path}`);
      expect(res.status(), path).toBe(200);
      await sameBytes(res, `render fault ${path}`);
      expect(res.headers()[RENDERER], 'ecms-site\'s fail-open answer').toBe('site');
      expect(res.headers()['cache-control']).toMatch(/no-cache/);
      expect(res.headers()['x-frame-options']).toBe('DENY');
    }
    // another published center is untouched
    expect(await (await request.get(`${site.center.url}/`)).text()).toContain('data-theme=');
    const log = readFileSync(resolve(STATE, 'site.log'), 'utf8');
    expect(log, 'ecms-site logged the failure').toMatch(new RegExp(`"msg":"site_center_error"[^\\n]*q3 fault`));
  } finally {
    writeFileSync(resolve(PROBE_DIR, 'faults.json'), JSON.stringify({ renderThrows: [] }));
  }
  await expect.poll(async () => (await (await request.get(`${broken.center.url}/`)).text()).includes('data-theme='), { timeout: 10_000 }).toBe(true);

  // a snapshot this renderer does not take (another payload version): refused, the SPA's bytes too
  platformSql(`update site_publications set payload = jsonb_set(payload, '{v}', '2'::jsonb), data_refreshed_at = now() where tenant_id = ${broken.center.tenantId}`);
  await expect.poll(async () => (await (await request.get(`${broken.center.url}/`)).body()).equals(INDEX), {
    message: 'a refused snapshot falls open (ecms-site revalidates within 15 s)', timeout: 40_000, intervals: [1000, 2000],
  }).toBe(true);
  await broken.api.dispose();
});

test('a published snapshot without a renderable home page fails open: `/` and every other page are the SPA\'s index (Q3-B1)', async ({ request }) => {
  // A damaged snapshot (`pages` not a list, or the home page gone — A5 never publishes one without it): never the
  // center's 404 at `/` — the staff and the students who type the center's address keep the app. ecms-site sees the
  // change within its 15 s stamp check.
  const broken = await buildCenterSite(owner, { rich: false, english: false, nameAr: 'مركز بلا صفحة رئيسية', nameEn: 'No Home Center' });
  platformSql(`update site_publications set payload = jsonb_set(payload, '{pages}', '"broken"'::jsonb), data_refreshed_at = now() where tenant_id = ${broken.center.tenantId}`);
  await expect.poll(async () => (await (await request.get(`${broken.center.url}/`)).body()).equals(INDEX), { timeout: 40_000 }).toBe(true);
  for (const path of ['/courses', '/about', '/no-such-page']) {
    const res = await request.get(`${broken.center.url}${path}`);
    expect(res.status(), path).toBe(200);
    expect((await res.body()).equals(INDEX), `${path} is the SPA index`).toBe(true);
  }
});

/* ================================================================ 7. locked and suspended centers */

test('a locked center (access billing_only) and a suspended one answer the 503 page; their staff links still work', async ({ request }) => {
  test.setTimeout(4 * 60_000);
  const locked = await buildCenterSite(owner, { rich: false, english: false, nameAr: 'مركز انتهى اشتراكه', nameEn: 'Locked Center' });
  const suspended = await buildCenterSite(owner, { rich: false, english: false, nameAr: 'مركز موقوف', nameEn: 'Suspended Center' });
  const text = 'الموقع متوقف مؤقتًا. تواصل مع المركز.';
  await putSettings(locked.api, { unavailableText: { ar: text, en: '' } });
  await locked.api.post(API.website.publish, {});
  // both sites served (and cached by ecms-site) before the change: the change must get through its caches
  for (const c of [locked, suspended]) expect((await request.get(`${c.center.url}/`)).status()).toBe(200);
  const changedAt = Date.now();
  platformSql(`update tenants set access = 'billing_only' where id = ${locked.center.tenantId}`);
  await owner.post(API.platform.tenantAction(suspended.center.tenantId, 'suspend'));
  try {
    for (const c of [locked, suspended]) {
      await expect.poll(async () => (await request.get(`${c.center.url}/`)).status(), {
        // the refresher's availability watch (every 60 s) bumps t:<id> and purges ecms-site, its host entry included
        // (Q3-B2: the next request after that purge; apps/api/test/center-site/availability-purge.int.spec.ts)
        message: `${c.center.slug}: the 503 page (the refresher's next pass, ≤ 60 s)`, timeout: 100_000, intervals: [1000, 2000],
      }).toBe(503);
      test.info().annotations.push({ type: 'unavailable after', description: `${c === locked ? 'locked' : 'suspended'}: ${((Date.now() - changedAt) / 1000).toFixed(1)} s` });
      console.log(`${c === locked ? 'locked' : 'suspended'} center → 503 after ${((Date.now() - changedAt) / 1000).toFixed(1)} s`);
      for (const path of ['/', '/courses', '/sitemap.xml']) {
        const res = await request.get(`${c.center.url}${path}`);
        expect(res.status(), `${c.center.slug} ${path}`).toBe(503);
        expect(res.headers()['retry-after']).toBe('3600');
        expect(res.headers()[RENDERER]).toBe('site');
        expect(res.headers()['content-type']).toMatch(/text\/html/);
        const body = await res.text();
        expect(body).toMatch(/<meta name="robots" content="[^"]*noindex/);
        if (c === locked) expect(body).toContain(text);
      }
    }
    // the SPA routes never went through ecms-site
    const r = await request.get(`${locked.center.url}/r/${locked.receiptToken}`);
    expect(r.status()).toBe(200);
    expect(r.headers()[RENDERER]).toBeUndefined();
    expect((await request.get(`${locked.center.url}/admin/login`)).status()).toBe(200);
  } finally {
    platformSql(`update tenants set access = 'full' where id = ${locked.center.tenantId}`);
    await owner.post(API.platform.tenantAction(suspended.center.tenantId, 'activate')).catch(() => undefined);
    await locked.api.dispose();
    await suspended.api.dispose();
  }
});

/* ================================================================ 8. /__site, robots, sitemap */

test('/__site/* is a 404 on center hosts (published, unpublished, custom domain), GET and POST', async ({ request }) => {
  for (const origin of [site.center.url, fresh.url, customOrigin]) {
    for (const path of ['/__site/purge', '/__site/health', '/__site/', '/__site']) {
      for (const method of ['GET', 'POST'] as const) {
        const res = await request.fetch(`${origin}${path}`, { method, data: method === 'POST' ? { scope: 'all' } : undefined, maxRedirects: 0 });
        expect(res.status(), `${method} ${origin}${path}`).toBe(404);
        expect(res.headers()[RENDERER], `${method} ${origin}${path} never reaches ecms-site`).toBeUndefined();
      }
    }
  }
});

test('robots.txt and sitemap.xml per host', async ({ request }) => {
  const own = `https://${site.center.slug}.ecms.localhost`;
  const robots = await (await request.get(`${site.center.url}/robots.txt`)).text();
  expect(robots).not.toMatch(/Disallow: \/\s*$/m);
  expect(robots).toContain(`Sitemap: ${own}/sitemap.xml`);
  const sitemap = await request.get(`${site.center.url}/sitemap.xml`);
  expect(sitemap.headers()['content-type']).toMatch(/xml/);
  const locs = [...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
  expect(locs.length).toBeGreaterThanOrEqual(site.pages.length);
  expect(locs.every((u) => u.startsWith(`${own}/`)), locs.join('\n')).toBe(true);
  for (const p of ['/', '/en', '/courses', `/courses/${site.courses[0]}`, `/teachers/${site.teachers[0]}`, '/en/contact', '/p/faq']) {
    expect(locs, `the sitemap lists ${p}`).toContain(`${own}${p}`);
  }
  // another published center: its own sitemap, nothing of this one
  const other = await (await request.get(`${fresh.url}/robots.txt`)).text();
  expect(other).toMatch(/Disallow: \/\s*$/m);
});

/* ================================================================ 9. the custom domain and its canonical */

test('a custom domain serves the site; «تعيينه نطاقًا أساسيًا للموقع» + «نشر الموقع» make it canonical; the subdomain stays protected', async ({ browser, request }) => {
  test.setTimeout(3 * 60_000);
  const own = `https://${site.center.slug}.ecms.localhost`;
  const canonicalOf = async (origin: string, path: string) =>
    (await (await request.get(`${origin}${path}`)).text()).match(/<link rel="canonical" href="([^"]+)"/)?.[1];

  const res = await request.get(`${customOrigin}/courses`);
  expect(res.status()).toBe(200);
  expect(res.headers()[RENDERER]).toBe('site');
  expect(await canonicalOf(customOrigin, '/courses')).toBe(`${own}/courses`);

  const { page, ctx, w } = await freshPage(browser, { platform: customOrigin });
  watches.push(w);
  await page.goto(`${customOrigin}/`);
  await expect(page.locator('html')).toHaveAttribute('data-theme', /.+/);
  expect(w.thirdParty, 'third party on the custom domain').toEqual([]);

  // the builder's action, in «إعدادات المركز › النطاق» (the staff app under /admin: the website is on)
  await signInUi(page, `${site.center.url}/admin`, site.center.ownerPhone, site.center.ownerPassword);
  await page.goto(`${site.center.url}/admin/settings/center/domain`);
  await page.getByTestId(TID.website.canonical(customDomainId)).click();
  await expect(page.getByTestId(`${TID.website.canonical(customDomainId)}-clear`)).toBeVisible();
  // the subdomain still has no remove action
  await expect(page.getByTestId(`domain-${site.center.slug}.ecms.localhost`).locator('[data-testid^="domain-delete-"]')).toHaveCount(0);
  await expect(page.getByTestId(`domain-${customHost}`).locator(`[data-testid="domain-delete-${customDomainId}"]`)).toBeVisible();

  // «نشر الموقع» carries the canonical into the snapshot
  await page.goto(`${site.center.url}/admin/settings/website`);
  await page.getByTestId(TID.website.publishSite).click();
  await page.getByTestId('website-publish-confirm').click();
  await expect.poll(() => canonicalOf(customOrigin, '/courses'), { timeout: 20_000 }).toBe(`https://${customHost}/courses`);
  expect(await canonicalOf(customOrigin, '/en/contact')).toBe(`https://${customHost}/en/contact`);
  // SEO-B: the subdomain now sends the site's visitors to the main domain (one address per page)
  const moved = await request.get(`${site.center.url}/en/contact`, { maxRedirects: 0 });
  expect(moved.status()).toBe(301);
  expect(moved.headers()['location']).toBe(`https://${customHost}/en/contact`);
  const robots = await (await request.get(`${customOrigin}/robots.txt`)).text();
  expect(robots).toContain(`Sitemap: https://${customHost}/sitemap.xml`);
  const locs = [...(await (await request.get(`${customOrigin}/sitemap.xml`)).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
  expect(locs.every((u) => u.startsWith(`https://${customHost}/`)), locs.join('\n')).toBe(true);

  // the removal protection holds: the center's own subdomain is still the primary one and cannot be removed
  const domains = await site.api.get<TenantDomainInfo[]>(API.settings.domains);
  const primary = domains.find((d) => d.isPrimary)!;
  expect(primary.domain).toBe(`${site.center.slug}.ecms.localhost`);
  const refused = await site.api.raw('DELETE', `${API.settings.domains}/${primary.id}`);
  expect(refused.status()).toBe(409);
  expect(((await refused.json()) as { code: string }).code).toBe('domain_primary');
  const home = await request.get(`${site.center.url}/`, { maxRedirects: 0 });
  expect(home.status()).toBe(301);
  expect(home.headers()[RENDERER]).toBe('site');
  expect((await request.get(`${customOrigin}/`)).headers()[RENDERER]).toBe('site');
  await ctx.close();
});

test('SEO-B: the subdomain 301s every site path to the main domain; staff, portal, POS, results and API paths stay; a renamed course 301s', async ({ request }) => {
  test.setTimeout(2 * 60_000);
  const get = (url: string) => request.get(url, { maxRedirects: 0 });
  // the site's paths (robots.txt and sitemap.xml too): the same path and query on the main domain
  for (const path of ['/', '/courses', `/courses/${site.courses[0]}`, `/teachers/${site.teachers[0]}`, '/en', '/en/contact', '/robots.txt', '/sitemap.xml', '/courses?grade=1&utm_source=wa']) {
    const r = await get(`${site.center.url}${path}`);
    expect(r.status(), path).toBe(301);
    expect(r.headers()['location'], path).toBe(`https://${customHost}${path}`);
  }
  // a trailing slash: one hop, without it
  expect((await get(`${site.center.url}/courses/${site.courses[1]}/`)).headers()['location']).toBe(`https://${customHost}/courses/${site.courses[1]}`);
  // never the staff app, the portal, the reception, the public links or the API: what they were (the SPA, the API) —
  // and, with SEO-A's Caddy rule (spa.caddy (spa_noindex)), every SPA answer says noindex, soft-404 paths included
  for (const path of ['/admin', '/admin/login', '/login', '/pos', '/kiosk', '/portal/login', `/r/${site.receiptToken}`, `/s/${site.resultsToken}`, '/no-such-page', '/settings/website']) {
    const r = await get(`${site.center.url}${path}`);
    expect(r.status(), path).toBe(200);
    expect(r.headers()[RENDERER], path).toBeUndefined();
    expect(await r.text(), path).toContain('<ecms-root');
    expect(r.headers()['x-robots-tag'], path).toBe('noindex, nofollow');
  }
  // the same soft-404 SPA on the main domain; a center without a published site: ecms-site's fallback (spaIndexResponse)
  expect((await get(`${customOrigin}/no-such-page`)).headers()['x-robots-tag']).toBe('noindex, nofollow');
  for (const c of [fresh, switchedOn]) {
    const r = await get(`${c.url}/`);
    expect(r.status()).toBe(200);
    expect(r.headers()['x-robots-tag'], c.url).toBe('noindex, nofollow');
  }
  // the site's own pages are indexable (no such header)
  for (const path of ['/', '/courses', `/courses/${site.courses[0]}`]) expect((await get(`${customOrigin}${path}`)).headers()['x-robots-tag'], path).toBeUndefined();
  expect((await get(`${site.center.url}${API.publicSite.formToken}`)).status()).not.toBe(301);
  // robots.txt and sitemap.xml per host: the main domain answers them itself, naming itself
  const robots = await get(`${customOrigin}/robots.txt`);
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toContain(`Sitemap: https://${customHost}/sitemap.xml`);
  expect((await get(`${customOrigin}/sitemap.xml`)).status()).toBe(200);

  // a renamed course keeps its old address: 301 to the new one (on the main domain), the query kept
  const old = site.courses[0]!;
  const renamed = `${old}-new`;
  const groups = await site.api.get<{ groupId: number; slug: string }[]>(API.website.groups);
  const g = groups.find((x) => x.slug === old)!;
  await site.api.put(API.website.group(g.groupId), { slug: renamed });
  await site.api.post(API.website.publish, {});
  await expect.poll(async () => (await get(`${customOrigin}/courses/${old}?ref=wa`)).headers()['location'], { timeout: 20_000 }).toBe(`/courses/${renamed}?ref=wa`);
  expect((await get(`${customOrigin}/courses/${old}`)).status()).toBe(301);
  expect((await get(`${customOrigin}/courses/${renamed}`)).status()).toBe(200);
  expect((await get(`${customOrigin}/courses/never-was-${old}`)).status()).toBe(404);
  // back again: the old address is live, the redirect gone (never a loop)
  await site.api.put(API.website.group(g.groupId), { slug: old });
  await site.api.post(API.website.publish, {});
  await expect.poll(async () => (await get(`${customOrigin}/courses/${old}`)).status(), { timeout: 20_000 }).toBe(200);
  expect((await get(`${customOrigin}/courses/${renamed}`)).headers()['location']).toBe(`/courses/${old}`);
});

/* ================================================================ 10. the XSS corpus over the editor's input */

/** Hostile strings a center's staff (or a stolen session) might type; none may run or break out anywhere. */
const XSS = [
  '<script>window.__xss=1</script>',
  '"><img src=x onerror="window.__xss=2">',
  "'><svg onload=window.__xss=3>",
  '</script><script>window.__xss=4</script>',
  '  </title><script>window.__xss=5</script>',
  '{{constructor.constructor("window.__xss=6")()}}',
  '<a href="javascript:window.__xss=7">x</a>',
  '[click](javascript:window.__xss=8) ![x](javascript:window.__xss=9)',
  '<iframe srcdoc="<script>parent.__xss=10</script>"></iframe>',
  '&lt;script&gt;window.__xss=11&lt;/script&gt; %3Cscript%3E',
];
/** a bilingual hostile text of at most `max` characters (the field's limit) */
const hostile = (i: number, max = 60) => ({ ar: `نص ${XSS[i % XSS.length]}`.slice(0, max), en: `text ${XSS[(i + 3) % XSS.length]}`.slice(0, max) });

test('the XSS corpus over the center editor\'s input: unsafe links refused, nothing runs on the site or in the preview', async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  const x = await buildCenterSite(owner, { rich: false, english: true, nameAr: `مركز ${XSS[1]}`.slice(0, 120), nameEn: `Center ${XSS[3]}`.slice(0, 120) });
  const pages = x.pages;
  const home = pages.find((p) => p.kind === 'home')!;
  const contact = pages.find((p) => p.kind === 'contact')!;

  // a javascript: / data: link is refused at save (isSafeHref)
  const cur = await x.api.get<CenterSitePageDto>(API.website.pageDraft(home.id));
  for (const href of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:x', '//evil.example/x']) {
    const bad = newCenterSection('cta-band');
    (bad.data as { primary: { label: { ar: string; en: string }; href: string } }).primary = { label: { ar: 'سجّل', en: 'Register' }, href };
    const res = await x.api.raw('PUT', API.website.pageDraft(home.id), { draft: { ...cur.draft, sections: [...cur.draft.sections, bad] } }, { [CMS_IF_MATCH_HEADER]: cmsRevTag(cur.draftRev) });
    expect(res.status(), `a link to ${href} is refused`).toBe(422);
  }

  // hostile text everywhere a center types (Markdown fields: `md`)
  let n = 0;
  const sections = (md: readonly string[]): CenterSection[] => {
    const hero = newCenterSection('hero');
    Object.assign(hero.data, { eyebrow: hostile(n++), title: hostile(n++), subtitle: hostile(n++) });
    const rich = newCenterSection('rich-text');
    Object.assign(rich.data, { body: { ar: md.join('\n\n'), en: md.join('\n\n') } });
    const faq = newCenterSection('faq');
    Object.assign(faq.data, { title: hostile(n++), jsonLd: true, items: XSS.map((_, i) => ({ q: hostile(i), a: { ar: `جواب ${md[i % md.length]}`, en: `answer ${md[(i + 1) % md.length]}` } })) });
    const stats = newCenterSection('stats');
    Object.assign(stats.data, { title: hostile(n++), items: [{ value: '15', prefix: { ar: '"><svg>', en: '<script>' }, suffix: { ar: '</script><b>', en: '"><img src=x>' }, label: hostile(n++) }] });
    const news = newCenterSection('news');
    Object.assign(news.data, { title: hostile(n++), items: [{ date: '2026-10-01', title: hostile(n++), text: { ar: md.join(' '), en: md.join(' ') }, media: null, link: null }] });
    const testimonials = newCenterSection('testimonials');
    Object.assign(testimonials.data, { title: hostile(n++), items: [{ quote: hostile(n++), name: hostile(n++), who: 'guardian', role: hostile(n++), photo: null, guardianConsent: false, consentStamp: null }] });
    return [hero, rich, faq, stats, news, testimonials];
  };
  // A. a draft with `javascript:` links in its Markdown: saved (a draft may hold anything), refused at publish
  //    (link_unsafe), and shown by the editor's preview without any of it
  const draftA = await x.api.get<CenterSitePageDto>(API.website.pageDraft(home.id));
  const savedA = await x.api.put<{ draftRev: number }>(API.website.pageDraft(home.id), { draft: { ...draftA.draft, sections: [...sections(XSS), ...draftA.draft.sections] }, langs: draftA.langs },
    { [CMS_IF_MATCH_HEADER]: cmsRevTag(draftA.draftRev) });
  const refused = await x.api.raw('POST', API.website.pagePublish(home.id), { draftRev: savedA.draftRev });
  expect(refused.status()).toBe(422);
  const issues = ((await refused.json()) as { details: { issues: { code: string }[] } }).details.issues;
  expect(issues.length).toBeGreaterThan(0);
  expect(issues.every((i) => i.code === 'link_unsafe'), JSON.stringify(issues)).toBe(true);
  const previewToken = await x.api.post<CmsPreviewTokenResponse>(API.website.pagePreviewToken(home.id));

  // B. the same corpus without the Markdown `javascript:` links, published on two pages; the data fields (teacher
  //    bio, course description: Markdown too) keep the whole corpus; the settings texts
  const md = XSS.filter((t) => !t.includes('](javascript:'));
  await savePublishPage(x.api, home.id, (c) => ({ draft: { ...c.draft, sections: [...sections(md), ...draftA.draft.sections], seo: { ...c.draft.seo, title: hostile(n++), description: hostile(n++) } } }));
  await savePublishPage(x.api, contact.id, (c) => ({ draft: { ...c.draft, sections: [...c.draft.sections, ...sections(md)] } }));
  await putSettings(x.api, {
    footer: { text: hostile(n++), links: [] }, notFoundText: hostile(n++), unavailableText: hostile(n++),
    contact: { address: hostile(n++), phones: ['+201012345678'], whatsapp: '+201012345678', email: 'info@example.com', map: { lat: 30.04, lng: 31.2, url: null }, hours: hostile(n++) },
  });
  const teachers = await x.api.get<{ teacherId: number }[]>(API.website.teachers);
  await x.api.put(API.website.teacher(teachers[0]!.teacherId), { bio: { ar: XSS.join('\n\n'), en: XSS.join(' ') }, headline: hostile(n++), displayName: hostile(n++) });
  const groups = await x.api.get<{ groupId: number }[]>(API.website.groups);
  await x.api.put(API.website.group(groups[0]!.groupId), { title: hostile(n++), description: { ar: XSS.join('\n\n'), en: XSS.join(' ') } });
  await x.api.post(API.website.publish, {});

  const { page, ctx, w } = await freshPage(browser);
  await recordCsp(ctx);
  const dialogs: string[] = [];
  page.on('dialog', (d) => { dialogs.push(d.message()); void d.dismiss(); });
  const checkPage = async (label: string) => {
    await page.waitForLoadState('networkidle');
    const found = await page.evaluate(() => {
      const w = window as unknown as { __xss?: number };
      const handlers = [...document.querySelectorAll('*')].flatMap((el) => [...el.attributes].filter((a) => /^on/i.test(a.name)).map((a) => `${el.tagName} ${a.name}`));
      const jsLinks = [...document.querySelectorAll('[href],[src],[action],[formaction]')].map((el) => el.getAttribute('href') ?? el.getAttribute('src') ?? el.getAttribute('action') ?? el.getAttribute('formaction') ?? '')
        .filter((u) => /^\s*(javascript|vbscript|data:text)/i.test(u));
      const scripts = [...document.querySelectorAll('script')].filter((sc) => !(sc.getAttribute('type') === 'application/json' || sc.getAttribute('type') === 'application/ld+json' || /^\/site(\.js(\?v=[0-9a-z]+)?|-[0-9a-f]{8}\.js)$/.test(sc.getAttribute('src') ?? '')));
      const frames = document.querySelectorAll('iframe').length;
      return { xss: w.__xss ?? null, handlers, jsLinks, scripts: scripts.map((sc) => sc.outerHTML.slice(0, 120)), frames };
    });
    expect(found, `${label}: nothing hostile in the DOM`).toEqual({ xss: null, handlers: [], jsLinks: [], scripts: [], frames: 0 });
    // the JSON-LD still parses (a `</script>` or U+2028 never breaks out of it)
    for (const ld of await page.locator('script[type="application/ld+json"]').allTextContents()) expect(() => JSON.parse(ld), `${label}: JSON-LD`).not.toThrow();
  };
  for (const path of ['/', '/en', '/contact', '/en/contact', `/teachers/${x.teachers[0]}`, `/courses/${x.courses[0]}`, '/p/no-such-page']) {
    await page.goto(`${x.center.url}${path}`);
    await checkPage(path);
    await expect(page).toHaveTitle(/.+/);
    // the corpus is there, as text (escaped, not dropped)
    if (path === '/' || path === '/contact') expect(await page.locator('main').innerText()).toContain('<script>window.__xss=1</script>');
  }
  // the editor's preview of draft A (its `javascript:` Markdown links included), on the center's own host (sandboxed)
  const preview = await page.goto(`${x.center.url}${previewToken.url}`);
  expect(preview?.status()).toBe(200);
  expect(preview?.headers()['content-security-policy']).toMatch(/sandbox/);
  await checkPage('preview');

  expect(dialogs, 'dialogs').toEqual([]);
  expect(await cspOf(page), 'CSP violations (an injected inline script or handler would report one)').toEqual([]);
  // the published 404's own status is the one console line allowed
  expect(w.errors.filter((e) => !/\/p\/no-such-page: Failed to load resource: the server responded with a status of 404/.test(e)), 'console errors').toEqual([]);
  expect(w.thirdParty, 'third party').toEqual([]);
  await ctx.close();
  await x.api.dispose();
});

/* ================================================================ 11. SEO-B: the builder's images in the browser */

test('SEO-B: the builder makes the logo\'s icons and the older images\' 320 px thumbnails; the site uses them', async ({ browser, request }) => {
  test.setTimeout(4 * 60_000);
  const y = await buildCenterSite(owner, { theme: 'signal', nameAr: 'مركز الأيقونات التعليمي', nameEn: 'Icons Learning Center' });
  const up = await y.api.ctx.fetch(API.settings.centerLogo, {
    method: 'PUT', multipart: { file: { name: 'logo.png', mimeType: 'image/png', buffer: logoPng(256) } }, headers: { Authorization: `Bearer ${y.api.auth.accessToken}` },
  });
  expect(up.status(), await up.text()).toBe(200);
  expect((await y.api.get<CenterSiteStatus>(API.website.status)).logoIcons).toBe('missing');
  const lacking = async () => (await y.api.get<CenterMediaDto[]>(API.website.media)).filter((m) => m.width > 320 && !m.variants.some((v) => v.w <= 320)).length;
  expect(await lacking()).toBeGreaterThan(0);

  const { page, ctx, w } = await freshPage(browser, { platform: y.center.url });
  watches.push(w);
  await signInUi(page, `${y.center.url}/admin`, y.center.ownerPhone, y.center.ownerPassword);
  await page.goto(`${y.center.url}/admin/settings/website`);
  await expect(page.getByTestId('website-seo-card')).toBeVisible();
  await expect.poll(async () => (await y.api.get<CenterSiteStatus>(API.website.status)).logoIcons, { timeout: 30_000 }).toBe('ok');
  await expect.poll(lacking, { timeout: 60_000 }).toBe(0);
  const thumbs = (await y.api.get<CenterMediaDto[]>(API.website.media)).flatMap((m) => m.variants.filter((v) => v.w === 320));
  expect(thumbs.length).toBeGreaterThan(0);
  expect(thumbs.every((v) => v.mime === 'image/webp' && /-320\.webp$/.test(v.path))).toBe(true);

  await y.api.post(API.website.publish, {});
  await expect.poll(async () => (await (await request.get(`${y.center.url}/`)).text()).includes('rel="apple-touch-icon" sizes="180x180"'), { timeout: 20_000 }).toBe(true);
  const home = await (await request.get(`${y.center.url}/`)).text();
  expect(home).toMatch(/<link rel="icon" type="image\/png" sizes="128x128" href="[^"]+-128\.png"><link rel="icon" type="image\/png" sizes="256x256" href="[^"]+-256\.png">/);
  const icon = /rel="apple-touch-icon" sizes="180x180" href="([^"]+)"/.exec(home)![1]!;
  const png = await request.get(`${y.center.url}${icon}`);
  expect(png.status()).toBe(200);
  expect(png.headers()['content-type']).toBe('image/png');
  await expect.poll(async () => (await (await request.get(`${y.center.url}/gallery`)).text()).includes(' 320w'), { timeout: 90_000 }).toBe(true);
  await ctx.close();
  await y.api.dispose();
});
