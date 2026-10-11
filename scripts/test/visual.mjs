#!/usr/bin/env node
// The visual matrix for review (docs/SAAS-DESIGN.md §9 «an AR/EN × 390/1440 matrix for every marketing page and admin
// screen, reviewed in a design-critic pass»; docs/QA.md): full-page screenshots through the front door of
//   - the marketing pages (the main ones; --all: every URL of the sitemap), Arabic and English;
//   - the public SPA pages (/signup, /admin/login) and the key /admin screens, signed in as the platform owner, in
//     Arabic and in English (the console's language toggle; the owner's own setting is put back at the end);
// at 390 and 1440 px, into a git-ignored directory (default .tmp/qa/visual) with an index.html contact sheet.
// Each shot also checks what a screenshot hides: console errors (CSP included) and horizontal overflow — listed, and
// exit 1 when any is found.
//
//   node scripts/test/visual.mjs [--base=http://ecms.localhost:4400] [--widths=390,1440] [--all] [--no-admin]
//                                [--out=.tmp/qa/visual]
// The console screens need the e2e owner (E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD, default the e2e stack's).
//
// Phase 3 (Q3): `--centers[=.tmp/qa/center-sites.json]` shoots the centers' websites instead — every page of each
// center of the manifest (e2e/center-site-seed.spec.ts: one per theme) and its 404, Arabic and English, at --widths in
// Chromium, and with `--webkit` also in WebKit with the iPhone 13 profile (390 px). Groups `center-<theme>`.
//   WebKit here: its network process must not load the VS Code snap's GIO modules (the launch drops those variables),
//   and the door is plain http while ecms-site (production mode) sends `upgrade-insecure-requests`, which WebKit applies
//   to http://*.localhost too — the WebKit shots take that one directive out of the page's CSP (production is https).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const base = opt('base', process.env.E2E_DOOR_URL ?? `http://ecms.localhost:${process.env.ECMS_DOOR_PORT ?? 4400}`).replace(/\/+$/, '');
const widths = opt('widths', '390,1440').split(',').map(Number).filter((n) => n > 0);
const out = resolve(root, opt('out', '.tmp/qa/visual'));
const email = process.env.E2E_PLATFORM_EMAIL ?? 'admin@e2e.local';
const password = process.env.E2E_PLATFORM_PASSWORD ?? 'E2e#Owner2026';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
// Phase 3: the centers' websites (one center per theme, from the manifest e2e/center-site-seed.spec.ts writes)
const centersArg = args.find((a) => a === '--centers' || a.startsWith('--centers='));
const centers = centersArg ? JSON.parse(readFileSync(resolve(root, centersArg.split('=')[1] ?? '.tmp/qa/center-sites.json'), 'utf8')).centers : null;

const MAIN = ['/', '/features', '/features/attendance', '/features/reception', '/pricing', '/demo', '/contact', '/about', '/blog',
  '/blog/ecms-pro-launch', '/help', '/help/getting-started', '/help/getting-started/create-your-center', '/signin', '/signin?find=1',
  '/legal/privacy', '/no-such-page'];

async function marketingPaths() {
  if (!args.includes('--all')) return [...MAIN, ...MAIN.map((p) => (p === '/' ? '/en' : `/en${p}`))];
  const xml = await (await fetch(`${base}/sitemap.xml`)).text();
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
}

const name = (path) => (path.replace(/^\/+|\/+$/g, '').replace(/[^a-z0-9]+/gi, '-') || 'home');
const shots = [];
const problems = [];

