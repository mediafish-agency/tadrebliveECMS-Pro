/**
 * Phase 9 «التعلّم» (L-X; docs/PHASE9-LMS-PLAN.md §5.2, §9.3, §11.1; docs/OPS.md «التعلّم»): the Caddy side of the
 * centers' learning.
 *  - The SPA's CSP on CENTER hosts while the learning bucket is set up — BOTH ECMS_LEARN_S3_ORIGIN (the bucket's
 *    endpoint: the staff's uploads) and ECMS_LEARN_CDN_ORIGIN (its CDN) in /etc/caddy/caddy.env: common.caddy
 *    `(learn_csp)`, imported INSIDE the handle blocks that answer the SPA on a center host (center.caddy `(center_spa)`
 *    around `(spa)`, and ecms-site's route for its fallback answers), so its `?` defaults take the place of `(common)`'s
 *    pair by nesting; and the centers' fail-open route (an error route) sets the same after its own pair. Each policy is
 *    the SPA's of today plus, and only plus: the learning CDN in img-src / media-src / connect-src, the bucket's
 *    endpoint in connect-src (the staff only: the portal opens a PDF as a page, never fetches it), `worker-src 'self'`
 *    and `frame-src 'self' https://www.youtube-nocookie.com` ('self' as before, when frame-src fell back to
 *    default-src: the website builder's preview frame). Either origin unset: every answer exactly as before.
 *  - The console and the platform host never get it; an upstream's own CSP (the API, ecms-site's pages, /files/*) is
 *    never touched.
 *  - `/learn`, `/learn/*` are SITE_PATHS (ecms-site; its fail-open for a site without `learn` is apps/api's
 *    test/site/learn-fail-open.spec.ts).
 *  - files.caddy: a center's learning image (`t<id>/lrn/<aa>/<sha256>-<w>.<ext>`) missing from disk falls through to the
 *    media CDN like the site's; a PDF or a source is never a file there.
 *  - api.caddy: request bodies stay capped at 12 MB, but the local learning store's PUTs (L-A3's
 *    `/api/public/learn-files/<token>`, a pilot without the bucket) take up to the largest PDF (LRN_UPLOAD_LIMITS).
 * Real Caddy (CADDY_BIN, else .tmp/caddy-bin/caddy): the production Caddyfile rewritten for plain http on local ports
 * (caddy-harness.ts), with and without the variables, in front of stand-ins.
 */
import { spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import { createServer as createNetServer, type Server as NetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LEARN_SITE_PATHS, LRN_UPLOAD_LIMITS, SITE_PATHS } from '@ecms/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CADDY, CADDYFILE, LEARN_CSP_MARKER, LOCAL_CADDYFILE, ROOT, SNIPPETS, SPA_CSP, adapt, caddyEnv, cspOf, freePort, get, hostRoutes, localCaddyfile, matcherPaths, runCaddy,
  snippet, spaCspWith, withCenters,
} from './fixtures/caddy-harness.js';

const S3 = '{$ECMS_LEARN_S3_ORIGIN}';
const CDN = '{$ECMS_LEARN_CDN_ORIGIN}';
const MEDIA = '{$ECMS_MEDIA_ORIGIN}';
const YOUTUBE = 'https://www.youtube-nocookie.com';

/**
 * The learning policy of a surface: the SPA's CSP of today (with the media CDN's origin when `media` is set) plus the
 * learning CDN in img-src, media-src and connect-src, the bucket's endpoint in connect-src for the staff only, and
 * worker-src / frame-src before frame-ancestors.
 */
function learnCsp(surface: 'staff' | 'portal', media: string | null, s3: string, cdn: string): string {
  const base = media ? spaCspWith(media) : SPA_CSP;
  return base
    .replace(/(img-src [^;]+)/, `$1 ${cdn}`)
    .replace(/(media-src [^;]+)/, `$1 ${cdn}`)
    .replace("connect-src 'self'", surface === 'staff' ? `connect-src 'self' ${s3} ${cdn}` : `connect-src 'self' ${cdn}`)
    .replace("frame-ancestors 'none'", `worker-src 'self'; frame-src 'self' ${YOUTUBE}; frame-ancestors 'none'`);
}

/** A policy as directive → sources. */
const directives = (csp: string): Map<string, string[]> =>
  new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([name, ...sources]) => [name!, sources]));

