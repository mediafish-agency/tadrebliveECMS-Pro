/**
 * scripts/ops/learning-bucket.mjs (Phase 9 «التعلّم», docs/PHASE9-LMS-PLAN.md §5.2; docs/OPS.md «التعلّم»), rehearsed
 * against a stand-in Spaces endpoint (path-style S3: the bucket's HEAD / listing / ACL / CORS / lifecycle and objects
 * with their ACLs, a CORS preflight; SigV4 requests recognised by their credential) and a stand-in CDN (the public
 * objects only). The answers come on standard input (`--from-stdin`: region, bucket, CDN hostname, key, secret).
 * Covered: the three settings written (private ACL, the CORS rule with Content-MD5, the 2-day abort), the probes (public
 * through the CDN, private refused, anonymous listing refused, the PUT preflight) and their cleanup, the next steps'
 * values; a second run sets the same; `--check` writes nothing; refusals before any request (bad answers) and before
 * any write (no such bucket, a key that cannot reach it, a bucket holding anything but the learning layout — the media's
 * or the backups'); a CDN that is off fails the run; the key and the secret never in the output.
 * O1 (p9-fix): the lifecycle's second rule (`up/` expired after 1 day), `up/` in the layout, and the signed-size probe —
 * presigned PUTs are checked as SigV4 by the API's fake S3 (test/fakes/fake-s3.ts verifyPresigned: the canonical request
 * from the headers RECEIVED); a stand-in that does not bind the signed size fails the run.
 * p9b-int (the players' CORS): the configuration is ONE rule — GET / HEAD / PUT from any origin, ETag, Content-Length and
 * Content-Range exposed (hls.js fetches the segments from the CDN by XHR; the browser's presigned PUTs upload) —; the
 * stand-ins answer a request with an Origin by the first rule whose ORIGIN matches, as Spaces does (the CDN passes the bucket's answer on, or
 * strips it when told to); the probes read a public object with an Origin through the CDN and on the bucket (`*`, no
 * credentials); `--check` names a configuration from before (the upload rule alone); `--cors-only` writes the CORS rules
 * and its probe only (no ACL, no lifecycle), idempotent, and prints the curl probe of OPS §15.2.
 * p9b-fa (the CDN's Origin behaviour): a second, cacheable probe object read through the CDN without an Origin, then with
 * one — the stand-in CDN passes through, caches the first answer whatever the Origin, or varies by Origin — reported as
 * «the CDN varies by Origin: yes / no» and whether the second answer carried `*`; never a failure; deleted after.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeS3 } from '../../apps/api/test/fakes/fake-s3.js';

const ROOT = resolve(__dirname, '../..');
const SCRIPT = join(ROOT, 'scripts/ops/learning-bucket.mjs');
const KEY = 'DO00LEARNKEY4TEST000';
const SECRET = 'bGVhcm5pbmdTZWNyZXQrZm9yL3RoZS9idWNrZXQva2V5MDA=';
const BUCKET = 'ecms-learn';

interface Obj { body: string; acl: string }
interface Seen { method: string; url: string; signed: boolean; presigned: boolean; md5: string | undefined; body: string; acl: string | undefined; origin: string | undefined }
const state = {
  buckets: new Set<string>([BUCKET]),
  objects: new Map<string, Obj>(),
  bucketAcl: 'public-read',
  cors: null as string | null,
  lifecycle: null as string | null,
  cdnOn: true,
  /** p9b-int: a CDN that drops the bucket's CORS headers */
  cdnStripsCors: false,
  cdnSeen: [] as { method: string; url: string; origin: string | undefined }[],
  /** p9b-fa: the CDN's cache — none (every read passed through), first (the first answer kept whatever the Origin), vary (kept per Origin, `Vary: Origin`) */
  cdnCache: 'none' as 'none' | 'first' | 'vary',
  cdnCached: new Map<string, { status: number; headers: Record<string, string>; body: string }>(),
  /** O1: a stand-in that takes a presigned PUT of any size (as a bucket that would not bind the signed Content-Length) */
  unboundSize: false,
  seen: [] as Seen[],
};
const reset = () => {
  state.buckets = new Set([BUCKET]);
  state.objects = new Map();
  state.bucketAcl = 'public-read';
  state.cors = null;
  state.lifecycle = null;
  state.cdnOn = true;
  state.cdnStripsCors = false;
  state.cdnSeen = [];
  state.cdnCache = 'none';
  state.cdnCached = new Map();
  state.unboundSize = false;
  state.seen = [];
};

