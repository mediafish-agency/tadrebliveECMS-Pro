/**
 * Phase 9 «التعلّم» (L-X; docs/PHASE9-LMS-PLAN.md §5.2, §9.3, §11.1; docs/OPS.md «التعلّم»): the Caddy side of the
 * centers' learning.
 *  - The SPA's CSP on CENTER hosts while learning runs on the server (ECMS_LEARNING=on in /etc/caddy/caddy.env) — and,
 *    once the learning bucket is set up, BOTH its origins too: ECMS_LEARN_S3_ORIGIN (the bucket's endpoint: the staff's
 *    uploads) and ECMS_LEARN_CDN_ORIGIN (its CDN). common.caddy `(learn_csp)` is imported INSIDE the handle blocks that
 *    answer the SPA on a center host (center.caddy `(center_spa)` around `(spa)`, and ecms-site's route for its fallback
 *    answers), so its `?` defaults take the place of `(common)`'s pair by nesting; the centers' fail-open route (an error
 *    route) sets the same after its own pair. Each policy is the SPA's of today plus, and only plus: `worker-src 'self'`
 *    and `frame-src 'self' https:` (Phase 9b: a lesson's frame from any https platform, YouTube's included, created only
 *    after the press; 'self' as before, when frame-src fell back to default-src: the website builder's preview frame) — all a pilot without the bucket needs; with the bucket also the learning CDN
 *    in img-src / media-src / connect-src and the bucket's endpoint in connect-src (the staff only: the portal opens a PDF
 *    as a page, never fetches it). ECMS_LEARNING unset: every answer exactly as before, whatever the origins.
 *  - The console and the platform host never get it; an upstream's own CSP (the API, ecms-site's pages, /files/*) is
 *    never touched.
 *  - `/learn`, `/learn/*` are SITE_PATHS (ecms-site; its fail-open for a site without `learn` is apps/api's
 *    test/site/learn-fail-open.spec.ts).
 *  - files.caddy: a center's learning image (`t<id>/lrn/<aa>/<sha256>-<w>.<ext>`) missing from disk falls through to the
 *    media CDN like the site's; a PDF or a source is never a file there.
 *  - api.caddy: request bodies stay capped at 12 MB, but the local learning store's PUTs (L-A3's
 *    `/api/public/learn-files/<token>`, a pilot without the bucket) take up to the largest PDF (LRN_UPLOAD_LIMITS), and
 *    (Phase 11) the platform library's video upload (API.platform.cms.mediaVideo) up to MEDIA_LIMITS.video.maxBytes plus
 *    its multipart (26 MB) — on the hosts that import (api); the marketing host never routes it.
 *  - Protected playback's session paths (`/api/portal/learn/play/<sid>/…?t=<ticket>`, the staff preview's
 *    `/api/learning/play/…`) never reach the access log on any host that logs (Phase 9b security review #7), in both
 *    ECMS_LEARNING states; `caddy validate` passes in both.
 * Real Caddy (CADDY_BIN, else .tmp/caddy-bin/caddy): the production Caddyfile rewritten for plain http on local ports
 * (caddy-harness.ts), with and without the variables, in front of stand-ins.
 */
import { spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import { createServer as createNetServer, type Server as NetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { API, LEARN_SITE_PATHS, LRN_UPLOAD_LIMITS, MEDIA_LIMITS, SITE_PATHS } from '@ecms/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CADDY, CADDYFILE, LEARN_CSP_MARKER, LOCAL_CADDYFILE, ROOT, SNIPPETS, SPA_CSP, adapt, caddyEnv, cspOf, freePort, get, hostRoutes, localCaddyfile, matcherPaths, runCaddy,
  snippet, spaCspWith, withCenters,
} from './fixtures/caddy-harness.js';

const S3 = '{$ECMS_LEARN_S3_ORIGIN}';
const CDN = '{$ECMS_LEARN_CDN_ORIGIN}';
const MEDIA = '{$ECMS_MEDIA_ORIGIN}';
/**
 * Phase 9b («The CSP decision», docs/CONTRACTS.md): a lesson's frame from ANY https platform (YouTube's included), only
 * after the press — the scheme source, never a list of hosts.
 */
const FRAMES = 'https:';

/**
 * The learning policy of a surface: the SPA's CSP of today (with the media CDN's origin when `media` is set) plus
 * worker-src / frame-src before frame-ancestors; with the bucket (`bucket` = its two origins) also the learning CDN in
 * img-src, media-src and connect-src, and the bucket's endpoint in connect-src for the staff only.
 */
function learnCsp(surface: 'staff' | 'portal', media: string | null, bucket: { s3: string; cdn: string } | null): string {
  let out = (media ? spaCspWith(media) : SPA_CSP).replace("frame-ancestors 'none'", `worker-src 'self'; frame-src 'self' ${FRAMES}; frame-ancestors 'none'`);
  if (bucket) {
    out = out
      .replace(/(img-src [^;]+)/, `$1 ${bucket.cdn}`)
      .replace(/(media-src [^;]+)/, `$1 ${bucket.cdn}`)
      .replace("connect-src 'self'", surface === 'staff' ? `connect-src 'self' ${bucket.s3} ${bucket.cdn}` : `connect-src 'self' ${bucket.cdn}`);
  }
  return out;
}
const VARS = { s3: S3, cdn: CDN };

/** A policy as directive → sources. */
const directives = (csp: string): Map<string, string[]> =>
  new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([name, ...sources]) => [name!, sources]));

const ON = '"{$ECMS_LEARNING}" == "on"';
const BUCKET = `"${S3}" != "" && "${CDN}" != ""`;
const NO_BUCKET = `!(${BUCKET})`;
const media = (name: string) => `"${MEDIA}" ${name.endsWith('Media') ? '!=' : '=='} ""`;

