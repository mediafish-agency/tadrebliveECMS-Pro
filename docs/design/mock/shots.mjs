#!/usr/bin/env node
// Screenshots of the M1.1 mocks (Chromium, 390 and 1440 wide, full page) into ./shots, plus an optional axe pass.
// Also a gate (exit 1): no horizontal overflow, no console error, and no text inside a mock screen (.ui) rendered
// below 6px (docs/DESIGN.md §9.6) — at the two shot widths and at 360, 768 and 1101 (no shots there), in every tour tab.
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
const checkOnly = [360, 768, 1101];
mkdirSync(join(here, 'shots'), { recursive: true });

/** Visible text inside mock screens rendered below 6px: «size label» for each offender (empty = pass). */
const tinyText = (p) => p.evaluate(() => [...document.querySelectorAll('.ui, .ui *')]
  .filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && el.checkVisibility({ visibilityProperty: true }))
  .map((el) => [parseFloat(getComputedStyle(el).fontSize), el.textContent.trim().slice(0, 24)])
  .filter(([fs]) => fs < 6)
  .map(([fs, s]) => `${fs.toFixed(2)}px «${s}»`));
/** tinyText in the page as it is and in every other product-tour tab (the tour ends back on tab 1). */
async function tinyEverywhere(p) {
  const found = await tinyText(p);
  if (await p.$('#tour-2')) {
    for (const n of [2, 3, 4, 5]) {
      await p.click(`label[for=tour-${n}]`);
      found.push(...(await tinyText(p)).map((s) => `tour ${n}: ${s}`));
    }
    await p.click('label[for=tour-1]');
  }
  return found;
}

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
    const tiny = await tinyEverywhere(p);
    if (tiny.length) { failures++; console.log(`  text below 6px: ${tiny.length} — ${tiny.slice(0, 8).join(' | ')}`); }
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
  // the 6px floor between and below the shot widths (the hero, the bento and the tour change layout at 640, 1080, 1100)
  for (const width of checkOnly) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    await p.goto(pathToFileURL(join(here, page)).href, { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready);
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const tiny = await tinyEverywhere(p);
    console.log(`${basename(page, '.html')}-${width} (check only): horizontal overflow ${overflow}px, text below 6px ${tiny.length}${tiny.length ? ' — ' + tiny.slice(0, 8).join(' | ') : ''}`);
    if (overflow > 0 || tiny.length) failures++;
    await ctx.close();
  }
}
await browser.close();
process.exitCode = failures ? 1 : 0;
