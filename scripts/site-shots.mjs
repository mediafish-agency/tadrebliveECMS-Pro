#!/usr/bin/env node
// Screenshots of the public site as ecms-site renders it (docs/SITE.md «Checking the look»; docs/SAAS-DESIGN.md §5.1):
// Arabic and English, 390 and 1440 wide, full page, plus the interactive states a full-page shot cannot show (the yearly
// prices, every product-tour tab) — to compare with the approved M1.1 mock (docs/design/mock/shots/*.png).
// Also a gate (exit 1), the mock's own (docs/design/mock/shots.mjs) applied to the live renderer: every page answers
// 200 with `X-ECMS-Renderer: site`, no horizontal overflow, no console error (CSP violations included), and no text
// inside a mock screen (.ui) rendered below 6px (docs/DESIGN.md §9.6) — at the shot widths and at 360, 768 and 1101,
// in every tour tab. With --axe=<axe.min.js> every page × width also runs axe (WCAG 2.0–2.2 A/AA + best practice) and
// fails on a serious or critical violation (DESIGN §9.11).
//
// Usage (a running ecms-site, e.g. `npm run start:site -w @ecms/api` with the CMS seed; Chromium resolves *.localhost
// to the loopback, so the Host header is the platform host):
//   node scripts/site-shots.mjs [--base=http://ecms.localhost:3001] [--out=.tmp/site-shots] [--axe=/path/axe.min.js]
//                               [--widths=390,1440] [--js] [path …]     (default paths: / /pricing /en /en/pricing)
// --js also drives site.js in the browser with the API mocked (page.route): consent banner and cookies, collect beacons
// only after consent, withdrawal, the menu, the period toggle, a lead form and «نسيت رابط مركزك؟» (needs /demo and
// /signin, i.e. the CMS seed).
// Playwright comes from the repo's node_modules; axe-core is not a repo dependency, so its path is passed in.
// The app screenshots of §5.1 («from a seeded demo center … imported into cms_media») are not taken here: the site's
// product pictures are HTML mock screens (DESIGN §9.6), so there is nothing to import.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const base = opt('base', 'http://ecms.localhost:3001').replace(/\/+$/, '');
const out = resolve(root, opt('out', '.tmp/site-shots'));
const axePath = opt('axe', null);
const widths = opt('widths', '390,1440').split(',').map(Number).filter((n) => n > 0);
const checkOnly = [360, 768, 1101].filter((w) => !widths.includes(w));
const paths = args.filter((a) => !a.startsWith('--'));
const targets = paths.length ? paths : ['/', '/pricing', '/en', '/en/pricing'];
mkdirSync(out, { recursive: true });

/** '/en/pricing' → 'pricing-en', '/' → 'home' (the mock's shot names). */
const shotName = (path) => {
  const en = path === '/en' || path.startsWith('/en/');
  const rest = (en ? path.slice(3) : path).replace(/^\/+|\/+$/g, '').replace(/[^a-z0-9]+/gi, '-') || 'home';
  return en ? `${rest}-en` : rest;
};

/** Visible text inside mock screens rendered below 6px: «size label» for each offender (empty = pass). */
const tinyText = (p) => p.evaluate(() => [...document.querySelectorAll('.ui, .ui *')]
  .filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && el.checkVisibility({ visibilityProperty: true }))
  .map((el) => [parseFloat(getComputedStyle(el).fontSize), el.textContent.trim().slice(0, 24)])
  .filter(([fs]) => fs < 6)
  .map(([fs, s]) => `${fs.toFixed(2)}px «${s}»`));

/** The labels of every product-tour tab on the page (radio + label, no JS). */
const tourLabels = (p) => p.$$eval('.tour > input[type=radio]', (inputs) => inputs.map((i) => `label[for="${i.id}"]`));

/** tinyText in the page as it is and in every other tour tab (ends back on the first tab). */
async function tinyEverywhere(p) {
  const found = await tinyText(p);
  const labels = await tourLabels(p);
  for (const [n, sel] of labels.entries()) {
    if (n === 0) continue;
    await p.click(sel);
    found.push(...(await tinyText(p)).map((s) => `tour ${n + 1}: ${s}`));
  }
  if (labels.length) await p.click(labels[0]);
  return found;
}

