#!/usr/bin/env node
// Accessibility gate of the public pages (docs/SAAS-DESIGN.md §1.7 «axe reports 0 serious issues»; docs/QA.md), run
// against the front door: axe-core (WCAG 2.0–2.2 A/AA + best practice) on the main pages, Arabic and English, at 390
// and 1440 px — the marketing site, /signin and its find view, and (with --spa) the SPA's public pages /signup and
// /admin/login. Fails (exit 1) on any serious or critical violation; minor and moderate ones are listed. The consent
// banner is part of the page (a first visit shows it), so it is checked too. The report goes to --out.
//
//   node scripts/test/axe.mjs [--base=http://ecms.localhost:4400] [--widths=390,1440] [--spa] [--axe=/path/axe.min.js]
//                             [--out=.tmp/qa/axe] [path …]
//
// axe-core is not a repo dependency: --axe= / AXE_CORE, else `npx --yes --package=axe-core@4.14.0` puts it in npm's
// cache and the path is read from there.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const base = opt('base', process.env.E2E_DOOR_URL ?? `http://ecms.localhost:${process.env.ECMS_DOOR_PORT ?? 4400}`).replace(/\/+$/, '');
const widths = opt('widths', '390,1440').split(',').map(Number).filter((n) => n > 0);
const out = resolve(root, opt('out', '.tmp/qa/axe'));
const MAIN = ['/', '/features', '/features/attendance', '/pricing', '/demo', '/contact', '/about', '/blog', '/help', '/signin', '/signin?find=1'];
const paths = args.filter((a) => !a.startsWith('--'));
const targets = paths.length ? paths : [...MAIN, ...MAIN.map((p) => (p === '/' ? '/en' : `/en${p}`))];
const spa = args.includes('--spa') ? ['/signup', '/admin/login'] : [];
mkdirSync(out, { recursive: true });

function axeSource() {
  const given = opt('axe', process.env.AXE_CORE);
  if (given) return readFileSync(given, 'utf8');
  const r = spawnSync('npx', ['--yes', '--package=axe-core@4.14.0', '--', 'node', '-e',
    "const p=process.env.PATH.split(require('path').delimiter).find((x)=>x.includes('_npx'));process.stdout.write(require('path').resolve(p,'..','axe-core','axe.min.js'))"],
  { encoding: 'utf8', timeout: 120_000 });
  const file = r.stdout.trim();
  if (r.status !== 0 || !existsSync(file)) throw new Error(`axe-core not found (pass --axe=/path/axe.min.js): ${r.stderr}`);
  return readFileSync(file, 'utf8');
}

const AXE = axeSource();
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

const browser = await chromium.launch();
const report = [];
let serious = 0;
for (const path of [...targets, ...spa]) {
  for (const width of widths) {
    const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, reducedMotion: 'reduce', locale: path.startsWith('/en') ? 'en-US' : 'ar-EG' });
    const p = await ctx.newPage();
    const res = await p.goto(base + path, { waitUntil: 'networkidle' });
    if (!res || res.status() !== 200) throw new Error(`${path} → ${res?.status()}`);
    // the SPA renders after load: wait for its first view
    if (spa.includes(path)) await p.waitForSelector('[data-testid]', { timeout: 15_000 });
    await p.evaluate(() => document.fonts.ready);
    // every section laid out as once scrolled to (content-visibility: auto skips the off-screen ones at load)
    await p.addStyleTag({ content: 'main > section { content-visibility: visible !important; }' }).catch(() => undefined);
    // evaluated through the DevTools protocol: the page's CSP (script-src 'self', no inline) refuses an injected tag
    await p.evaluate(AXE);
    const violations = await p.evaluate(async (tags) => {
      // eslint-disable-next-line no-undef
      const r = await axe.run(document, { runOnly: { type: 'tag', values: tags } });
      return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, n: v.nodes.length, targets: v.nodes.slice(0, 5).map((x) => x.target.join(' ')) }));
    }, TAGS);
    const bad = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    serious += bad.length;
    report.push({ path, width, violations });
    console.log(`${path} @${width}: ${violations.length ? `${violations.length} rule(s), serious/critical ${bad.length}` : 'clean'}`);
    for (const v of violations) console.log(`   - ${v.impact} ${v.id} ×${v.n}: ${v.help} — ${v.targets.join(' ; ')}`);
    await ctx.close();
  }
}
await browser.close();
writeFileSync(join(out, 'axe.json'), JSON.stringify({ base, at: new Date().toISOString(), tags: TAGS, report }, null, 2));
if (serious) {
  console.error(`\n${serious} serious/critical violation(s) (report: ${join(out, 'axe.json')})`);
  process.exit(1);
}
console.log(`\naxe: 0 serious/critical on ${report.length} page × width runs (report: ${join(out, 'axe.json')})`);
