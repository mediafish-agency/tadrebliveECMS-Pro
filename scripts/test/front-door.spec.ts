/**
 * The local front door, deploy/local-caddy/{Caddyfile,run.sh} (docs/SAAS-DESIGN.md §1.2, §8.3; docs/OPS.md §4.6):
 * production's Caddy rules on plain http in front of a local API, ecms-site and a production web build.
 *   - with a Caddy binary (CADDY_BIN, .tmp/caddy-bin/caddy or `caddy` on PATH): run.sh starts it against stand-ins, then
 *     the contract checks of §1.2 — platform `/` answers with X-ECMS-Renderer: site, GET and POST /__site/purge → 404
 *     on every host, the legacy /m/tenant → 308 /admin/m/tenant, /downloads reaches the SPA; a center's `/` is the SPA
 *     (with ECMS_CENTER=center_site, Phase 3: ecms-site's fallback, the same bytes), its staff paths the SPA's, its
 *     /__preview/* the API's in both center states — plus the production CSP on the SPA's pages, the door's center state
 *     following production's switch, Phase 7's console host (the default marketing state: the console's paths 308 to
 *     admin.ecms.localhost, the API allowlist; ECMS_PLATFORM=platform_site keeps the console under /admin), the Release 0
 *     states (ECMS_PLATFORM=platform_spa, ECMS_CENTER=center), the centers'
 *     fail-open with ecms-site down, and what run.sh refuses;
 *   - FRONT_DOOR=http://127.0.0.1:4400 (opt-in): the same contract checks against a front door already running in front
 *     of the real API, ecms-site and production build (FRONT_DOOR_CENTER: a center host without a published site,
 *     uidemo.ecms.localhost; FRONT_DOOR_CENTERS: the door's center state, by default production's).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const RUN = join(ROOT, 'deploy/local-caddy/run.sh');
// the SPA's CSP as the door serves it: common.caddy's `@spaCspPlain` default (run.sh leaves ECMS_MEDIA_ORIGIN empty unless
// a run sets it: Phase 5's media CDN)
const PROD_CSP = /^\theader @spaCspPlain \?Content-Security-Policy "([^"]+)"$/m.exec(readFileSync(join(ROOT, 'deploy/caddy/common.caddy'), 'utf8'))![1]!;
/** The centers' state production ships (deploy/Caddyfile's `(centers)`): the door's default. */
const PROD_CENTERS = /^\(centers\) \{\n\timport prod (center_site|center)\n\}$/m.exec(readFileSync(join(ROOT, 'deploy/Caddyfile'), 'utf8'))![1] as 'center' | 'center_site';
/** The platform state production ships (deploy/Caddyfile's platform block, Phase 7: `import prod_marketing`): the door's default. */
type DoorPlatform = 'platform_marketing' | 'platform_site';
const PROD_PLATFORM: DoorPlatform = /^\timport prod_marketing$/m.test(readFileSync(join(ROOT, 'deploy/Caddyfile'), 'utf8')) ? 'platform_marketing' : 'platform_site';

function findCaddy(): string | null {
  const candidates = [process.env['CADDY_BIN'], join(ROOT, '.tmp/caddy-bin/caddy')].filter((c): c is string => !!c);
  for (const c of candidates) if (existsSync(c)) return c;
  const which = spawnSync('bash', ['-c', 'command -v caddy'], { encoding: 'utf8' });
  return which.status === 0 ? which.stdout.trim() : null;
}
const CADDY = findCaddy();

function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createNetServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
  });
}

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}
function get(base: string, host: string, path: string, method = 'GET'): Promise<Reply & { raw: Buffer }> {
  const u = new URL(base);
  return new Promise((ok, fail) => {
    // a new connection each time (no keep-alive pool): a door stopped and started again between two requests must never
    // be met through a socket of the one before
    const req = request({ host: u.hostname, port: Number(u.port), path, method, headers: { Host: host }, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        ok({ status: res.statusCode!, headers: res.headers, body: raw.toString('utf8'), raw });
      });
    });
    req.on('error', fail);
    req.end();
  });
}

/**
 * §1.2's contract checks, for a front door at `base` (hosts: ecms.localhost, `center` — a center without a published
 * site —, www.ecms.localhost) whose centers are in the `centers` state.
 */
