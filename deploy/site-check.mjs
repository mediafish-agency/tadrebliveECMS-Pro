// ecms-site's health check for scripts/deploy.sh (docs/OPS.md §12.3). Shipped in every release as ops/site-check.mjs
// (scripts/release.sh) and run ON THE VPS as the ecms user, with the API's environment:
//
//   node --env-file=/etc/ecms/api.env ops/site-check.mjs --release <release dir> [--wait <seconds>]
//
// Straight at the process (no X-Forwarded-For, no Via: ecms-site refuses proxied calls), with X-ECMS-Site-Key, the key
// the API sends with its purge calls: HKDF-SHA256 over the 32 bytes of ECMS_SECRET_KEY, an empty salt, info
// 'ecms:site-key', 32 bytes, base64url (docs/SAAS-DESIGN.md §1.4):
//   1. GET /__site/health until 200 (the published content is loaded; the key only adds detail to the answer);
//   2. the API's own call, POST /__site/purge {"scope":"platform","epoch":0}: epoch 0 is never ahead of the loaded one,
//      so nothing is reloaded or evicted; 200 = ecms-site accepts the key, 403 = it refuses it (every purge after a
//      publish would be refused and content would wait for the 15 s epoch poll) — a failure. 404 / 405 = a renderer
//      without the purge endpoint yet (the p1-0 skeleton): noted, not a failure.
// The release's own helpers derive the key too — the API's sender (api/dist/cms/site-key.js `siteKeyFrom`) and
// ecms-site's check (api/dist/site-kit/site-key.js `deriveSiteKey`): each one the release ships must give the same key.
// Prints one line, never a key; exit 0 = healthy.
import { hkdfSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
const release = resolve(opt('--release', '/srv/ecms/current'));
const waitSec = Number(opt('--wait', '0')) || 0;
const port = Number(process.env.SITE_PORT || 3001);

/** The documented derivation (the same constants as the API's and ecms-site's helpers). */
export const SITE_KEY_INFO = 'ecms:site-key';
export function siteKeyOf(secretB64) {
  const ikm = Buffer.from(String(secretB64).trim(), 'base64');
  if (ikm.length !== 32) throw new Error('ECMS_SECRET_KEY is not base64 of 32 bytes');
  return Buffer.from(hkdfSync('sha256', ikm, Buffer.alloc(0), Buffer.from(SITE_KEY_INFO, 'utf8'), 32)).toString('base64url');
}

/** The release's helpers that derive the key (whichever it ships): the API's sender, ecms-site's check. */
const HELPERS = [
  { file: 'api/dist/cms/site-key.js', fn: 'siteKeyFrom', who: "the API's purge sender" },
  { file: 'api/dist/site-kit/site-key.js', fn: 'deriveSiteKey', who: "ecms-site's check" },
];

async function siteKey() {
  const secret = process.env.ECMS_SECRET_KEY;
  if (!secret) throw new Error('ECMS_SECRET_KEY is not set: the site key cannot be derived (docs/OPS.md §12)');
  const key = siteKeyOf(secret);
  for (const h of HELPERS) {
    const path = join(release, h.file);
    if (!existsSync(path)) continue;
    const mod = await import(pathToFileURL(path).href);
    if (typeof mod[h.fn] !== 'function') throw new Error(`${h.file} exports no ${h.fn}()`);
    if (String(mod[h.fn](secret)) !== key) throw new Error(`${h.who} (${h.file}) derives another site key: purges would be refused`);
  }
  return key;
}

function call(key, method, path, payload) {
  return new Promise((ok) => {
    const headers = { 'X-ECMS-Site-Key': key, ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}) };
    const req = request({ host: '127.0.0.1', port, path, method, headers, timeout: 5000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body = (body + c).slice(0, 300)));
      res.on('end', () => ok({ status: res.statusCode ?? 0, body: body.replace(/\s+/g, ' ').trim() }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => ok({ status: 0, body: e.message }));
    req.end(payload);
  });
}
const health = (key) => call(key, 'GET', '/__site/health');
/** The API's purge call with an epoch that is never ahead of the loaded one (a no-op that proves the key). */
const purge = (key) => call(key, 'POST', '/__site/purge', JSON.stringify({ scope: 'platform', epoch: 0 }));

// run as a script (the tests import siteKeyOf only)
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const key = await siteKey();
    const until = Date.now() + waitSec * 1000;
    let r = await health(key);
    while (r.status !== 200 && Date.now() < until) {
      await new Promise((t) => setTimeout(t, 1000));
      r = await health(key);
    }
    const line = `ecms-site 127.0.0.1:${port}/__site/health: ${r.status || 'no answer'} ${r.body}`;
    if (r.status !== 200) {
      console.log(line);
      process.exit(1);
    }
    const p = await purge(key);
    const verdict =
      p.status === 200 ? 'the site key accepted'
        : p.status === 403 ? 'the site key REFUSED (403): every purge after a publish would be refused'
          : p.status === 404 || p.status === 405 ? 'no purge endpoint (a renderer without it, e.g. the p1-0 skeleton)'
            : `unexpected answer ${p.status || 'none'}`;
    console.log(`${line}; purge with the site key: ${p.status || 'no answer'}, ${verdict}`);
    process.exit(p.status === 200 || p.status === 404 || p.status === 405 ? 0 : 1);
  } catch (e) {
    console.log(`ecms-site health: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