const LEARN_ON = `"${S3}" != "" && "${CDN}" != ""`;

describe('the snippets', () => {
  const common = SNIPPETS.get('common.caddy')!;
  const center = SNIPPETS.get('center.caddy')!;

  it('(learn_csp): four `?` defaults — staff / portal × the media CDN\'s state — only while BOTH learning origins are set', () => {
    const body = snippet('learn_csp');
    expect(cspOf(body, 'learnCspStaff')).toBe(learnCsp('staff', null, S3, CDN));
    expect(cspOf(body, 'learnCspStaffMedia')).toBe(learnCsp('staff', MEDIA, S3, CDN));
    expect(cspOf(body, 'learnCspPortal')).toBe(learnCsp('portal', null, S3, CDN));
    expect(cspOf(body, 'learnCspPortalMedia')).toBe(learnCsp('portal', MEDIA, S3, CDN));
    for (const name of ['learnCspStaff', 'learnCspStaffMedia', 'learnCspPortal', 'learnCspPortalMedia']) {
      expect(body, name).toMatch(new RegExp(`\\theader @${name} \\?Content-Security-Policy "`));
      const block = new RegExp(`\\t@${name} \\{\\n\\t\\texpression \`([^\`]+)\`\\n\\t\\t(not path|path) /portal /portal/\\*\\n\\t\\}`).exec(body);
      expect(block, name).not.toBeNull();
      expect(block![1]).toBe(`${LEARN_ON} && "${MEDIA}" ${name.endsWith('Media') ? '!=' : '=='} ""`);
      expect(block![2]).toBe(name.startsWith('learnCspPortal') ? 'path' : 'not path');
    }
    expect(body.match(/^\theader /gm)).toHaveLength(4);
  });

  it('each learning policy is today\'s plus, and only plus: no directive loses a source; only worker-src and frame-src are new', () => {
    for (const media of [null, 'https://media.example'] as const) {
      const base = directives(media ? spaCspWith(media) : SPA_CSP);
      for (const surface of ['staff', 'portal'] as const) {
        const now = directives(learnCsp(surface, media, 'https://fra1.digitaloceanspaces.com', 'https://lrn.example'));
        for (const [name, sources] of base) expect(now.get(name), `${surface} ${name}`).toEqual(expect.arrayContaining(sources));
        expect([...now.keys()].filter((k) => !base.has(k))).toEqual(['worker-src', 'frame-src']);
        expect(now.get('worker-src')).toEqual(["'self'"]);
        // 'self' kept: before, frame-src fell back to default-src 'self' (the website builder's preview frame)
        expect(now.get('frame-src')).toEqual(["'self'", YOUTUBE]);
        expect(now.get('script-src')).toBeUndefined();
        expect(now.get('connect-src')).toEqual(surface === 'staff' ? ["'self'", 'https://fra1.digitaloceanspaces.com', 'https://lrn.example'] : ["'self'", 'https://lrn.example']);
        expect(now.get('frame-ancestors')).toEqual(["'none'"]);
        expect(learnCsp(surface, media, 'x', 'y')).not.toMatch(/unsafe-eval|blob: 'self'|\*/);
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
    expect(cspOf(errors, 'spaErrCspLearn')).toBe(learnCsp('staff', null, S3, CDN));
    expect(cspOf(errors, 'spaErrCspLearnMedia')).toBe(learnCsp('staff', MEDIA, S3, CDN));
    expect(errors).toContain(`@spaErrCspLearn expression \`${LEARN_ON} && "${MEDIA}" == ""\``);
    expect(errors).toContain(`@spaErrCspLearnMedia expression \`${LEARN_ON} && "${MEDIA}" != ""\``);
    // after the pair (the same directive, every one with a matcher: Caddy keeps their order, the last set wins)
    expect(errors.indexOf('header @spaErrCspLearn ')).toBeGreaterThan(errors.indexOf('header @spaErrCspPlain '));
    expect(errors.indexOf('header @spaErrCspPlain ')).toBeGreaterThan(errors.indexOf('header @spaErrCspMedia '));
  });

  it('the learning origins appear only there: (learn_csp) and the fail-open; never in a Caddyfile or another snippet', () => {
    for (const [file, text] of [...SNIPPETS, ['Caddyfile', CADDYFILE], ['local-caddy/Caddyfile', LOCAL_CADDYFILE]] as const) {
      const uses = text.split('\n').filter((l) => !/^\s*#/.test(l) && /\{\$ECMS_LEARN_(S3|CDN)_ORIGIN\}/.test(l));
      expect(uses.length, file).toBe(file === 'common.caddy' ? 8 : file === 'center.caddy' ? 4 : 0);
    }
    const learn = snippet('learn_csp');
    expect(common.split('\n').filter((l) => !/^\s*#/.test(l) && l.includes('{$ECMS_LEARN_')).every((l) => learn.includes(l))).toBe(true);
    expect(center.split('\n').filter((l) => !/^\s*#/.test(l) && l.includes('{$ECMS_LEARN_')).every((l) => /spaErrCspLearn/.test(l))).toBe(true);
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

  it('api.caddy: request bodies 12 MB, but the local learning store\'s PUTs up to the largest PDF (and a multipart part fits)', () => {
    const api = snippet('api');
    const bodies = [...api.matchAll(/request_body (@\w+) \{\n\t\t\tmax_size (\d+)MB\n\t\t\}/g)].map((m) => [m[1], Number(m[2]) * 1_000_000]);
    expect(bodies).toEqual([['@learnFiles', LRN_UPLOAD_LIMITS.pdfMaxBytes], ['@apiBody', 12_000_000]]);
    expect(api.match(/request_body/g)).toHaveLength(2);
    expect(api).toContain('\t\t@learnFiles path /api/public/learn-files/*\n');
    expect(api).toContain('\t\t@apiBody not path /api/public/learn-files/*\n');
    expect(LRN_UPLOAD_LIMITS.partBytes).toBeLessThanOrEqual(LRN_UPLOAD_LIMITS.pdfMaxBytes);
    // inside the /api/* handle: no new top-level route (their order keeps /__site first)
    expect(api.split('handle /api/* {')[1]!.split('\n\t}')[0]).toContain('@learnFiles');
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

  it('unset: every learning route\'s expression is false from the start; set: the origins pasted in; the platform, the console and www never', () => {
    const exprs = (lines: string[]) => lines.filter((l) => l.includes(LEARN_CSP_MARKER)).map((l) => (JSON.parse(l.trim()) as { match: { expression: { expr: string } }[] }).match[0]!.expression.expr);
    for (const word of ['center', 'center_site'] as const) {
      const off = adapt(join(dir, `off-${word}`), withCenters(CADDYFILE, word));
      const lines = hostRoutes(off, null);
      // (center_spa)'s four, and center_site's site route four more
      expect(exprs(lines), word).toHaveLength(word === 'center' ? 4 : 8);
      for (const e of exprs(lines)) expect(e.startsWith('"" != "" && "" != "" && "" '), e).toBe(true);
      for (const host of ['ecms.tadreb.live', 'admin.ecms.tadreb.live', 'www.ecms.tadreb.live']) expect(hostRoutes(off, host).join('\n'), host).not.toContain(LEARN_CSP_MARKER);
      // nested inside a handle block: the host's top-level routes carry none of them
      expect(lines.filter((l) => !l.startsWith(' ') && l.includes(LEARN_CSP_MARKER)), word).toEqual([]);
      const on = adapt(join(dir, `on-${word}`), withCenters(CADDYFILE, word), { ECMS_LEARN_S3_ORIGIN: 'https://fra1.digitaloceanspaces.com', ECMS_LEARN_CDN_ORIGIN: 'https://lrn.example' });
      for (const e of exprs(hostRoutes(on, null))) expect(e.startsWith('"https://fra1.digitaloceanspaces.com" != "" && "https://lrn.example" != "" && "" '), e).toBe(true);
      // the same routes either way: only the pasted values differ
      expect(hostRoutes(on, null).length).toBe(lines.length);
      for (const host of ['ecms.tadreb.live', 'admin.ecms.tadreb.live']) expect(hostRoutes(on, host)).toEqual(hostRoutes(off, host));
    }
    // the fail-open's pair: false from the start too
    const errors = hostRoutes(adapt(join(dir, 'errors'), withCenters(CADDYFILE, 'center_site')), null, true).join('\n');
    expect(errors).toContain('"expr":"\\"\\" != \\"\\" && \\"\\" != \\"\\" && \\"\\" == \\"\\"","name":"spaErrCspLearn"');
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
  const port = { plain: 0, media: 0, learn: 0, mediaLearn: 0, s3Only: 0, learnDown: 0, mediaLearnDown: 0 };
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
        res.end(req.url === '/api/public/health' ? '{"ok":true}' : req.method === 'PUT' ? `{"bytes":${bytes}}` : `{"path":"${req.url}"}`);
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
    const learn = { ECMS_LEARN_S3_ORIGIN: LEARN_S3, ECMS_LEARN_CDN_ORIGIN: LEARN_CDN };
    const media = { ECMS_MEDIA_ORIGIN: ORIGIN, ECMS_MEDIA_CDN: ORIGIN };
    await start('plain', {});
    await start('media', media);
    await start('learn', learn);
    await start('mediaLearn', { ...media, ...learn });
    await start('s3Only', { ECMS_LEARN_S3_ORIGIN: LEARN_S3 });
    await start('learnDown', learn, deadPort);
    await start('mediaLearnDown', { ...media, ...learn }, deadPort);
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

  it('either learning origin unset: every answer\'s CSP exactly as before (the media CDN\'s state aside)', async () => {
    for (const [p, expected] of [[port.plain, SPA_CSP], [port.media, spaCspWith(ORIGIN)], [port.s3Only, SPA_CSP]] as const) {
      for (const path of [...STAFF_PATHS, ...PORTAL_PATHS]) expect(await csp(p, CENTER, path), `${p} ${path}`).toBe(expected);
      expect(await csp(p, 'ecms.localhost', '/signup'), 'the platform').toBe(expected);
      expect(await csp(p, 'admin.ecms.localhost', '/'), 'the console').toBe(expected);
    }
  });

  it('set: the staff SPA (and ecms-site\'s fallback) gets the staff\'s policy, the portal the portal\'s; with the media CDN too', async () => {
    for (const [p, mediaOrigin] of [[port.learn, null], [port.mediaLearn, ORIGIN]] as const) {
      for (const path of STAFF_PATHS) expect(await csp(p, CENTER, path), `${mediaOrigin} ${path}`).toBe(learnCsp('staff', mediaOrigin, LEARN_S3, LEARN_CDN));
      for (const path of PORTAL_PATHS) expect(await csp(p, CENTER, path), `${mediaOrigin} ${path}`).toBe(learnCsp('portal', mediaOrigin, LEARN_S3, LEARN_CDN));
      // a custom domain is a center host too
      expect(await csp(p, 'www.alnour.example', '/learning')).toBe(learnCsp('staff', mediaOrigin, LEARN_S3, LEARN_CDN));
      // the SPA's files keep their caching; the SPA's index.html is the same bytes
      const spa = await get(p, CENTER, '/learning');
      expect(spa.status).toBe(200);
      expect(spa.body).toBe(index);
      expect(spa.headers['x-frame-options']).toBe('DENY');
      expect((await get(p, CENTER, '/main-44L3RM36.js')).headers['cache-control']).toBe('public, max-age=31536000, immutable');
    }
  });

  it('set: the console, the platform host and every upstream\'s own CSP are untouched', async () => {
    for (const [p, expected] of [[port.learn, SPA_CSP], [port.mediaLearn, spaCspWith(ORIGIN)]] as const) {
      expect(await csp(p, 'ecms.localhost', '/signup'), 'the platform').toBe(expected);
      for (const path of ['/', '/login', '/m/tenant/5']) expect(await csp(p, 'admin.ecms.localhost', path), `the console ${path}`).toBe(expected);
      // the API's own, a published site page's own, a file's sandbox, the preview (the API's: none here, so the default)
      expect(await csp(p, CENTER, '/api/own-csp')).toBe("default-src 'none'");
      expect(await csp(p, PUBLISHED, '/learn')).toBe(SITE_CSP);
      expect(await csp(p, PUBLISHED, '/')).toBe(SITE_CSP);
      expect(await csp(p, CENTER, `/files/${LRN_IMAGE}`)).toBe("default-src 'none'; sandbox");
    }
  });

  it('set, ecms-site down: the centers\' fail-open answers the SPA\'s index.html with the staff\'s policy', async () => {
    for (const [p, mediaOrigin] of [[port.learnDown, null], [port.mediaLearnDown, ORIGIN]] as const) {
      for (const path of ['/', '/learn', '/courses']) {
        const r = await get(p, CENTER, path);
        expect(r.status, path).toBe(200);
        expect(r.body, path).toBe(index);
        expect(r.headers['content-security-policy'], path).toBe(learnCsp('staff', mediaOrigin, LEARN_S3, LEARN_CDN));
        expect(r.headers['x-frame-options'], path).toBe('DENY');
      }
    }
  }, 30_000);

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

  it('request bodies: 12 MB on /api/*; the local learning store\'s PUTs up to the largest PDF (50 MB), not a byte more', async () => {
    /** a PUT of `size` bytes: the status and the API's answer */
    const put = (path: string, size: number) => new Promise<{ status: number; body: string }>((done, fail) => {
      const req = request({ host: '127.0.0.1', port: port.plain, path, method: 'PUT', agent: false, headers: { Host: CENTER, 'Content-Type': 'application/pdf', 'Content-Length': String(size) } }, (res) => {
        let body = '';
        res.on('data', (c: Buffer) => { body += c.toString(); });
        res.on('end', () => done({ status: res.statusCode ?? 0, body }));
      });
      // Caddy may answer (413) and close before the whole body is sent
      req.on('error', (e: NodeJS.ErrnoException) => (e.code === 'EPIPE' || e.code === 'ECONNRESET' ? done({ status: -1, body: '' }) : fail(e)));
      req.end(Buffer.alloc(size, 0x25));
    });
    const max = LRN_UPLOAD_LIMITS.pdfMaxBytes;
    expect(await put('/api/public/learn-files/tok', 13_000_000)).toEqual({ status: 200, body: '{"bytes":13000000}' });
    expect(await put('/api/public/learn-files/tok', max)).toEqual({ status: 200, body: `{"bytes":${max}}` });
    expect([413, -1]).toContain((await put('/api/public/learn-files/tok', max + 1)).status);
    expect(await put('/api/learning/uploads', 12_000_000)).toEqual({ status: 200, body: '{"bytes":12000000}' });
    for (const path of ['/api/learning/uploads', '/api/public/learn-filesX/tok', '/api/public/site/inquiries']) expect([413, -1], path).toContain((await put(path, 12_000_001)).status);
  }, 60_000);

  it('run.sh: the learning origins are bare http(s) origins, both or neither; --print-env shows them', () => {
    const state = join(dir, 'door-state');
    const run = (mode: string, extra: Record<string, string>) => spawnSync('bash', [join(ROOT, 'deploy/local-caddy/run.sh'), mode], {
      encoding: 'utf8', env: { ...caddyEnv(dir), CADDY_BIN: CADDY!, ECMS_DOOR_STATE: state, ECMS_WEB: web, ECMS_DOOR_PORT: '4999', ...extra },
    });
    for (const bad of ['https://cdn.example" respond 200', 'javascript:alert(1)', 'https://a.example; connect-src *', 'https://cdn.example/', 'https://cdn.example/x', 'https://cdn.example\nrespond 200', '*']) {
      for (const v of ['ECMS_LEARN_S3_ORIGIN', 'ECMS_LEARN_CDN_ORIGIN']) {
        const r = run('--validate', { ECMS_LEARN_S3_ORIGIN: LEARN_S3, ECMS_LEARN_CDN_ORIGIN: LEARN_CDN, [v]: bad });
        expect(r.status, `${v}=${bad}`).not.toBe(0);
        expect(r.stderr, `${v}=${bad}`).toContain(`${v} must be an http(s) origin`);
      }
    }
    for (const one of [{ ECMS_LEARN_S3_ORIGIN: LEARN_S3 }, { ECMS_LEARN_CDN_ORIGIN: LEARN_CDN }]) {
      const r = run('--validate', one);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain('both or neither');
    }
    const ok = run('--validate', { ECMS_LEARN_S3_ORIGIN: 'http://127.0.0.1:3562', ECMS_LEARN_CDN_ORIGIN: 'http://127.0.0.1:3563' });
    expect(ok.status, ok.stderr + ok.stdout).toBe(0);
    expect(run('--validate', {}).status).toBe(0);
    const env = run('--print-env', { ECMS_LEARN_S3_ORIGIN: LEARN_S3, ECMS_LEARN_CDN_ORIGIN: LEARN_CDN }).stdout;
    expect(env).toContain(`ECMS_LEARN_S3_ORIGIN=${LEARN_S3}\n`);
    expect(env).toContain(`ECMS_LEARN_CDN_ORIGIN=${LEARN_CDN}\n`);
  });
});