async function open(browser, path, width) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  // the public API is not part of ecms-site: stub what site.js calls, so the gate does not depend on the API process
  await p.route('**/api/public/form-token', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"token":"v1.1700000000.abcdefghijkl.0123456789abcdef0123456789abcdef","minSec":3,"maxAgeSec":7200}' }));
  await p.route(/\/api\/public\/(collect|rum)$/, (r) => r.fulfill({ status: 204 }));
  const errors = [];
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('pageerror', (e) => errors.push(String(e)));
  const res = await p.goto(base + path, { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  // lay out every section as it is once scrolled to (content-visibility: auto skips the off-screen ones at load), so the
  // checks and the full-page shot see the whole page
  await p.addStyleTag({ content: 'main > section { content-visibility: visible !important; }' });
  const problems = [];
  if (!res || res.status() !== 200) problems.push(`status ${res?.status()}`);
  else if (res.headers()['x-ecms-renderer'] !== 'site') problems.push('no X-ECMS-Renderer: site');
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 0) problems.push(`horizontal overflow ${overflow}px`);
  return { ctx, p, errors, problems };
}

const browser = await chromium.launch();
let failures = 0;
if (args.includes('--js')) failures += await checkScript(browser);
for (const path of targets) {
  const name = shotName(path);
  for (const width of widths) {
    const { ctx, p, errors, problems } = await open(browser, path, width);
    // a first visit shows the consent banner (fixed to the viewport): shot once on its own, then out of the way
    const banner = p.locator('[data-consent-banner]');
    if (await banner.isVisible()) {
      if (path === targets[0]) await p.screenshot({ path: join(out, `consent-${width}.png`) });
      await banner.evaluate((b) => { b.hidden = true; });
    }
    await p.screenshot({ path: join(out, `${name}-${width}.png`), fullPage: true });
    const tiny = await tinyEverywhere(p);
    if (tiny.length) problems.push(`text below 6px: ${tiny.length} — ${tiny.slice(0, 8).join(' | ')}`);
    if (errors.length) problems.push(`console errors: ${errors.join(' | ')}`);
    const mock = join(root, 'docs/design/mock/shots', `${name}-${width}.png`);
    console.log(`${name}-${width}: ${problems.length ? problems.join('; ') : 'ok'}${existsSync(mock) ? `  (mock: ${mock.slice(root.length + 1)})` : ''}`);
    if (problems.length) failures++;
    // interactive states the full-page shot cannot show: the yearly prices and the other product-tour tabs
    const year = await p.$('.period .l-year');
    if (year) {
      await year.click();
      await p.locator('.pricing-root').first().screenshot({ path: join(out, `${name}-yearly-${width}.png`) });
      await p.click('.period .l-month');
    }
    if (width >= 1100) {
      const labels = await tourLabels(p);
      for (const [n, sel] of labels.entries()) {
        if (n === 0) continue;
        await p.click(sel);
        await p.locator('section:has(.tour)').first().screenshot({ path: join(out, `${name}-tour-${n + 1}-${width}.png`) });
      }
      if (labels.length) await p.click(labels[0]);
    }
    if (axePath) {
      // evaluated through the DevTools protocol: the page's CSP (script-src 'self', no inline) refuses an injected tag
      await p.evaluate(readFileSync(axePath, 'utf8'));
      const res = await p.evaluate(async () => {
        // eslint-disable-next-line no-undef
        const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
        return r.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, sample: v.nodes.slice(0, 3).map((x) => x.target.join(' ')) }));
      });
      const serious = res.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      console.log(`  axe: ${res.length} rule(s) violated, serious/critical ${serious.length}`);
      for (const v of res) console.log(`   - ${v.impact} ${v.id} ×${v.n} ${v.sample.join(' ; ')}`);
      if (serious.length) failures++;
    }
    await ctx.close();
  }
  // the 6px floor and the overflow between and below the shot widths (layouts change at 640, 860, 1080, 1100, 1181)
  for (const width of checkOnly) {
    const { ctx, p, errors, problems } = await open(browser, path, width);
    const tiny = await tinyEverywhere(p);
    if (tiny.length) problems.push(`text below 6px: ${tiny.length} — ${tiny.slice(0, 8).join(' | ')}`);
    if (errors.length) problems.push(`console errors: ${errors.join(' | ')}`);
    console.log(`${name}-${width} (check only): ${problems.length ? problems.join('; ') : 'ok'}`);
    if (problems.length) failures++;
    await ctx.close();
  }
}
await browser.close();
console.log(failures ? `${failures} check(s) failed` : `all checks passed; shots in ${out}`);
process.exitCode = failures ? 1 : 0;

