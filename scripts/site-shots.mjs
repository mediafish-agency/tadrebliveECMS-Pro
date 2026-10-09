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
//                               [--widths=390,1440] [path …]            (default paths: / /pricing /en /en/pricing)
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
  const errors = [];
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('pageerror', (e) => errors.push(String(e)));
  const res = await p.goto(base + path, { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  const problems = [];
  if (!res || res.status() !== 200) problems.push(`status ${res?.status()}`);
  else if (res.headers()['x-ecms-renderer'] !== 'site') problems.push('no X-ECMS-Renderer: site');
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 0) problems.push(`horizontal overflow ${overflow}px`);
  return { ctx, p, errors, problems };
}

const browser = await chromium.launch();
let failures = 0;
for (const path of targets) {
  const name = shotName(path);
  for (const width of widths) {
    const { ctx, p, errors, problems } = await open(browser, path, width);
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