/** One page at one width: the shot, then its console errors and horizontal overflow. */
async function shoot(page, group, label, width, errors) {
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({ content: 'main > section { content-visibility: visible !important; }' }).catch(() => undefined);
  await page.waitForTimeout(300);
  const file = `${group}/${label}-${width}.png`;
  mkdirSync(join(out, group), { recursive: true });
  await page.screenshot({ path: join(out, file), fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const found = [...errors.splice(0)];
  if (overflow > 0) found.push(`horizontal overflow ${overflow}px`);
  if (found.length) problems.push(`${file}: ${found.join(' | ')}`);
  shots.push({ group, label, width, file, ok: !found.length });
  console.log(`${file}${found.length ? `  ✗ ${found.join(' | ')}` : ''}`);
}

function watch(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

const browser = await chromium.launch();

// 1. the marketing site (the consent banner shot once, then hidden: it is fixed to the viewport)
for (const path of centers ? [] : await marketingPaths()) {
  const en = path === '/en' || path.startsWith('/en/');
  for (const width of widths) {
    const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, reducedMotion: 'reduce', locale: en ? 'en-US' : 'ar-EG' });
    const page = await ctx.newPage();
    const errors = watch(page);
    const res = await page.goto(base + path, { waitUntil: 'networkidle' });
    // a real 404 page: the browser logs the document's own status, which is the point of the page
    if (res?.status() === 404) errors.splice(0, errors.length, ...errors.filter((e) => !/status of 404/.test(e)));
    const banner = page.locator('[data-consent-banner]');
    if (await banner.isVisible()) {
      if (path === '/' || path === '/en') await shoot(page, 'site', `consent-${en ? 'en' : 'ar'}`, width, errors);
      await banner.evaluate((b) => { b.hidden = true; });
    }
    await shoot(page, 'site', en ? `${name(path.slice(3))}-en` : `${name(path)}-ar`, width, errors);
    await ctx.close();
  }
}

// 2. the SPA's public pages and the console
if (!args.includes('--no-admin') && !centers) {
  const ADMIN = [
    ['dashboard', '/admin/dashboard'], ['centers', '/admin/m/tenant'], ['center', null], ['subscriptions', '/admin/subscriptions'],
    ['plans', '/admin/plans'], ['plan', null], ['leads', '/admin/leads'], ['leads-board', '/admin/leads/board'], ['signups', '/admin/signups'],
    ['content-pages', '/admin/content/pages'], ['page-editor', null], ['content-blog', '/admin/content/blog'], ['content-media', '/admin/content/media'],
    ['settings-signup', '/admin/settings/signup'], ['settings-otp', '/admin/settings/otp'], ['staff', '/admin/staff'], ['audit', '/admin/audit'],
    ['health', '/admin/health'],
  ];
  /** the screens without a fixed URL: the first row of their list */
  const OPEN = {
    center: async (page) => { await page.goto(`${base}/admin/m/tenant`); await page.locator('[data-testid="list-row-0"]').click(); await page.waitForURL(/\/admin\/(m\/tenant|centers)\/\d+/); },
    plan: async (page) => { await page.goto(`${base}/admin/plans`); await page.locator('[data-testid^="admin-plan-"]').first().click(); await page.waitForURL(/\/admin\/plans\/\d+/); },
    'page-editor': async (page) => { await page.goto(`${base}/admin/content/pages`); await page.locator('[data-testid^="cms-page-"]').first().click(); await page.locator('[data-testid="cms-outline"]').waitFor({ state: 'attached' }); },
  };
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', locale: 'ar-EG' });
  for (const width of widths) {
    const ctx = width === 1440 ? desktop : await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce', locale: 'ar-EG' });
    const page = await ctx.newPage();
    const errors = watch(page);
    for (const path of ['/signup', '/admin/login']) {
      await page.goto(base + path, { waitUntil: 'networkidle' });
      await page.locator('[data-testid]').first().waitFor();
      await shoot(page, 'spa', `${name(path)}-ar`, width, errors);
    }
    if (ctx !== desktop) await ctx.close();
  }

  // one sign-in (the API allows 10 a minute); the 390 px shots reuse its session through the refresh cookie
  const page = await desktop.newPage();
  const errors = watch(page);
  await page.goto(`${base}/admin/login`);
  await page.locator('[data-testid="login-input"]').fill(email);
  await page.locator('[data-testid="password-input"]').fill(password);
  await page.locator('[data-testid="login-submit"]').click();
  await page.locator('[data-testid="shell-sidebar"]').waitFor({ timeout: 20_000 });
  const startDir = await page.locator('html').getAttribute('dir');
  const setLang = async (p, lang) => {
    const dir = lang === 'ar' ? 'rtl' : 'ltr';
    if ((await p.locator('html').getAttribute('dir')) === dir) return;
    await p.locator('[data-testid="lang-toggle"]').first().click();
    const flipped = await p.waitForFunction((d) => document.documentElement.dir === d, dir, { timeout: 2_000 }).then(() => true, () => false);
    if (!flipped) await p.getByRole('menuitem', { name: lang === 'en' ? /^\s*(English|EN)\s*$/i : /العربية|عربي/ }).first().click();
    await p.waitForFunction((d) => document.documentElement.dir === d, dir);
  };
  for (const lang of ['ar', 'en']) {
    await setLang(page, lang);
    for (const width of widths) {
      await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
      for (const [label, path] of ADMIN) {
        if (path) await page.goto(base + path, { waitUntil: 'networkidle' });
        else await OPEN[label](page);
        await page.waitForLoadState('networkidle').catch(() => undefined);
        await shoot(page, 'admin', `${label}-${lang}`, width, errors);
      }
    }
  }
  await setLang(page, startDir === 'ltr' ? 'en' : 'ar');
  await desktop.close();
}
// 3. the centers' websites: every page AR / EN per theme, Chromium at --widths (+ WebKit iPhone 13 with --webkit)
if (centers) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIO_|GTK_|GDK_|LOCPATH$|GSETTINGS_)/.test(k)));
  const engines = [{ name: 'chromium', browser, widths }];
  if (args.includes('--webkit')) engines.push({ name: 'webkit', browser: await webkit.launch({ env: clean }), widths: [390] });
  for (const c of centers) {
    const origin = c.url.replace(/\/+$/, '');
    const pages = [...c.paths.ar, '/p/no-such-page', ...c.paths.en, '/en/p/no-such-page'];
    for (const engine of engines) {
      for (const width of engine.widths) {
        const ctx = await engine.browser.newContext(engine.name === 'webkit'
          ? { ...devices['iPhone 13'], reducedMotion: 'reduce', locale: 'ar-EG' }
          : { viewport: { width, height: width < 600 ? 844 : 900 }, reducedMotion: 'reduce', locale: 'ar-EG' });
        if (engine.name === 'webkit') {
          await ctx.route((u) => u.origin === origin && !/\.(css|js|woff2|png|webp|jpg|svg)$/.test(u.pathname) && !u.pathname.startsWith('/files/'), async (route) => {
            const res = await route.fetch();
            const headers = { ...res.headers() };
            if (headers['content-security-policy']) headers['content-security-policy'] = headers['content-security-policy'].replace(/;\s*upgrade-insecure-requests/, '');
            await route.fulfill({ response: res, headers });
          });
        }
        const page = await ctx.newPage();
        const errors = watch(page);
        for (const path of pages) {
          const res = await page.goto(origin + path, { waitUntil: 'networkidle' });
          if (res?.status() === 404) errors.splice(0, errors.length, ...errors.filter((e) => !/status of 404/.test(e)));
          const en = path === '/en' || path.startsWith('/en/');
          const label = `${en ? `${name(path.slice(3)).replace(/-[a-z0-9]{4}$/, '')}-en` : `${name(path).replace(/-[a-z0-9]{4}$/, '')}-ar`}${engine.name === 'webkit' ? '-webkit' : ''}`;
          await shoot(page, `center-${c.theme}`, label, width, errors);
        }
        await ctx.close();
      }
    }
  }
  for (const e of engines) if (e.browser !== browser) await e.browser.close();
}
await browser.close();

