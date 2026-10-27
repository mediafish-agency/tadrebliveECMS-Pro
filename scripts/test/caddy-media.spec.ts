/**
 * Phase 5 (S1, docs/OPS.md §12.4): the Caddy side of media on Spaces + CDN.
 *  - The SPA's CSP: common.caddy's `?` default is a pair, one per state of ECMS_MEDIA_ORIGIN (/etc/caddy/caddy.env):
 *    unset → the policy of before Phase 5, byte for byte; set → img-src also allows the media CDN's origin. The centers'
 *    fail-open route (center.caddy, an error route: no common.caddy headers) repeats the pair. An upstream's own CSP is
 *    never touched.
 *  - /files/* misses: a stored media name (`p/<aa>/<sha256>-<w|og>.<ext>`, `t<id>/…-<w|og|logo>.<ext>`, a staff photo's
 *    `t<id>/u/<aa>/<hex64>-<256|64>.webp`: exactly what the API writes) that is not on disk imports `files_miss` — production (deploy/Caddyfile): 302 to ECMS_MEDIA_CDN/files/…
 *    remembered a day, or the plain uncached 404 without ECMS_MEDIA_CDN; the front door (deploy/local-caddy/Caddyfile):
 *    the same to its (fake) CDN, never remembered. A file on disk is served as before; any other name stays a 404.
 *  - The values reach the Caddyfile as text when Caddy reads it: ECMS_MEDIA_ORIGIN is a bare http(s) origin (a CSP
 *    source); ECMS_MEDIA_CDN an origin, optionally followed by the media prefix's path (MEDIA_S3_PREFIX: the media in a
 *    folder of a shared bucket, `https://<cdn>/ecms/media` → the 302 goes to `…/ecms/media/files/p/…`), lowercase
 *    segments only (scripts/ops/media-setup.sh writes them; run.sh refuses anything else).
 * Real Caddy (CADDY_BIN, else .tmp/caddy-bin/caddy): the production Caddyfile rewritten for plain http on local ports
 * (caddy-harness.ts), with and without the two variables, and the front door's own file in front of the fake CDN
 * (apps/api/test/fakes/fake-s3.ts).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer, type Server as NetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startFakeS3, type FakeS3Servers } from '../../apps/api/test/fakes/fake-s3.js';
import { centerMediaRelPath } from '../../apps/api/src/cms/center/storage.js';
import { mediaRelPath } from '../../apps/api/src/core/media/storage.js';
import { avatarRel } from '../../apps/api/src/modules/users/avatar-storage.js';
import {
  CADDY, CADDYFILE, LOCAL_CADDYFILE, ROOT, SNIPPETS, SPA_CSP, caddyEnv, cspOf, freePort, get, localCaddyfile, runCaddy, snippet, spaCspWith, waitFor,
} from './fixtures/caddy-harness.js';

const ORIGIN = 'https://ecms-media.fra1.cdn.digitaloceanspaces.com';
const SHA = 'ab'.repeat(32);
const PLATFORM_FILE = mediaRelPath(SHA, 640, 'image/webp'); // p/ab/<sha>-640.webp
const CENTER_FILE = centerMediaRelPath(7, SHA, 'logo', 'image/png'); // t7/ab/<sha>-logo.png
/** «الصورة الشخصية»: a staff photo's small file on disk (t7/u/ab/<random>-64.webp) */
const AVATAR_FILE = avatarRel(7, SHA, 64);
const MISSING = [
  mediaRelPath('cd'.repeat(32), 1280, 'image/webp'), mediaRelPath('cd'.repeat(32), 'og', 'image/jpeg'), centerMediaRelPath(12, 'ef'.repeat(32), 640, 'image/png'),
  avatarRel(12, 'ef'.repeat(32), 256), avatarRel(12, 'ef'.repeat(32), 64),
];
/** Phase 7 (P7-C): a platform video on disk, and one that is not */
const VIDEO_FILE = mediaRelPath(SHA, 1280, 'video/mp4'); // p/ab/<sha>-1280.mp4
const VIDEO_MISSING = mediaRelPath('cd'.repeat(32), 1280, 'video/mp4');

