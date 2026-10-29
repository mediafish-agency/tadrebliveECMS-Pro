#!/usr/bin/env node
// Lighthouse budgets of the public site (docs/SAAS-DESIGN.md §1.7; docs/QA.md), run against the front door so Caddy's
// compression and the production headers apply:
//   - Lighthouse mobile (simulated Slow 4G, 4× CPU) on home and pricing, Arabic and English: Performance ≥ 95,
//     Accessibility ≥ 95, Best Practices ≥ 95, SEO = 100; LCP ≤ 2.0 s, CLS ≤ 0.05, TBT ≤ 200 ms (INP has no lab value:
//     TBT is its lab proxy);
//   - sizes, gzipped: HTML ≤ 40 KB per page, the site CSS ≤ 45 KB, the site JS ≤ 15 KB.
// Each page runs `--runs` times (default 3) and is judged on the median of each score (Lighthouse's own advice for a
// noisy machine). Exit 1 when a budget fails. Reports (JSON + a summary) go to --out (default .tmp/qa/lighthouse).
//
//   node scripts/test/lighthouse.mjs [--base=http://ecms.localhost:4400] [--runs=3] [--out=.tmp/qa/lighthouse] [--desktop] [path …]
//
// `--desktop`: Lighthouse's desktop preset (no throttled phone: 10 Mbps, 1× CPU, 1350 × 940) instead of the mobile one,
// with the same budgets (SEO-A: the before / after tables of docs/SITE.md §12 are taken both ways).
//
// Phase 3 (Q3): `--centers[=.tmp/qa/center-sites.json]` runs the same budgets on the centers' websites instead — per
// center of the manifest (e2e/center-site-seed.spec.ts: one per theme), its home, one course page and the contact
// page (or the given paths), through the door in center_site mode; the center stylesheet (/center.css) takes the CSS
// budget. The table gets a theme column.
//
// Lighthouse is not a repo dependency: it runs as `npx --yes lighthouse@13.5.0` (cached by npm after the first run; set
// LIGHTHOUSE_BIN to use another binary), with the Chromium Playwright installed (CHROME_PATH).
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const base = opt('base', process.env.E2E_DOOR_URL ?? `http://ecms.localhost:${process.env.ECMS_DOOR_PORT ?? 4400}`).replace(/\/+$/, '');
const runs = Math.max(1, Number(opt('runs', '3')));
const out = resolve(root, opt('out', '.tmp/qa/lighthouse'));
const paths = args.filter((a) => !a.startsWith('--'));
const desktop = args.includes('--desktop');
// Phase 3: the centers' websites (one center per theme, from the manifest e2e/center-site-seed.spec.ts writes)
const centersArg = args.find((a) => a === '--centers' || a.startsWith('--centers='));
const centers = centersArg ? JSON.parse(readFileSync(resolve(root, centersArg.split('=')[1] ?? '.tmp/qa/center-sites.json'), 'utf8')).centers : null;
/** every target: its origin, its path, the label of the table (and the theme on a center) */
const targets = centers
  ? centers.flatMap((c) => (paths.length ? paths : ['/', `/courses/${c.course}`, '/contact']).map((path) => ({ origin: c.url.replace(/\/+$/, ''), path, theme: c.theme, label: `${c.theme} ${path.startsWith('/courses/') ? '/courses/<slug>' : path}` })))
  : (paths.length ? paths : ['/', '/pricing', '/en', '/en/pricing']).map((path) => ({ origin: base, path, theme: null, label: path }));
mkdirSync(out, { recursive: true });

const BUDGET = {
  scores: { performance: 95, accessibility: 95, 'best-practices': 95, seo: 100 },
  metrics: { 'largest-contentful-paint': 2000, 'cumulative-layout-shift': 0.05, 'total-blocking-time': 200 },
  gzipKb: { html: 40, css: 45, js: 15 },
};

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const slug = (p) => (p.replace(/^\/+|\/+$/g, '').replace(/[^a-z0-9]+/gi, '-') || 'home');