/** The stored CORS rules, in order (as S3 keeps them). */
const rules = () => [...(state.cors ?? '').matchAll(/<CORSRule>([\s\S]*?)<\/CORSRule>/g)].map(([, r]) => ({
  origins: [...r!.matchAll(/<AllowedOrigin>([^<]*)<\/AllowedOrigin>/g)].map((m) => m[1]),
  methods: [...r!.matchAll(/<AllowedMethod>([^<]*)<\/AllowedMethod>/g)].map((m) => m[1]),
  maxAge: /<MaxAgeSeconds>(\d+)<\/MaxAgeSeconds>/.exec(r!)?.[1] ?? '',
}));
/** Spaces' answer to a request with an Origin: the FIRST rule whose origin matches, if it allows the method; else no CORS header. */
const corsFor = (origin: string | undefined, method: string): { origin: string; maxAge: string } | null => {
  if (!origin) return null;
  // like DigitalOcean Spaces (Ceph RGW): the FIRST rule whose origin matches answers, and only then is the method checked
  // (S3 would look further; Spaces does not — 2026-10-23, a GET/HEAD-only first rule refused every PUT preflight)
  const r = rules().find((x) => x.origins.includes('*') || x.origins.includes(origin));
  return r && r.methods.includes(method) ? { origin: r.origins.includes('*') ? '*' : origin, maxAge: r.maxAge } : null;
};
/** SigV4 in the query, verified exactly (the API's fake S3). */
const presign = new FakeS3();
presign.env = { bucket: BUCKET, region: 'fra1', key: KEY, secret: SECRET };

const bodyOf = (req: IncomingMessage) => new Promise<string>((done) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => done(Buffer.concat(chunks).toString('utf8')));
});
const xmlError = (code: string) => `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code></Error>`;

let s3: Server;
let cdn: Server;
let s3Port = 0;
let cdnPort = 0;

