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
interface Seen { method: string; url: string; signed: boolean; presigned: boolean; md5: string | undefined; body: string; acl: string | undefined }
const state = {
  buckets: new Set<string>([BUCKET]),
  objects: new Map<string, Obj>(),
  bucketAcl: 'public-read',
  cors: null as string | null,
  lifecycle: null as string | null,
  cdnOn: true,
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
  state.unboundSize = false;
  state.seen = [];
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
    state.seen.push({ method: req.method ?? '', url: req.url ?? '', signed, presigned, md5, body, acl: req.headers['x-amz-acl'] as string | undefined });
    const [, bucket = '', ...rest] = url.pathname.split('/');
    const key = decodeURIComponent(rest.join('/'));
    const send = (status: number, text = '', headers: Record<string, string> = {}) => void res.writeHead(status, { 'Content-Type': 'application/xml', ...headers }).end(text);
    if (req.method === 'OPTIONS') {
      const rule = state.cors ?? '';
      const method = String(req.headers['access-control-request-method'] ?? '');
      if (rule.includes(`<AllowedMethod>${method}</AllowedMethod>`) && rule.includes('<AllowedOrigin>*</AllowedOrigin>')) {
        return send(200, '', { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, PUT', 'Access-Control-Max-Age': '3000' });
      }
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
    return void res.writeHead(200, { 'Content-Type': 'text/plain' }).end(o.body);
  });
  cdn = createServer((req, res) => {
    if (!state.cdnOn) return void res.writeHead(404).end();
    const o = state.objects.get(decodeURIComponent((req.url ?? '/').slice(1)));
    if (!o) return void res.writeHead(404).end();
    if (o.acl !== 'public-read') return void res.writeHead(403).end();
    res.writeHead(200, { 'Content-Type': 'text/plain' }).end(o.body);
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
    expect(state.cors).toContain('<AllowedOrigin>*</AllowedOrigin><AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><AllowedMethod>PUT</AllowedMethod>');
    expect(state.cors).toContain('<AllowedHeader>*</AllowedHeader><ExposeHeader>ETag</ExposeHeader><MaxAgeSeconds>3000</MaxAgeSeconds>');
    expect(state.cors!.match(/<CORSRule>/g)).toHaveLength(1);
    expect(state.lifecycle).toContain('<AbortIncompleteMultipartUpload><DaysAfterInitiation>2</DaysAfterInitiation></AbortIncompleteMultipartUpload>');
    expect(state.lifecycle).toContain('<Prefix></Prefix><Status>Enabled</Status>');
    expect(state.lifecycle).toContain('<Rule><ID>ecms-expire-staged-uploads</ID><Prefix>up/</Prefix><Status>Enabled</Status><Expiration><Days>1</Days></Expiration></Rule>');
    // every request signed but the anonymous probes; every body with its Content-MD5 (but the presigned size probe's:
    // a browser's upload carries none); nothing left behind
    for (const s of state.seen.filter((x) => x.method !== 'OPTIONS' && x.method !== 'GET')) expect(s.signed, `${s.method} ${s.url}`).toBe(true);
    for (const s of state.seen.filter((x) => x.body && !x.presigned)) expect(s.md5, s.url).toBe(createHash('md5').update(s.body).digest('base64'));
    expect(state.objects.size).toBe(0);
    const probes = state.seen.filter((s) => s.method === 'PUT' && s.url.startsWith(`/${BUCKET}/ops-probe/`) && !s.presigned);
    expect(probes.map((p) => p.acl).sort()).toEqual(['private', 'public-read']);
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

  it('its arguments: only --from-stdin and --check; --help', async () => {
    const bad = spawnSync(process.execPath, [SCRIPT, '--secret', 'x'], { encoding: 'utf8' });
    expect(bad.status).toBe(2);
    const help = spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('docs/OPS.md «التعلّم»');
  });
});
