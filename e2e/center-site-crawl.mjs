#!/usr/bin/env node
/**
 * Q3 — the crawl load test of the centers' websites (docs/SAAS-DESIGN.md §9 «Phase 3» Q3; docs/QA.md §6). From THIS
 * machine against the local front door, never the VPS. Crawls every SITE_PATHS page of the published centers of the
 * manifest (e2e/center-site-seed.spec.ts), Arabic and English, plus robots.txt / sitemap.xml, the never-cached answers
 * (a `?sent=1` page, a page with campaign keys, a missing page) and conditional revalidations, with `--concurrency`
 * workers for `--seconds`, and sends RUM beacons (and consent-less collect beacons) on the center hosts meanwhile. It
 * asserts:
 *  - ZERO tenant pool use for any of it: the API's TenantPools get / lease / open for the crawled centers' databases
 *    (helpers/pool-probe.mjs, preloaded into the stack's API and ecms-site), no pg connection or query of the API or
 *    ecms-site on those databases, and pg_stat_database's session count of each unchanged;
 *  - no error (every answer the one expected: 200 / 304 / 404 / 204), p95 latency under `--p95-ms`;
 *  - ecms-site's resident memory within its 512 MB budget (MemoryMax of deploy/ecms-site.service).
 * Writes `.tmp/qa/center-crawl.json` and prints the numbers.
 *
 *   # the stack with the probe (docs/QA.md §6), then the centers:
 *   E2E_POOL_PROBE_DIR=$PWD/.tmp/q3-probe NODE_OPTIONS=--import=$PWD/e2e/helpers/pool-probe.mjs \
 *     ECMS_CENTER=center_site E2E_PLATFORM_DB=… ECMS_DOOR_PORT=… bash e2e/helpers/stack.sh up
 *   E2E_CENTER_SITE_SEED=3 npx playwright test --project=front-door e2e/center-site-seed.spec.ts
 *   node e2e/center-site-crawl.mjs [--seconds=60] [--concurrency=20] [--beacons-per-min=100] [--p95-ms=250]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, dflt) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const SECONDS = Number(arg('seconds', 60));
const CONCURRENCY = Number(arg('concurrency', 20));
const BEACONS_PER_MIN = Number(arg('beacons-per-min', 100));
const P95_MS = Number(arg('p95-ms', 250));
const RSS_BUDGET_MB = Number(arg('rss-budget-mb', 512));
const MANIFEST = resolve(ROOT, arg('centers', '.tmp/qa/center-sites.json'));
const PROBE_DIR = process.env.E2E_POOL_PROBE_DIR ?? resolve(ROOT, '.tmp/q3-probe');
const STATE = resolve(ROOT, '.tmp/e2e-stack');
const PLATFORM_DB = process.env.E2E_PLATFORM_DB ?? 'ecms_platform_e2e';
const OUT = resolve(ROOT, '.tmp/qa/center-crawl.json');

if (!existsSync(MANIFEST)) {
  console.error(`no ${MANIFEST}: E2E_CENTER_SITE_SEED=3 npx playwright test --project=front-door e2e/center-site-seed.spec.ts`);
  process.exit(2);
}
const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const door = new URL(manifest.door);
const centers = manifest.centers;

/* ---------------------------------------------------------------- the DB and the processes */

function psql(db, sql) {
  if (!/^ecms_[a-z0-9_]+$|^postgres$/.test(db)) throw new Error(`db ${db}`);
  return execFileSync('docker', ['compose', '-f', resolve(ROOT, 'docker-compose.yml'), 'exec', '-T', 'db', 'psql', '-qAtF', '|', '-U', 'ecms_app', '-d', db, '-c', sql],
    { encoding: 'utf8', timeout: 30_000 }).trim();
}
const slugs = centers.map((c) => c.slug);
const dbOf = Object.fromEntries(psql(PLATFORM_DB, `select slug, db_name from tenants where slug in (${slugs.map((s) => `'${s.replace(/'/g, '')}'`).join(',')})`)
  .split('\n').filter(Boolean).map((l) => l.split('|')));
const dbNames = slugs.map((s) => dbOf[s]).filter(Boolean);
if (dbNames.length !== slugs.length) throw new Error(`tenant DBs not found for ${slugs.join(', ')}`);

const pgStats = () => Object.fromEntries(psql('postgres', `select datname, sessions, xact_commit + xact_rollback from pg_stat_database where datname in (${dbNames.map((d) => `'${d}'`).join(',')})`)
  .split('\n').filter(Boolean).map((l) => { const [d, s, x] = l.split('|'); return [d, { sessions: Number(s), xacts: Number(x) }]; }));
