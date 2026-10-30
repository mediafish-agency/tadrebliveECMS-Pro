#!/usr/bin/env node
// The daily SEO check of ecms.tadreb.live (owner, 2026-10-30; docs/OPS.md «Daily SEO check»): every sitemap URL answers
// 200, is self-canonical, indexable and has one h1; internal links, hreflang alternates and images answer; robots.txt and
// the sitemap are sane; the last 24 h of Caddy's access log (5xx, 404, what Googlebot and Bingbot got). No dependencies,
// no write to any site: it reads public pages and the log, writes a report to SEO_OUT and raises `seo_daily` alerts on the
// console's «تحتاج متابعة» card. The report holds paths only: no query strings, IPs or long tokens.
// With the owner's Google credentials (read-only: SEO_GOOGLE_KEY, a service account added to Search Console as Restricted;
// SEO_GOOGLE_ENV, PSI_API_KEY=…) it adds Search Console's clicks, positions and page-2 queries, sitemap status, a rotating
// sample of URL inspections, and PageSpeed scores. A Google failure never stops the technical check.
//   node --env-file=/etc/ecms/api.env /usr/local/sbin/ecms-seo-daily.mjs [--no-alert]
import { createReadStream, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { createSign } from 'node:crypto';
import { createGunzip } from 'node:zlib';

const BASE = (process.env.SEO_BASE ?? 'https://ecms.tadreb.live').replace(/\/+$/, '');
const OUT = process.env.SEO_OUT ?? '/var/lib/ecms/seo-daily';
const LOG_DIR = process.env.SEO_LOG_DIR ?? '/var/log/caddy';
const OPS_ALERTS = process.env.SEO_OPS_ALERTS ?? '/srv/ecms/current/api/dist/platform/ops-alerts.js';
const UA = 'ECMS-SEO-Check/1.0 (+https://ecms.tadreb.live)';
const GOOGLE_KEY = process.env.SEO_GOOGLE_KEY ?? '/etc/ecms/seo-google.json';
const GOOGLE_ENV = process.env.SEO_GOOGLE_ENV ?? '/etc/ecms/seo-google.env';
const GSC_SITE = 'sc-domain:tadreb.live';
const GSC_HOST = 'ecms.tadreb.live'; // the property is the whole domain: this keeps the platform and the center sites only
const GSC_DELAY_DAYS = 3; // Search Console's numbers settle after about this long
const INSPECT_PER_DAY = 30; // of the 2,000 a day Google allows: every sitemap URL about once a week
const PSI_PAGES = ['/', '/pricing', '/features/accounting', '/blog/private-tutoring-center-guide'];
const PSI_ALERT_BELOW = 70; // a mobile score under this is an alert; PageSpeed varies by a few points between runs
const DROP_MIN_IMPRESSIONS = 100; // a week's impressions below this are too few to call a drop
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
    locs,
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

const round = (n, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;
const googleErrors = [];
const noteGoogle = (what, e) => googleErrors.push(`${what}: ${(e instanceof Error ? e.message : String(e)).slice(0, 160)}`);

async function googleToken() {
  const sa = JSON.parse(readFileSync(GOOGLE_KEY, 'utf8'));
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const claims = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/webmasters.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3000 })}`;
  const assertion = `${claims}.${createSign('RSA-SHA256').update(claims).sign(sa.private_key).toString('base64url')}`;
  const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }), signal: AbortSignal.timeout(30_000) });
  const j = await res.json();
  if (!j.access_token) throw new Error(`token ${res.status} ${j.error ?? ''}`);
  return j.access_token;
}

async function googleJson(token, url, body) {
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`${res.status} ${j.error?.message ?? ''}`);
  return j;
}

async function searchConsole(locs) {
  const token = await googleToken();
  const site = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(GSC_SITE)}`;
  const back = (n) => cairoDay(Date.now() - n * DAY_MS);
  const query = async (start, end, dimensions, rowLimit = 1000) => (await googleJson(token, `${site}/searchAnalytics/query`, {
    startDate: back(start), endDate: back(end), dimensions, rowLimit,
    dimensionFilterGroups: [{ filters: [{ dimension: 'page', operator: 'contains', expression: GSC_HOST }] }],
  })).rows ?? [];
  const totals = (rows) => {
    const t = rows[0] ?? { clicks: 0, impressions: 0, ctr: 0, position: 0 };
    return { clicks: t.clicks, impressions: t.impressions, ctr: round(t.ctr * 100), position: round(t.position) };
  };
  const out = { last7: null, previous7: null, byCountry: [], topQueries: [], quickWins: [], topPages: [], sitemaps: null, inspection: null, window: `${back(GSC_DELAY_DAYS + 6)} to ${back(GSC_DELAY_DAYS)}` };
  try {
    out.last7 = totals(await query(GSC_DELAY_DAYS + 6, GSC_DELAY_DAYS, []));
    out.previous7 = totals(await query(GSC_DELAY_DAYS + 13, GSC_DELAY_DAYS + 7, []));
    const line = (r) => ({ clicks: r.clicks, impressions: r.impressions, position: round(r.position) });
    const label = (u) => { const x = new URL(u); return `${x.hostname === GSC_HOST ? '' : x.hostname.replace(`.${GSC_HOST}`, ' ')}${safePath(x.pathname)}`; };
    const byImpressions = (a, b) => b.impressions - a.impressions;
    out.byCountry = (await query(GSC_DELAY_DAYS + 27, GSC_DELAY_DAYS, ['country'])).sort(byImpressions).slice(0, 5).map((r) => ({ country: r.keys[0], ...line(r) }));
    out.topQueries = (await query(GSC_DELAY_DAYS + 27, GSC_DELAY_DAYS, ['query'])).sort(byImpressions).slice(0, 15).map((r) => ({ query: r.keys[0], ...line(r) }));
    out.topPages = (await query(GSC_DELAY_DAYS + 27, GSC_DELAY_DAYS, ['page'])).sort(byImpressions).slice(0, 10).map((r) => ({ page: label(r.keys[0]), ...line(r) }));
    out.quickWins = (await query(GSC_DELAY_DAYS + 27, GSC_DELAY_DAYS, ['query', 'page'], 5000)).filter((r) => r.position >= 11 && r.position <= 20).sort(byImpressions).slice(0, 15).map((r) => ({ query: r.keys[0], page: label(r.keys[1]), ...line(r) }));
  } catch (e) { noteGoogle('search analytics', e); }
  try {
    const list = (await googleJson(token, `${site}/sitemaps`)).sitemap ?? [];
    out.sitemaps = list.filter((m) => m.path.includes(GSC_HOST)).map((m) => ({ path: m.path, lastDownloaded: m.lastDownloaded ?? null, pending: !!m.isPending, errors: Number(m.errors ?? 0), warnings: Number(m.warnings ?? 0) }));
  } catch (e) { noteGoogle('sitemaps', e); }
  if (locs.length) {
    const dayNumber = Math.floor(Date.now() / DAY_MS);
    const first = (dayNumber * INSPECT_PER_DAY) % locs.length;
    const sample = Array.from({ length: Math.min(INSPECT_PER_DAY, locs.length) }, (_, i) => locs[(first + i) % locs.length]);
    const states = new Map();
    const failed = [];
    const canonicals = [];
    const notIndexed = [];
    let done = 0;
    for (const url of sample) {
      try {
        const r = (await googleJson(token, 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', { inspectionUrl: url, siteUrl: GSC_SITE })).inspectionResult?.indexStatusResult ?? {};
        done += 1;
        states.set(r.coverageState ?? 'unknown', (states.get(r.coverageState ?? 'unknown') ?? 0) + 1);
        const path = new URL(url).pathname;
        if (r.verdict === 'FAIL') failed.push(`${path}: ${r.coverageState}`);
        else if (r.verdict !== 'PASS') notIndexed.push(`${path}: ${r.coverageState}`);
        if (r.googleCanonical && r.userCanonical && r.googleCanonical !== r.userCanonical) canonicals.push(`${path}: Google chose ${safePath(new URL(r.googleCanonical).pathname)}`);
      } catch (e) { noteGoogle('url inspection', e); break; }
    }
    out.inspection = { sampled: done, states: [...states.entries()].sort((a, b) => b[1] - a[1]).map(([state, count]) => ({ state, count })), failed, canonicals, notIndexed };
  }
  return out;
}

async function pageSpeed() {
  const key = /^PSI_API_KEY=(\S+)/m.exec(readFileSync(GOOGLE_ENV, 'utf8'))?.[1];
  if (!key) throw new Error('no PSI_API_KEY');
  const results = [];
  for (const path of PSI_PAGES) {
    for (const strategy of ['mobile', 'desktop']) {
      try {
        const url = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(BASE + path)}&strategy=${strategy}&category=performance&key=${key}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
        const j = await res.json();
        if (!res.ok) throw new Error(`${res.status} ${j.error?.status ?? ''}`);
        const a = j.lighthouseResult?.audits ?? {};
        results.push({
          path, strategy,
          score: Math.round((j.lighthouseResult?.categories?.performance?.score ?? 0) * 100),
          lcp: a['largest-contentful-paint']?.displayValue ?? null,
          cls: a['cumulative-layout-shift']?.displayValue ?? null,
          tbt: a['total-blocking-time']?.displayValue ?? null,
          field: j.loadingExperience?.overall_category ?? null,
        });
      } catch (e) { noteGoogle(`pagespeed ${path} ${strategy}`, e); }
    }
  }
  return results;
}

