#!/usr/bin/env node
// The daily SEO check of ecms.tadreb.live (owner, 2026-10-30; docs/OPS.md «Daily SEO check»): every sitemap URL answers
// 200, is self-canonical, indexable and has one h1; internal links, hreflang alternates and images answer; robots.txt and
// the sitemap are sane; the last 24 h of Caddy's access log (5xx, 404, what Googlebot and Bingbot got). No dependencies,
// no write to any site: it reads public pages and the log, writes a report to SEO_OUT and raises `seo_daily` alerts on the
// console's «تحتاج متابعة» card. The report holds paths only: no query strings, IPs or long tokens.
//   node --env-file=/etc/ecms/api.env /usr/local/sbin/ecms-seo-daily.mjs [--no-alert]
import { createReadStream, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { createGunzip } from 'node:zlib';

const BASE = (process.env.SEO_BASE ?? 'https://ecms.tadreb.live').replace(/\/+$/, '');
const OUT = process.env.SEO_OUT ?? '/var/lib/ecms/seo-daily';
const LOG_DIR = process.env.SEO_LOG_DIR ?? '/var/log/caddy';
const OPS_ALERTS = process.env.SEO_OPS_ALERTS ?? '/srv/ecms/current/api/dist/platform/ops-alerts.js';
const UA = 'ECMS-SEO-Check/1.0 (+https://ecms.tadreb.live)';
const KEEP_DAYS = 90;
const WORKERS = 3;
const DAY_MS = 86_400_000;
const FIVE_XX_ALERT = 30; // in 24 h; a deploy's restarts make about 15, so fewer stay in the report only
/** Meta's crawlers probe /meta.json and /<page>/null on every ad: not links of ours. */
const META_CRAWLER = /facebookexternalhit|meta-external/i;
const noAlert = process.argv.includes('--no-alert');

const cairoDay = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, method = 'GET') {
  for (let attempt = 0; ; attempt += 1) {
    const started = Date.now();
    try {
      const res = await fetch(url, { method, redirect: 'manual', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) });
      const body = method === 'GET' ? await res.text() : '';
      if (res.status >= 500 && attempt === 0) { await sleep(2_000); continue; }
      return { status: res.status, body, headers: res.headers, ms: Date.now() - started };
    } catch (e) {
      if (attempt === 0) { await sleep(2_000); continue; }
      return { status: 0, body: '', headers: new Headers(), ms: Date.now() - started, error: e instanceof Error ? e.message : String(e) };
    }
  }
}

async function eachLimit(items, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: WORKERS }, async () => {
    while (queue.length) {
      await fn(queue.shift());
      await sleep(100);
    }
  }));
}

const attr = (tag, name) => new RegExp(`\\b${name}=["']([^"']*)["']`, 'i').exec(tag)?.[1] ?? null;
const tags = (html, name) => html.match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) ?? [];
const unescapeHtml = (s) => s.replace(/&amp;/g, '&');

/** A same-host link as a path, without query or fragment; null for anything else. */
function internalPath(href) {
  if (!href) return null;
  try {
    const u = new URL(unescapeHtml(href), `${BASE}/`);
    return u.origin === BASE ? u.pathname : null;
  } catch { return null; }
}

/** A path safe to print: long tokens hidden. */
const safePath = (p) => p.split('/').map((s) => (s.length >= 24 ? ':id' : s)).join('/').slice(0, 120);

function topN(map, n = 10) {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([path, count]) => ({ path, count }));
}

