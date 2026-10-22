/**
 * Phase 9b «التعلّم» L-D (docs/PHASE9-LMS-PLAN.md §7.7, §11.2; deploy/caddy/files.caddy): the SVGs the API renders itself
 * (a diagram version's shapes, a molecule's structure: learning/diagrams/svg-media.ts) are served from
 * `/files/t<id>/lrn/<aa>/<sha256>.svg` ONLY —
 *  - as `image/svg+xml`, immutable, with `Content-Security-Policy: default-src 'none'; sandbox` and `nosniff` (opened
 *    directly it is a sandboxed document: no script, no style, no request; the renderers show it as `<img>`);
 *  - an `.svg` anywhere else (the platform's `p/…`, a center's own `t<id>/<aa>/…`, a name off the pattern, a traversal,
 *    another extension after it) is the plain uncached 404, on disk or not;
 *  - a learning SVG missing from the disk imports `files_miss` (the media CDN with ECMS_MEDIA_CDN, else the 404).
 * Static checks of the snippet, `caddy validate` of production's Caddyfile, and the real Caddy (CADDY_BIN, else
 * .tmp/caddy-bin/caddy) on the production Caddyfile rewritten for local ports (caddy-harness.ts).
 */
import { execFileSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CADDY, CADDYFILE, caddyEnv, freePort, get, localCaddyfile, runCaddy, snippet, writeConfDir } from './fixtures/caddy-harness.js';

const SHA = 'ab'.repeat(32);
const OTHER = 'cd'.repeat(32);
const SVG_REL = `t7/lrn/${SHA.slice(0, 2)}/${SHA}.svg`;
const SVG_BODY = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ffffff"/></svg>';
/** names that must never be served as an SVG (each also written to disk below, so «on disk» is never the reason) */
const NOT_SERVED = [
  `p/${SHA.slice(0, 2)}/${SHA}.svg`, // the platform's media
  `t7/${SHA.slice(0, 2)}/${SHA}.svg`, // a center's own media (logos, site pictures)
  `t7/lrn/${SHA.slice(0, 2)}/evil.svg`, // a name off the pattern
  `t7/lrn/${SHA.slice(0, 2)}/${SHA}-640.svg`, // a width suffix: the images' pattern, never an SVG's
  `t0/lrn/${SHA.slice(0, 2)}/${SHA}.svg`, // tenant 0
  `t7/lrn/AB/${SHA}.svg`, // upper-case directory
  `t7/lrn/${SHA.slice(0, 2)}/${SHA}.svgz`,
  `t7/lrn/${SHA.slice(0, 2)}/${SHA}.svg.html`,
];