async function contract(base: string, center: string, centers: 'center' | 'center_site' = PROD_CENTERS, platform: DoorPlatform = PROD_PLATFORM): Promise<void> {
  const home = await get(base, 'ecms.localhost', '/');
  expect(home.headers['x-ecms-renderer'], 'platform / is ecms-site').toBe('site');
  // every host: the platform, a center, www, a custom domain, an IP literal; also a path Caddy's matchers clean to `/`
  for (const host of ['ecms.localhost', center, 'www.ecms.localhost', 'school.example.com', '127.0.0.1']) {
    for (const method of ['GET', 'POST']) {
      for (const path of ['/__site/purge', '/__site/health/..']) expect((await get(base, host, path, method)).status, `${method} ${host}${path}`).toBe(404);
    }
  }
  const door = new URL(base).port;
  const legacy = await get(base, 'ecms.localhost', '/m/tenant');
  expect(legacy.status).toBe(308);
  // Phase 7: the marketing state sends the console's paths to its own host (the door's console origin)
  expect(legacy.headers['location']).toBe(platform === 'platform_marketing' ? `http://admin.ecms.localhost:${door}/m/tenant` : '/admin/m/tenant');
  const downloads = await get(base, 'ecms.localhost', '/downloads');
  expect(downloads.status).toBe(200);
  expect(downloads.body).toContain('<ecms-root');
  // the SPA's pages carry the production CSP (ecms-site sends its own): the console's sign-in, on its host
  const admin = platform === 'platform_marketing' ? await get(base, 'admin.ecms.localhost', '/login') : await get(base, 'ecms.localhost', '/admin/login');
  expect(admin.body).toContain('<ecms-root');
  expect(admin.headers['content-security-policy']).toBe(PROD_CSP);
  expect(admin.headers['x-frame-options']).toBe('DENY');
  if (platform === 'platform_marketing') {
    expect(admin.headers['x-robots-tag']).toBe('noindex, nofollow');
    const moved = await get(base, 'ecms.localhost', '/admin/login');
    expect(moved.status).toBe(308);
    expect(moved.headers['location']).toBe(`http://admin.ecms.localhost:${door}/login`);
    expect(moved.headers['set-cookie']).toEqual(expect.arrayContaining(['ecms_rt=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict']));
    // the marketing host's API allowlist: a console route is Caddy's 404 there
    expect((await get(base, 'ecms.localhost', '/api/auth/refresh', 'POST')).status).toBe(404);
    expect((await get(base, 'ecms.localhost', '/api/public/health')).body).toContain('"ok":true');
    const signup = await get(base, 'ecms.localhost', '/signup');
    expect(signup.body).toContain('<ecms-root');
    expect(signup.headers['cross-origin-opener-policy']).toBe('same-origin');
  }
  // a center without a published site: `/` is the SPA either way — Caddy's file, or ecms-site's fallback (its bytes)
  const centerHome = await get(base, center, '/');
  expect(centerHome.status).toBe(200);
  expect(centerHome.body).toContain('<ecms-root');
  expect(centerHome.headers['x-ecms-renderer']).toBe(centers === 'center_site' ? 'site' : undefined);
  expect(centerHome.headers['content-security-policy']).toBe(PROD_CSP);
  expect(centerHome.headers['cache-control']).toBe('no-cache');
  // its staff paths stay Caddy's SPA, whatever the state
  const centerLogin = await get(base, center, '/admin/login');
  expect(centerLogin.body).toContain('<ecms-root');
  expect(centerLogin.headers['x-ecms-renderer']).toBeUndefined();
  expect(centerLogin.raw.equals(centerHome.raw), 'the fallback is the very same index.html').toBe(true);
  expect((await get(base, center, '/api/public/health')).body).toContain('"ok":true');
  // the builder's draft preview runs on the center's own host from Phase 3 (the API's, never indexed), in both states
  const preview = await get(base, center, '/__preview/x');
  expect(preview.body).not.toContain('<ecms-root');
  expect(preview.headers['x-robots-tag']).toMatch(/^noindex/);
}

describe('docs/OPS.md §4.6: the front door as documented', () => {
  it('run.sh is executable in a fresh checkout (git mode 100755): §4.6 calls it directly', () => {
    const mode = spawnSync('git', ['-c', 'safe.directory=*', 'ls-files', '-s', 'deploy/local-caddy/run.sh'], { cwd: ROOT, encoding: 'utf8' }).stdout;
    expect(mode.split(' ')[0]).toBe('100755');
  });

  it('the documented production build is release.sh\'s: the Taiga icon and learning asset syncs first (a bare `ng build` ships no icon)', () => {
    const release = /^\((cd apps\/web && node \.\.\/\.\.\/scripts\/sync-taiga-icons\.mjs && node \.\.\/\.\.\/scripts\/sync-learning-assets\.mjs && npx ng build --configuration production)\)$/m
      .exec(readFileSync(join(ROOT, 'scripts/release.sh'), 'utf8'))?.[1];
    expect(release).toBeDefined();
    const ops = readFileSync(join(ROOT, 'docs/OPS.md'), 'utf8');
    const front = ops.slice(ops.indexOf('### 4.6 '), ops.indexOf('## 5. '));
    // the commands of the section's code blocks that build the web app
    const commands = front.split('```').filter((_, i) => i % 2 === 1).join('\n').split('\n');
    const builds = commands.filter((l) => /\bng build\b/.test(l));
    expect(builds).toHaveLength(1);
    expect(builds[0]).toContain(`(${release!})`);
  });
});

