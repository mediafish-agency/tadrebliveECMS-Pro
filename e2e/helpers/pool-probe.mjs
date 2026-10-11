/**
 * Q3's tenant-pool probe (the crawl load test, e2e/center-site-crawl.mjs; docs/QA.md). Preloaded into the stack's
 * Node processes with `NODE_OPTIONS=--import=<this file>` and `E2E_POOL_PROBE_DIR=<dir>` (nothing happens without the
 * directory): it counts, per database,
 *  - in the API (dist/main.js): every TenantPools get() / lease() (a request on a center host: the tenancy
 *    middleware), leaseIfOpen() (the background jobs) and open() (a NEW tenant pool);
 *  - in the API and ecms-site (dist/site/main.js): every new pg connection and every query, by database;
 * and writes them to `<dir>/<api|site>.json` twice a second. Read-only instrumentation: it wraps prototype methods and
 * calls the originals unchanged. Any other Node process (the fake Odoo, tools) is left alone.
 *
 * One fault for e2e/center-site.spec.ts, in ecms-site only: while `<dir>/faults.json` lists a tenant id in
 * `renderThrows`, rendering that center's pages throws (the HTML cache lookup that starts every page render throws
 * a TypeError), so the suite proves the real handler fails open to the SPA's index.html when the renderer throws.
 */
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = process.env.E2E_POOL_PROBE_DIR;
const entry = (process.argv[1] ?? '').replace(/\\/g, '/');
const role = entry.endsWith('dist/site/main.js') ? 'site' : entry.endsWith('dist/main.js') ? 'api' : null;

if (dir && role) {
  const counts = { role, pid: process.pid, startedAt: new Date().toISOString(), connects: {}, queries: {}, poolGet: {}, poolLease: {}, poolLeaseIfOpen: {}, poolOpen: {}, faults: {} };
  const bump = (bucket, key) => { const k = String(key ?? '?'); counts[bucket][k] = (counts[bucket][k] ?? 0) + 1; };
  const require = createRequire(join(process.cwd(), 'package.json'));
  const pg = require('pg');
  const connect = pg.Client.prototype.connect;
  pg.Client.prototype.connect = function (...args) { bump('connects', this.database); return connect.apply(this, args); };
  const query = pg.Client.prototype.query;
  pg.Client.prototype.query = function (...args) { bump('queries', this.database); return query.apply(this, args); };

  if (role === 'api') {
    const mod = await import(pathToFileURL(resolve(process.cwd(), 'dist/db/tenant-pools.js')).href);
    const P = mod.TenantPools.prototype;
    for (const [name, bucket] of [['get', 'poolGet'], ['lease', 'poolLease'], ['leaseIfOpen', 'poolLeaseIfOpen'], ['open', 'poolOpen']]) {
      const orig = P[name];
      if (typeof orig !== 'function') continue;
      P[name] = function (dbName, ...rest) { bump(bucket, dbName); return orig.call(this, dbName, ...rest); };
    }
  }

  if (role === 'site') {
    const { HtmlCache } = await import(pathToFileURL(resolve(process.cwd(), 'dist/site/cache.js')).href);
    const faults = join(dir, 'faults.json');
    let checked = 0;
    let throwing = new Set();
    const throwsFor = (key) => {
      const now = Date.now();
      if (now - checked > 500) {
        checked = now;
        try { throwing = new Set((JSON.parse(readFileSync(faults, 'utf8')).renderThrows ?? []).map(Number)); } catch { throwing = new Set(); }
      }
      const m = /^c\|t(\d+)\|/.exec(String(key));
      return !!m && throwing.has(Number(m[1]));
    };
    const get = HtmlCache.prototype.get;
    HtmlCache.prototype.get = function (key, ...rest) {
      if (throwsFor(key)) { bump('faults', key); throw new TypeError('q3 fault: the center renderer throws'); }
      return get.call(this, key, ...rest);
    };
  }

  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${role}.json`);
  const flush = () => { try { writeFileSync(file, JSON.stringify({ ...counts, at: new Date().toISOString() })); } catch { /* best effort */ } };
  flush();
  setInterval(flush, 500).unref();
  process.on('exit', flush);
}