describe('files.caddy: the learning SVG rule (static)', () => {
  const files = snippet('files');

  it('a matcher for `t<id>/lrn/<aa>/<sha256>.svg` only, on disk, served as image/svg+xml with nosniff, immutable', () => {
    const m = /@lrnSvg \{\n\t\t\tpath_regexp lrnSvg (\S+)\n\t\t\tfile\n\t\t\}/.exec(files);
    expect(m, 'the @lrnSvg matcher').not.toBeNull();
    const re = new RegExp(m![1]!);
    expect(re.test(`/${SVG_REL}`)).toBe(true);
    expect(re.test(`/t123456/lrn/00/${OTHER}.svg`)).toBe(true);
    for (const bad of NOT_SERVED) expect(re.test(`/${bad}`), bad).toBe(false);
    for (const bad of [`/t7/lrn/ab/../${SHA}.svg`, `/t7/lrn/ab/${SHA}.svg/x`, `/t7/lrn/ab/${SHA}.SVG`, `/t7/lrn/ab/${SHA}.svg?x=1`]) expect(re.test(bad), bad).toBe(false);
    const handle = /handle @lrnSvg \{\n([\s\S]*?)\n\t\t\}/.exec(files)?.[1] ?? '';
    expect(handle).toContain('header Content-Type "image/svg+xml"');
    expect(handle).toContain('header X-Content-Type-Options "nosniff"');
    expect(handle).toContain('header Cache-Control "public, max-age=31536000, immutable"');
    expect(handle).toContain('file_server');
    // the whole /files/* answers with the sandbox policy, the SVGs included (set before any handle)
    expect(files.indexOf(`header Content-Security-Policy "default-src 'none'; sandbox"`)).toBeLessThan(files.indexOf('@lrnSvg {'));
    // the generic media matcher still names the four types of before (an .svg never through it)
    expect(/path_regexp media (\S+)/.exec(files)![1]).toBe('^/[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*\\.(webp|jpe?g|png|mp4)$');
  });

  it('a missing learning SVG imports files_miss; no other .svg name does', () => {
    const re = new RegExp(/@mediaMiss path_regexp mediaMiss (\S+)$/m.exec(files)![1]!);
    expect(re.test(`/${SVG_REL}`)).toBe(true);
    for (const bad of NOT_SERVED) expect(re.test(`/${bad}`), bad).toBe(false);
    // the images' names of before still go to the CDN
    expect(re.test(`/t7/lrn/ab/${SHA}-640.webp`)).toBe(true);
    expect(re.test(`/p/ab/${SHA}-640.webp`)).toBe(true);
  });

  it.skipIf(!CADDY)('`caddy validate` accepts production\'s Caddyfile with the rule', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecms-caddy-svg-validate-'));
    try {
      // production's file as it is, but its access log in the scratch directory (validate opens it)
      writeConfDir(dir, CADDYFILE.replaceAll('/var/log/caddy/ecms.log', join(dir, 'access.log')));
      expect(() => execFileSync(CADDY!, ['validate', '--config', join(dir, 'Caddyfile'), '--adapter', 'caddyfile'], { stdio: 'pipe', env: caddyEnv(dir) })).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!CADDY)('files.caddy on a real Caddy: the learning SVGs', () => {
  let dir = '';
  let api: Server;
  const procs: ChildProcess[] = [];
  const port = { plain: 0, cdn: 0 };
  const CDN = 'https://ecms-media.fra1.cdn.digitaloceanspaces.com';

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ecms-caddy-svg-'));
    const files = join(dir, 'files');
    const web = join(dir, 'web');
    const downloads = join(dir, 'downloads');
    mkdirSync(web, { recursive: true });
    mkdirSync(downloads);
    writeFileSync(join(web, 'index.html'), '<!doctype html><ecms-root></ecms-root>');
    for (const rel of [SVG_REL, ...NOT_SERVED]) {
      mkdirSync(join(files, rel, '..'), { recursive: true });
      writeFileSync(join(files, rel), SVG_BODY);
    }
    api = createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(req.url === '/api/public/health' ? '{"ok":true}' : '{}');
    });
    await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok));
    const apiPort = (api.address() as { port: number }).port;
    for (const [name, env] of [['plain', {}], ['cdn', { ECMS_MEDIA_ORIGIN: CDN, ECMS_MEDIA_CDN: CDN }]] as const) {
      const [p, admin, site] = [await freePort(), await freePort(), await freePort()];
      const d = join(dir, name);
      const r = await runCaddy(d, localCaddyfile(CADDYFILE, { port: p, admin, api: apiPort, site, web, files, downloads, dir: d, centers: 'center_site', state: 'platform_site' }), p, admin, 'ecms.localhost', env);
      procs.push(r.proc);
      port[name] = p;
    }
  }, 60_000);

  afterAll(async () => {
    for (const p of procs) p.kill('SIGTERM');
    await new Promise<void>((ok) => api?.close(() => ok()) ?? ok());
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('a learning SVG on disk: 200 image/svg+xml, the sandbox CSP, nosniff, immutable — on the platform and a center host', async () => {
    for (const p of [port.plain, port.cdn]) {
      for (const host of ['ecms.localhost', 'nour.ecms.localhost', 'www.alnour.example']) {
        const r = await get(p, host, `/files/${SVG_REL}`);
        expect(r.status, `${p} ${host}`).toBe(200);
        expect(r.headers['content-type']).toMatch(/^image\/svg\+xml/);
        expect(r.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
        expect(r.headers['x-content-type-options']).toBe('nosniff');
        expect(r.headers['cache-control']).toBe('public, max-age=31536000, immutable');
        expect(r.body).toBe(SVG_BODY);
      }
    }
  });

  it('every other .svg name is the uncached 404 even on disk (never a redirect, never the SPA)', async () => {
    for (const p of [port.plain, port.cdn]) {
      for (const rel of NOT_SERVED) {
        const r = await get(p, 'nour.ecms.localhost', `/files/${rel}`);
        expect(r.status, rel).toBe(404);
        expect(r.headers['cache-control'], rel).toBe('no-store');
        expect(r.headers['location'], rel).toBeUndefined();
        expect(r.body, rel).not.toContain('<svg');
      }
    }
  });

  it('a learning SVG missing from the disk: the 404 without ECMS_MEDIA_CDN, a 302 to the CDN with it', async () => {
    const rel = `t7/lrn/${OTHER.slice(0, 2)}/${OTHER}.svg`;
    const before = await get(port.plain, 'nour.ecms.localhost', `/files/${rel}`);
    expect(before.status).toBe(404);
    expect(before.headers['cache-control']).toBe('no-store');
    const after = await get(port.cdn, 'nour.ecms.localhost', `/files/${rel}`);
    expect(after.status).toBe(302);
    expect(after.headers['location']).toBe(`${CDN}/files/${rel}`);
  });
});
