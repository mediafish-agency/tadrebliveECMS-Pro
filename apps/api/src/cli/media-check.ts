/**
 * The media bucket's probes (Phase 5, docs/OPS.md §12.4; scripts/ops/media-setup.sh runs it after writing the keys):
 *
 *   node --env-file=/etc/ecms/api.env dist/cli/media-check.js        (as `ecms`, from the release's api/ directory)
 *
 * With MEDIA_S3_* and MEDIA_CDN_BASE (whatever MEDIA_STORAGE says), it proves, with two throw-away objects under
 * `__media-check/` — below MEDIA_S3_PREFIX when one is set (`ecms/media/files/__media-check/…`: the probes never touch
 * a key outside the prefix, so the backups that share the bucket are never read, listed or deleted):
 *   1. the key writes a PUBLIC object (`[<prefix>/]files/__media-check/<random>.txt`, public-read, immutable) that the
 *      CDN serves at MEDIA_CDN_BASE/files/__media-check/… (the base carries the prefix's path) — 200, the same bytes,
 *      `immutable` in Cache-Control (a fresh object can take a moment at the edge: 5 tries);
 *   2. the key writes a PRIVATE object (`[<prefix>/]private/__media-check/<random>.txt`) that the CDN refuses (403) and
 *      an anonymous read of the bucket refuses (403): the inbox's files never leave through the CDN;
 *   3. an anonymous listing of the bucket (and of the prefix) is refused (403: «Restrict File Listing» is on), while the
 *      key lists the prefix (the media CLIs need that);
 *   4. the key deletes both objects (and they are gone). The CDN may keep the public probe at its edge up to its TTL.
 * One line per check (✓ / ✗); exit 1 when any fails. Never prints the key or the secret; requests follow no redirect.
 */