function yesterdayOf(day) {
  const file = join(OUT, `${cairoDay(new Date(`${day}T12:00:00Z`).getTime() - DAY_MS)}.json`);
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

function markdown(r) {
  const list = (title, items) => (items.length ? [`### ${title} (${items.length})`, ...items.slice(0, 30).map((i) => `- ${i}`), ''] : []);
  const top = (title, items) => (items.length ? [`### ${title}`, ...items.map((i) => `- ${i.count} × ${i.path}`), ''] : []);
  const { site, logs, search, speed } = r;
  const p = site.problems;
  const change = (now, was) => (was ? ` (${now >= was ? '+' : ''}${Math.round(((now - was) / was) * 100)}%)` : '');
  const googleLines = [];
  if (search?.last7) {
    const a = search.last7; const b = search.previous7;
    googleLines.push(`## Google Search (${search.window}; the numbers lag ${GSC_DELAY_DAYS} days)`, '',
      `Clicks ${a.clicks}${change(a.clicks, b.clicks)}, impressions ${a.impressions}${change(a.impressions, b.impressions)}, CTR ${a.ctr}%, average position ${a.position}. Week before: ${b.clicks} clicks, ${b.impressions} impressions.`, '');
    const row = (x) => `${x.impressions} impressions, ${x.clicks} clicks, position ${x.position}`;
    const egypt = search.byCountry.find((x) => x.country === 'egy');
    googleLines.push('### Countries (28 days; the audience is Egypt)', egypt ? `- Egypt: ${row(egypt)}` : '- Egypt: no impressions yet', ...search.byCountry.filter((x) => x !== egypt).map((x) => `- ${x.country}: ${row(x)}`), '');
    if (search.quickWins.length) googleLines.push('### Page 2: closest to page 1 (28 days)', ...search.quickWins.map((x) => `- «${x.query}» on ${x.page}: ${row(x)}`), '');
    if (search.topQueries.length) googleLines.push('### Top searches (28 days)', ...search.topQueries.map((x) => `- «${x.query}»: ${row(x)}`), '');
    if (search.topPages.length) googleLines.push('### Top pages (28 days)', ...search.topPages.map((x) => `- ${x.page}: ${row(x)}`), '');
  }
  if (search?.sitemaps) googleLines.push('### Sitemaps in Search Console', ...(search.sitemaps.length ? search.sitemaps.map((m) => `- ${m.path}: read ${m.lastDownloaded ?? 'not yet'}, ${m.errors} errors, ${m.warnings} warnings${m.pending ? ', pending' : ''}`) : ['- None submitted for this site.']), '');
  if (search?.inspection) googleLines.push(`### Index status (${search.inspection.sampled} pages sampled today)`, ...search.inspection.states.map((x) => `- ${x.count} × ${x.state}`), ...search.inspection.failed.map((x) => `- FAILED ${x}`), ...search.inspection.notIndexed.map((x) => `- Not indexed yet: ${x}`), ...search.inspection.canonicals.map((x) => `- ${x}`), '');
  if (speed?.length) googleLines.push('## PageSpeed', ...speed.map((x) => `- ${x.path} ${x.strategy}: ${x.score}, LCP ${x.lcp}, CLS ${x.cls}, TBT ${x.tbt}${x.field ? `, real users ${x.field}` : ''}`), '');
  if (r.googleErrors.length) googleLines.push('## Google data not read', ...r.googleErrors.map((x) => `- ${x}`), '');
  return [
    `# SEO daily check ${r.day}`, '',
    `**Problems: ${r.problemCount}**. Sitemap URLs ${site.counts.sitemapUrls}${r.delta.sitemapUrls ? ` (${r.delta.sitemapUrls > 0 ? '+' : ''}${r.delta.sitemapUrls})` : ''}, internal links ${site.counts.internalLinks}, images ${site.counts.images}, median page ${site.medianMs} ms.`, '',
    ...list('robots.txt', p.robots), ...list('Sitemap', p.sitemap), ...list('Pages', p.pages), ...list('Broken internal links', p.links), ...list('Broken images', p.images),
    ...list('Internal links that redirect', site.redirects), ...list('Pages without a description', site.missingDescription),
    ...googleLines,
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
  const s = r.search;
  if (s?.last7 && s.previous7.impressions >= DROP_MIN_IMPRESSIONS && s.last7.impressions < s.previous7.impressions / 2) await raise('search impressions halved', 'warning', { day: r.day, last7: s.last7, previous7: s.previous7 });
  if (s?.sitemaps && (!s.sitemaps.length || s.sitemaps.some((m) => m.errors > 0))) await raise('search console sitemap', 'warning', { day: r.day, sitemaps: s.sitemaps });
  if (s?.inspection?.failed.length) await raise('google could not index pages', 'warning', { day: r.day, first: s.inspection.failed.slice(0, 10) });
  const slow = (r.speed ?? []).filter((x) => x.strategy === 'mobile' && x.score < PSI_ALERT_BELOW);
  if (slow.length) await raise('pagespeed', 'warning', { day: r.day, slow });
  if (r.googleErrors.length) await raise('google data not read', 'info', { day: r.day, errors: r.googleErrors.slice(0, 5) });
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const day = cairoDay();
  const site = await checkSite();
  const logs = await readLogs();
  const { locs, ...siteReport } = site;
  let search = null;
  let speed = null;
  if (existsSync(GOOGLE_KEY)) { try { search = await searchConsole(locs); } catch (e) { noteGoogle('search console', e); } }
  if (existsSync(GOOGLE_ENV)) { try { speed = await pageSpeed(); } catch (e) { noteGoogle('pagespeed', e); } }
  const prev = yesterdayOf(day);
  const p = site.problems;
  const problemCount = p.robots.length + p.sitemap.length + p.pages.length + p.links.length + p.images.length;
  const report = { day, at: new Date().toISOString(), problemCount, delta: { sitemapUrls: prev ? site.counts.sitemapUrls - prev.site.counts.sitemapUrls : 0 }, site: siteReport, logs, search, speed, googleErrors };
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