beforeAll(async () => {
  s3 = createServer(async (req, res) => {
    const body = await bodyOf(req);
    const url = new URL(req.url ?? '/', 'http://x');
    const auth = String(req.headers['authorization'] ?? '');
    const presigned = url.searchParams.has('X-Amz-Signature');
    const signed = (auth.startsWith(`AWS4-HMAC-SHA256 Credential=${KEY}/`) && !!req.headers['x-amz-date'])
      || (presigned && (url.searchParams.get('X-Amz-Credential') ?? '').startsWith(`${KEY}/`));
    const md5 = req.headers['content-md5'] as string | undefined;
    const origin = req.headers['origin'] as string | undefined;
    state.seen.push({ method: req.method ?? '', url: req.url ?? '', signed, presigned, md5, body, acl: req.headers['x-amz-acl'] as string | undefined, origin });
    const [, bucket = '', ...rest] = url.pathname.split('/');
    const key = decodeURIComponent(rest.join('/'));
    const send = (status: number, text = '', headers: Record<string, string> = {}) => void res.writeHead(status, { 'Content-Type': 'application/xml', ...headers }).end(text);
    if (req.method === 'OPTIONS') {
      const c = corsFor(origin, String(req.headers['access-control-request-method'] ?? ''));
      if (c) return send(200, '', { 'Access-Control-Allow-Origin': c.origin, 'Access-Control-Allow-Methods': 'GET, HEAD, PUT', 'Access-Control-Max-Age': c.maxAge });
      return send(403, xmlError('AccessForbidden'));
    }
    if (!state.buckets.has(bucket)) return send(404, xmlError('NoSuchBucket'));
    if (auth && !signed) return send(403, xmlError('InvalidAccessKeyId'));
    const md5ok = md5 === undefined || md5 === createHash('md5').update(body).digest('base64');
    if (!md5ok) return send(400, xmlError('BadDigest'));
    if (!key) {
      if (req.method === 'HEAD') return send(signed ? 200 : 403);
      if (url.searchParams.has('acl') && req.method === 'PUT') { state.bucketAcl = String(req.headers['x-amz-acl'] ?? 'private'); return send(200); }
      for (const sub of ['cors', 'lifecycle'] as const) {
        if (!url.searchParams.has(sub)) continue;
        if (!signed) return send(403, xmlError('AccessDenied'));
        if (req.method === 'PUT') {
          if (!md5) return send(400, xmlError('MissingContentMD5'));
          state[sub] = body;
          return send(200);
        }
        return state[sub] ? send(200, state[sub]!) : send(404, xmlError(sub === 'cors' ? 'NoSuchCORSConfiguration' : 'NoSuchLifecycleConfiguration'));
      }
      if (url.searchParams.get('list-type') === '2') {
        if (!signed && state.bucketAcl !== 'public-read') return send(403, xmlError('AccessDenied'));
        const keys = [...state.objects.keys()].map((k) => `<Contents><Key>${k}</Key></Contents>`).join('');
        return send(200, `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${bucket}</Name><IsTruncated>false</IsTruncated>${keys}</ListBucketResult>`);
      }
      return send(400, xmlError('InvalidRequest'));
    }
    if (req.method === 'PUT') {
      if (!signed) return send(403, xmlError('AccessDenied'));
      if (presigned && !state.unboundSize) {
        const err = presign.verifyPresigned('PUT', (req.url ?? '/').split('?')[0]!, url.search, req.headers);
        if (err) return send(403, xmlError(err));
      }
      state.objects.set(key, { body, acl: String(req.headers['x-amz-acl'] ?? 'private') });
      return send(200, '', { ETag: `"${createHash('md5').update(body).digest('hex')}"` });
    }
    if (req.method === 'DELETE') {
      if (!signed) return send(403, xmlError('AccessDenied'));
      state.objects.delete(key);
      return send(204);
    }
    const o = state.objects.get(key);
    if (!o) return send(404, xmlError('NoSuchKey'));
    if (!signed && o.acl !== 'public-read') return send(403, xmlError('AccessDenied'));
    const c = corsFor(origin, req.method ?? 'GET');
    return void res.writeHead(200, { 'Content-Type': 'text/plain', ...(c ? { 'Access-Control-Allow-Origin': c.origin, Vary: 'Origin' } : {}) }).end(o.body);
  });
  cdn = createServer((req, res) => {
    const origin = req.headers['origin'] as string | undefined;
    state.cdnSeen.push({ method: req.method ?? '', url: req.url ?? '', origin });
    if (!state.cdnOn) return void res.writeHead(404).end();
    const o = state.objects.get(decodeURIComponent((req.url ?? '/').slice(1)));
    if (!o) return void res.writeHead(404).end();
    if (o.acl !== 'public-read') return void res.writeHead(403).end();
    // the edge passes the bucket's CORS answer on (DigitalOcean's CDN forwards the Origin), unless told to strip it;
    // a caching edge keeps the first answer per path (or per path and Origin when it varies)
    const cacheKey = state.cdnCache === 'vary' ? `${req.url} ${origin ?? ''}` : String(req.url);
    const hit = state.cdnCache === 'none' ? undefined : state.cdnCached.get(cacheKey);
    if (hit) return void res.writeHead(hit.status, hit.headers).end(hit.body);
    const c = state.cdnStripsCors ? null : corsFor(origin, req.method ?? 'GET');
    const headers: Record<string, string> = { 'Content-Type': 'text/plain', ...(c ? { 'Access-Control-Allow-Origin': c.origin } : {}), ...(state.cdnCache === 'vary' ? { Vary: 'Origin' } : {}) };
    if (state.cdnCache !== 'none' && req.method === 'GET') state.cdnCached.set(cacheKey, { status: 200, headers, body: o.body });
    res.writeHead(200, headers).end(o.body);
  });
  await Promise.all([s3, cdn].map((s) => new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))));
  s3Port = (s3.address() as { port: number }).port;
  cdnPort = (cdn.address() as { port: number }).port;
});
afterAll(async () => {
  for (const s of [s3, cdn]) await new Promise<void>((ok) => (s ? s.close(() => ok()) : ok()));
});
beforeEach(() => reset());

/**
 * The script with `lines` on its standard input — ASYNC: the stand-ins answer from this process, which a spawnSync would
 * block.
 */