describe('the snippets', () => {
  it('the SPA\'s CSP: a plain default (before Phase 5\'s policy) and a media one; the centers\' fail-open repeats both', () => {
    const common = SNIPPETS.get('common.caddy')!;
    expect(cspOf(common, 'spaCspPlain')).toBe(SPA_CSP);
    expect(cspOf(common, 'spaCspMedia')).toBe(spaCspWith('{$ECMS_MEDIA_ORIGIN}'));
    expect(common).toContain('@spaCspMedia expression `"{$ECMS_MEDIA_ORIGIN}" != ""`');
    expect(common).toContain('@spaCspPlain expression `"{$ECMS_MEDIA_ORIGIN}" == ""`');
    const errors = snippet('center_site').split('handle_errors 502 503 504 {')[1]!;
    expect(cspOf(errors, 'spaErrCspPlain')).toBe(SPA_CSP);
    expect(cspOf(errors, 'spaErrCspMedia')).toBe(spaCspWith('{$ECMS_MEDIA_ORIGIN}'));
    // the variable appears nowhere else: in the two conditions and the media policy of each place — and, Phase 9, in the
    // centers' learning CSP, which repeats the media CDN's state (caddy-learning.spec.ts)
    const learning = (l: string) => l.includes('{$ECMS_LEARN') || /@(learnCsp|spaErrCspLearn)\w*/.test(l);
    for (const [file, text] of [...SNIPPETS, ['Caddyfile', CADDYFILE], ['local-caddy/Caddyfile', LOCAL_CADDYFILE]] as const) {
      const uses = text.split('\n').filter((l) => !/^\s*#/.test(l) && l.includes('{$ECMS_MEDIA_ORIGIN}') && !learning(l));
      expect(uses.length, file).toBe(file === 'common.caddy' || file === 'center.caddy' ? 3 : 0);
    }
  });

  it('files.caddy: a stored media name not on disk imports files_miss — the names the API writes, nothing else', () => {
    const files = snippet('files');
    const m = /@mediaMiss path_regexp mediaMiss (\S+)$/m.exec(files)!;
    const re = new RegExp(m[1]!);
    for (const rel of [PLATFORM_FILE, CENTER_FILE, AVATAR_FILE, ...MISSING, mediaRelPath(SHA, 'og', 'image/jpeg'), centerMediaRelPath(123456, SHA, 1920, 'image/webp'), avatarRel(1234567890, SHA, 256)]) {
      expect(re.test(`/${rel}`), rel).toBe(true);
    }
    for (const bad of ['/p/ab/missing-640.webp', '/p/ab/evil.svg', `/p/ab/${SHA}-640.webp.html`, `/x/ab/${SHA}-640.webp`, `/t0/ab/${SHA}-640.webp`, `/p/AB/${SHA}-640.webp`,
      `/p/ab/${SHA}-640.gif`, `/p/ab/../${SHA}-640.webp`, `/p/ab/${SHA}-0.webp`, `/t7/ab/${SHA}-logo.png/x`,
      // «الصورة الشخصية»: the two sizes, WebP only, under u/<aa>/ only
      `/t7/u/ab/${SHA}-128.webp`, `/t7/u/ab/${SHA}-256.png`, `/t7/u/ab/${SHA}-og.webp`, `/t7/u/${SHA}-256.webp`, `/t0/u/ab/${SHA}-64.webp`, `/t7/u/ab/${SHA}.webp`,
      `/t7/u/ab/../${SHA}-64.webp`, `/t7/u/ab/${SHA}-64.webp/x`]) expect(re.test(bad), bad).toBe(false);
    expect(files).toMatch(/handle @mediaMiss \{\n\t\t\timport files_miss\n\t\t\}/);
    // production's and the door's: a 302 to the CDN only with ECMS_MEDIA_CDN set, else the 404 of before
    for (const [name, src, cache] of [['Caddyfile', CADDYFILE, 'public, max-age=86400'], ['local-caddy/Caddyfile', LOCAL_CADDYFILE, 'no-store']] as const) {
      const body = /^\(files_miss\) \{\n([\s\S]*?)^\}/m.exec(src)?.[1];
      expect(body, name).toBeDefined();
      expect(body).toContain('@toMediaCdn expression `"{$ECMS_MEDIA_CDN}" != ""`');
      expect(body).toContain(`header Cache-Control "${cache}"\n\t\tredir * {$ECMS_MEDIA_CDN}/files{path} 302`);
      expect(body).toMatch(/handle \{\n\t\theader Cache-Control "no-store"\n\t\trespond 404\n\t\}/);
    }
  });
});

/* ------------------------------------------------------------------ real Caddy */

interface Fixture {
  dir: string;
  web: string;
  files: string;
  downloads: string;
}

describe.skipIf(!CADDY)('deploy/Caddyfile on a real Caddy: the media CDN', () => {
  let fx: Fixture;
  let api: Server;
  let dead: NetServer;
  let apiPort = 0;
  const procs: ChildProcess[] = [];
  /**
   * ports of the Caddys: production's file without / with the media variables (and with the prefix's path in
   * ECMS_MEDIA_CDN: the media in a folder of a shared bucket), ecms-site down (the fail-open)
   */
  const port = { plain: 0, cdn: 0, cdnPrefix: 0, plainDown: 0, cdnDown: 0 };

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecms-caddy-media-'));
    fx = { dir, web: join(dir, 'web'), files: join(dir, 'files'), downloads: join(dir, 'downloads') };
    mkdirSync(fx.web, { recursive: true });
    mkdirSync(fx.downloads);
    writeFileSync(join(fx.web, 'index.html'), '<!doctype html><base href="/"><script src="main-44L3RM36.js" type="module"></script><ecms-root></ecms-root>');
    for (const rel of [PLATFORM_FILE, CENTER_FILE, AVATAR_FILE]) {
      mkdirSync(join(fx.files, rel, '..'), { recursive: true });
      writeFileSync(join(fx.files, rel), 'RIFF....WEBPVP8 on disk');
    }
    writeFileSync(join(fx.files, VIDEO_FILE), '....ftypisom video bytes on disk');
    api = createServer((req, res) => {
      if (req.url === '/api/own-csp') res.setHeader('Content-Security-Policy', "default-src 'none'");
      res.setHeader('Content-Type', 'application/json');
      res.end(req.url === '/api/public/health' ? '{"ok":true}' : '{}');
    });
    await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok));
    apiPort = (api.address() as { port: number }).port;
    const start = async (name: keyof typeof port, env: Record<string, string>, site: number) => {
      const [p, admin] = [await freePort(), await freePort()];
      const d = join(fx.dir, name);
      const r = await runCaddy(d, localCaddyfile(CADDYFILE, { port: p, admin, api: apiPort, site, web: fx.web, files: fx.files, downloads: fx.downloads, dir: d, centers: 'center_site', state: 'platform_site' }), p, admin, 'ecms.localhost', env);
      procs.push(r.proc);
      port[name] = p;
    };
    // ecms-site "down": a port this spec holds and that resets every connection (a merely free port could be taken by
    // another process meanwhile, which would then answer)
    dead = createNetServer((sock) => sock.destroy());
    await new Promise<void>((ok) => dead.listen(0, '127.0.0.1', ok));
    const deadPort = (dead.address() as { port: number }).port;
    const media = { ECMS_MEDIA_ORIGIN: ORIGIN, ECMS_MEDIA_CDN: ORIGIN };
    await start('plain', {}, deadPort);
    await start('cdn', media, deadPort);
    await start('cdnPrefix', { ECMS_MEDIA_ORIGIN: ORIGIN, ECMS_MEDIA_CDN: `${ORIGIN}/ecms/media` }, deadPort);
    await start('plainDown', {}, deadPort);
    await start('cdnDown', media, deadPort);
  }, 60_000);

  afterAll(async () => {
    for (const p of procs) p.kill('SIGTERM');
    await new Promise<void>((ok) => api?.close(() => ok()) ?? ok());
    await new Promise<void>((ok) => dead?.close(() => ok()) ?? ok());
    if (fx?.dir) rmSync(fx.dir, { recursive: true, force: true });
  });

  it('the SPA\'s CSP: as before without ECMS_MEDIA_ORIGIN, with the CDN origin in img-src with it; an upstream\'s own CSP untouched', async () => {
    for (const [host, path] of [['ecms.localhost', '/admin/login'], ['nour.ecms.localhost', '/admin/login'], ['nour.ecms.localhost', '/login']] as const) {
      expect((await get(port.plain, host, path)).headers['content-security-policy'], `${host}${path}`).toBe(SPA_CSP);
      expect((await get(port.cdn, host, path)).headers['content-security-policy'], `${host}${path}`).toBe(spaCspWith(ORIGIN));
    }
    for (const p of [port.plain, port.cdn]) {
      expect((await get(p, 'ecms.localhost', '/api/own-csp')).headers['content-security-policy']).toBe("default-src 'none'");
      // a stored file keeps its own sandbox policy
      expect((await get(p, 'ecms.localhost', `/files/${PLATFORM_FILE}`)).headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    }
  });

  it('the centers\' fail-open (ecms-site down): the SPA\'s index.html with the same CSP pair', async () => {
    const plain = await get(port.plainDown, 'nour.ecms.localhost', '/');
    expect(plain.status).toBe(200);
    expect(plain.body).toContain('<ecms-root>');
    expect(plain.headers['content-security-policy']).toBe(SPA_CSP);
    const cdn = await get(port.cdnDown, 'nour.ecms.localhost', '/courses');
    expect(cdn.status).toBe(200);
    expect(cdn.headers['content-security-policy']).toBe(spaCspWith(ORIGIN));
    expect(cdn.headers['x-frame-options']).toBe('DENY');
  }, 20_000);

  it('/files/*: on disk → served (immutable) either way; a stored name missing → 404 without ECMS_MEDIA_CDN, a 302 to the CDN (a day) with it', async () => {
    for (const p of [port.plain, port.cdn]) {
      for (const rel of [PLATFORM_FILE, CENTER_FILE, AVATAR_FILE]) {
        for (const host of ['ecms.localhost', 'nour.ecms.localhost']) {
          const r = await get(p, host, `/files/${rel}`);
          expect(r.status, `${p} ${host} ${rel}`).toBe(200);
          expect(r.headers['cache-control']).toBe('public, max-age=31536000, immutable');
          expect(r.body).toBe('RIFF....WEBPVP8 on disk');
        }
      }
    }
    for (const rel of MISSING) {
      for (const host of ['ecms.localhost', 'nour.ecms.localhost', 'www.alnour.example']) {
        const before = await get(port.plain, host, `/files/${rel}`);
        expect(before.status, rel).toBe(404);
        expect(before.headers['cache-control']).toBe('no-store');
        expect(before.headers['location']).toBeUndefined();
        const after = await get(port.cdn, host, `/files/${rel}`);
        expect(after.status, rel).toBe(302);
        expect(after.headers['location']).toBe(`${ORIGIN}/files/${rel}`);
        expect(after.headers['cache-control']).toBe('public, max-age=86400');
      }
    }
  });

  it('Phase 7: an MP4 on disk is served as video/mp4 (immutable, byte ranges for the player); a missing one goes to the CDN like an image', async () => {
    for (const p of [port.plain, port.cdn]) {
      const r = await get(p, 'ecms.localhost', `/files/${VIDEO_FILE}`);
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toBe('video/mp4');
      expect(r.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      const part = await get(p, 'ecms.localhost', `/files/${VIDEO_FILE}`, 'GET', { Range: 'bytes=4-11' });
      expect(part.status).toBe(206);
      expect(part.body).toBe('ftypisom');
    }
    expect((await get(port.plain, 'ecms.localhost', `/files/${VIDEO_MISSING}`)).status).toBe(404);
    const miss = await get(port.cdn, 'ecms.localhost', `/files/${VIDEO_MISSING}`);
    expect(miss.status).toBe(302);
    expect(miss.headers['location']).toBe(`${ORIGIN}/files/${VIDEO_MISSING}`);
    // never another type
    expect((await get(port.plain, 'ecms.localhost', `/files/p/ab/${SHA}-1280.mov`)).status).toBe(404);
  });

  it('ECMS_MEDIA_CDN with the prefix\'s path: a miss → 302 to <cdn>/ecms/media/files/…; the CSP keeps the bare origin; disk files as before', async () => {
    for (const rel of MISSING) {
      for (const host of ['ecms.localhost', 'nour.ecms.localhost', 'www.alnour.example']) {
        const r = await get(port.cdnPrefix, host, `/files/${rel}`);
        expect(r.status, rel).toBe(302);
        expect(r.headers['location']).toBe(`${ORIGIN}/ecms/media/files/${rel}`);
        expect(r.headers['cache-control']).toBe('public, max-age=86400');
      }
    }
    expect((await get(port.cdnPrefix, 'ecms.localhost', `/files/${PLATFORM_FILE}`)).status).toBe(200);
    expect((await get(port.cdnPrefix, 'ecms.localhost', '/files/p/ab/evil.svg')).status).toBe(404);
    expect((await get(port.cdnPrefix, 'ecms.localhost', '/admin/login')).headers['content-security-policy']).toBe(spaCspWith(ORIGIN));
  });

  it('/files/*: anything but a stored name stays the uncached 404 with the CDN on; a way out of the directory is no /files/ request at all', async () => {
    for (const path of ['/files/p/ab/missing-640.webp', '/files/p/ab/evil.svg', `/files/p/ab/${SHA}-640.webp.html`, '/files/p/ab/', '/files/p', `/files/x/ab/${SHA}-640.webp`, '/files/probe.svg',
      `/files/p/ab/${SHA}-640.gif`, '/files/p/00/missing-probe.webp']) {
      const r = await get(port.cdn, 'ecms.localhost', path);
      expect(r.status, path).toBe(404);
      expect(r.headers['location'], path).toBeUndefined();
      expect(r.body, path).not.toContain('<ecms-root');
    }
    for (const path of [`/files/%2e%2e/web/${PLATFORM_FILE}`, `/files/p/../../${PLATFORM_FILE}`]) {
      const r = await get(port.cdn, 'ecms.localhost', path);
      expect(r.headers['location'] ?? '', path).not.toContain(ORIGIN);
    }
  });
});