const backends = () => Object.fromEntries(psql('postgres', `select datname, count(*) from pg_stat_activity where datname in (${dbNames.map((d) => `'${d}'`).join(',')}) group by datname`)
  .split('\n').filter(Boolean).map((l) => l.split('|')).map(([d, n]) => [d, Number(n)]));

const pidOf = (name) => { try { return Number(readFileSync(resolve(STATE, `${name}.pid`), 'utf8')); } catch { return null; } };
const probeOf = (role) => { try { return JSON.parse(readFileSync(resolve(PROBE_DIR, `${role}.json`), 'utf8')); } catch { return null; } };
const sitePid = pidOf('site');
const apiPid = pidOf('api');
for (const [role, pid] of [['api', apiPid], ['site', sitePid]]) {
  const p = probeOf(role);
  if (!p || p.pid !== pid) {
    console.error(`the ${role} process (pid ${pid}) does not run with helpers/pool-probe.mjs (probe pid ${p?.pid ?? 'none'}): restart it with NODE_OPTIONS=--import=… E2E_POOL_PROBE_DIR=${PROBE_DIR}`);
    process.exit(2);
  }
}
function memOf(pid) {
  try {
    const s = readFileSync(`/proc/${pid}/status`, 'utf8');
    const kb = (k) => Number((new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(s) ?? [])[1] ?? 0);
    return { rssMb: kb('VmRSS') / 1024, hwmMb: kb('VmHWM') / 1024 };
  } catch { return null; }
}
/** the probe's counters for the crawled centers' databases */
function tenantUse() {
  const api = probeOf('api');
  const site = probeOf('site');
  const pick = (o) => Object.fromEntries(dbNames.map((d) => [d, o?.[d] ?? 0]));
  return {
    apiPoolGet: pick(api.poolGet), apiPoolLease: pick(api.poolLease), apiPoolOpen: pick(api.poolOpen), apiPoolLeaseIfOpen: pick(api.poolLeaseIfOpen),
    apiConnects: pick(api.connects), apiQueries: pick(api.queries), siteConnects: pick(site.connects), siteQueries: pick(site.queries),
    siteOtherDbs: Object.keys(site.connects).filter((d) => d !== PLATFORM_DB),
  };
}
const diff = (a, b) => Object.fromEntries(Object.keys(b).map((k) => [k, typeof b[k] === 'number' ? b[k] - (a[k] ?? 0) : diffObj(a[k], b[k])]));
const diffObj = (a, b) => (Array.isArray(b) ? b : Object.fromEntries(Object.keys(b).map((k) => [k, b[k] - (a?.[k] ?? 0)])));
const total = (o) => Object.values(o).reduce((s, v) => s + v, 0);

/* ---------------------------------------------------------------- the work */