/** site.js in a real browser, the public API mocked: returns the number of failed checks. */
async function checkScript(b) {
  let failed = 0;
  const ok = (cond, msg) => { console.log(`site.js: ${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) failed++; };
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const beacons = [];
  await page.route('**/api/public/collect', (r) => { beacons.push(JSON.parse(r.request().postData() || '{}')); r.fulfill({ status: 204 }); });
  await page.route('**/api/public/rum', (r) => r.fulfill({ status: 204 }));
  await page.route('**/api/public/form-token', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token: 'v1.1700000000.abcdefghijkl.0123456789abcdef0123456789abcdef', minSec: 3, maxAgeSec: 7200 }) }));
  const cookies = async () => Object.fromEntries((await ctx.cookies()).map((c) => [c.name, c.value]));
  const collectOn = async () => JSON.parse(await page.locator('#ecms-site').textContent()).collect === true;

  await page.goto(`${base}/?utm_source=fb&utm_campaign=launch&fbclid=XYZ`);
  ok(await page.locator('[data-consent-banner]').isVisible(), 'the consent banner shows until a choice is made');
  await page.waitForTimeout(300);
  ok(beacons.length === 0 && !(await cookies())['_ecms_cid'], 'nothing is sent or stored before consent');
  await page.locator('[data-consent-banner] [data-consent=accept]').click();
  await page.waitForTimeout(300);
  let c = await cookies();
  ok(/^v\d+\.11\.\d+$/.test(c['ecms_consent'] || ''), `accept all → ecms_consent=${c['ecms_consent']}`);
  ok(/^[0-9a-f]{32}$/.test(c['_ecms_cid'] || '') && /^fb\.1\.\d+\.XYZ$/.test(c['_fbc'] || ''), '_ecms_cid and _fbc (from fbclid) after consent');
  if (await collectOn()) ok(beacons.length === 1 && beacons[0].event === 'page_view' && beacons[0].utm?.source === 'fb' && beacons[0].cid === c['_ecms_cid'], 'one page_view with the utm and the cid');
  else console.log('site.js: (analytics not configured on this site: no collect expected)');
  await page.goto(`${base}/pricing`);
  ok(!(await page.locator('[data-consent-banner]').isVisible()), 'the choice is remembered');
  const year = page.locator('.period .l-year');
  if (await year.count()) {
    await year.click();
    ok(/period=year/.test((await page.locator('a[data-period-link]').first().getAttribute('href')) || ''), 'the signup link follows the yearly toggle');
  }
  await page.locator('[data-consent-open]').click();
  ok(await page.locator('dialog[data-consent-dialog]').evaluate((d) => d.open), 'the footer link opens the cookie settings');
  await page.locator('dialog input[name=analytics]').uncheck();
  await page.locator('dialog input[name=marketing]').uncheck();
  await page.locator('dialog [data-consent=save]').click();
  c = await cookies();
  ok(/^v\d+\.00\.\d+$/.test(c['ecms_consent'] || '') && !c['_ecms_cid'] && !c['_fbc'] && !c['_fbp'], 'withdrawal deletes _ecms_cid / _fbp / _fbc');
  const sent = beacons.length;
  await page.goto(`${base}/`);
  await page.waitForTimeout(300);
  ok(beacons.length === sent, 'nothing is sent after withdrawal');

  const m = await b.newContext({ viewport: { width: 390, height: 844 } });
  const mp = await m.newPage();
  await mp.goto(`${base}/`);
  await mp.locator('details[data-menu] summary').click();
  await mp.keyboard.press('Escape');
  ok(!(await mp.locator('details[data-menu]').evaluate((d) => d.open)) && (await mp.evaluate(() => document.activeElement?.tagName)) === 'SUMMARY', 'Escape closes the menu and returns the focus');
  await mp.locator('details[data-menu] summary').click();
  await mp.mouse.click(200, 700);
  ok(!(await mp.locator('details[data-menu]').evaluate((d) => d.open)), 'a click outside closes the menu');
  await m.close();

  let lead = null;
  let status = 429;
  let rejectNext = false;
  let posts = 0;
  await page.route('**/api/public/leads', (r) => {
    posts++;
    lead = JSON.parse(r.request().postData() || '{}');
    if (rejectNext) {
      rejectNext = false;
      return r.fulfill({ status: 422, contentType: 'application/json', body: '{"statusCode":422,"code":"form_rejected","details":{"reason":"expired"}}' });
    }
    return r.fulfill({ status, contentType: 'application/json', body: status === 200 ? '{"ok":true}' : '{"statusCode":429,"code":"lead_rate_limited"}' });
  });
  if ((await page.goto(`${base}/demo`))?.status() === 200 && (await page.locator('form[data-lead-form]').count())) {
    await page.locator('form[data-lead-form] button[type=submit]').click();
    ok((await page.locator('form[data-lead-form] .field-error:not([hidden])').count()) >= 3, 'an empty form shows the field errors');
    await page.fill('input[name=name]', 'أحمد علي');
    await page.fill('input[name=phone]', '٠١٠ ١٢٣٤ ٥٦٧٨');
    for (const f of await page.locator('form[data-lead-form] input[name=centerName]').all()) await f.fill('مركز النور');
    for (const sel of ['governorate', 'studentsRange', 'topic']) if (await page.locator(`select[name=${sel}]`).count()) await page.selectOption(`select[name=${sel}]`, { index: 1 });
    if (await page.locator('textarea[name=message][required]').count()) await page.fill('textarea[name=message]', 'سؤال عن الأسعار من فضلك');
    await page.locator('form[data-lead-form] button[type=submit]').click();
    await page.waitForTimeout(300);
    ok(((await page.locator('[data-form-status]').first().textContent()) || '').length > 0, 'a 429 shows the rate message');
    status = 200;
    rejectNext = true;
    posts = 0;
    await page.locator('form[data-lead-form] button[type=submit]').click();
    await page.waitForTimeout(600);
    ok(posts === 2, 'a refused (expired) time-trap token is replaced and the lead posted once more');
    ok(lead?.phone === '01012345678' && lead?.consent?.privacy === true && lead?.formToken?.startsWith('v1.'), 'the lead is posted as JSON with the time-trap token');
    ok(await page.locator('[data-form-success]').isVisible(), 'the success box replaces the form');
  } else console.log('site.js: (no /demo lead form on this site: skipped)');

  await page.goto(`${base}/signin?find=1`);
  const baseDomain = await page.locator('[data-find-center]').getAttribute('data-base');
  await page.route('**/api/public/find-center/start', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ challengeId: '0f8fad5b-d9cb-469f-a165-70867728950e', otp: { channel: null, resendAfterSec: 2, expiresInSec: 300 } }) }));
  let tries = 0;
  await page.route('**/api/public/find-center/verify', (r) => r.fulfill(++tries === 1
    ? { status: 422, contentType: 'application/json', body: JSON.stringify({ statusCode: 422, code: 'otp_invalid', details: { attemptsLeft: 3 } }) }
    : { status: 200, contentType: 'application/json', body: JSON.stringify({ centers: [{ slug: 'nour', nameAr: 'مركز النور', nameEn: null, url: `https://nour.${baseDomain}/admin/login` }, { slug: 'evil', nameAr: 'x', nameEn: null, url: 'https://evil.example/admin' }] }) }));
  await page.fill('input[name=phone]', '01012345678');
  await page.locator('[data-step=phone] button[type=submit]').click();
  await page.waitForTimeout(200);
  ok(await page.locator('[data-step=code]').isVisible() && await page.locator('[data-resend]').isDisabled(), 'find center: the code step, resend waiting');
  await page.fill('input[name=code]', '123456');
  await page.locator('[data-step=code] button[type=submit]').click();
  await page.waitForTimeout(200);
  ok(((await page.locator('[data-form-status]').textContent()) || '').includes('3'), 'a wrong code says how many attempts are left');
  await page.locator('[data-step=code] button[type=submit]').click();
  await page.waitForTimeout(200);
  ok((await page.locator('[data-centers] li').count()) === 1 && (await page.locator('[data-centers] a').getAttribute('href')) === `https://nour.${baseDomain}/admin/login`, 'only a center of this platform is listed');
  ok(errors.length === 0, `no script error${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await ctx.close();
  return failed;
}