async function run(lines: string[], extra: string[] = [], env: Record<string, string> = {}): Promise<{ status: number | null; stdout: string; stderr: string; all: string }> {
  const child = spawn(process.execPath, [SCRIPT, '--from-stdin', ...extra], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { PATH: process.env['PATH'] ?? '', LEARN_BUCKET_ENDPOINT: `http://127.0.0.1:${s3Port}`, LEARN_BUCKET_CDN_ORIGIN: `http://127.0.0.1:${cdnPort}`, ...env },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (c: Buffer) => { stdout += c.toString(); });
  child.stderr.on('data', (c: Buffer) => { stderr += c.toString(); });
  child.stdin.end(lines.join('\n') + '\n');
  const status = await new Promise<number | null>((done) => child.on('close', (code) => done(code)));
  const all = `${stdout}${stderr}`;
  // never the key or the secret in what it prints
  expect(all).not.toContain(SECRET);
  expect(all).not.toContain(KEY);
  return { status, stdout, stderr, all };
}
const ANSWERS = ['fra1', BUCKET, '', KEY, SECRET];
const writes = () => state.seen.filter((s) => s.method === 'PUT' || s.method === 'DELETE' || s.method === 'POST');

describe('scripts/ops/learning-bucket.mjs', () => {
  it('sets the bucket private, its CORS rule and the 2-day abort; the probes pass and are deleted; prints the next steps\' values', async () => {
    const r = await run(ANSWERS);
    expect(r.status, r.all).toBe(0);
    expect(state.bucketAcl).toBe('private');
    // ONE rule: Spaces answers with the first rule whose origin matches, so playback and uploads share it (2026-10-23)
    expect(state.cors!.match(/<CORSRule>/g)).toHaveLength(1);
    expect(state.cors).toContain('<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><CORSRule><AllowedOrigin>*</AllowedOrigin>'
      + '<AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><AllowedMethod>PUT</AllowedMethod><AllowedHeader>*</AllowedHeader>'
      + '<ExposeHeader>ETag</ExposeHeader><ExposeHeader>Content-Length</ExposeHeader><ExposeHeader>Content-Range</ExposeHeader>'
      + '<MaxAgeSeconds>3000</MaxAgeSeconds></CORSRule></CORSConfiguration>');
    expect(state.cors).not.toContain('Credentials');
    // the players' probes: a GET and a HEAD with an Origin through the CDN — before any read without one — and on the bucket
    const cdnProbe = state.cdnSeen.filter((c) => c.url.startsWith('/ops-probe/'));
    expect(cdnProbe.slice(0, 2)).toEqual([{ method: 'GET', url: cdnProbe[0]!.url, origin: 'https://demo.ecms.tadreb.live' }, { method: 'HEAD', url: cdnProbe[0]!.url, origin: 'https://demo.ecms.tadreb.live' }]);
    expect(state.seen.filter((x) => !x.signed && x.origin && (x.method === 'GET' || x.method === 'HEAD')).map((x) => x.method)).toEqual(['GET', 'HEAD']);
    expect(state.lifecycle).toContain('<AbortIncompleteMultipartUpload><DaysAfterInitiation>2</DaysAfterInitiation></AbortIncompleteMultipartUpload>');
    expect(state.lifecycle).toContain('<Prefix></Prefix><Status>Enabled</Status>');
    expect(state.lifecycle).toContain('<Rule><ID>ecms-expire-staged-uploads</ID><Prefix>up/</Prefix><Status>Enabled</Status><Expiration><Days>1</Days></Expiration></Rule>');
    // every request signed but the anonymous probes; every body with its Content-MD5 (but the presigned size probe's:
    // a browser's upload carries none); nothing left behind
    for (const s of state.seen.filter((x) => x.method !== 'OPTIONS' && x.method !== 'GET' && !(x.method === 'HEAD' && x.origin))) expect(s.signed, `${s.method} ${s.url}`).toBe(true);
    for (const s of state.seen.filter((x) => x.body && !x.presigned)) expect(s.md5, s.url).toBe(createHash('md5').update(s.body).digest('base64'));
    expect(state.objects.size).toBe(0);
    const probes = state.seen.filter((s) => s.method === 'PUT' && s.url.startsWith(`/${BUCKET}/ops-probe/`) && !s.presigned);
    expect(probes.map((p) => p.acl).sort()).toEqual(['private', 'public-read', 'public-read']);
    // p9b-fa: the CDN's Origin behaviour, reported (this stand-in passes every read through: no Vary, `*` all the same)
    expect(r.stdout).toContain('• the CDN varies by Origin: no (Vary: none); read with an Origin right after a read without one, it answered Access-Control-Allow-Origin: *');
    // O1: the size probe — signed content-length;content-type;host, a longer and a shorter body refused, the exact one stored
    const sized = state.seen.filter((s) => s.method === 'PUT' && s.presigned);
    expect(sized).toHaveLength(3);
    expect(new URL(sized[0]!.url, 'http://x').searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
    const sizedPath = sized[0]!.url.split('?')[0]!;
    expect(sizedPath).toMatch(new RegExp(`^/${BUCKET}/ops-probe/[0-9a-f]{16}-sized\\.txt$`));
    expect(state.seen.filter((s) => s.method === 'DELETE').map((s) => s.url).sort()).toEqual([...probes.map((p) => p.url), sizedPath].sort());
    expect(state.seen.some((s) => s.method === 'GET' && !s.signed && s.url === `/${BUCKET}?list-type=2`)).toBe(true);
    expect(state.seen.some((s) => s.method === 'OPTIONS')).toBe(true);
    // the values for api.env and caddy.env (the key and the secret named, never printed)
    for (const line of [`LEARN_S3_ENDPOINT=http://127.0.0.1:${s3Port}`, 'LEARN_S3_REGION=fra1', `LEARN_S3_BUCKET=${BUCKET}`, 'LEARN_S3_KEY=<the access key you just entered>',
      'LEARN_S3_SECRET=<the secret you just entered>', `LEARN_CDN_BASE=http://127.0.0.1:${cdnPort}`, 'ECMS_LEARNING=on', `ECMS_LEARN_S3_ORIGIN=http://127.0.0.1:${s3Port}`, `ECMS_LEARN_CDN_ORIGIN=http://127.0.0.1:${cdnPort}`]) {
      expect(r.stdout, line).toContain(`       ${line}\n`);
    }
    expect(r.stdout).toContain('bash scripts/deploy-caddy.sh --dry-run && bash scripts/deploy-caddy.sh');
  });

  it('a second run sets the same (idempotent); --check reads them back and writes nothing', async () => {
    expect((await run(ANSWERS)).status).toBe(0);
    const [cors, lifecycle] = [state.cors, state.lifecycle];
    expect((await run(ANSWERS)).status).toBe(0);
    expect([state.cors, state.lifecycle, state.bucketAcl]).toEqual([cors, lifecycle, 'private']);
    state.seen = [];
    const check = await run(ANSWERS, ['--check']);
    expect(check.status, check.all).toBe(0);
    expect(check.stdout).toContain('checking only, nothing written');
    expect(writes()).toEqual([]);
  });

  it('--check on a bucket never set up: the missing settings named, exit 1, nothing written', async () => {
    const r = await run(ANSWERS, ['--check']);
    expect(r.status).not.toBe(0);
    expect(r.stdout).toContain('✗ CORS read back without');
    expect(r.stdout).toContain('✗ the lifecycle read back without the 2-day abort');
    expect(r.stdout).toContain('✗ the lifecycle read back without the 1-day expiry of up/');
    expect(r.stdout).toContain('✗ listing the bucket anonymously answered 200');
    expect(writes()).toEqual([]);
  });

  it('a bucket holding anything but the learning layout (the media\'s, the backups\'): refused, nothing written', async () => {
    for (const foreign of ['files/p/ab/x-640.webp', 'private/t7/wa/x', 'ecms/5lidke5fnjn7vn9g3461urss1c/x', 'notes.txt']) {
      reset();
      state.objects.set('doc/t7/5/a.pdf', { body: 'x', acl: 'private' });
      state.objects.set(foreign, { body: 'x', acl: 'private' });
      const r = await run(ANSWERS);
      expect(r.status, foreign).not.toBe(0);
      expect(r.stderr, foreign).toContain('holds objects outside the learning layout');
      expect(writes(), foreign).toEqual([]);
      expect(state.cors).toBeNull();
    }
    // the learning layout itself is fine
    reset();
    for (const k of ['src/t7/5/u', 'doc/t7/5/u.pdf', 'lrn/v/0123/a1/720p/init.mp4', 'up/doc/t7/6/v.pdf']) state.objects.set(k, { body: 'x', acl: k.startsWith('lrn/') ? 'public-read' : 'private' });
    expect((await run(ANSWERS)).status).toBe(0);
    expect(state.objects.size).toBe(4);
  });

  it('no such bucket, or a key that cannot reach it: refused before any write', async () => {
    const missing = await run(['fra1', 'ecms-nowhere', '', KEY, SECRET]);
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain('there is no bucket ecms-nowhere in fra1');
    const wrongKey = await run(['fra1', BUCKET, '', 'DO00SOMEOTHERKEY0000', SECRET]);
    expect(wrongKey.status).not.toBe(0);
    expect(wrongKey.stderr).toContain(`the key cannot reach ${BUCKET}`);
    expect(writes()).toEqual([]);
  });

  it('bad answers: refused before any request', async () => {
    for (const [i, bad, msg] of [
      [0, 'frankfurt', 'region looks wrong'], [1, 'Ecms_Learn', 'bucket name'], [2, 'cdn.example/path', 'CDN hostname'], [2, 'cdn example', 'CDN hostname'],
      [3, 'key with spaces', 'the access key'], [4, 'short', 'the secret'], [4, KEY + 'AAAAAAAA', ''],
    ] as const) {
      reset();
      const lines = [...ANSWERS];
      lines[i] = bad;
      if (!msg) lines[3] = lines[4] = 'SAMEVALUESAMEVALUE00';
      const r = await run(lines);
      expect(r.status, `${i} ${bad}`).not.toBe(0);
      expect(r.stderr, `${i} ${bad}`).toContain(msg || 'the key and the secret are the same');
      expect(state.seen, `${i} ${bad}`).toEqual([]);
    }
  });

  it('O1: a bucket that does not bind a presigned PUT to its signed Content-Length fails the run (the uploads rely on it); the probes are still deleted', async () => {
    state.unboundSize = true;
    const r = await run(ANSWERS);
    expect(r.status).not.toBe(0);
    expect(r.stdout).toContain('✗ a presigned PUT of another length than its signed Content-Length answered 200 / 200 (must be 403');
    expect(state.objects.size).toBe(0);
  });

  it('the CDN off: the run fails on the CDN probe and names it; the probes are still deleted', async () => {
    state.cdnOn = false;
    const r = await run(ANSWERS);
    expect(r.status).not.toBe(0);
    expect(r.stdout).toContain('✗ a public object through the CDN answered 404 (is the CDN ON for ecms-learn?');
    expect(state.objects.size).toBe(0);
  });

  it('p9b-int: --check names a configuration from before (the upload rule alone); --cors-only writes the one rule and its probe only — no ACL, no lifecycle —, again the same, and prints the curl probe', async () => {
    // the bucket as an earlier run of this script left it (the upload rule alone) — hls.js's GETs answered with max-age 3000
    expect((await run(ANSWERS)).status).toBe(0);
    const lifecycle = state.lifecycle;
    state.cors = '<?xml version="1.0" encoding="UTF-8"?>\n<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><CORSRule>'
      + '<AllowedOrigin>*</AllowedOrigin><AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><AllowedMethod>PUT</AllowedMethod>'
      + '<AllowedHeader>*</AllowedHeader><ExposeHeader>ETag</ExposeHeader><MaxAgeSeconds>3000</MaxAgeSeconds></CORSRule></CORSConfiguration>';
    state.seen = [];
    const check = await run(ANSWERS, ['--check']);
    expect(check.status).not.toBe(0);
    expect(check.stdout).toContain('✗ CORS read back: the first rule for any origin does not allow GET, HEAD and PUT with every header and expose ETag, Content-Length and Content-Range');
    expect(check.stdout).not.toContain('the upload rule');
    expect(writes()).toEqual([]);
    // --cors-only: only the CORS configuration and one public probe (deleted)
    state.bucketAcl = 'public-read';
    state.seen = [];
    const r = await run(ANSWERS, ['--cors-only']);
    expect(r.status, r.all).toBe(0);
    expect(r.stdout).toContain('— CORS only');
    expect(state.cors!.match(/<CORSRule>/g)).toHaveLength(1);
    expect(state.cors).toContain('<ExposeHeader>Content-Range</ExposeHeader>');
    expect(state.bucketAcl).toBe('public-read');
    expect(state.lifecycle).toBe(lifecycle);
    const w = writes().map((x) => `${x.method} ${x.url.replace(/[0-9a-f]{16}/, '<id>')}`);
    expect(w).toEqual([`PUT /${BUCKET}?cors`, `PUT /${BUCKET}/ops-probe/<id>.txt`, `PUT /${BUCKET}/ops-probe/<id>-vary.txt`,
      `DELETE /${BUCKET}/ops-probe/<id>.txt`, `DELETE /${BUCKET}/ops-probe/<id>-vary.txt`]);
    expect(state.objects.size).toBe(0);
    expect(r.stdout).toContain(`curl -sI -H 'Origin: https://demo.ecms.tadreb.live' http://127.0.0.1:${cdnPort}/<a key under lrn/v/…>   → access-control-allow-origin: *`);
    expect(r.stdout).not.toContain('LEARN_S3_ENDPOINT');
    const cors = state.cors;
    expect((await run(ANSWERS, ['--cors-only'])).status).toBe(0);
    expect(state.cors).toBe(cors);
    // and the full --check passes again (the ACL set back by a full run)
    expect((await run(ANSWERS)).status).toBe(0);
    expect((await run(ANSWERS, ['--check'])).status).toBe(0);
  });

  it('p9b-int: a CDN that strips the CORS headers fails the run (the players could not fetch a segment) and the probes are still deleted; --cors-only too', async () => {
    state.cdnStripsCors = true;
    for (const extra of [[], ['--cors-only']]) {
      const r = await run(ANSWERS, extra);
      expect(r.status, extra.join(' ')).not.toBe(0);
      expect(r.stdout).toContain('✗ a GET with an Origin through the CDN answered 200 (Access-Control-Allow-Origin: none; must be 200 and *, no credentials');
      expect(r.stdout).toContain('✗ a HEAD with an Origin through the CDN answered 200 (Access-Control-Allow-Origin: none');
      expect(r.stdout).not.toContain('on the bucket answered');
      expect(state.objects.size).toBe(0);
    }
  });

  it('p9b-fa: the CDN\'s Origin behaviour on a fresh object of the run — read without an Origin, then with one: «varies by Origin» yes / no, the second answer\'s `*`; reported, never a failure; deleted', async () => {
    // a CDN that keeps the first answer whatever the Origin: the read without one poisons the object
    state.cdnCache = 'first';
    let r = await run(ANSWERS, ['--cors-only']);
    expect(r.status, r.all).toBe(0);
    expect(r.stdout).toContain('• the CDN varies by Origin: no (Vary: none); read with an Origin right after a read without one, it answered Access-Control-Allow-Origin: none');
    expect(r.stdout).toContain('! the CDN kept the answer of the read without an Origin: every fetcher must send one');
    const vary = state.cdnSeen.filter((c) => /-vary\.txt$/.test(c.url));
    expect(vary.map((c) => [c.method, c.origin ?? null])).toEqual([['GET', null], ['GET', 'https://demo.ecms.tadreb.live']]);
    expect(state.objects.size).toBe(0);
    // a CDN that varies by Origin: the second read gets its own CORS answer
    reset();
    state.cdnCache = 'vary';
    r = await run(ANSWERS);
    expect(r.status, r.all).toBe(0);
    expect(r.stdout).toContain('• the CDN varies by Origin: yes (Vary: Origin); read with an Origin right after a read without one, it answered Access-Control-Allow-Origin: *');
    expect(r.stdout).not.toContain('! the CDN kept');
    expect(state.objects.size).toBe(0);
    // each run a NEW object: never one an earlier run may have left in the CDN's cache
    const ids = state.cdnSeen.filter((c) => /-vary\.txt$/.test(c.url)).map((c) => c.url);
    reset();
    expect((await run(ANSWERS, ['--cors-only'])).status).toBe(0);
    expect(state.cdnSeen.filter((c) => /-vary\.txt$/.test(c.url)).map((c) => c.url)[0]).not.toBe(ids[0]);
    // --check writes nothing, so it never runs it
    reset();
    expect((await run(ANSWERS)).status).toBe(0);
    state.cdnSeen = [];
    const check = await run(ANSWERS, ['--check']);
    expect(check.status).toBe(0);
    expect(check.stdout).not.toContain('varies by Origin');
    expect(state.cdnSeen).toEqual([]);
  });

  it('its arguments: only --from-stdin, --check and --cors-only (never --check with --cors-only); --help', async () => {
    const bad = spawnSync(process.execPath, [SCRIPT, '--secret', 'x'], { encoding: 'utf8' });
    expect(bad.status).toBe(2);
    const both = spawnSync(process.execPath, [SCRIPT, '--check', '--cors-only'], { encoding: 'utf8' });
    expect(both.status).toBe(2);
    expect(both.stderr).toContain('--check and --cors-only together');
    const help = spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('docs/OPS.md «التعلّم»');
  });
});
