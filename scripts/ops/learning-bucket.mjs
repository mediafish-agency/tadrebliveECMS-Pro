#!/usr/bin/env node
// The learning bucket's one-time settings (Phase 9 «التعلّم», docs/PHASE9-LMS-PLAN.md §5.2; docs/OPS.md «التعلّم»).
// RUN IT YOURSELF, from your own terminal, in a checkout with `npm ci` done (it uses aws4fetch from node_modules):
//   node scripts/ops/learning-bucket.mjs [--from-stdin] [--check | --cors-only]
// First, in the DigitalOcean console (docs/OPS.md «التعلّم», «Before the script»): a bucket FOR LEARNING ONLY (never the
// media's or the backups'), in the droplet's region, with «Restrict File Listing» on and its CDN ON (a long edge TTL:
// 1 week), and a «Limited access» key with read / write / delete on that bucket only.
// It asks for the region, the bucket, the CDN hostname, the key and the secret (the secret hidden) — or, with
// --from-stdin, reads them from standard input, one per line in this order:
//   region, bucket, CDN hostname (empty = DigitalOcean's <bucket>.<region>.cdn.digitaloceanspaces.com), access key, secret
// The answers never leave this process but as the signed requests to the bucket (never an argument, never printed,
// never written anywhere). Then, every step idempotent (run it again at any time: each one sets the same thing):
//   1. refuses a bucket that is not there or not reachable with the key, and a bucket that holds anything but the
//      learning layout (src/, doc/, lrn/, up/ — single uploads' staging keys —, ops-probe/): the learning bucket is
//      DEDICATED (D8) — never the media's or the backups' bucket, whatever its name;
//   2. the bucket's ACL private: listing it anonymously is refused (403), as «Restrict File Listing» does;
//   3. CORS, two rules (the whole configuration is replaced by the same two every run): FIRST the playback rule —
//      AllowedOrigin * for GET and HEAD, AllowedHeader *, ExposeHeader ETag / Content-Length / Content-Range,
//      MaxAgeSeconds 86400: hls.js fetches the segments, playlists and posters from the learning CDN by XHR (p9b-int:
//      without it no browser plays a protected video) —, then the upload rule of before (GET, HEAD and PUT, ExposeHeader
//      ETag, MaxAgeSeconds 3000: the browser's presigned PUTs). Never credentials (S3 sends no Allow-Credentials with
//      `*`). Safe because every write needs a presigned signature and every public object is an encrypted (AES-128),
//      unguessable segment any non-browser client could read anyway; a constant `*` keeps the CDN's cached CORS answers
//      the same for every origin (§5.2);
//   4. lifecycle: incomplete multipart uploads aborted after 2 days (the whole bucket), and the staging prefix `up/`
//      expired after 1 day (O1, docs/CONTRACTS.md «Phase 9 — fixes»: a single PUT's URL names `up/<key>`; the API
//      copies it to `<key>` at completion and deletes it — a late PUT can only leave a stray object there);
//   5. the probes: a public object readable through the CDN, a private one refused (CDN and anonymous), anonymous
//      listing refused, a browser's CORS preflight for a PUT answered, the settings read back, and (O1) a presigned
//      PUT whose Content-Length is signed: the bucket must refuse any other length (the API's uploads rely on it), and
//      (p9b-int) a GET and a HEAD with an Origin, through the CDN and on the bucket, answered
//      `Access-Control-Allow-Origin: *` without credentials, and (p9b-fa) the CDN's behaviour on a NEW cacheable public
//      object of this run, read through the CDN first WITHOUT an Origin, then WITH one: reported, never a failure — «the
//      CDN varies by Origin: yes / no» (its `Vary`) and whether that second answer still carried `*` (docs/OPS.md §15.2
//      says what each means) — the probes deleted;
//   6. prints what goes into /etc/ecms/api.env and /etc/caddy/caddy.env (the values, never the key or the secret).
// --check: steps 1, 5's read-only part (listing, CORS, lifecycle read back; no probe object) and 6; nothing written.
// --cors-only (p9b-int; a bucket set up before the playback rule): steps 1 and 3 only, then the CORS probes (the rules
// read back, one public probe object read with an Origin through the CDN and on the bucket, the PUT preflight, the CDN's
// Origin behaviour on a second probe object; both deleted) — the ACL, the lifecycle, the listing and the other probes
// untouched; idempotent like the rest. (--check writes nothing, so it cannot run the CDN probe: --cors-only does.)
// Rehearsal only (scripts/test/learning-bucket.spec.ts): LEARN_BUCKET_ENDPOINT (instead of
// https://<region>.digitaloceanspaces.com) and LEARN_BUCKET_CDN_ORIGIN (instead of https://<CDN hostname>), plain http.
import { createHash, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { AwsClient } from 'aws4fetch';

const args = process.argv.slice(2);
const FROM_STDIN = args.includes('--from-stdin');
const CHECK = args.includes('--check');
const CORS_ONLY = args.includes('--cors-only');
const USAGE = 'usage: node scripts/ops/learning-bucket.mjs [--from-stdin] [--check | --cors-only]';
for (const a of args) {
  if (a === '-h' || a === '--help') { console.log(`${USAGE}   (docs/OPS.md «التعلّم»)`); process.exit(0); }
  if (a !== '--from-stdin' && a !== '--check' && a !== '--cors-only') { console.error(`unknown argument: ${a}\n${USAGE}`); process.exit(2); }
}
if (CHECK && CORS_ONLY) { console.error(`--check and --cors-only together: --check alone reads the CORS rules back\n${USAGE}`); process.exit(2); }

const die = (msg) => { console.error(`✗ ${msg}`); process.exit(1); };
const ok = (msg) => console.log(`✓ ${msg}`);

/** The learning bucket's layout (§5.2): sources, PDFs, encrypted segments; the probes of this script. */
const LEARNING_PREFIXES = ['src/', 'doc/', 'lrn/', 'up/', 'ops-probe/'];
/** The playback rule (first: S3 answers with the first rule that matches) — hls.js's GETs from the CDN, any origin. */
const CORS_PLAYBACK_RULE = '<CORSRule><AllowedOrigin>*</AllowedOrigin><AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod>'
  + '<AllowedHeader>*</AllowedHeader><ExposeHeader>ETag</ExposeHeader><ExposeHeader>Content-Length</ExposeHeader><ExposeHeader>Content-Range</ExposeHeader>'
  + '<MaxAgeSeconds>86400</MaxAgeSeconds></CORSRule>';
/** The upload rule of before, unchanged (the browser's presigned PUTs; GET / HEAD kept as they were). */
const CORS_UPLOAD_RULE = '<CORSRule><AllowedOrigin>*</AllowedOrigin><AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><AllowedMethod>PUT</AllowedMethod>'
  + '<AllowedHeader>*</AllowedHeader><ExposeHeader>ETag</ExposeHeader><MaxAgeSeconds>3000</MaxAgeSeconds></CORSRule>';
const CORS_XML = '<?xml version="1.0" encoding="UTF-8"?>\n<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">'
  + CORS_PLAYBACK_RULE + CORS_UPLOAD_RULE + '</CORSConfiguration>';
/** What a browser page sends (any center's origin: the answer is the same `*`). */
const PROBE_ORIGIN = 'https://demo.ecms.tadreb.live';

/** The CORS rules read back, in order: their methods, origins and max age (whitespace and namespaces ignored). */
function corsRules(xml) {
  return [...xml.matchAll(/<CORSRule>([\s\S]*?)<\/CORSRule>/g)].map(([, r]) => ({
    origins: [...r.matchAll(/<AllowedOrigin>\s*([^<]*?)\s*<\/AllowedOrigin>/g)].map((m) => m[1]),
    methods: [...r.matchAll(/<AllowedMethod>\s*([^<]*?)\s*<\/AllowedMethod>/g)].map((m) => m[1]),
    headers: [...r.matchAll(/<AllowedHeader>\s*([^<]*?)\s*<\/AllowedHeader>/g)].map((m) => m[1]),
    maxAge: Number(/<MaxAgeSeconds>\s*(\d+)\s*<\/MaxAgeSeconds>/.exec(r)?.[1] ?? NaN),
  }));
}
/** The CORS configuration's problems (none = both rules there, the playback one first). */
function corsProblems(xml) {
  const rules = corsRules(xml);
  const first = rules.find((r) => r.methods.includes('GET'));
  const out = [];
  if (!first || !first.origins.includes('*') || !first.methods.includes('HEAD') || first.methods.includes('PUT') || first.maxAge !== 86400 || !first.headers.includes('*')) {
    out.push('the playback rule (GET and HEAD from any origin, every header, cached 86400 s) is not the first rule to answer a GET');
  }
  if (!rules.some((r) => r.origins.includes('*') && r.methods.includes('PUT') && r.headers.includes('*') && r.maxAge === 3000)) {
    out.push('the upload rule (PUT from any origin, every header, cached 3000 s) is missing');
  }
  return out;
}
const LIFECYCLE_XML = '<?xml version="1.0" encoding="UTF-8"?>\n<LifecycleConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Rule>'
  + '<ID>ecms-abort-incomplete-uploads</ID><Prefix></Prefix><Status>Enabled</Status>'
  + '<AbortIncompleteMultipartUpload><DaysAfterInitiation>2</DaysAfterInitiation></AbortIncompleteMultipartUpload></Rule>'
  + '<Rule><ID>ecms-expire-staged-uploads</ID><Prefix>up/</Prefix><Status>Enabled</Status><Expiration><Days>1</Days></Expiration></Rule>'
  + '</LifecycleConfiguration>';

/** One line from a pipe, or a question on the terminal (`hidden`: nothing echoed). */
async function answers() {
  if (FROM_STDIN) {
    if (process.stdin.isTTY) die('--from-stdin reads the five lines from a pipe or a file, not from a terminal (the secret would show): drop --from-stdin to be asked');
    const lines = [];
    const rl = createInterface({ input: process.stdin, terminal: false });
    for await (const line of rl) { lines.push(line); if (lines.length === 5) break; }
    rl.close();
    const [region = '', bucket = '', cdnHost = '', key = '', secret = ''] = lines;
    return { region, bucket, cdnHost, key, secret };
  }
  if (!process.stdin.isTTY) die('run this from an interactive terminal (it asks for the key\'s secret), or give the five lines with --from-stdin');
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  let muted = false;
  const write = rl._writeToOutput.bind(rl);
  rl._writeToOutput = (s) => { if (!muted || s.includes('\n')) write(muted ? '\n' : s); };
  const ask = (q, hidden = false) => new Promise((done) => { rl.question(q, (a) => { muted = false; done(a); }); muted = hidden; });
  const region = await ask('Spaces region of the learning bucket (the droplet\'s, e.g. fra1): ');
  const bucket = await ask('The learning bucket (its own: never the media\'s or the backups\'): ');
  const cdnHost = await ask(`CDN hostname [${bucket.trim() && region.trim() ? `${bucket.trim()}.${region.trim()}.cdn.digitaloceanspaces.com` : '<bucket>.<region>.cdn.digitaloceanspaces.com'}]: `);
  const key = await ask('Access key (Limited access, this bucket only): ');
  const secret = await ask('Secret (hidden): ', true);
  rl.close();
  return { region, bucket, cdnHost, key, secret };
}

const trim = (v) => String(v ?? '').replace(/\r/g, '').trim();

async function main() {
  const a = await answers();
  const region = trim(a.region);
  const bucket = trim(a.bucket);
  let cdnHost = trim(a.cdnHost).replace(/^https:\/\//, '').replace(/\/$/, '');
  const key = trim(a.key);
  const secret = trim(a.secret);
  if (!cdnHost && bucket && region) cdnHost = `${bucket}.${region}.cdn.digitaloceanspaces.com`;
  // every value ends up in env files and in the Caddyfile (pasted as Caddy reads it): only plain characters get through
  if (!/^[a-z]{3}[0-9]$/.test(region)) die('region looks wrong: expected something like fra1');
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) die('bucket name: 3–63 lowercase letters, digits and hyphens');
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(cdnHost) || cdnHost.length > 253) {
    die(`CDN hostname: a host name such as ${bucket}.${region}.cdn.digitaloceanspaces.com (no https://, no path)`);
  }
  if (!/^[A-Za-z0-9]{16,128}$/.test(key)) die('the access key: letters and digits (paste it again)');
  if (!/^[A-Za-z0-9+/=]{16,256}$/.test(secret)) die('the secret: letters, digits, + / = (paste it again)');
  if (key === secret) die('the key and the secret are the same: paste them again');

  const endpoint = process.env.LEARN_BUCKET_ENDPOINT || `https://${region}.digitaloceanspaces.com`;
  const cdnOrigin = process.env.LEARN_BUCKET_CDN_ORIGIN || `https://${cdnHost}`;
  const client = new AwsClient({ accessKeyId: key, secretAccessKey: secret, service: 's3', region, retries: 1 });
  const base = `${endpoint}/${bucket}`;
  /** a signed request to the bucket (path-style, as the API's stores sign); never logs a header */
  const signed = async (method, path, { body, headers = {} } = {}) => {
    const h = { ...headers };
    if (body !== undefined) h['Content-MD5'] = createHash('md5').update(body).digest('base64');
    try {
      return await client.fetch(`${base}${path}`, { method, body, headers: h, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    } catch (e) {
      die(`${method} ${path || '/'}: no answer from ${endpoint} (${e?.cause?.code ?? e?.name ?? 'network'})`);
    }
  };
  const anon = async (url, init = {}) => {
    try {
      return await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000), ...init });
    } catch (e) {
      return { status: 0, headers: new Headers(), text: async () => String(e?.cause?.code ?? e?.name ?? 'network') };
    }
  };
  const s3Code = async (res) => /<Code>([^<]+)<\/Code>/.exec(await res.text())?.[1] ?? '';

  console.log(`Learning bucket ${bucket} (${region}) — ${CHECK ? 'checking only, nothing written' : CORS_ONLY ? 'CORS only' : 'settings'}`);

  // 1. there, reachable with this key, and the learning bucket only
  const head = await signed('HEAD', '');
  if (head.status === 404) die(`there is no bucket ${bucket} in ${region}: create it in the DigitalOcean console first (docs/OPS.md «التعلّم»)`);
  if (head.status === 403) die(`the key cannot reach ${bucket}: a Limited access key with read / write / delete on this bucket`);
  if (head.status !== 200) die(`HEAD ${bucket}: HTTP ${head.status}`);
  const foreign = [];
  let token = '';
  for (let page = 0; page < 20 && foreign.length === 0; page++) {
    const res = await signed('GET', `?list-type=2&max-keys=1000${token ? `&continuation-token=${encodeURIComponent(token)}` : ''}`);
    if (res.status !== 200) die(`listing ${bucket} with the key: HTTP ${res.status} ${await s3Code(res)}`);
    const xml = await res.text();
    for (const m of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) if (!LEARNING_PREFIXES.some((p) => m[1].startsWith(p))) foreign.push(m[1]);
    const next = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1];
    if (!next || !/<IsTruncated>true<\/IsTruncated>/.test(xml)) break;
    token = next;
  }
  if (foreign.length) die(`${bucket} holds objects outside the learning layout (${LEARNING_PREFIXES.join(', ')}), e.g. ${foreign[0].slice(0, 60)}: the learning bucket is a bucket of its own — never the media's or the backups'; nothing changed`);
  ok(`${bucket} is reachable with the key and holds the learning layout only`);

  if (!CHECK && !CORS_ONLY) {
    // 2. private: no anonymous listing
    const acl = await signed('PUT', '?acl', { headers: { 'x-amz-acl': 'private' } });
    if (acl.status !== 200) die(`setting the bucket private: HTTP ${acl.status} ${await s3Code(acl)}`);
    ok('the bucket is private (no anonymous listing)');
  }
  if (!CHECK) {
    // 3. CORS: the playback rule, then the upload rule (the same two every run)
    const cors = await signed('PUT', '?cors', { body: CORS_XML, headers: { 'Content-Type': 'application/xml' } });
    if (cors.status !== 200) die(`setting CORS: HTTP ${cors.status} ${await s3Code(cors)}`);
    ok('CORS: any origin may GET and HEAD (the players\' segments, cached 86400 s) and PUT (a presigned URL only, cached 3000 s); no credentials');
  }
  if (!CHECK && !CORS_ONLY) {
    // 4. lifecycle
    const life = await signed('PUT', '?lifecycle', { body: LIFECYCLE_XML, headers: { 'Content-Type': 'application/xml' } });
    if (life.status !== 200) die(`setting the lifecycle: HTTP ${life.status} ${await s3Code(life)}`);
    ok('lifecycle: incomplete multipart uploads aborted after 2 days; staged uploads (up/) expired after 1 day');
  }

  // 5. the probes
  const failures = [];
  const corsBack = await signed('GET', '?cors');
  const corsXml = corsBack.status === 200 ? await corsBack.text() : '';
  if (!corsXml) failures.push(`CORS read back without any rule (HTTP ${corsBack.status})`);
  else for (const p of corsProblems(corsXml)) failures.push(`CORS read back: ${p}`);
  if (!CORS_ONLY) {
    const lifeBack = await signed('GET', '?lifecycle');
    const lifeXml = lifeBack.status === 200 ? await lifeBack.text() : '';
    if (!/<AbortIncompleteMultipartUpload>\s*<DaysAfterInitiation>2<\/DaysAfterInitiation>/.test(lifeXml)) failures.push(`the lifecycle read back without the 2-day abort (HTTP ${lifeBack.status})`);
    if (!/<Prefix>up\/<\/Prefix>\s*<Status>Enabled<\/Status>\s*<Expiration>\s*<Days>1<\/Days>/.test(lifeXml)) failures.push(`the lifecycle read back without the 1-day expiry of up/ (HTTP ${lifeBack.status})`);
  }
  if (!CORS_ONLY) {
    const listing = await anon(`${base}?list-type=2`);
    if (listing.status !== 403) failures.push(`listing the bucket anonymously answered ${listing.status} (must be 403: «Restrict File Listing» / the private ACL)`);
  }
  if (!CHECK) {
    const id = randomBytes(8).toString('hex');
    const pub = `ops-probe/${id}.txt`;
    const priv = `ops-probe/${id}-private.txt`;
    const sized = `ops-probe/${id}-sized.txt`;
    const text = `ecms learning probe ${id}`;
    let varyKey = null;
    const put1 = await signed('PUT', `/${pub}`, { body: text, headers: { 'x-amz-acl': 'public-read', 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
    const put2 = CORS_ONLY ? null : await signed('PUT', `/${priv}`, { body: text, headers: { 'x-amz-acl': 'private', 'Content-Type': 'text/plain' } });
    if (put1.status !== 200 || (put2 && put2.status !== 200)) failures.push(`the probe uploads answered ${put1.status}${put2 ? ` / ${put2.status}` : ''} (the key needs write access)`);
    else {
      // the players' fetches (p9b-int): a GET and a HEAD with an Origin — FIRST, the CDN keeps what it fetched first —
      // through the CDN and on the bucket, answered `*` and never credentials
      for (const [where, url] of [['through the CDN', `${cdnOrigin}/${pub}`], ['on the bucket', `${base}/${pub}`]]) {
        for (const method of ['GET', 'HEAD']) {
          const r = await anon(url, { method, headers: { Origin: PROBE_ORIGIN } });
          const allow = r.headers.get('access-control-allow-origin');
          if (r.status !== 200 || allow !== '*' || r.headers.get('access-control-allow-credentials')) {
            failures.push(`a ${method} with an Origin ${where} answered ${r.status} (Access-Control-Allow-Origin: ${allow ?? 'none'}; must be 200 and *, no credentials — hls.js cannot play the segments otherwise)`);
          }
        }
      }
      const viaCdn = await anon(`${cdnOrigin}/${pub}`);
      if (viaCdn.status !== 200 || (await viaCdn.text()) !== text) failures.push(`a public object through the CDN answered ${viaCdn.status} (is the CDN ON for ${bucket}? ${cdnOrigin})`);
      if (put2) {
        const privCdn = await anon(`${cdnOrigin}/${priv}`);
        if (privCdn.status !== 403) failures.push(`a private object through the CDN answered ${privCdn.status} (must be 403)`);
        const privAnon = await anon(`${base}/${priv}`);
        if (privAnon.status !== 403) failures.push(`a private object read anonymously answered ${privAnon.status} (must be 403)`);
      }
      // the CDN's own behaviour (p9b-fa): a NEW object of this run (nothing cached for it anywhere), cacheable like a
      // segment, read through the CDN FIRST WITHOUT an Origin — what a media element without `crossorigin` sends —, then
      // WITH one. A CDN that keys its cache on Origin (`Vary: Origin`) answers the second with `*`; one that does not may
      // answer it from the first, without the header: then a single fetch without an Origin breaks that object for every
      // hls.js viewer until it is purged. Reported (docs/OPS.md §15.2), not a failure: the players always send one.
      const vary = `ops-probe/${id}-vary.txt`;
      varyKey = vary;
      const putVary = await signed('PUT', `/${vary}`, { body: text, headers: { 'x-amz-acl': 'public-read', 'Content-Type': 'text/plain', 'Cache-Control': 'public, max-age=600' } });
      if (putVary.status !== 200) failures.push(`the CDN probe's upload answered ${putVary.status}`);
      else {
        const plain = await anon(`${cdnOrigin}/${vary}`);
        const withOrigin = await anon(`${cdnOrigin}/${vary}`, { headers: { Origin: PROBE_ORIGIN } });
        const varyHeader = [...new Set([plain.headers.get('vary'), withOrigin.headers.get('vary')].flatMap((v) => (v ?? '').split(',')).map((v) => v.trim()).filter(Boolean))].join(', ');
        const varies = /(^|,)\s*origin\s*(,|$)/i.test(varyHeader);
        const allow = withOrigin.headers.get('access-control-allow-origin');
        if (plain.status !== 200 || withOrigin.status !== 200) {
          console.log(`! the CDN's Origin behaviour could not be read: the probe through the CDN answered ${plain.status} / ${withOrigin.status}`);
        } else {
          console.log(`• the CDN varies by Origin: ${varies ? 'yes' : 'no'} (Vary: ${varyHeader || 'none'}); read with an Origin right after a read without one, it answered Access-Control-Allow-Origin: ${allow ?? 'none'}`);
          if (allow !== '*') {
            console.log('! the CDN kept the answer of the read without an Origin: every fetcher must send one (the players do: crossorigin="anonymous", hls.js by XHR), and any object first read without one must be purged (docs/OPS.md §15.2)');
          } else if (!varies) {
            console.log('• no Vary: Origin, but the CORS answer came through: this CDN did not serve the first answer to the second read — still, never read a segment without an Origin (docs/OPS.md §15.2)');
          }
        }
      }
      // what a browser asks before it PUTs a lesson file to a presigned URL
      const pre = await anon(`${base}/src/t1/1/${id}`, { method: 'OPTIONS', headers: { Origin: PROBE_ORIGIN, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' } });
      const allowOrigin = pre.headers.get('access-control-allow-origin');
      if (pre.status !== 200 || (allowOrigin !== '*' && allowOrigin !== PROBE_ORIGIN)) failures.push(`a browser's CORS preflight for a PUT answered ${pre.status} (Access-Control-Allow-Origin: ${allowOrigin ?? 'none'})`);
    }
    if (!CORS_ONLY) {
      // O1: a presigned PUT with its Content-Length signed (as the API signs every upload URL: aws4fetch allHeaders) —
      // the bucket must take exactly that length and refuse any other, or an upload's size would not be bound
      const sizedBody = `ecms learning size probe ${id}`;
      const sizedUrl = new URL(`${base}/${sized}`);
      sizedUrl.searchParams.set('X-Amz-Expires', '120');
      const sizedSigned = await client.sign(sizedUrl.toString(), { method: 'PUT', headers: { 'content-length': String(Buffer.byteLength(sizedBody)), 'content-type': 'text/plain' }, aws: { signQuery: true, allHeaders: true } });
      const bigger = await anon(sizedSigned.url, { method: 'PUT', headers: { 'content-type': 'text/plain' }, body: `${sizedBody}+more bytes than signed` });
      const smaller = await anon(sizedSigned.url, { method: 'PUT', headers: { 'content-type': 'text/plain' }, body: sizedBody.slice(1) });
      const exact = await anon(sizedSigned.url, { method: 'PUT', headers: { 'content-type': 'text/plain' }, body: sizedBody });
      if (bigger.status !== 403 || smaller.status !== 403) failures.push(`a presigned PUT of another length than its signed Content-Length answered ${bigger.status} / ${smaller.status} (must be 403: the bucket must bind the signed size — do not use it for uploads until it does)`);
      if (exact.status !== 200) failures.push(`a presigned PUT of exactly its signed Content-Length answered ${exact.status} (must be 200)`);
    }
    for (const k of [...(CORS_ONLY ? [pub] : [pub, priv, sized]), ...(varyKey ? [varyKey] : [])]) await signed('DELETE', `/${k}`);
  }
  if (failures.length) {
    for (const f of failures) console.log(`✗ ${f}`);
    die(`the learning bucket is not ready: fix what the lines above name in the DigitalOcean console, then run this again`);
  }
  ok(CHECK ? 'the settings read back as they must, and anonymous listing is refused'
    : CORS_ONLY ? 'the CORS probes pass: GET and HEAD with an Origin answered * through the CDN and on the bucket, the browser\'s PUT preflight answered; probe deleted'
    : 'the probes pass: public through the CDN, GET / HEAD with an Origin answered *, private refused, no anonymous listing, the browser\'s PUT preflight answered, a presigned PUT bound to its signed size; probes deleted');
  if (CORS_ONLY) {
    console.log(`
Next (docs/OPS.md §15.2 «CORS for the players»): one rendition through the CDN, WITH an Origin (never without one —
the CDN would keep an answer without the header for its TTL):
  curl -sI -H 'Origin: ${PROBE_ORIGIN}' ${cdnOrigin}/<a key under lrn/v/…>   → access-control-allow-origin: *`);
    return;
  }

  // 6. what the VPS needs (values only; the key and the secret are the ones you just typed)
  const endpointOrigin = new URL(endpoint).origin;
  console.log(`
Next (docs/OPS.md «التعلّم»), on the VPS, as root:
  1. /etc/ecms/api.env (sudoedit; never into a chat or a file of the repository):
       LEARN_S3_ENDPOINT=${endpointOrigin}
       LEARN_S3_REGION=${region}
       LEARN_S3_BUCKET=${bucket}
       LEARN_S3_KEY=<the access key you just entered>
       LEARN_S3_SECRET=<the secret you just entered>
       LEARN_CDN_BASE=${cdnOrigin}
     then: systemctl restart ecms-api ecms-site
  2. /etc/caddy/caddy.env (the SPA's CSP on center hosts — common.caddy (learn_csp); the two origins together, with the switch):
       ECMS_LEARNING=on
       ECMS_LEARN_S3_ORIGIN=${endpointOrigin}
       ECMS_LEARN_CDN_ORIGIN=${cdnOrigin}
     then, from this machine: bash scripts/deploy-caddy.sh --dry-run && bash scripts/deploy-caddy.sh
  3. node scripts/ops/learning-bucket.mjs --check   (at any time: the settings, read back)`);
}

main().catch((e) => die(String(e?.message ?? e).replace(/[A-Za-z0-9+/=]{30,}/g, '…')));
