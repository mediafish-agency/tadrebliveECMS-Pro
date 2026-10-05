// Screenshot matrix for UI review: AR/EN × light/dark × desktop(1440)/mobile(390), logged in, console errors reported.
// Usage: node scripts/dev/screens.mjs --base http://uidemo.ecms.localhost:4321 --login 01000000009 --password UiDemo2026x \
//          --out /path/to/dir /m/student /m/student/1 /attendance ...
//   (--platform for the platform console: base http://ecms.localhost:PORT, login admin@ecms.local)
//   --only ar-light-desk  to limit the matrix;  --browser webkit  to check WebKit rendering;  --numerals arab  Arabic-Indic digits
import { chromium, webkit } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const args = process.argv.slice(2); const opt = {}; const routes = [];
for (let i = 0; i < args.length; i++) { if (args[i].startsWith('--')) opt[args[i].slice(2)] = args[i + 1]?.startsWith('--') || args[i + 1] === undefined ? true : args[++i]; else routes.push(args[i]); }
const base = opt.base; const out = opt.out ?? './screens'; mkdirSync(out, { recursive: true });
const engine = opt.browser === 'webkit' ? webkit : chromium;
const browser = await engine.launch();
const combos = [];
for (const lang of ['ar', 'en']) for (const theme of ['light', 'dark']) for (const [w, h, tag] of [[1440, 900, 'desk'], [390, 844, 'mob']]) combos.push({ lang, theme, w, h, tag });
const only = opt.only ? String(opt.only).split(',') : null;
let errors = 0;
for (const c of combos) {
  const key = `${c.lang}-${c.theme}-${c.tag}`; if (only && !only.includes(key)) continue;
  const ctx = await browser.newContext({ viewport: { width: c.w, height: c.h }, reducedMotion: 'reduce', locale: c.lang === 'ar' ? 'ar-EG' : 'en-US', timezoneId: 'Africa/Cairo' });
  await ctx.addInitScript(([l, t]) => localStorage.setItem('ecms.prefs', JSON.stringify({ lang: l, theme: t })), [c.lang, c.theme]);
  // Signed-in users' saved settings override local prefs: rewrite them per combo in auth responses (nothing is saved server-side).
  await ctx.route(/\/api\/auth\/(login|refresh|me)$/, async (route) => {
    const res = await route.fetch(); let body = await res.text();
    try { const j = JSON.parse(body); const u = j.user ?? j; if (u && u.settings) { u.settings.lang = c.lang; u.settings.theme = c.theme; if (opt.numerals) u.settings.numerals = opt.numerals; } body = JSON.stringify(j); } catch {}
    await route.fulfill({ response: res, body });
  });
  await ctx.route(/\/api\/settings\/me$/, (route) => (route.request().method() === 'PATCH' ? route.fulfill({ status: 200, body: '{}' }) : route.continue()));
  const page = await ctx.newPage();
  // «networkidle» never comes once signed in (the notifications stream stays open): wait for the other requests instead
  const inflight = new Set(); let last = Date.now();
  const counted = (r) => !/\/api\/notifications\/stream/.test(r.url());
  page.on('request', (r) => { if (counted(r)) { inflight.add(r); last = Date.now(); } });
  for (const ev of ['requestfinished', 'requestfailed']) page.on(ev, (r) => { if (inflight.delete(r)) last = Date.now(); });
  const settle = async () => { const end = Date.now() + 15000; while (Date.now() < end && (inflight.size || Date.now() - last < 500)) await page.waitForTimeout(100); };
  page.on('console', (m) => { if (m.type() === 'error' && !/401|Unauthorized/.test(m.text())) { errors++; console.log(`  [console ${key}] ${m.text().slice(0, 160)}`); } });
  page.on('pageerror', (e) => { errors++; console.log(`  [pageerror ${key}] ${String(e).slice(0, 160)}`); });
  await page.goto(base + '/login', { waitUntil: 'networkidle' });
  if (opt.login) {
    await page.locator('[data-testid="login-input"]').fill(String(opt.login));
    await page.locator('[data-testid="password-input"]').fill(String(opt.password));
    await page.locator('[data-testid="login-submit"]').click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 }).catch(() => {});
  }
  for (const r of routes.length ? routes : ['/']) {
    await page.goto(base + r, { waitUntil: 'load' }); await settle(); await page.waitForTimeout(600);
    const name = `${(r.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'home')}-${key}.png`;
    await page.screenshot({ path: `${out}/${name}`, fullPage: c.tag === 'desk' });
    console.log('shot', name);
  }
  await ctx.close();
}
await browser.close();
console.log('console/page errors:', errors);