const agent = new http.Agent({ keepAlive: true, maxSockets: CONCURRENCY + 4 });
function request(method, host, path, { headers = {}, body = null } = {}) {
  return new Promise((done) => {
    const t0 = process.hrtime.bigint();
    const req = http.request({ host: '127.0.0.1', port: Number(door.port || 80), method, path, agent, headers: { Host: host, 'User-Agent': 'ecms-q3-crawl', 'Accept-Encoding': 'gzip', ...headers, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) }, timeout: 15_000 }, (res) => {
      let bytes = 0;
      res.on('data', (c) => { bytes += c.length; });
      res.on('end', () => done({ status: res.statusCode, ms: Number(process.hrtime.bigint() - t0) / 1e6, bytes, etag: res.headers.etag, renderer: res.headers['x-ecms-renderer'] }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => done({ status: 0, ms: Number(process.hrtime.bigint() - t0) / 1e6, bytes: 0, error: String(e.message) }));
    if (body) req.write(body);
    req.end();
  });
}

/** every crawl target: [host, path, expected status, kind] */
const targets = [];
for (const c of centers) {
  const host = `${new URL(c.url).hostname}:${door.port}`;
  for (const p of [...c.paths.ar, ...c.paths.en]) targets.push({ host, path: p, expect: 200, kind: 'page' });
  targets.push({ host, path: '/robots.txt', expect: 200, kind: 'robots' }, { host, path: '/sitemap.xml', expect: 200, kind: 'sitemap' });
  // never stored in the HTML cache: rendered each time
  targets.push({ host, path: '/contact?sent=1', expect: 200, kind: 'uncached' }, { host, path: '/register?utm_source=crawl&utm_medium=q3', expect: 200, kind: 'uncached' });
  targets.push({ host, path: '/p/no-such-page', expect: 404, kind: 'missing' }, { host, path: '/en/courses/no-such-course', expect: 404, kind: 'missing' });
}
const etags = new Map();
const results = [];
const beacons = [];
const errors = [];
let stop = false;

async function worker(w) {
  let i = w;
  while (!stop) {
    const t = targets[i % targets.length];
    i += CONCURRENCY;
    const key = `${t.host}${t.path}`;
    // a third of the cacheable pages revalidate like a browser coming back
    const revalidate = t.kind === 'page' && etags.has(key) && i % 3 === 0;
    const r = await request('GET', t.host, t.path, { headers: revalidate ? { 'If-None-Match': etags.get(key) } : {} });
    if (r.etag) etags.set(key, r.etag);
    const ok = revalidate ? r.status === 304 || r.status === 200 : r.status === t.expect;
    results.push({ kind: revalidate ? 'revalidate' : t.kind, ms: r.ms, status: r.status, bytes: r.bytes });
    if (!ok || (t.kind !== 'robots' && t.kind !== 'sitemap' && r.renderer !== 'site')) errors.push(`${r.status} ${t.host}${t.path} ${r.error ?? ''} renderer=${r.renderer}`);
  }
}

const RUM_TYPES = ['home', 'page', 'contact', 'about'];
async function beaconLoop() {
  const every = 60_000 / BEACONS_PER_MIN;
  let n = 0;
  while (!stop) {
    const c = centers[n % centers.length];
    const host = `${new URL(c.url).hostname}:${door.port}`;
    const rum = JSON.stringify({ metric: ['LCP', 'CLS', 'INP'][n % 3], value: n % 3 === 1 ? 0.02 : 800 + (n % 700), pageType: RUM_TYPES[n % RUM_TYPES.length], hostKind: 'center' });
    const r = await request('POST', host, '/api/public/rum', { body: rum, headers: { Origin: `http://${host}` } });
    beacons.push({ kind: 'rum', status: r.status, ms: r.ms });
    if (r.status !== 204) errors.push(`rum ${r.status} ${host} ${r.error ?? ''}`);
    if (n % 2 === 0) {
      // a center page never sends collect (collect: false), but a forged one must cost nothing either
      const collect = JSON.stringify({ event: 'page_view', page: '/', referrer: null, utm: {}, consent: { version: 1, analytics: false, marketing: false }, cid: null, fbc: null, fbp: null });
      const k = await request('POST', host, '/api/public/collect', { body: collect, headers: { Origin: `http://${host}` } });
      beacons.push({ kind: 'collect', status: k.status, ms: k.ms });
      if (k.status !== 204) errors.push(`collect ${k.status} ${host} ${k.error ?? ''}`);
    }
    n++;
    await new Promise((r) => setTimeout(r, every));
  }
}

function pct(list, p) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  return +s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)].toFixed(1);
}

/* ---------------------------------------------------------------- run */

console.log(`crawl: ${centers.length} centers (${centers.map((c) => `${c.slug}/${c.theme}`).join(', ')}), ${targets.length} URLs, ${CONCURRENCY} workers, ${SECONDS} s, ${BEACONS_PER_MIN} RUM beacons / min; DBs ${dbNames.join(', ')}`);
// a warm-up pass (fills ecms-site's caches, as a live site has them), then the measured window
for (const t of targets) await request('GET', t.host, t.path);
await new Promise((r) => setTimeout(r, 1200)); // the probe flushes twice a second
const before = { use: tenantUse(), pg: pgStats(), backends: backends(), siteMem: memOf(sitePid), apiMem: memOf(apiPid) };
const memSamples = [];
const sampler = setInterval(() => { const m = memOf(sitePid); if (m) memSamples.push(m.rssMb); }, 1000);
const started = Date.now();
const done = Promise.all([...Array.from({ length: CONCURRENCY }, (_, w) => worker(w)), beaconLoop()]);
await new Promise((r) => setTimeout(r, SECONDS * 1000));
stop = true;
await done;
const elapsed = (Date.now() - started) / 1000;
clearInterval(sampler);
await new Promise((r) => setTimeout(r, 1200));
const after = { use: tenantUse(), pg: pgStats(), backends: backends(), siteMem: memOf(sitePid), apiMem: memOf(apiPid) };

