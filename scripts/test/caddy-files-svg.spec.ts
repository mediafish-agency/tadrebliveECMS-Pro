/**
 * Phase 9b «التعلّم» L-D (docs/PHASE9-LMS-PLAN.md §7.7, §11.2; deploy/caddy/files.caddy): the SVGs the API renders itself
 * (a diagram version's shapes, a molecule's structure: learning/diagrams/svg-media.ts) are served from
 * `/files/t<id>/lrn/<aa>/<sha256>.svg` ONLY —
 *  - as `image/svg+xml`, immutable, with `Content-Security-Policy: default-src 'none'; sandbox` and `nosniff` (opened
 *    directly it is a sandboxed document: no script, no style, no request; the renderers show it as `<img>`);
 *  - an `.svg` anywhere else (the platform's `p/…`, a center's own `t<id>/<aa>/…`, a name off the pattern, a traversal,
 *    another extension after it) is the plain uncached 404, on disk or not;
 *  - a learning SVG missing from the disk: with an https media CDN (ECMS_MEDIA_CDN, the media on Spaces) it is PROXIED
 *    from the CDN with this rule's headers forced (security review #11: a 302 sent it to the CDN, served there without
 *    the sandbox CSP and nosniff) — the CDN's own CSP and cookies dropped, no cookie or authorization sent to it, a CDN
 *    refusal the plain uncached 404; without a CDN the 404; an http CDN (the front door's fake) keeps the 302.
 * Static checks of the snippet, `caddy validate` of production's Caddyfile (with ECMS_MEDIA_CDN unset and set), and the
 * real Caddy (CADDY_BIN, else .tmp/caddy-bin/caddy) on the production Caddyfile rewritten for local ports
 * (caddy-harness.ts), the CDN a local https stand-in (a self-signed certificate Caddy trusts through SSL_CERT_FILE).
 */