/** `extra.headers`: sent with every request of the run (the portal's refresh cookie); `extra.insecure`: a local TLS proxy. */
function lighthouse(url, file, extra = {}) {
  const bin = process.env.LIGHTHOUSE_BIN;
  const cmd = bin ? [bin] : ['npx', '--yes', 'lighthouse@13.5.0'];
  const r = spawnSync(cmd[0], [...cmd.slice(1), url,
    '--quiet', '--output=json', `--output-path=${file}`,
    '--only-categories=performance,accessibility,best-practices,seo',
    ...(desktop ? ['--preset=desktop'] : []),
    `--chrome-flags=--headless=new --no-sandbox --disable-gpu${extra.insecure ? ' --ignore-certificate-errors' : ''}`,
    ...(extra.headers ? [`--extra-headers=${JSON.stringify(extra.headers)}`] : []),
  ], { env: { ...process.env, CHROME_PATH: chromium.executablePath() }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000 });
  if (r.status !== 0) throw new Error(`lighthouse ${url} failed (${r.status}): ${(r.stderr || r.stdout || '').slice(-800)}`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** Gzipped size (KB) of what the door serves for a path (the HTML of a page, a site asset). */
async function gzipKb(url) {
  const res = await fetch(url, { headers: { 'Accept-Encoding': 'identity' } });
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  const body = Buffer.from(await res.arrayBuffer());
  return { kb: gzipSync(body, { level: 9 }).length / 1024, body };
}

// Phase 4 (Q4): `--portal[=.tmp/qa/portal-qa/lighthouse-target.json]` — the portal's four pages of one center instead
// (the manifest e2e/portal-qa.spec.ts writes: the center's door origin and tenant id, its owner's sign-in, a student
// and its guardian's phone), loaded from `--portal-origin` (default: the door itself, HTTP/1.1; production-like: an
// HTTP/2 TLS proxy in front of the door, docs/QA.md §7 — its certificate is a local one). The center is listed for the
// run (the platform owner: E2E_PLATFORM_EMAIL / E2E_PLATFORM_PASSWORD, the e2e defaults) and the list restored after.
// Each signed-in run gets a FRESH session — a staff login link redeemed through the door, its refresh cookie sent as an
// extra header, the privacy notice accepted — so a run never presents a token the run before rotated. Budget:
// performance ≥ 90 (docs/SAAS-DESIGN.md §9 «Phase 4»); accessibility and best practices are reported; SEO is not judged
// (the portal is noindex on purpose).
const portalArg = args.find((a) => a === '--portal' || a.startsWith('--portal='));
if (portalArg) {
  const m = JSON.parse(readFileSync(resolve(root, portalArg.split('=')[1] ?? '.tmp/qa/portal-qa/lighthouse-target.json'), 'utf8'));
  const door = m.doorOrigin.replace(/\/+$/, '');
  const origin = opt('portal-origin', door).replace(/\/+$/, '');
  const platform = (() => { const u = new URL(door); u.hostname = u.hostname.split('.').slice(1).join('.'); return u.origin; })();
  const call = async (base, method, path, body, token) => {
    const res = await fetch(base + path, {
      method, headers: { 'content-type': 'application/json', 'x-ecms': '1', 'accept-language': 'ar', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) throw new Error(`${method} ${base}${path} → ${res.status} ${await res.text()}`);
    return res;
  };
  const signIn = async (base, login, password) => (await (await call(base, 'POST', '/api/auth/login', { login, password })).json()).accessToken;
  const owner = await signIn(platform, process.env.E2E_PLATFORM_EMAIL ?? 'admin@e2e.local', process.env.E2E_PLATFORM_PASSWORD ?? 'E2e#Owner2026');
  const setting = async () => (await call(platform, 'GET', '/api/platform/settings/portal', undefined, owner)).json();
  const before = await setting();
  if (!before.value.allCenters && !before.value.tenantIds.includes(m.tenantId)) {
    await call(platform, 'PUT', '/api/platform/settings/portal', { value: { ...before.value, tenantIds: [...before.value.tenantIds, m.tenantId] }, version: before.version }, owner);
  }
  const staff = await signIn(door, m.ownerPhone, m.ownerPassword);
  /** A fresh portal session: its `Cookie` header (the refresh cookie only). */
  const session = async () => {
    const link = await (await call(door, 'POST', '/api/portal-admin/links', { studentId: m.studentId, phone: m.phone }, staff)).json();
    const res = await call(door, 'POST', '/api/portal/auth/link', { token: decodeURIComponent(link.url.split('#t=')[1]) });
    const cookie = res.headers.getSetCookie().find((c) => /^(__Host-)?ecms_prt=/.test(c));
    await call(door, 'POST', '/api/portal/me/notice', { version: m.noticeVersion }, (await res.json()).accessToken);
    return cookie.split(';')[0];
  };
  const pages = [['/portal/login', false], ['/portal', true], [`/portal/s/${m.studentId}`, true], ['/portal/devices', true]];
  const portalRows = [];
  const portalFailures = [];
  try {
    for (const [path, signedIn] of pages) {
      const reports = [];
      for (let i = 1; i <= runs; i++) {
        const file = join(out, `portal-${slug(path).replace(/-\d+$/, '-id')}-${i}.json`);
        process.stdout.write(`lighthouse ${origin}${path} (${i}/${runs}) … `);
        const headers = signedIn ? { Cookie: await session() } : undefined;
        const lhr = lighthouse(origin + path, file, { headers, insecure: origin.startsWith('https:') });
        if (signedIn && /\/portal\/login/.test(lhr.finalDisplayedUrl ?? lhr.finalUrl ?? '')) throw new Error(`${path}: the run landed on the login page (no session)`);
        reports.push(lhr);
        console.log(Object.entries(lhr.categories).map(([k, c]) => `${k} ${Math.round(c.score * 100)}`).join(', '));
      }
      const row = { path };
      for (const cat of ['performance', 'accessibility', 'best-practices']) row[cat] = median(reports.map((r) => Math.round(r.categories[cat].score * 100)));
      for (const audit of ['first-contentful-paint', 'largest-contentful-paint', 'cumulative-layout-shift', 'total-blocking-time', 'speed-index']) {
        const v = median(reports.map((r) => r.audits[audit].numericValue));
        row[audit] = audit === 'cumulative-layout-shift' ? Number(v.toFixed(3)) : Math.round(v);
      }
      if (row.performance < 90) portalFailures.push(`${path}: performance ${row.performance} < 90`);
      portalRows.push(row);
    }
  } finally {
    const now = await setting();
    await call(platform, 'PUT', '/api/platform/settings/portal', { value: before.value, version: now.version }, owner);
  }
  console.log(`\n${origin} (median of ${runs})\n${'page'.padEnd(18)} perf  a11y  bp    FCP ms  LCP ms  CLS    TBT ms  SI ms`);
  for (const r of portalRows) {
    console.log(`${r.path.replace(/\/\d+$/, '/:id').padEnd(18)} ${String(r.performance).padEnd(5)} ${String(r.accessibility).padEnd(5)} ${String(r['best-practices']).padEnd(5)} ${String(r['first-contentful-paint']).padEnd(7)} ${String(r['largest-contentful-paint']).padEnd(7)} ${String(r['cumulative-layout-shift']).padEnd(6)} ${String(r['total-blocking-time']).padEnd(7)} ${r['speed-index']}`);
  }
  writeFileSync(join(out, 'portal-summary.json'), JSON.stringify({ origin, runs, at: new Date().toISOString(), rows: portalRows, failures: portalFailures }, null, 2));
  if (portalFailures.length) {
    console.error(`\n${portalFailures.length} budget(s) failed:\n  ${portalFailures.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`\nperformance ≥ 90 on every portal page (reports in ${out})`);
  process.exit(0);
}

const failures = [];
const rows = [];
let assets = null;
for (const { origin, path: p, theme, label } of targets) {
  const path = label;
  const url = origin + p;
  const reports = [];
  for (let i = 1; i <= runs; i++) {
    const file = join(out, `${theme ? `${theme}-` : ''}${desktop ? 'desktop-' : ''}${slug(p)}-${i}.json`);
    process.stdout.write(`lighthouse ${path} (${i}/${runs}) … `);
    const lhr = lighthouse(url, file);
    reports.push(lhr);
    console.log(Object.entries(lhr.categories).map(([k, c]) => `${k} ${Math.round(c.score * 100)}`).join(', '));
  }
  const row = { path };
  for (const [cat, min] of Object.entries(BUDGET.scores)) {
    const v = median(reports.map((r) => Math.round(r.categories[cat].score * 100)));
    row[cat] = v;
    if (v < min) failures.push(`${path}: ${cat} ${v} < ${min}`);
  }
  for (const [audit, max] of Object.entries(BUDGET.metrics)) {
    const v = median(reports.map((r) => r.audits[audit].numericValue));
    row[audit] = audit === 'cumulative-layout-shift' ? Number(v.toFixed(3)) : Math.round(v);
    if (v > max) failures.push(`${path}: ${audit} ${row[audit]} > ${max}`);
  }
  // every failed audit of the last run with a weight, for the summary
  const last = reports.at(-1);
  row.failedAudits = Object.values(last.categories).flatMap((c) => c.auditRefs.filter((a) => a.weight > 0 && last.audits[a.id].score !== null && last.audits[a.id].score < 1).map((a) => a.id));

  const page = await gzipKb(url);
  row.htmlGzKb = Number(page.kb.toFixed(1));
  if (page.kb > BUDGET.gzipKb.html) failures.push(`${path}: HTML ${row.htmlGzKb} KB gzipped > ${BUDGET.gzipKb.html}`);
  if (!assets) {
    const html = page.body.toString('utf8');
    const css = (centers ? /href="(\/center\.css\?v=[^"]+)"/ : /href="(\/site\.css\?v=[^"]+)"/).exec(html)?.[1];
    const js = /src="(\/site(?:\.js\?v=[^"]+|-[0-9a-f]{8}\.js))"/.exec(html)?.[1];
    if (!css || !js) failures.push(`${path}: no /${centers ? 'center' : 'site'}.css?v= or /site.js link`);
    else {
      assets = { css: Number((await gzipKb(origin + css)).kb.toFixed(1)), js: Number((await gzipKb(origin + js)).kb.toFixed(1)) };
      if (assets.css > BUDGET.gzipKb.css) failures.push(`${centers ? 'center' : 'site'}.css ${assets.css} KB gzipped > ${BUDGET.gzipKb.css}`);
      if (assets.js > BUDGET.gzipKb.js) failures.push(`site.js ${assets.js} KB gzipped > ${BUDGET.gzipKb.js}`);
    }
  }
  rows.push(row);
}

const w = Math.max(15, ...rows.map((r) => r.path.length));
console.log(`\n${'page'.padEnd(w)} perf  a11y  bp   seo   LCP ms  CLS    TBT ms  HTML gz KB`);
for (const r of rows) {
  console.log(`${r.path.padEnd(w)} ${String(r.performance).padEnd(5)} ${String(r.accessibility).padEnd(5)} ${String(r['best-practices']).padEnd(4)} ${String(r.seo).padEnd(5)} ${String(r['largest-contentful-paint']).padEnd(7)} ${String(r['cumulative-layout-shift']).padEnd(6)} ${String(r['total-blocking-time']).padEnd(7)} ${r.htmlGzKb}`);
  if (r.failedAudits.length) console.log(`                not at 100%: ${r.failedAudits.join(', ')}`);
}
if (assets) console.log(`${centers ? 'center' : 'site'}.css ${assets.css} KB, site.js ${assets.js} KB gzipped`);
writeFileSync(join(out, desktop ? 'summary-desktop.json' : 'summary.json'), JSON.stringify({ base: centers ? 'centers' : base, runs, desktop, at: new Date().toISOString(), rows, assets, failures }, null, 2));
if (failures.length) {
  console.error(`\n${failures.length} budget(s) failed:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log(`\nall budgets met (${rows.length} pages × ${runs} runs; reports in ${out})`);