import { createHash, randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { env } from '../config/env.js';
import { PUBLIC_CACHE_CONTROL } from '../core/storage/object-store.js';
import { SPACES_PREFIX, SpacesStore, spacesConfigFromEnv, type SpacesConfig } from '../core/storage/spaces-store.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'media-check.js';
const PROBE_DIR = '__media-check';

export interface CheckDeps {
  config?: SpacesConfig;
  /** MEDIA_CDN_BASE (with the prefix's path when MEDIA_S3_PREFIX is set) */
  cdnBase?: string;
  log?: (line: string) => void;
  /** pause between CDN tries (ms) */
  retryMs?: number;
}

/** An unsigned request (what anyone on the internet would get), no redirect followed, timed out. */
async function anonymous(url: string): Promise<{ status: number; body: Buffer; cacheControl: string | null }> {
  const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
  return { status: res.status, body: Buffer.from(await res.arrayBuffer()), cacheControl: res.headers.get('cache-control') };
}

export async function mediaCheck(argv: string[], deps: CheckDeps = {}): Promise<number> {
  parseArgs({ args: argv, strict: true, allowPositionals: false, options: {} });
  const log = deps.log ?? ((line: string) => console.log(line));
  const cfg = deps.config ?? spacesConfigFromEnv();
  const cdn = (deps.cdnBase ?? env().MEDIA_CDN_BASE)?.replace(/\/+$/, '');
  if (!cdn) throw new UsageError('MEDIA_CDN_BASE is not set (docs/OPS.md §12.4)');
  // the CDN serves a key at its own path: MEDIA_CDN_BASE = <cdn origin>[/<MEDIA_S3_PREFIX>] (config/env.ts checks it too)
  const cdnPath = URL.canParse(cdn) ? new URL(cdn).pathname.replace(/\/+$/, '') : null;
  if (cdnPath !== (cfg.prefix ? `/${cfg.prefix}` : '')) {
    throw new UsageError(`MEDIA_CDN_BASE must be the CDN's origin${cfg.prefix ? ` followed by /${cfg.prefix} (MEDIA_S3_PREFIX)` : ' (no path without MEDIA_S3_PREFIX)'} (docs/OPS.md §12.4)`);
  }
  const retryMs = deps.retryMs ?? 2000;
  const pub = new SpacesStore('public', cfg);
  const priv = new SpacesStore('private', cfg);
  const origin = `${cfg.endpoint.replace(/\/+$/, '')}/${encodeURIComponent(cfg.bucket)}`;
  /** the CDN's URL of a probe: the base (= the prefix's folder) + `files/…` | `private/…`, as mediaHref links them */
  const atCdn = (store: SpacesStore, key: string) => `${cdn}/${SPACES_PREFIX[store.visibility]}${key}`;
  const name = `${PROBE_DIR}/${randomBytes(8).toString('hex')}.txt`;
  const bytes = Buffer.from(`ECMS media check ${new Date().toISOString()}\n`);
  let failed = 0;
  const check = async (label: string, fn: () => Promise<string | null>): Promise<boolean> => {
    try {
      const why = await fn();
      if (why === null) {
        log(`✓ ${label}`);
        return true;
      }
      failed++;
      log(`✗ ${label}: ${why}`);
    } catch (e) {
      failed++;
      log(`✗ ${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return false;
  };
  log(`media check: bucket ${cfg.bucket}${pub.root ? ` under ${pub.root}` : ''} at ${cfg.endpoint}, CDN ${cdn}`);

  const wrotePublic = await check('the key writes a public object', async () => {
    await pub.put(name, bytes, { contentType: 'text/plain; charset=utf-8', cacheControl: PUBLIC_CACHE_CONTROL });
    return null;
  });
  if (wrotePublic) {
    await check('the CDN serves it (200, the same bytes, immutable)', async () => {
      let last = '';
      for (let i = 0; i < 5; i++) {
        if (i) await new Promise((r) => setTimeout(r, retryMs));
        const r = await anonymous(atCdn(pub, name));
        if (r.status !== 200) {
          last = `HTTP ${r.status}`;
          continue;
        }
        if (createHash('sha256').update(r.body).digest('hex') !== createHash('sha256').update(bytes).digest('hex')) return 'other bytes than the ones written';
        if (!r.cacheControl?.includes('immutable')) return `Cache-Control '${r.cacheControl ?? ''}' (expected immutable)`;
        return null;
      }
      return `${last} after 5 tries (is the CDN on for this bucket, and MEDIA_CDN_BASE its endpoint?)`;
    });
  }

  const wrotePrivate = await check('the key writes a private object', async () => {
    await priv.put(name, bytes, { contentType: 'text/plain; charset=utf-8' });
    return null;
  });
  if (wrotePrivate) {
    await check('the CDN refuses the private object (403)', async () => {
      const r = await anonymous(atCdn(priv, name));
      return r.status === 403 ? null : `HTTP ${r.status} (a private file must never be served)`;
    });
    await check('an anonymous read of the private object is refused (403)', async () => {
      const r = await anonymous(`${origin}/${priv.bucketKey(name)}`);
      return r.status === 403 ? null : `HTTP ${r.status} (a private file must never be served)`;
    });
  }

  await check('an anonymous listing of the bucket is refused (403, «Restrict File Listing»)', async () => {
    // the whole bucket, and the media's folder in it (in a shared bucket the first one also names the backups' objects)
    for (const q of ['', ...(pub.root ? [`&prefix=${encodeURIComponent(pub.root)}`] : [])]) {
      const r = await anonymous(`${origin}?list-type=2&max-keys=1${q}`);
      if (r.status !== 403) return `HTTP ${r.status}${q ? ` (below ${pub.root})` : ''}: anyone can list the bucket — turn «Restrict File Listing» on in the DigitalOcean console`;
    }
    return null;
  });
  await check(`the key lists the bucket${pub.root ? ` below ${pub.root}` : ''}`, async () => {
    let seen = 0;
    for await (const _ of pub.list(`${PROBE_DIR}/`)) seen++;
    return wrotePublic && seen === 0 ? 'the probe object is not listed' : null;
  });

  await check('the key deletes the probes (and they are gone)', async () => {
    await pub.delete([name]);
    await priv.delete([name]);
    const left = [(await pub.headFresh(name)) ? pub.bucketKey(name) : null, (await priv.headFresh(name)) ? priv.bucketKey(name) : null].filter(Boolean);
    return left.length ? `still there: ${left.join(', ')} (does the key have delete rights?)` : null;
  });

  log(failed ? `${failed} check(s) failed` : 'every check passed');
  return failed ? 1 : 0;
}

// run as a script (node dist/cli/media-check.js), never when a spec imports it
if (process.argv[1] && /media-check\.[jt]s$/.test(process.argv[1])) runCli(USAGE, () => mediaCheck(process.argv.slice(2)));