import { execFileSync, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { createServer as createTlsServer, type Server as TlsServer } from 'node:https';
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

  it('security review #11: a missing learning SVG goes through the https media CDN with this rule\'s headers forced', () => {
    // the two CDN matchers (with and without a port), after the disk's and before the images' miss
    const at = (needle: string) => files.indexOf(needle);
    expect(at('@lrnSvg {')).toBeLessThan(at('@lrnSvgCdnPort {'));
    expect(at('@lrnSvgCdnPort {')).toBeLessThan(at('@lrnSvgCdn {'));
    expect(at('@lrnSvgCdn {')).toBeLessThan(at('@mediaMiss path_regexp'));
    // ECMS_MEDIA_CDN pasted when Caddy reads the file (a reload takes a new value, like files_miss's), into a request variable
    expect(files).toContain('vars lrn_media_cdn "{$ECMS_MEDIA_CDN}"');
    expect(at('vars lrn_media_cdn')).toBeLessThan(at('@lrnSvg {'));
    const vars = [...files.matchAll(/vars_regexp (cdnp?) \{vars\.lrn_media_cdn\} (\S+)/g)].map((m) => [m[1], new RegExp(m[2]!)] as const);
    expect(vars.map(([n]) => n)).toEqual(['cdnp', 'cdn']);
    const [port, plain] = [vars[0]![1], vars[1]![1]];
    expect(plain.exec('https://ecms-media.fra1.cdn.digitaloceanspaces.com')?.slice(1)).toEqual(['ecms-media.fra1.cdn.digitaloceanspaces.com', '']);
    expect(plain.exec('https://ecms-media.fra1.cdn.digitaloceanspaces.com/ecms/media')?.slice(1)).toEqual(['ecms-media.fra1.cdn.digitaloceanspaces.com', '/ecms/media']);
    expect(port.exec('https://localhost:8443/ecms/media')?.slice(1)).toEqual(['localhost', '8443', '/ecms/media']);
    for (const bad of ['http://cdn.example.com', 'https://cdn.example.com/x?y', 'https://user@cdn.example.com', 'https://cdn.example.com/../x', '']) {
      expect(plain.test(bad) || port.test(bad), bad).toBe(false);
    }
    expect(port.test('https://cdn.example.com')).toBe(false);
    expect(files).toContain('import lrn_svg_cdn {re.cdnp.1}:{re.cdnp.2} {re.cdnp.3} {re.cdnp.1}:{re.cdnp.2}');
    expect(files).toContain('import lrn_svg_cdn {re.cdn.1}:443 {re.cdn.2} {re.cdn.1}');
    const proxy = snippet('lrn_svg_cdn');
    for (const line of ['rewrite * {args[1]}/files{path}', 'reverse_proxy {args[0]} {', '\t\t\ttls\n', 'header_up Host {args[2]}', 'header_up -Cookie', 'header_up -Authorization',
      'header_down -Set-Cookie', 'header_down -Content-Security-Policy', 'header_down Content-Type "image/svg+xml"', 'header_down X-Content-Type-Options "nosniff"',
      'header_down Cache-Control "public, max-age=31536000, immutable"', '@cdnRefused status 1xx 300 301 302 303 305 307 308 4xx 5xx', 'respond 404']) {
      expect(proxy, line).toContain(line);
    }
    // never tls_insecure_skip_verify: the CDN's certificate is checked
    expect(proxy).not.toContain('insecure');
  });

  it.skipIf(!CADDY)('`caddy validate` accepts production\'s Caddyfile with the rule (ECMS_MEDIA_CDN unset and set)', () => {
    for (const cdn of [{}, { ECMS_MEDIA_ORIGIN: 'https://ecms-media.fra1.cdn.digitaloceanspaces.com', ECMS_MEDIA_CDN: 'https://ecms-media.fra1.cdn.digitaloceanspaces.com/ecms/media' }]) {
      const dir = mkdtempSync(join(tmpdir(), 'ecms-caddy-svg-validate-'));
      try {
        // production's file as it is, but its access log in the scratch directory (validate opens it)
        writeConfDir(dir, CADDYFILE.replaceAll('/var/log/caddy/ecms.log', join(dir, 'access.log')));
        expect(() => execFileSync(CADDY!, ['validate', '--config', join(dir, 'Caddyfile'), '--adapter', 'caddyfile'], { stdio: 'pipe', env: caddyEnv(dir, cdn) }), JSON.stringify(cdn)).not.toThrow();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});

/** openssl makes the CDN stand-in's self-signed certificate (no openssl: the proxy's real-Caddy test is skipped). */
const OPENSSL = spawnSync('bash', ['-c', 'command -v openssl'], { encoding: 'utf8' }).status === 0;

describe.skipIf(!CADDY)('files.caddy on a real Caddy: the learning SVGs', () => {
  let dir = '';
  let api: Server;
  let cdnServer: TlsServer | null = null;
  const procs: ChildProcess[] = [];
  const port = { plain: 0, cdn: 0, proxy: 0, cdnTls: 0 };
  const CDN = 'https://ecms-media.fra1.cdn.digitaloceanspaces.com';
  /** what the CDN stand-in was asked */
  const asked: { url: string; headers: IncomingHttpHeaders }[] = [];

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
    const instances: [keyof typeof port, Record<string, string>][] = [['plain', {}], ['cdn', { ECMS_MEDIA_ORIGIN: CDN, ECMS_MEDIA_CDN: CDN }]];
    if (OPENSSL) {
      // the media CDN stand-in: https on localhost with a self-signed certificate Caddy trusts (SSL_CERT_FILE) — Caddy
      // verifies the CDN's certificate as in production
      const key = join(dir, 'cdn-key.pem');
      const cert = join(dir, 'cdn-cert.pem');
      execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', key, '-out', cert, '-days', '2',
        '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
      cdnServer = createTlsServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
        asked.push({ url: req.url ?? '', headers: req.headers });
        if (req.url === `/ecms/media/files/t7/lrn/${OTHER.slice(0, 2)}/${OTHER}.svg`) {
          // what a bucket might answer: another type, its own policy and cookie, a short cache
          res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src *", 'Set-Cookie': 'cdn=1', 'Cache-Control': 'max-age=5' });
          res.end(SVG_BODY);
          return;
        }
        res.writeHead(404, { 'Content-Type': 'application/xml', 'Cache-Control': 'max-age=60' });
        res.end('<Error><Code>NoSuchKey</Code></Error>');
      });
      await new Promise<void>((ok) => cdnServer!.listen(0, '127.0.0.1', ok));
      port.cdnTls = (cdnServer.address() as { port: number }).port;
      const origin = `https://localhost:${port.cdnTls}`;
      instances.push(['proxy', { ECMS_MEDIA_ORIGIN: origin, ECMS_MEDIA_CDN: `${origin}/ecms/media`, SSL_CERT_FILE: cert }]);
    }
    for (const [name, env] of instances) {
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
    await new Promise<void>((ok) => (cdnServer ? cdnServer.close(() => ok()) : ok()));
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

  it('a learning SVG missing from the disk: the 404 without ECMS_MEDIA_CDN; the images still 302 to the CDN', async () => {
    const rel = `t7/lrn/${OTHER.slice(0, 2)}/${OTHER}.svg`;
    const before = await get(port.plain, 'nour.ecms.localhost', `/files/${rel}`);
    expect(before.status).toBe(404);
    expect(before.headers['cache-control']).toBe('no-store');
    const webp = `t7/lrn/${OTHER.slice(0, 2)}/${OTHER}-640.webp`;
    const img = await get(port.cdn, 'nour.ecms.localhost', `/files/${webp}`);
    expect(img.status).toBe(302);
    expect(img.headers['location']).toBe(`${CDN}/files/${webp}`);
  });

  it.skipIf(!OPENSSL)('security review #11: with the media on Spaces a learning SVG is proxied from the CDN — this rule\'s headers, never a redirect; a CDN refusal is the 404', async () => {
    const rel = `t7/lrn/${OTHER.slice(0, 2)}/${OTHER}.svg`;
    asked.length = 0;
    for (const host of ['ecms.localhost', 'nour.ecms.localhost', 'www.alnour.example']) {
      const r = await get(port.proxy, host, `/files/${rel}`, 'GET', { Cookie: 'ecms_rt=secret', Authorization: 'Bearer secret' });
      expect(r.status, host).toBe(200);
      expect(r.headers['location'], host).toBeUndefined();
      expect(r.headers['content-type'], host).toBe('image/svg+xml');
      // one policy, this rule's (the CDN's own dropped)
      expect(r.headers['content-security-policy'], host).toBe("default-src 'none'; sandbox");
      expect(r.headers['x-content-type-options'], host).toBe('nosniff');
      expect(r.headers['cache-control'], host).toBe('public, max-age=31536000, immutable');
      expect(r.headers['set-cookie'], host).toBeUndefined();
      expect(r.body, host).toBe(SVG_BODY);
    }
    // the CDN was asked for the media prefix's path, as its own host, without the visitor's cookie or authorization
    expect(asked.map((a) => a.url)).toEqual(Array(3).fill(`/ecms/media/files/${rel}`));
    for (const a of asked) {
      expect(a.headers.host).toBe(`localhost:${port.cdnTls}`);
      expect(a.headers.cookie).toBeUndefined();
      expect(a.headers.authorization).toBeUndefined();
    }
    // a learning SVG the CDN does not have: the plain uncached 404, not the CDN's answer
    const missing = await get(port.proxy, 'nour.ecms.localhost', `/files/t7/lrn/00/${'0'.repeat(64)}.svg`);
    expect(missing.status).toBe(404);
    expect(missing.headers['cache-control']).toBe('no-store');
    expect(missing.body).not.toContain('NoSuchKey');
    // on the disk: from the disk, the CDN never asked
    asked.length = 0;
    const local = await get(port.proxy, 'nour.ecms.localhost', `/files/${SVG_REL}`);
    expect(local.status).toBe(200);
    expect(local.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(asked).toEqual([]);
    // every other .svg name: the 404, the CDN never asked
    for (const bad of NOT_SERVED) expect((await get(port.proxy, 'nour.ecms.localhost', `/files/${bad}`)).status, bad).toBe(404);
    expect(asked).toEqual([]);
  });
});