const use = diff(before.use, after.use);
const pg = Object.fromEntries(dbNames.map((d) => [d, { sessions: after.pg[d].sessions - before.pg[d].sessions, xacts: after.pg[d].xacts - before.pg[d].xacts }]));
const lat = results.map((r) => r.ms);
const byKind = {};
for (const r of results) (byKind[r.kind] ??= []).push(r.ms);
const report = {
  at: new Date().toISOString(), seconds: +elapsed.toFixed(1), concurrency: CONCURRENCY, centers: centers.map((c) => ({ slug: c.slug, theme: c.theme, db: dbOf[c.slug] })), urls: targets.length,
  requests: results.length, rps: +(results.length / elapsed).toFixed(1), errors: errors.length, errorSamples: errors.slice(0, 20),
  latencyMs: { p50: pct(lat, 50), p95: pct(lat, 95), p99: pct(lat, 99), max: pct(lat, 100) },
  latencyByKind: Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, { n: v.length, p50: pct(v, 50), p95: pct(v, 95) }])),
  statuses: results.reduce((o, r) => ({ ...o, [r.status]: (o[r.status] ?? 0) + 1 }), {}),
  beacons: { sent: beacons.length, rum: beacons.filter((b) => b.kind === 'rum').length, collect: beacons.filter((b) => b.kind === 'collect').length, p95Ms: pct(beacons.map((b) => b.ms), 95), statuses: beacons.reduce((o, b) => ({ ...o, [b.status]: (o[b.status] ?? 0) + 1 }), {}) },
  tenantPools: {
    apiPoolGet: total(use.apiPoolGet), apiPoolLease: total(use.apiPoolLease), apiPoolOpen: total(use.apiPoolOpen), apiPoolLeaseIfOpen: total(use.apiPoolLeaseIfOpen),
    apiConnects: total(use.apiConnects), apiQueries: total(use.apiQueries), siteConnects: total(use.siteConnects), siteQueries: total(use.siteQueries),
    siteDatabases: after.use.siteOtherDbs, pgStatDatabase: pg, backendsBefore: before.backends, backendsAfter: after.backends,
  },
  ecmsSite: { pid: sitePid, rssMbBefore: +(before.siteMem?.rssMb ?? 0).toFixed(1), rssMbMax: +Math.max(...memSamples, 0).toFixed(1), rssMbAfter: +(after.siteMem?.rssMb ?? 0).toFixed(1), hwmMb: +(after.siteMem?.hwmMb ?? 0).toFixed(1), budgetMb: RSS_BUDGET_MB },
  api: { pid: apiPid, rssMbAfter: +(after.apiMem?.rssMb ?? 0).toFixed(1) },
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(report, null, 2));

const fail = [];
const tp = report.tenantPools;
if (tp.apiPoolGet + tp.apiPoolLease + tp.apiPoolOpen) fail.push(`the API used a tenant pool: get ${tp.apiPoolGet}, lease ${tp.apiPoolLease}, open ${tp.apiPoolOpen}`);
if (tp.apiConnects || tp.siteConnects || tp.siteQueries) fail.push(`connections / queries on the centers' DBs: API connects ${tp.apiConnects}, ecms-site connects ${tp.siteConnects}, queries ${tp.siteQueries}`);
if (tp.siteDatabases.length) fail.push(`ecms-site connected to ${tp.siteDatabases.join(', ')}`);
const newSessions = Object.values(pg).reduce((s, v) => s + v.sessions, 0);
if (newSessions) fail.push(`pg_stat_database: ${newSessions} new session(s) on the centers' DBs`);
if (report.errors) fail.push(`${report.errors} error(s): ${errors.slice(0, 5).join(' | ')}`);
if (report.latencyMs.p95 > P95_MS) fail.push(`p95 ${report.latencyMs.p95} ms > ${P95_MS} ms`);
if (report.ecmsSite.rssMbMax > RSS_BUDGET_MB || report.ecmsSite.hwmMb > RSS_BUDGET_MB) fail.push(`ecms-site memory ${report.ecmsSite.rssMbMax} MB (peak ${report.ecmsSite.hwmMb}) > ${RSS_BUDGET_MB} MB`);

console.log(JSON.stringify({ requests: report.requests, rps: report.rps, errors: report.errors, latencyMs: report.latencyMs, latencyByKind: report.latencyByKind, statuses: report.statuses, beacons: report.beacons, tenantPools: { ...tp, backendsBefore: undefined, backendsAfter: undefined }, ecmsSite: report.ecmsSite, api: report.api }, null, 2));
console.log(`queries the API ran on the centers' DBs meanwhile (background jobs through leaseIfOpen, never a request): ${tp.apiQueries}; leaseIfOpen ${tp.apiPoolLeaseIfOpen}`);
console.log(fail.length ? `FAIL\n - ${fail.join('\n - ')}` : `PASS — 0 tenant pool opens; report ${OUT}`);
process.exit(fail.length ? 1 : 0);