// the contact sheet
const groups = [...new Set(shots.map((s) => s.group))];
const cell = (s) => `<figure${s.ok ? '' : ' class="bad"'}><a href="${s.file}"><img loading="lazy" src="${s.file}" alt=""></a><figcaption>${s.label} · ${s.width}</figcaption></figure>`;
writeFileSync(join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>ECMS Pro visual matrix</title>
<style>body{font:14px system-ui;margin:16px;background:#f5f4f1}h2{margin:24px 0 8px}div{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
figure{margin:0;background:#fff;border:1px solid #ddd;border-radius:8px;padding:6px}figure.bad{border-color:#dc0022}img{width:100%;height:280px;object-fit:cover;object-position:top}figcaption{font-size:12px;color:#555}</style>
<h1>Visual matrix — ${new Date().toISOString()} — ${base}</h1>${problems.length ? `<pre>${problems.join('\n')}</pre>` : '<p>No console error, no horizontal overflow.</p>'}
${groups.map((g) => `<h2>${g}</h2><div>${shots.filter((s) => s.group === g).map(cell).join('')}</div>`).join('\n')}`);
console.log(`\n${shots.length} screenshots in ${out} (index.html)`);
if (problems.length) {
  console.error(`${problems.length} shot(s) with console errors or horizontal overflow:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