async function checkSite() {
  const problems = { robots: [], sitemap: [], pages: [], links: [], images: [] };
  const robots = await get(`${BASE}/robots.txt`);
  if (robots.status !== 200) problems.robots.push(`robots.txt answered ${robots.status}`);
  else {
    if (/^user-agent:\s*\*\s*$[\s\S]*?^disallow:\s*\/\s*$/im.test(robots.body)) problems.robots.push('robots.txt blocks the whole site');
    if (!/^sitemap:/im.test(robots.body)) problems.robots.push('robots.txt names no sitemap');
  }

  const map = await get(`${BASE}/sitemap.xml`);
  const locs = map.status === 200 ? [...map.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => unescapeHtml(m[1])) : [];
  if (!locs.length) problems.sitemap.push(`the sitemap answered ${map.status} with ${locs.length} URLs`);

  const linkSources = new Map();
  const imageSources = new Map();
  const timings = [];
  const missingDescription = [];
  await eachLimit(locs, async (loc) => {
    const r = await get(loc);
    const path = new URL(loc).pathname;
    timings.push({ path, ms: r.ms });
    if (r.status !== 200) { problems.pages.push(`${path}: answered ${r.status}${r.error ? ` (${r.error})` : ''}`); return; }
    const canonical = tags(r.body, 'link').find((t) => /rel=["']canonical["']/i.test(t));
    const href = canonical ? attr(canonical, 'href') : null;
    if (!href) problems.pages.push(`${path}: no canonical`);
    else if (unescapeHtml(href) !== loc) problems.pages.push(`${path}: canonical is ${safePath(internalPath(href) ?? 'another host')}`);
    const robotsMeta = tags(r.body, 'meta').find((t) => /name=["']robots["']/i.test(t));
    if (/noindex/i.test(robotsMeta ?? '') || /noindex/i.test(r.headers.get('x-robots-tag') ?? '')) problems.pages.push(`${path}: in the sitemap but noindex`);
    const h1s = tags(r.body, 'h1').length;
    if (h1s !== 1) problems.pages.push(`${path}: ${h1s} h1`);
    if (!/<title>[^<]+<\/title>/i.test(r.body)) problems.pages.push(`${path}: no title`);
    if (!tags(r.body, 'meta').some((t) => /name=["']description["']/i.test(t) && attr(t, 'content'))) missingDescription.push(path);
    for (const t of [...tags(r.body, 'a'), ...tags(r.body, 'link').filter((l) => /hreflang=/i.test(l))]) {
      const p = internalPath(attr(t, 'href'));
      if (p && !linkSources.has(p)) linkSources.set(p, path);
    }
    for (const t of tags(r.body, 'img')) {
      const src = attr(t, 'src');
      if (!src || src.startsWith('data:')) continue;
      const abs = new URL(unescapeHtml(src), `${BASE}/`).href;
      if (!imageSources.has(abs)) imageSources.set(abs, path);
    }
  });

  const known = new Set(locs.map((l) => new URL(l).pathname));
  const redirects = [];
  await eachLimit([...linkSources.keys()].filter((p) => !known.has(p)), async (p) => {
    const r = await get(`${BASE}${p}`);
    if (r.status >= 300 && r.status < 400) redirects.push(`${safePath(p)} (on ${linkSources.get(p)})`);
    else if (r.status !== 200) problems.links.push(`${safePath(p)}: answered ${r.status} (linked from ${linkSources.get(p)})`);
  });
  await eachLimit([...imageSources.keys()], async (src) => {
    const r = await get(src, 'HEAD');
    if (r.status !== 200) problems.images.push(`${safePath(new URL(src).pathname)}: answered ${r.status} (on ${imageSources.get(src)})`);
  });

  timings.sort((a, b) => a.ms - b.ms);
  return {
    problems,
    counts: { sitemapUrls: locs.length, internalLinks: linkSources.size, images: imageSources.size, redirects: redirects.length, missingDescription: missingDescription.length },
    redirects: redirects.slice(0, 20),
    missingDescription: missingDescription.slice(0, 20),
    medianMs: timings.length ? timings[Math.floor(timings.length / 2)].ms : null,
    slowest: timings.slice(-5).reverse(),
  };
}

async function readLogs() {
  const since = Date.now() - DAY_MS;
  const stats = { requests: 0, s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0, googlebot: 0, bingbot: 0 };
  const fiveXX = new Map();
  const notFound = new Map();
  const botProblems = new Map();
  if (!existsSync(LOG_DIR)) return { available: false, stats, fiveXX: [], notFound: [], botProblems: [] };
  const files = readdirSync(LOG_DIR).filter((f) => /^ecms.*\.log(\.gz)?$/.test(f)).map((f) => join(LOG_DIR, f)).filter((f) => statSync(f).mtimeMs >= since);
  for (const file of files) {
    const stream = file.endsWith('.gz') ? createReadStream(file).pipe(createGunzip()) : createReadStream(file);
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      if (!e.request || e.ts * 1000 < since) continue;
      const ua = String(e.request.headers?.['User-Agent']?.[0] ?? '');
      if (ua.startsWith('ECMS-SEO-Check')) continue;
      const path = safePath(String(e.request.uri ?? '').split('?')[0]);
      const where = `${String(e.request.host ?? '').replace(/\.ecms\.tadreb\.live$/, '')} ${path}`;
      stats.requests += 1;
      if (e.status >= 500) { stats.s5xx += 1; fiveXX.set(where, (fiveXX.get(where) ?? 0) + 1); }
      else if (e.status >= 400) { stats.s4xx += 1; if (e.status === 404 && !path.startsWith('/api/') && !META_CRAWLER.test(ua)) notFound.set(where, (notFound.get(where) ?? 0) + 1); }
      else if (e.status >= 300) stats.s3xx += 1;
      else stats.s2xx += 1;
      const bot = /Googlebot/i.test(ua) ? 'googlebot' : /bingbot/i.test(ua) ? 'bingbot' : null;
      if (bot) {
        stats[bot] += 1;
        if (e.status >= 400) { const k = `${bot} ${e.status} ${where}`; botProblems.set(k, (botProblems.get(k) ?? 0) + 1); }
      }
    }
  }
  return { available: true, files: files.length, stats, fiveXX: topN(fiveXX), notFound: topN(notFound), botProblems: topN(botProblems) };
}

function yesterdayOf(day) {
  const file = join(OUT, `${cairoDay(new Date(`${day}T12:00:00Z`).getTime() - DAY_MS)}.json`);
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

function markdown(r) {
  const list = (title, items) => (items.length ? [`### ${title} (${items.length})`, ...items.slice(0, 30).map((i) => `- ${i}`), ''] : []);
  const top = (title, items) => (items.length ? [`### ${title}`, ...items.map((i) => `- ${i.count} × ${i.path}`), ''] : []);
  const { site, logs } = r;
  const p = site.problems;
  return [
    `# SEO daily check ${r.day}`, '',
    `**Problems: ${r.problemCount}**. Sitemap URLs ${site.counts.sitemapUrls}${r.delta.sitemapUrls ? ` (${r.delta.sitemapUrls > 0 ? '+' : ''}${r.delta.sitemapUrls})` : ''}, internal links ${site.counts.internalLinks}, images ${site.counts.images}, median page ${site.medianMs} ms.`, '',
    ...list('robots.txt', p.robots), ...list('Sitemap', p.sitemap), ...list('Pages', p.pages), ...list('Broken internal links', p.links), ...list('Broken images', p.images),
    ...list('Internal links that redirect', site.redirects), ...list('Pages without a description', site.missingDescription),
    '## Last 24 h (server log)', '',
    logs.available
      ? `${logs.stats.requests} requests: ${logs.stats.s2xx} 2xx, ${logs.stats.s3xx} 3xx, ${logs.stats.s4xx} 4xx, ${logs.stats.s5xx} 5xx. Googlebot ${logs.stats.googlebot}, Bingbot ${logs.stats.bingbot}.`
      : 'The log was not available.', '',
    ...top('5xx', logs.fiveXX), ...top('What the search bots could not get', logs.botProblems), ...top('Most common 404 (pages)', logs.notFound),
    '## Slowest pages', '', ...site.slowest.map((s) => `- ${s.ms} ms ${s.path}`), '',
  ].join('\n');
}

async function raiseAlerts(r) {
  if (noAlert) return;
  const { raiseOpsAlert } = await import(OPS_ALERTS);
  const raise = (subject, severity, details) => raiseOpsAlert({ kind: 'seo_daily', subject, severity, details });
  const p = r.site.problems;
  const pageShare = r.site.counts.sitemapUrls ? p.pages.length / r.site.counts.sitemapUrls : 1;
  if (p.robots.length || p.sitemap.length) await raise('robots / sitemap', 'critical', { day: r.day, problems: [...p.robots, ...p.sitemap].slice(0, 10) });
  if (p.pages.length) await raise('pages', pageShare > 0.1 ? 'critical' : 'warning', { day: r.day, count: p.pages.length, first: p.pages.slice(0, 10) });
  if (p.links.length || p.images.length) await raise('broken links / images', 'warning', { day: r.day, links: p.links.length, images: p.images.length, first: [...p.links, ...p.images].slice(0, 10) });
  if (r.logs.stats.s5xx >= FIVE_XX_ALERT) await raise('5xx', 'warning', { day: r.day, count: r.logs.stats.s5xx, top: r.logs.fiveXX.slice(0, 5) });
  if (r.logs.botProblems.some((b) => /^\S+ 5\d\d /.test(b.path))) await raise('search bots got 5xx', 'warning', { day: r.day, top: r.logs.botProblems.slice(0, 5) });
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const day = cairoDay();
  const site = await checkSite();
  const logs = await readLogs();
  const prev = yesterdayOf(day);
  const p = site.problems;
  const problemCount = p.robots.length + p.sitemap.length + p.pages.length + p.links.length + p.images.length;
  const report = { day, at: new Date().toISOString(), problemCount, delta: { sitemapUrls: prev ? site.counts.sitemapUrls - prev.site.counts.sitemapUrls : 0 }, site, logs };
  writeFileSync(join(OUT, `${day}.json`), JSON.stringify(report, null, 2));
  writeFileSync(join(OUT, `${day}.md`), markdown(report));
  await raiseAlerts(report);
  for (const f of readdirSync(OUT)) {
    if (statSync(join(OUT, f)).mtimeMs < Date.now() - KEEP_DAYS * DAY_MS) rmSync(join(OUT, f));
  }
  console.log(`seo daily ${day}: ${problemCount} problem(s), ${site.counts.sitemapUrls} URLs, ${site.counts.internalLinks} links, ${site.counts.images} images, 5xx ${logs.stats.s5xx}; report ${join(OUT, `${day}.md`)}`);
}

main().then(() => process.exit(0), async (e) => {
  console.error(e);
  if (!noAlert) {
    try {
      const { raiseOpsAlert } = await import(OPS_ALERTS);
      await raiseOpsAlert({ kind: 'seo_daily', subject: 'the check itself failed', severity: 'warning', details: { error: e instanceof Error ? e.message : String(e) } });
    } catch { /* the unit's failure stays in the journal */ }
  }
  process.exit(1);
});