describe.skipIf(!CADDY)('deploy/local-caddy: the front door against stand-ins', () => {
  let dir = '';
  let api: Server;
  let site: Server;
  let env: Record<string, string> = {};
  let base = '';
  let web = '';
  const sh = (args: string[], extra: Record<string, string> = {}) =>
    spawnSync('bash', [RUN, ...args], { env: { ...process.env, ...env, ...extra }, encoding: 'utf8', timeout: 30_000 });

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ecms-door-'));
    web = join(dir, 'web');
    mkdirSync(web);
    writeFileSync(join(web, 'index.html'), '<!doctype html><base href="/"><script src="main-44L3RM36.js" type="module"></script><ecms-root></ecms-root>');
    writeFileSync(join(web, 'main-44L3RM36.js'), '/* */');
    api = createServer((req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(req.url === '/api/public/health' ? '{"ok":true}' : '{}'));
    // ecms-site: the platform's pages; on any other host (a center without a site) its fallback, the SPA's index.html
    // bytes with no CSP (apps/api/src/site/center-seam.ts)
    site = createServer((req, res) => {
      res.setHeader('X-ECMS-Renderer', 'site');
      if (req.headers.host !== 'ecms.localhost' && req.headers.host !== `ecms.localhost:${env['ECMS_DOOR_PORT']}`) {
        if (req.url === '/robots.txt') return void res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('User-agent: *\nDisallow: /\n');
        return void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }).end(readFileSync(join(web, 'index.html')));
      }
      res.writeHead(req.url?.startsWith('/__site/') ? 404 : 200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>site</title>');
    });
    await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok));
    await new Promise<void>((ok) => site.listen(0, '127.0.0.1', ok));
    const port = await freePort();
    env = {
      CADDY_BIN: CADDY!, ECMS_DOOR_PORT: String(port), ECMS_DOOR_STATE: join(dir, 'state'), ECMS_WEB: web, ECMS_FILES: join(dir, 'files'),
      ECMS_DOWNLOADS: join(dir, 'downloads'), ECMS_API: `127.0.0.1:${(api.address() as { port: number }).port}`,
      ECMS_SITE: `127.0.0.1:${(site.address() as { port: number }).port}`,
    };
    base = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    sh(['--stop']);
    await new Promise<void>((ok) => api?.close(() => ok()) ?? ok());
    await new Promise<void>((ok) => site?.close(() => ok()) ?? ok());
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('refuses what would mislead: a dev build, an upstream that is not host:port, an unknown platform state', () => {
    const dev = join(dir, 'dev-build');
    mkdirSync(dev);
    writeFileSync(join(dev, 'index.html'), '<script src="main.js"></script>');
    writeFileSync(join(dev, 'main.js'), '');
    let r = sh(['--validate'], { ECMS_WEB: dev });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('is not a production build');
    r = sh(['--validate'], { ECMS_API: 'localhost' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("ECMS_API must be host:port (got 'localhost')");
    r = sh(['--validate'], { ECMS_PLATFORM: 'platform_x' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('ECMS_PLATFORM: platform_marketing, platform_site or platform_spa');
    r = sh(['--validate'], { ECMS_CENTER: 'center_x' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('ECMS_CENTER: center_site or center');
    r = sh(['--validate']);
    expect(r.status, r.stdout + r.stderr).toBe(0);
  });

  it('the default (production\'s states): the contract checks of §1.2, www, the access log; --stop stops it', async () => {
    const r = sh(['--background']);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain(`(${PROD_PLATFORM})`); // production's platform state (Phase 7: the marketing host)
    expect(r.stdout).toContain(`(${PROD_CENTERS})`); // production's center state
    await contract(base, 'uidemo.ecms.localhost');
    // a custom domain is a center like any slug host
    await contract(base, 'school.example.com');
    const www = await get(base, 'www.ecms.localhost', '/pricing?x=1');
    expect(www.status).toBe(308);
    expect(www.headers['location']).toBe(`http://ecms.localhost:${env['ECMS_DOOR_PORT']}/pricing?x=1`);
    expect(readFileSync(join(dir, 'state/access.log'), 'utf8')).toContain('/admin/login');
    // a second one on the same port is refused
    expect(sh(['--background']).stderr).toContain(`port ${env['ECMS_DOOR_PORT']} is taken`);
    expect(sh(['--stop']).stdout).toMatch(/^stopped \d+/);
    await expect(get(base, 'ecms.localhost', '/')).rejects.toThrow();
  });

  it('ECMS_CENTER=center_site: the centers\' websites (Phase 3) — a center\'s `/` is ecms-site\'s fallback, its preview the API\'s', async () => {
    const r = sh(['--background'], { ECMS_CENTER: 'center_site' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain('(center_site)');
    await contract(base, 'uidemo.ecms.localhost', 'center_site');
    await contract(base, 'school.example.com', 'center_site');
    const robots = await get(base, 'uidemo.ecms.localhost', '/robots.txt');
    expect(robots.body).toBe('User-agent: *\nDisallow: /\n'); // ecms-site's own
    expect(robots.headers['x-ecms-renderer']).toBe('site');
    sh(['--stop']);
  });

  it('ECMS_CENTER=center: the centers as before Phase 3 (Caddy\'s SPA at the root, robots `Disallow: /` from Caddy)', async () => {
    const r = sh(['--background'], { ECMS_CENTER: 'center' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain('(center)');
    await contract(base, 'uidemo.ecms.localhost', 'center');
    const robots = await get(base, 'uidemo.ecms.localhost', '/robots.txt');
    expect(robots.body).toBe('User-agent: *\nDisallow: /');
    expect(robots.headers['x-ecms-renderer']).toBeUndefined();
    sh(['--stop']);
  });

  it('center_site with ecms-site down: a center\'s `/` fails open to the SPA\'s index.html (byte for byte), robots to `Disallow: /`', async () => {
    const r = sh(['--background'], { ECMS_SITE: `127.0.0.1:${await freePort()}`, ECMS_CENTER: 'center_site' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const home = await get(base, 'uidemo.ecms.localhost', '/');
    expect(home.status).toBe(200);
    expect(home.raw.equals(readFileSync(join(web, 'index.html')))).toBe(true);
    expect(home.headers['x-ecms-renderer']).toBeUndefined();
    expect(home.headers['content-security-policy']).toBe(PROD_CSP);
    const robots = await get(base, 'uidemo.ecms.localhost', '/robots.txt');
    expect(robots.body).toBe('User-agent: *\nDisallow: /');
    // the platform's own fallback stays its static page (503), never the SPA
    const platform = await get(base, 'ecms.localhost', '/');
    expect(platform.status).toBe(503);
    expect(platform.body).not.toContain('<ecms-root');
    sh(['--stop']);
  }, 20_000);

  it('ECMS_PLATFORM=platform_site: the console under /admin (CONSOLE_HOST unset, the R1 state), the console host\'s block beside it', async () => {
    const r = sh(['--background'], { ECMS_PLATFORM: 'platform_site' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain('(platform_site)');
    try {
      await contract(base, 'uidemo.ecms.localhost', PROD_CENTERS, 'platform_site');
      // the console's block is there either way (the API decides what that host is)
      expect((await get(base, 'admin.ecms.localhost', '/login')).headers['x-robots-tag']).toBe('noindex, nofollow');
    } finally {
      sh(['--stop']);
    }
  });

  it('refuses an ECMS_CONSOLE_ORIGIN that is not an http(s) origin (it is pasted into a 308)', () => {
    for (const bad of ['admin.ecms.localhost', 'http://admin.ecms.localhost/x', 'http://a b', 'javascript:alert(1)']) {
      const r = sh(['--validate'], { ECMS_CONSOLE_ORIGIN: bad });
      expect(r.status, bad).toBe(1);
      expect(r.stderr, bad).toContain('ECMS_CONSOLE_ORIGIN must be an http(s) origin');
    }
  });

  it('ECMS_PLATFORM=platform_spa: the Release 0 state (the SPA at the platform root, no 308)', async () => {
    const r = sh(['--background'], { ECMS_PLATFORM: 'platform_spa' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const home = await get(base, 'ecms.localhost', '/');
    expect(home.body).toContain('<ecms-root');
    expect(home.headers['x-ecms-renderer']).toBeUndefined();
    expect((await get(base, 'ecms.localhost', '/m/tenant')).body).toContain('<ecms-root');
    expect((await get(base, 'ecms.localhost', '/__site/purge', 'POST')).status).toBe(404);
    sh(['--stop']);
  });
});

describe.skipIf(!process.env['FRONT_DOOR'])('the running front door (FRONT_DOOR): the real API, ecms-site and build', () => {
  it('passes the contract checks of §1.2', async () => {
    const centers = (process.env['FRONT_DOOR_CENTERS'] as 'center' | 'center_site' | undefined) ?? PROD_CENTERS;
    await contract(process.env['FRONT_DOOR']!, process.env['FRONT_DOOR_CENTER'] ?? 'uidemo.ecms.localhost', centers);
  });
});