describe('the snippets', () => {
  const common = SNIPPETS.get('common.caddy')!;
  const center = SNIPPETS.get('center.caddy')!;

  it('(learn_csp): six `?` defaults — without the bucket (× the media CDN\'s state), with it (× the media CDN × staff / portal) — only while ECMS_LEARNING=on', () => {
    const body = snippet('learn_csp');
    expect(cspOf(body, 'learnCspLocal')).toBe(learnCsp('staff', null, null));
    expect(cspOf(body, 'learnCspLocalMedia')).toBe(learnCsp('staff', MEDIA, null));
    // without the bucket the portal's policy is the staff's
    expect(learnCsp('portal', null, null)).toBe(learnCsp('staff', null, null));
    expect(cspOf(body, 'learnCspStaff')).toBe(learnCsp('staff', null, VARS));
    expect(cspOf(body, 'learnCspStaffMedia')).toBe(learnCsp('staff', MEDIA, VARS));
    expect(cspOf(body, 'learnCspPortal')).toBe(learnCsp('portal', null, VARS));
    expect(cspOf(body, 'learnCspPortalMedia')).toBe(learnCsp('portal', MEDIA, VARS));
    for (const name of ['learnCspLocal', 'learnCspLocalMedia']) {
      expect(body, name).toContain(`\t@${name} expression \`${ON} && ${NO_BUCKET} && ${media(name)}\`\n\theader @${name} ?Content-Security-Policy "`);
    }
    for (const name of ['learnCspStaff', 'learnCspStaffMedia', 'learnCspPortal', 'learnCspPortalMedia']) {
      expect(body, name).toMatch(new RegExp(`\\theader @${name} \\?Content-Security-Policy "`));
      const block = new RegExp(`\\t@${name} \\{\\n\\t\\texpression \`([^\`]+)\`\\n\\t\\t(not path|path) /portal /portal/\\*\\n\\t\\}`).exec(body);
      expect(block, name).not.toBeNull();
      expect(block![1]).toBe(`${ON} && ${BUCKET} && ${media(name)}`);
      expect(block![2]).toBe(name.startsWith('learnCspPortal') ? 'path' : 'not path');
    }
    expect(body.match(/^\theader /gm)).toHaveLength(6);
  });

  it('each learning policy is today\'s plus, and only plus: no directive loses a source; only worker-src and frame-src are new', () => {
    for (const m of [null, 'https://media.example'] as const) {
      const base = directives(m ? spaCspWith(m) : SPA_CSP);
      for (const surface of ['staff', 'portal'] as const) {
        for (const bucket of [null, { s3: 'https://fra1.digitaloceanspaces.com', cdn: 'https://lrn.example' }]) {
          const what = `${m} ${surface} ${bucket ? 'bucket' : 'local'}`;
          const now = directives(learnCsp(surface, m, bucket));
          for (const [name, sources] of base) expect(now.get(name), `${what} ${name}`).toEqual(expect.arrayContaining(sources));
          expect([...now.keys()].filter((k) => !base.has(k)), what).toEqual(['worker-src', 'frame-src']);
          expect(now.get('worker-src')).toEqual(["'self'"]);
          // 'self' kept: before, frame-src fell back to default-src 'self' (the website builder's preview frame)
          expect(now.get('frame-src')).toEqual(["'self'", FRAMES]);
          // a scheme source for frames only: no wildcard host, no http:, nothing third-party in any other directive
          for (const [name, sources] of now) if (name !== 'frame-src') expect(sources, `${what} ${name}`).not.toContain('https:');
          expect(learnCsp(surface, m, bucket)).not.toMatch(/youtube|http:(?!\/\/)/);
          expect(now.get('script-src')).toBeUndefined();
          expect(now.get('connect-src'), what).toEqual(!bucket ? ["'self'"] : surface === 'staff' ? ["'self'", bucket.s3, bucket.cdn] : ["'self'", bucket.cdn]);
          expect(now.get('frame-ancestors')).toEqual(["'none'"]);
          expect(learnCsp(surface, m, bucket)).not.toMatch(/unsafe-eval|blob: 'self'|\*/);
        }
      }
    }
  });

  it('only the SPA\'s answers on center hosts import it: (center_spa) around (spa), and ecms-site\'s route; nowhere else', () => {
    const files = [...SNIPPETS, ['Caddyfile', CADDYFILE], ['local-caddy/Caddyfile', LOCAL_CADDYFILE]] as const;
    for (const [file, text] of files) {
      const imports = text.split('\n').filter((l) => /^\s*import learn_csp\b/.test(l));
      expect(imports.length, file).toBe(file === 'center.caddy' ? 2 : 0);
    }
    expect(snippet('center_spa').trim().split('\n').map((l) => l.trim())).toEqual(['handle {', 'import learn_csp', 'import spa {args[0]}', '}']);
    // both center states answer the SPA through it, never (spa) directly
    for (const name of ['center', 'center_site']) {
      expect(snippet(name), name).toContain('\timport center_spa {args[2]}\n');
      expect(snippet(name), name).not.toMatch(/^\timport spa /m);
    }
    expect(snippet('center_site')).toMatch(/handle @centerSite \{\n\t\tvars ecms_upstream center\n(\t\t#[^\n]*\n)*\t\timport learn_csp\n\t\treverse_proxy /);
    // the platform's and the console's snippets never import it, nor (center_spa)
    for (const f of ['platform.caddy', 'api.caddy', 'spa.caddy', 'files.caddy', 'wildcard-tls.caddy']) expect(SNIPPETS.get(f), f).not.toMatch(/learn_csp|center_spa/);
  });

  it('the centers\' fail-open (an error route) sets the staff\'s learning policy after its own pair', () => {
    const errors = snippet('center_site').split('handle_errors 502 503 504 {')[1]!;
    expect(cspOf(errors, 'spaErrCspLearnLocal')).toBe(learnCsp('staff', null, null));
    expect(cspOf(errors, 'spaErrCspLearnLocalMedia')).toBe(learnCsp('staff', MEDIA, null));
    expect(cspOf(errors, 'spaErrCspLearn')).toBe(learnCsp('staff', null, VARS));
    expect(cspOf(errors, 'spaErrCspLearnMedia')).toBe(learnCsp('staff', MEDIA, VARS));
    expect(errors).toContain(`@spaErrCspLearnLocal expression \`${ON} && ${NO_BUCKET} && "${MEDIA}" == ""\``);
    expect(errors).toContain(`@spaErrCspLearnLocalMedia expression \`${ON} && ${NO_BUCKET} && "${MEDIA}" != ""\``);
    expect(errors).toContain(`@spaErrCspLearn expression \`${ON} && ${BUCKET} && "${MEDIA}" == ""\``);
    expect(errors).toContain(`@spaErrCspLearnMedia expression \`${ON} && ${BUCKET} && "${MEDIA}" != ""\``);
    // after the pair (the same directive, every one with a matcher: Caddy keeps their order, the last set wins)
    expect(errors.indexOf('header @spaErrCspLearnLocal ')).toBeGreaterThan(errors.indexOf('header @spaErrCspPlain '));
    expect(errors.indexOf('header @spaErrCspPlain ')).toBeGreaterThan(errors.indexOf('header @spaErrCspMedia '));
  });

  it('the learning variables appear only there: (learn_csp) and the fail-open; never in a Caddyfile or another snippet', () => {
    for (const [file, text] of [...SNIPPETS, ['Caddyfile', CADDYFILE], ['local-caddy/Caddyfile', LOCAL_CADDYFILE]] as const) {
      const uses = text.split('\n').filter((l) => !/^\s*#/.test(l) && /\{\$ECMS_LEARN(ING|_S3_ORIGIN|_CDN_ORIGIN)\}/.test(l));
      expect(uses.length, file).toBe(file === 'common.caddy' ? 10 : file === 'center.caddy' ? 6 : 0);
    }
    const learn = snippet('learn_csp');
    expect(common.split('\n').filter((l) => !/^\s*#/.test(l) && l.includes('{$ECMS_LEARN')).every((l) => learn.includes(l))).toBe(true);
    expect(center.split('\n').filter((l) => !/^\s*#/.test(l) && l.includes('{$ECMS_LEARN')).every((l) => /spaErrCspLearn/.test(l))).toBe(true);
  });

  it('/learn, /learn/* are SITE_PATHS: the @centerSite matcher routes them to ecms-site', () => {
    expect(SITE_PATHS).toEqual(expect.arrayContaining([...LEARN_SITE_PATHS]));
    expect(matcherPaths(snippet('center_site'), 'centerSite')).toEqual([...SITE_PATHS]);
  });

  it('files.caddy: a center\'s learning image missing from disk is a media miss (→ the CDN); nothing else of learning', () => {
    const files = snippet('files');
    const re = new RegExp(/@mediaMiss path_regexp mediaMiss (\S+)$/m.exec(files)![1]!);
    const sha = 'ab'.repeat(32);
    for (const rel of [`t7/lrn/ab/${sha}-640.webp`, `t7/lrn/ab/${sha}-1280.webp`, `t123456/lrn/ab/${sha}-640.png`, `t7/lrn/ab/${sha}-640.jpg`,
      // what matched before still does
      `p/ab/${sha}-640.webp`, `t7/ab/${sha}-logo.png`, `t7/ab/${sha}-og.jpg`, `p/ab/${sha}-1280.mp4`]) expect(re.test(`/${rel}`), rel).toBe(true);
    for (const rel of [`p/lrn/ab/${sha}-640.webp`, `t0/lrn/ab/${sha}-640.webp`, `t7/lrn/ab/${sha}-og.webp`, `t7/lrn/ab/${sha}-logo.png`, `t7/lrn/ab/${sha}-640.mp4`,
      `t7/lrn/${sha}-640.webp`, `t7/lrn/AB/${sha}-640.webp`, `t7/lrn/ab/${sha}-0.webp`, `t7/lrn/ab/${sha}-640.webp/x`, `t7/lrn/ab/../${sha}-640.webp`,
      `lrn/v/${'a'.repeat(32)}/a1/720p/init.mp4`, `doc/t7/5/${'c'.repeat(8)}.pdf`, `src/t7/5/${'d'.repeat(8)}`, `t7/lrn/ab/${sha}-640.pdf`]) expect(re.test(`/${rel}`), rel).toBe(false);
    // what is served from disk is still images and MP4s only: a PDF or a source never
    const media = new RegExp(/path_regexp media (\S+)/.exec(files)![1]!);
    for (const rel of [`doc/t7/5/x.pdf`, `src/t7/5/abc`, `t7/lrn/ab/x.pdf`, `lrn/v/x/a1/720p/00001.m4s`]) expect(media.test(`/${rel}`), rel).toBe(false);
    expect(media.test(`/t7/lrn/ab/${sha}-640.webp`)).toBe(true);
  });

  it('api.caddy: request bodies 12 MB, but the local learning store\'s PUTs up to the largest PDF (and a multipart part fits) and the platform\'s video upload up to its limit', () => {
    const api = snippet('api');
    const bodies = [...api.matchAll(/request_body (@\w+) \{\n\t\t\tmax_size (\d+)MB\n\t\t\}/g)].map((m) => [m[1], Number(m[2]) * 1_000_000]);
    expect(bodies).toEqual([['@learnFiles', LRN_UPLOAD_LIMITS.pdfMaxBytes], ['@cmsVideo', 26_000_000], ['@apiBody', 12_000_000]]);
    expect(api.match(/request_body/g)).toHaveLength(3);
    expect(api).toContain('\t\t@learnFiles path /api/public/learn-files/*\n');
    // the file tokens are credentials: never in the access log (p9-int)
    expect(api).toContain('\t\tlog_skip @learnFiles\n');
    // Phase 11: the one path of the platform library's video upload — exclusive with the 12 MB of every other body
    expect(matcherPaths(api, 'cmsVideo')).toEqual([API.platform.cms.mediaVideo]);
    expect(matcherPaths(api, 'learnFiles')).toEqual(['/api/public/learn-files/*']);
    expect(api).toContain(`\t\t@apiBody not path /api/public/learn-files/* ${API.platform.cms.mediaVideo}\n`);
    expect(LRN_UPLOAD_LIMITS.partBytes).toBeLessThanOrEqual(LRN_UPLOAD_LIMITS.pdfMaxBytes);
    // the largest video the API takes, with room for its multipart (the `meta` field, the boundaries): ~800 KB to spare
    expect(MEDIA_LIMITS.video.maxBytes + 64 * 1024).toBeLessThan(26_000_000);
    expect(26_000_000 - MEDIA_LIMITS.video.maxBytes).toBeLessThan(1_000_000);
    // inside the /api/* handle: no new top-level route (their order keeps /__site first)
    const inner = api.split('handle /api/* {')[1]!.split('\n\t}')[0]!;
    expect(inner).toContain('@learnFiles');
    expect(inner).toContain('@cmsVideo');
    // never in the marketing host's API block (it routes /api/public/* and /api/boot only: the console API is a 404 there)
    expect(snippet('platform_marketing')).not.toContain('cmsVideo');
    expect(snippet('platform_marketing')).not.toContain('26MB');
  });

  it('protected playback\'s session paths and tickets never in the access log: (api) on every host that imports it, the marketing API block too (security review #7)', () => {
    const rule = '\t\t@learnPlay path /api/portal/learn/play/* /api/learning/play/*\n\t\tlog_skip @learnPlay\n';
    const api = snippet('api');
    expect(api.split('handle /api/* {')[1]!.split('\n\t}')[0]).toContain(rule);
    expect(matcherPaths(api, 'learnPlay')).toEqual(['/api/portal/learn/play/*', '/api/learning/play/*']);
    const marketing = snippet('platform_marketing');
    expect(marketing).not.toMatch(/^\timport api\b/m);
    expect(marketing.split('handle /api/* {')[1]).toContain(rule);
    // every host block that logs reaches one of the two: its state imports (api), or it is the marketing state
    for (const name of ['platform_spa', 'platform_site', 'platform_console', 'center', 'center_site']) expect(snippet(name), name).toMatch(/^\timport api \{args\[0\]\}$/m);
  });
});

describe.skipIf(!CADDY)('adapted: the learning CSP never matches while its origins are unset, and only on center hosts', () => {
  let dir = '';
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ecms-caddy-learn-adapt-'));
  });
  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('ECMS_LEARNING unset: every learning route\'s expression is false from the start; on: the values pasted in; the platform, the console and www never', () => {
    const exprs = (lines: string[]) => lines.filter((l) => l.includes(LEARN_CSP_MARKER)).map((l) => (JSON.parse(l.trim()) as { match: { expression: { expr: string } }[] }).match[0]!.expression.expr);
    for (const word of ['center', 'center_site'] as const) {
      const off = adapt(join(dir, `off-${word}`), withCenters(CADDYFILE, word));
      const lines = hostRoutes(off, null);
      // (center_spa)'s six, and center_site's site route six more
      expect(exprs(lines), word).toHaveLength(word === 'center' ? 6 : 12);
      for (const e of exprs(lines)) expect(e.startsWith('"" == "on" && '), e).toBe(true);
      for (const host of ['ecms.tadreb.live', 'admin.ecms.tadreb.live', 'www.ecms.tadreb.live']) expect(hostRoutes(off, host).join('\n'), host).not.toContain(LEARN_CSP_MARKER);
      // nested inside a handle block: the host's top-level routes carry none of them
      expect(lines.filter((l) => !l.startsWith(' ') && l.includes(LEARN_CSP_MARKER)), word).toEqual([]);
      const on = adapt(join(dir, `on-${word}`), withCenters(CADDYFILE, word), { ECMS_LEARNING: 'on', ECMS_LEARN_S3_ORIGIN: 'https://fra1.digitaloceanspaces.com', ECMS_LEARN_CDN_ORIGIN: 'https://lrn.example' });
      for (const e of exprs(hostRoutes(on, null))) expect(e.startsWith('"on" == "on" && '), e).toBe(true);
      expect(exprs(hostRoutes(on, null)).filter((e) => e.includes('"https://fra1.digitaloceanspaces.com" != "" && "https://lrn.example" != ""'))).toHaveLength(word === 'center' ? 6 : 12);
      // the same routes either way: only the pasted values differ
      expect(hostRoutes(on, null).length).toBe(lines.length);
      for (const host of ['ecms.tadreb.live', 'admin.ecms.tadreb.live']) expect(hostRoutes(on, host)).toEqual(hostRoutes(off, host));
    }
    // the fail-open's four: false from the start too
    const errors = hostRoutes(adapt(join(dir, 'errors'), withCenters(CADDYFILE, 'center_site')), null, true).filter((l) => l.includes('"name":"spaErrCspLearn'));
    expect(errors).toHaveLength(4);
    for (const l of errors) expect(l).toContain('"expr":"\\"\\" == \\"on\\" && ');
  });
});

/* ------------------------------------------------------------------ real Caddy */

const ORIGIN = 'https://ecms-media.fra1.cdn.digitaloceanspaces.com';
const LEARN_S3 = 'https://fra1.digitaloceanspaces.com';
const LEARN_CDN = 'https://ecms-learn.fra1.cdn.digitaloceanspaces.com';
const SHA = 'ab'.repeat(32);
const LRN_IMAGE = `t7/lrn/ab/${SHA}-640.webp`;
const LRN_MISSING = `t7/lrn/cd/${'cd'.repeat(32)}-1280.webp`;
/** a site page's own CSP (ecms-site, a published center) */
const SITE_CSP = "default-src 'self'; script-src 'self'; frame-ancestors 'none'";
/** an unpublished center and a published one (the stand-in ecms-site) */
const CENTER = 'nour.ecms.localhost';
const PUBLISHED = 'pub.ecms.localhost';

describe.skipIf(!CADDY)('deploy/Caddyfile on a real Caddy: the learning CSP', () => {
  let dir = '';
  let web = '';
  let files = '';
  let api: Server;
  let site: Server;
  let dead: NetServer;
  const procs: ChildProcess[] = [];
  /** the Caddys: production's file in each state of the variables; `…Down`: ecms-site down (the centers' fail-open) */
  const port = { plain: 0, media: 0, learn: 0, mediaLearn: 0, local: 0, mediaLocal: 0, originsOnly: 0, s3Only: 0, learnDown: 0, mediaLearnDown: 0, localDown: 0 };
  const index = '<!doctype html><base href="/"><script src="main-44L3RM36.js" type="module"></script><ecms-root></ecms-root>';

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ecms-caddy-learn-'));
    web = join(dir, 'web');
    files = join(dir, 'files');
    mkdirSync(web, { recursive: true });
    writeFileSync(join(web, 'index.html'), index);
    writeFileSync(join(web, 'main-44L3RM36.js'), '/* main */');
    for (const [rel, text] of [[LRN_IMAGE, 'RIFF....WEBPVP8 lrn'], ['doc/t7/5/0a1b2c3d.pdf', '%PDF-1.7 private'], ['src/t7/5/0a1b2c3d', 'source bytes'], [`t7/lrn/ab/${SHA}-640.pdf`, '%PDF-1.7']] as const) {
      mkdirSync(join(files, rel, '..'), { recursive: true });
      writeFileSync(join(files, rel), text);
    }
    api = createServer((req, res) => {
      let bytes = 0;
      req.on('data', (c: Buffer) => { bytes += c.length; });
      req.on('end', () => {
        if (req.url === '/api/own-csp') res.setHeader('Content-Security-Policy', "default-src 'none'");
        res.setHeader('Content-Type', 'application/json');
        res.end(req.url === '/api/public/health' ? '{"ok":true}' : req.method === 'PUT' || req.method === 'POST' ? `{"bytes":${bytes}}` : `{"path":"${req.url}"}`);
      });
    });
    // ecms-site: a published center's page with its own CSP; any other center its fallback (the SPA's index.html, no CSP)
    site = createServer((req, res) => {
      res.setHeader('X-ECMS-Renderer', 'site');
      if (req.headers.host === PUBLISHED) return void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': SITE_CSP }).end(`<main>${req.url}</main>`);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }).end(index);
    });
    dead = createNetServer((sock) => sock.destroy());
    await Promise.all([api, site, dead].map((s) => new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))));
    const apiPort = (api.address() as { port: number }).port;
    const sitePort = (site.address() as { port: number }).port;
    const deadPort = (dead.address() as { port: number }).port;
    const start = async (name: keyof typeof port, env: Record<string, string>, ecmsSite = sitePort) => {
      const [p, admin] = [await freePort(), await freePort()];
      const d = join(dir, name);
      const r = await runCaddy(d, localCaddyfile(CADDYFILE, { port: p, admin, api: apiPort, site: ecmsSite, web, files, downloads: join(dir, 'downloads'), dir: d, centers: 'center_site' }), p, admin, 'ecms.localhost', env);
      procs.push(r.proc);
      port[name] = p;
    };
    mkdirSync(join(dir, 'downloads'));
    const learn = { ECMS_LEARNING: 'on', ECMS_LEARN_S3_ORIGIN: LEARN_S3, ECMS_LEARN_CDN_ORIGIN: LEARN_CDN };
    const local = { ECMS_LEARNING: 'on' };
    const media = { ECMS_MEDIA_ORIGIN: ORIGIN, ECMS_MEDIA_CDN: ORIGIN };
    await start('plain', {});
    await start('media', media);
    await start('learn', learn);
    await start('mediaLearn', { ...media, ...learn });
    await start('local', local);
    await start('mediaLocal', { ...media, ...local });
    // the switch off: the origins alone change nothing; the switch with one origin only: no bucket
    await start('originsOnly', { ECMS_LEARN_S3_ORIGIN: LEARN_S3, ECMS_LEARN_CDN_ORIGIN: LEARN_CDN, ...media });
    await start('s3Only', { ECMS_LEARNING: 'on', ECMS_LEARN_S3_ORIGIN: LEARN_S3 });
    await start('learnDown', learn, deadPort);
    await start('mediaLearnDown', { ...media, ...learn }, deadPort);
    await start('localDown', local, deadPort);
  }, 90_000);

  afterAll(async () => {
    for (const p of procs) p.kill('SIGTERM');
    for (const s of [api, site, dead]) await new Promise<void>((ok) => (s ? s.close(() => ok()) : ok()));
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const csp = async (p: number, host: string, path: string) => (await get(p, host, path)).headers['content-security-policy'];
  /** the SPA's pages of a center (Caddy's (spa)), ecms-site's fallback (an unpublished center's `/`, `/learn`) */
  const STAFF_PATHS = ['/admin/login', '/login', '/learning', '/learning/courses/5', '/print/learning/quiz/3', '/', '/learn', '/learn/math-sec3', '/courses'];
  const PORTAL_PATHS = ['/portal', '/portal/login', '/portal/learn', '/portal/learn/course/5'];

  it('ECMS_LEARNING unset: every answer\'s CSP exactly as before (the media CDN\'s state aside), whatever the origins say', async () => {
    for (const [p, expected] of [[port.plain, SPA_CSP], [port.media, spaCspWith(ORIGIN)], [port.originsOnly, spaCspWith(ORIGIN)]] as const) {
      for (const path of [...STAFF_PATHS, ...PORTAL_PATHS]) expect(await csp(p, CENTER, path), `${p} ${path}`).toBe(expected);
      expect(await csp(p, 'ecms.localhost', '/signup'), 'the platform').toBe(expected);
      expect(await csp(p, 'admin.ecms.localhost', '/'), 'the console').toBe(expected);
    }
  });

  it('on, without the bucket (a pilot on the API\'s disk): lessons\' frames (https:) and workers only, the staff and the portal alike; one origin alone is no bucket', async () => {
    for (const [p, mediaOrigin] of [[port.local, null], [port.mediaLocal, ORIGIN], [port.s3Only, null]] as const) {
      for (const path of [...STAFF_PATHS, ...PORTAL_PATHS]) expect(await csp(p, CENTER, path), `${p} ${path}`).toBe(learnCsp('staff', mediaOrigin, null));
      expect(await csp(p, 'ecms.localhost', '/signup'), 'the platform').toBe(mediaOrigin ? spaCspWith(mediaOrigin) : SPA_CSP);
      expect(await csp(p, 'admin.ecms.localhost', '/'), 'the console').toBe(mediaOrigin ? spaCspWith(mediaOrigin) : SPA_CSP);
    }
  });

  it('on, with the bucket: the staff SPA (and ecms-site\'s fallback) gets the staff\'s policy, the portal the portal\'s; with the media CDN too', async () => {
    const bucket = { s3: LEARN_S3, cdn: LEARN_CDN };
    for (const [p, mediaOrigin] of [[port.learn, null], [port.mediaLearn, ORIGIN]] as const) {
      for (const path of STAFF_PATHS) expect(await csp(p, CENTER, path), `${mediaOrigin} ${path}`).toBe(learnCsp('staff', mediaOrigin, bucket));
      for (const path of PORTAL_PATHS) expect(await csp(p, CENTER, path), `${mediaOrigin} ${path}`).toBe(learnCsp('portal', mediaOrigin, bucket));
      // a custom domain is a center host too
      expect(await csp(p, 'www.alnour.example', '/learning')).toBe(learnCsp('staff', mediaOrigin, bucket));
      // the SPA's files keep their caching; the SPA's index.html is the same bytes
      const spa = await get(p, CENTER, '/learning');
      expect(spa.status).toBe(200);
      expect(spa.body).toBe(index);
      expect(spa.headers['x-frame-options']).toBe('DENY');
      expect((await get(p, CENTER, '/main-44L3RM36.js')).headers['cache-control']).toBe('public, max-age=31536000, immutable');
    }
  });

  it('on: the console, the platform host and every upstream\'s own CSP are untouched', async () => {
    for (const [p, expected] of [[port.learn, SPA_CSP], [port.mediaLearn, spaCspWith(ORIGIN)], [port.local, SPA_CSP]] as const) {
      expect(await csp(p, 'ecms.localhost', '/signup'), 'the platform').toBe(expected);
      for (const path of ['/', '/login', '/m/tenant/5']) expect(await csp(p, 'admin.ecms.localhost', path), `the console ${path}`).toBe(expected);
      // the API's own, a published site page's own, a file's sandbox, the preview (the API's: none here, so the default)
      expect(await csp(p, CENTER, '/api/own-csp')).toBe("default-src 'none'");
      expect(await csp(p, PUBLISHED, '/learn')).toBe(SITE_CSP);
      expect(await csp(p, PUBLISHED, '/')).toBe(SITE_CSP);
      expect(await csp(p, CENTER, `/files/${LRN_IMAGE}`)).toBe("default-src 'none'; sandbox");
    }
  });

  it('on, ecms-site down: the centers\' fail-open answers the SPA\'s index.html with the staff\'s policy', async () => {
    const bucket = { s3: LEARN_S3, cdn: LEARN_CDN };
    for (const [p, expected] of [[port.learnDown, learnCsp('staff', null, bucket)], [port.mediaLearnDown, learnCsp('staff', ORIGIN, bucket)], [port.localDown, learnCsp('staff', null, null)]] as const) {
      for (const path of ['/', '/learn', '/courses']) {
        const r = await get(p, CENTER, path);
        expect(r.status, path).toBe(200);
        expect(r.body, path).toBe(index);
        expect(r.headers['content-security-policy'], path).toBe(expected);
        expect(r.headers['x-frame-options'], path).toBe('DENY');
      }
    }
  }, 40_000);

  it('the playback\'s session paths and tickets stay out of the access log on every host, in both ECMS_LEARNING states; the rest is logged (security review #7)', async () => {
    const sid = '3f0c8a52-6c1e-4f1a-9a77-0b5a1c2d3e4f';
    const ticket = 'TiCkEtOfThePlayback0123';
    const play = [`/api/portal/learn/play/${sid}/master.m3u8?t=${ticket}`, `/api/portal/learn/play/${sid}/720p.m3u8?t=${ticket}`, `/api/portal/learn/play/${sid}/k/7?t=${ticket}`,
      `/api/learning/play/${sid}/k/2?t=${ticket}`, `/api/Portal/Learn/Play/${sid}/k/1?t=${ticket}`, `/api/x/../portal/learn/play/${sid}/k/3?t=${ticket}`];
    for (const name of ['plain', 'learn'] as const) {
      const log = join(dir, name, 'access.log');
      for (const host of [CENTER, PUBLISHED, 'ecms.localhost', 'admin.ecms.localhost']) {
        for (const path of play) await get(port[name], host, path);
        await get(port[name], host, `/api/public/health?probe=${name}-${host}`);
      }
      // the control requests are there (the log works), the playback's never
      const hosts = [CENTER, PUBLISHED, 'ecms.localhost', 'admin.ecms.localhost'];
      const deadline = Date.now() + 5000;
      let text = '';
      while (Date.now() < deadline) {
        text = existsSync(log) ? readFileSync(log, 'utf8') : '';
        if (hosts.every((h) => text.includes(`probe=${name}-${h}`))) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      for (const h of hosts) expect(text, `${name} ${h}`).toContain(`probe=${name}-${h}`);
      expect(text, name).not.toContain(ticket);
      expect(text, name).not.toContain(sid);
    }
  });

  it('`caddy validate`: the production Caddyfile (its log in a temp file) is valid with ECMS_LEARNING unset and on', () => {
    for (const [name, env] of [['validate-off', {}], ['validate-on', { ECMS_LEARNING: 'on', ECMS_LEARN_S3_ORIGIN: LEARN_S3, ECMS_LEARN_CDN_ORIGIN: LEARN_CDN }]] as const) {
      const d = join(dir, name);
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'Caddyfile'), CADDYFILE.replaceAll('/var/log/caddy/ecms.log', join(d, 'access.log')));
      rmSync(join(d, 'caddy'), { recursive: true, force: true });
      spawnSync('cp', ['-r', join(ROOT, 'deploy/caddy'), join(d, 'caddy')]);
      const r = spawnSync(CADDY!, ['validate', '--config', join(d, 'Caddyfile'), '--adapter', 'caddyfile'], { encoding: 'utf8', env: caddyEnv(d, env) });
      expect(r.status, `${name}: ${r.stderr.slice(-800)}`).toBe(0);
      expect(r.stdout + r.stderr).toContain('Valid configuration');
    }
  });

  it('/learn and /learn/* reach ecms-site on a center host; /learning stays the SPA\'s', async () => {
    for (const path of ['/learn', '/learn/math-sec3']) expect((await get(port.plain, CENTER, path)).headers['x-ecms-renderer'], path).toBe('site');
    for (const path of ['/learning', '/learnX', '/admin/learning']) expect((await get(port.plain, CENTER, path)).headers['x-ecms-renderer'], path).toBeUndefined();
  });

  it('a learning image: served from disk (immutable); missing → 404, or a 302 to the media CDN with it; a PDF or a source never', async () => {
    for (const p of [port.plain, port.mediaLearn]) {
      const r = await get(p, CENTER, `/files/${LRN_IMAGE}`);
      expect(r.status).toBe(200);
      expect(r.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(r.body).toBe('RIFF....WEBPVP8 lrn');
    }
    expect((await get(port.plain, CENTER, `/files/${LRN_MISSING}`)).status).toBe(404);
    const miss = await get(port.mediaLearn, CENTER, `/files/${LRN_MISSING}`);
    expect(miss.status).toBe(302);
    expect(miss.headers['location']).toBe(`${ORIGIN}/files/${LRN_MISSING}`);
    for (const p of [port.plain, port.mediaLearn]) {
      for (const rel of ['doc/t7/5/0a1b2c3d.pdf', 'src/t7/5/0a1b2c3d', `t7/lrn/ab/${SHA}-640.pdf`]) {
        const r = await get(p, CENTER, `/files/${rel}`);
        expect(r.status, rel).toBe(404);
        expect(r.headers['location'], rel).toBeUndefined();
        expect(r.body, rel).toBe('');
      }
    }
  });

  /** a PUT (or POST) of `size` bytes (to a center host by default): the status and the API's answer */
  const send = (path: string, size: number, o: { host?: string; method?: 'PUT' | 'POST'; contentType?: string } = {}) => new Promise<{ status: number; body: string }>((done, fail) => {
    const headers = { Host: o.host ?? CENTER, 'Content-Type': o.contentType ?? 'multipart/form-data; boundary=x', 'Content-Length': String(size) };
    const req = request({ host: '127.0.0.1', port: port.plain, path, method: o.method ?? 'PUT', agent: false, headers }, (res) => {
      let body = '';
      res.on('data', (c: Buffer) => { body += c.toString(); });
      res.on('end', () => done({ status: res.statusCode ?? 0, body }));
    });
    // Caddy may answer (413) and close before the whole body is sent
    req.on('error', (e: NodeJS.ErrnoException) => (e.code === 'EPIPE' || e.code === 'ECONNRESET' ? done({ status: -1, body: '' }) : fail(e)));
    req.end(Buffer.alloc(size, 0x25));
  });

  it('request bodies: 12 MB on /api/*; the local learning store\'s PUTs up to the largest PDF (50 MB), not a byte more', async () => {
    const put = (path: string, size: number) => send(path, size, { contentType: 'application/pdf' });
    const max = LRN_UPLOAD_LIMITS.pdfMaxBytes;
    expect(await put('/api/public/learn-files/tok', 13_000_000)).toEqual({ status: 200, body: '{"bytes":13000000}' });
    expect(await put('/api/public/learn-files/tok', max)).toEqual({ status: 200, body: `{"bytes":${max}}` });
    expect([413, -1]).toContain((await put('/api/public/learn-files/tok', max + 1)).status);
    expect(await put('/api/learning/uploads', 12_000_000)).toEqual({ status: 200, body: '{"bytes":12000000}' });
    for (const path of ['/api/learning/uploads', '/api/public/learn-filesX/tok', '/api/public/site/inquiries']) expect([413, -1], path).toContain((await put(path, 12_000_001)).status);
  }, 60_000);

  it('Phase 11: the platform library\'s video upload takes MEDIA_LIMITS.video.maxBytes and its multipart (26 MB) on the console\'s host; every other body 12 MB; the marketing host never routes it', async () => {
    const video = API.platform.cms.mediaVideo;
    const CONSOLE = 'admin.ecms.localhost';
    const big = MEDIA_LIMITS.video.maxBytes + 64 * 1024;
    expect(await send(video, big, { host: CONSOLE, method: 'POST' })).toEqual({ status: 200, body: `{"bytes":${big}}` });
    expect(await send(video, 26_000_000, { host: CONSOLE, method: 'POST' })).toEqual({ status: 200, body: '{"bytes":26000000}' });
    expect([413, -1]).toContain((await send(video, 26_000_001, { host: CONSOLE, method: 'POST' })).status);
    // the image upload, a neighbour path, a sub-path: the 12 MB of every other body
    for (const path of [API.platform.cms.media, `${video}X`, `${video}/x`, '/api/platform/cms/media/youtube-poster']) {
      expect([413, -1], path).toContain((await send(path, 12_000_001, { host: CONSOLE, method: 'POST' })).status);
    }
    expect(await send(API.platform.cms.media, 12_000_000, { host: CONSOLE, method: 'POST' })).toEqual({ status: 200, body: '{"bytes":12000000}' });
    // a center host imports (api) too: Caddy lets it through, and the API's RouteKindGuard answers 404 before multer reads it
    expect(await send(video, big, { host: CENTER, method: 'POST' })).toEqual({ status: 200, body: `{"bytes":${big}}` });
    // the marketing host: no console API at all — Caddy's own 404, the API never asked
    const marketing = await send(video, 1024, { host: 'ecms.localhost', method: 'POST' });
    expect(marketing.status).toBe(404);
    expect(marketing.body).not.toContain('bytes');
  }, 60_000);

  it('run.sh: ECMS_LEARNING is `on` or empty; the origins bare http(s) origins, both or neither, and only with the switch; --print-env shows them', () => {
    const state = join(dir, 'door-state');
    const run = (mode: string, extra: Record<string, string>) => spawnSync('bash', [join(ROOT, 'deploy/local-caddy/run.sh'), mode], {
      encoding: 'utf8', env: { ...caddyEnv(dir), CADDY_BIN: CADDY!, ECMS_DOOR_STATE: state, ECMS_WEB: web, ECMS_DOOR_PORT: '4999', ...extra },
    });
    const both = { ECMS_LEARNING: 'on', ECMS_LEARN_S3_ORIGIN: LEARN_S3, ECMS_LEARN_CDN_ORIGIN: LEARN_CDN };
    for (const bad of ['https://cdn.example" respond 200', 'javascript:alert(1)', 'https://a.example; connect-src *', 'https://cdn.example/', 'https://cdn.example/x', 'https://cdn.example\nrespond 200', '*']) {
      for (const v of ['ECMS_LEARN_S3_ORIGIN', 'ECMS_LEARN_CDN_ORIGIN']) {
        const r = run('--validate', { ...both, [v]: bad });
        expect(r.status, `${v}=${bad}`).not.toBe(0);
        expect(r.stderr, `${v}=${bad}`).toContain(`${v} must be an http(s) origin`);
      }
    }
    for (const bad of ['yes', 'ON', '1', 'on" == "on', 'on ']) {
      const r = run('--validate', { ECMS_LEARNING: bad });
      expect(r.status, bad).not.toBe(0);
      expect(r.stderr, bad).toContain('ECMS_LEARNING: on, or empty');
    }
    for (const one of [{ ECMS_LEARNING: 'on', ECMS_LEARN_S3_ORIGIN: LEARN_S3 }, { ECMS_LEARNING: 'on', ECMS_LEARN_CDN_ORIGIN: LEARN_CDN }]) {
      const r = run('--validate', one);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain('both or neither');
    }
    const noSwitch = run('--validate', { ECMS_LEARN_S3_ORIGIN: LEARN_S3, ECMS_LEARN_CDN_ORIGIN: LEARN_CDN });
    expect(noSwitch.status).not.toBe(0);
    expect(noSwitch.stderr).toContain('need ECMS_LEARNING=on');
    for (const ok of [{}, { ECMS_LEARNING: 'on' }, { ECMS_LEARNING: 'on', ECMS_LEARN_S3_ORIGIN: 'http://127.0.0.1:3562', ECMS_LEARN_CDN_ORIGIN: 'http://127.0.0.1:3563' }]) {
      const r = run('--validate', ok);
      expect(r.status, JSON.stringify(ok) + r.stderr + r.stdout).toBe(0);
    }
    const env = run('--print-env', both).stdout;
    expect(env).toContain('ECMS_LEARNING=on\n');
    expect(env).toContain(`ECMS_LEARN_S3_ORIGIN=${LEARN_S3}\n`);
    expect(env).toContain(`ECMS_LEARN_CDN_ORIGIN=${LEARN_CDN}\n`);
  });
});