describe.skipIf(!CADDY)('the front door (deploy/local-caddy/Caddyfile) in front of the fake CDN', () => {
  let s3: FakeS3Servers;
  let door: ChildProcess | null = null;
  let doorPort = 0;
  /** a second door whose ECMS_MEDIA_CDN carries the prefix's path (the media in a folder of the bucket) */
  let prefixDoor: ChildProcess | null = null;
  let prefixDoorPort = 0;
  let dir = '';
  let web = '';

  beforeAll(async () => {
    s3 = await startFakeS3();
    dir = mkdtempSync(join(tmpdir(), 'ecms-door-media-'));
    web = join(dir, 'web');
    mkdirSync(web);
    writeFileSync(join(web, 'index.html'), '<!doctype html><script src="main-ABCDEFGH.js" type="module"></script><ecms-root></ecms-root>');
    writeFileSync(join(web, 'main-ABCDEFGH.js'), '/* */');
    mkdirSync(join(dir, 'files'));
    // the object as the API stores it on Spaces: files/<rel>, public-read
    for (const [key, text] of [[`files/${MISSING[0]}`, 'RIFF....WEBPVP8 in the bucket'], [`ecms/media/files/${MISSING[0]}`, 'RIFF....WEBPVP8 in the folder']] as const) {
      s3.fake.objects.set(key, { key, acl: 'public-read', bytes: Buffer.from(text), md5: '', contentType: 'image/webp', cacheControl: 'public, max-age=31536000, immutable', lastModified: new Date() });
    }
    const startDoor = async (cdn: string): Promise<[ChildProcess, number]> => {
      const p = await freePort();
      const d = join(dir, `door-${p}`);
      mkdirSync(d);
      const env = caddyEnv(d, {
        ECMS_DOOR_PORT: String(p), ECMS_API: `127.0.0.1:${await freePort()}`, ECMS_SITE: `127.0.0.1:${await freePort()}`, ECMS_WEB: web, ECMS_FILES: join(dir, 'files'),
        ECMS_DOWNLOADS: dir, ECMS_STATIC: join(ROOT, 'deploy/caddy/static'), ECMS_ACCESS_LOG: join(d, 'access.log'), ECMS_MEDIA_ORIGIN: s3.cdnBase, ECMS_MEDIA_CDN: cdn,
      });
      const proc = spawn(CADDY!, ['run', '--config', join(ROOT, 'deploy/local-caddy/Caddyfile'), '--adapter', 'caddyfile'], { stdio: 'ignore', env });
      await waitFor(async () => (await get(p, 'ecms.localhost', '/files/x').catch(() => ({ status: 0 }))).status > 0);
      return [proc, p];
    };
    [door, doorPort] = await startDoor(s3.cdnBase);
    [prefixDoor, prefixDoorPort] = await startDoor(`${s3.cdnBase}/ecms/media`);
  }, 30_000);

  afterAll(async () => {
    door?.kill('SIGTERM');
    prefixDoor?.kill('SIGTERM');
    await s3?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('a miss goes to the fake CDN (never remembered), which serves the public object; the SPA allows the CDN in img-src', async () => {
    const r = await get(doorPort, 'nour.ecms.localhost', `/files/${MISSING[0]}`);
    expect(r.status).toBe(302);
    expect(r.headers['location']).toBe(`${s3.cdnBase}/files/${MISSING[0]}`);
    expect(r.headers['cache-control']).toBe('no-store');
    const cdn = await fetch(r.headers['location']!);
    expect(cdn.status).toBe(200);
    expect(await cdn.text()).toBe('RIFF....WEBPVP8 in the bucket');
    const spa = await get(doorPort, 'nour.ecms.localhost', '/admin/login');
    expect(spa.headers['content-security-policy']).toBe(spaCspWith(s3.cdnBase));
  });

  it('with the prefix\'s path in ECMS_MEDIA_CDN: a miss goes to <cdn>/ecms/media/files/…, which the fake CDN serves from the folder', async () => {
    const r = await get(prefixDoorPort, 'nour.ecms.localhost', `/files/${MISSING[0]}`);
    expect(r.status).toBe(302);
    expect(r.headers['location']).toBe(`${s3.cdnBase}/ecms/media/files/${MISSING[0]}`);
    const cdn = await fetch(r.headers['location']!);
    expect(cdn.status).toBe(200);
    expect(await cdn.text()).toBe('RIFF....WEBPVP8 in the folder');
    expect((await get(prefixDoorPort, 'nour.ecms.localhost', '/admin/login')).headers['content-security-policy']).toBe(spaCspWith(s3.cdnBase));
  });

  it('run.sh: ECMS_MEDIA_ORIGIN a bare http(s) origin, ECMS_MEDIA_CDN one optionally with the prefix\'s path (the values are pasted into the Caddyfile)', () => {
    const run = (extra: Record<string, string>) => spawnSync('bash', [join(ROOT, 'deploy/local-caddy/run.sh'), '--validate'], {
      encoding: 'utf8', env: { ...caddyEnv(dir), CADDY_BIN: CADDY!, ECMS_DOOR_STATE: join(dir, 'state'), ECMS_WEB: web, ECMS_DOOR_PORT: '4999', ...extra },
    });
    for (const bad of ['https://cdn.example" respond 200', 'javascript:alert(1)', 'https://a.example; img-src *', 'https://cdn.example/', 'https://cdn.example/ecms/media/', 'https://cdn.example/ecms/../media',
      'https://cdn.example/ecms//media', 'https://cdn.example/ecms/./media', 'https://cdn.example/Ecms/Media', 'https://cdn.example/ecms media', 'https://cdn.example/ecms"/media', 'https://cdn.example/{env.HOME}',
      'https://cdn.example/ecms}', 'https://cdn.example/ecms/media?x=1', 'https://cdn.example/ecms/media#x', `https://cdn.example/${'a'.repeat(400)}`, 'https://cdn.example/ecms\nrespond 200']) {
      for (const v of ['ECMS_MEDIA_ORIGIN', 'ECMS_MEDIA_CDN']) {
        const r = run({ [v]: bad });
        expect(r.status, `${v}=${bad}`).not.toBe(0);
        expect(r.stderr, `${v}=${bad}`).toContain(`${v} must be an http(s) origin`);
      }
    }
    // a path is the CDN's (the redirect) only: the CSP source stays an origin
    const origin = run({ ECMS_MEDIA_ORIGIN: 'https://cdn.example/ecms/media' });
    expect(origin.status).not.toBe(0);
    expect(origin.stderr).toContain('ECMS_MEDIA_ORIGIN must be an http(s) origin');
    const ok = run({ ECMS_MEDIA_ORIGIN: 'http://127.0.0.1:3562', ECMS_MEDIA_CDN: 'http://127.0.0.1:3562' });
    expect(ok.status, ok.stderr + ok.stdout).toBe(0);
    const prefixed = run({ ECMS_MEDIA_ORIGIN: 'https://ecms-backups.fra1.cdn.digitaloceanspaces.com', ECMS_MEDIA_CDN: 'https://ecms-backups.fra1.cdn.digitaloceanspaces.com/ecms/media' });
    expect(prefixed.status, prefixed.stderr + prefixed.stdout).toBe(0);
    expect(spawnSync('bash', [join(ROOT, 'deploy/local-caddy/run.sh'), '--print-env'], { encoding: 'utf8', env: { ...caddyEnv(dir), ECMS_DOOR_STATE: join(dir, 'state'), ECMS_MEDIA_CDN: 'http://127.0.0.1:3562' } }).stdout)
      .toContain('ECMS_MEDIA_CDN=http://127.0.0.1:3562\n');
  });
});
