#!/usr/bin/env node
// Screenshots of the M1.1 mocks (Chromium, 390 and 1440 wide, full page) into ./shots, plus an optional axe pass.
// Usage: node docs/design/mock/shots.mjs [--axe=/path/to/axe.min.js] [page.html …]
// Playwright comes from the repo's node_modules; axe-core is not a repo dependency, so its path is passed in.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const axeArg = args.find((a) => a.startsWith('--axe='));
const pages = args.filter((a) => !a.startsWith('--'));
const targets = pages.length ? pages : ['home.html', 'pricing.html', 'home-en.html'];
const widths = [390, 1440];
mkdirSync(join(here, 'shots'), { recursive: true });

const browser = await chromium.launch();
let failures = 0;
for (const page of targets) {
  for (const width of widths) {
    const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    const errors = [];
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    p.on('pageerror', (e) => errors.push(String(e)));
    await p.goto(pathToFileURL(join(here, page)).href, { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready);
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const name = `${basename(page, '.html')}-${width}`;
    await p.screenshot({ path: join(here, 'shots', `${name}.png`), fullPage: true });
    console.log(`${name}: horizontal overflow ${overflow}px, console errors ${errors.length}${errors.length ? ' ' + errors.join(' | ') : ''}`);
    if (overflow > 0 || errors.length) failures++;
    // interactive states the full-page shot cannot show: the yearly prices and the other product-tour tabs
    if (page === 'pricing.html') {
      await p.click('label[for=period-year]');
      await p.locator('.pricing-root').screenshot({ path: join(here, 'shots', `pricing-yearly-${width}.png`) });
      await p.click('label[for=period-month]');
    }
    if (page.startsWith('home') && width === 1440) {
      for (const n of [2, 3, 4, 5]) {
        await p.click(`label[for=tour-${n}]`);
        await p.locator('#tour').screenshot({ path: join(here, 'shots', `${basename(page, '.html')}-tour-${n}-${width}.png`) });
      }
      await p.click('label[for=tour-1]');
    }
    if (axeArg) {
      await p.addScriptTag({ content: readFileSync(axeArg.slice(6), 'utf8') });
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
}
await browser.close();
process.exitCode = failures ? 1 : 0;
