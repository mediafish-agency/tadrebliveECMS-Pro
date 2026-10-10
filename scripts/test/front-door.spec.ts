/**
 * The local front door, deploy/local-caddy/{Caddyfile,run.sh} (docs/SAAS-DESIGN.md §1.2, §8.3; docs/OPS.md §4.6):
 * production's Caddy rules on plain http in front of a local API, ecms-site and a production web build.
 *   - with a Caddy binary (CADDY_BIN, .tmp/caddy-bin/caddy or `caddy` on PATH): run.sh starts it against stand-ins, then
 *     the contract checks of §1.2 — platform `/` answers with X-ECMS-Renderer: site, GET and POST /__site/purge → 404
 *     on every host, the legacy /m/tenant → 308 /admin/m/tenant, /downloads reaches the SPA — plus the production CSP on
 *     the SPA's pages, the Release 0 state (ECMS_PLATFORM=platform_spa), and what run.sh refuses;
 *   - FRONT_DOOR=http://127.0.0.1:4400 (opt-in): the same contract checks against a front door already running in front
 *     of the real API, ecms-site and production build (FRONT_DOOR_CENTER: a center host, uidemo.ecms.localhost).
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
const PROD_CSP = /^\theader \?Content-Security-Policy "([^"]+)"$/m.exec(readFileSync(join(ROOT, 'deploy/caddy/common.caddy'), 'utf8'))![1]!;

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
function get(base: string, host: string, path: string, method = 'GET'): Promise<Reply> {
  const u = new URL(base);
  return new Promise((ok, fail) => {
    const req = request({ host: u.hostname, port: Number(u.port), path, method, headers: { Host: host } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (body += c));
      res.on('end', () => ok({ status: res.statusCode!, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.end();
  });
}

/** §1.2's contract checks, for a front door at `base` (hosts: ecms.localhost, `center`, www.ecms.localhost). */
async function contract(base: string, center: string): Promise<void> {
  const home = await get(base, 'ecms.localhost', '/');
  expect(home.headers['x-ecms-renderer'], 'platform / is ecms-site').toBe('site');
  // every host: the platform, a center, www, a custom domain, an IP literal; also a path Caddy's matchers clean to `/`
  for (const host of ['ecms.localhost', center, 'www.ecms.localhost', 'school.example.com', '127.0.0.1']) {
    for (const method of ['GET', 'POST']) {
      for (const path of ['/__site/purge', '/__site/health/..']) expect((await get(base, host, path, method)).status, `${method} ${host}${path}`).toBe(404);
    }
  }
  const legacy = await get(base, 'ecms.localhost', '/m/tenant');
  expect(legacy.status).toBe(308);
  expect(legacy.headers['location']).toBe('/admin/m/tenant');
  const downloads = await get(base, 'ecms.localhost', '/downloads');
  expect(downloads.status).toBe(200);
  expect(downloads.body).toContain('<ecms-root');
  // the SPA's pages carry the production CSP (ecms-site sends its own)
  const admin = await get(base, 'ecms.localhost', '/admin/login');
  expect(admin.body).toContain('<ecms-root');
  expect(admin.headers['content-security-policy']).toBe(PROD_CSP);
  expect(admin.headers['x-frame-options']).toBe('DENY');
  const centerHome = await get(base, center, '/');
  expect(centerHome.body).toContain('<ecms-root');
  expect(centerHome.headers['x-ecms-renderer']).toBeUndefined();
  expect((await get(base, center, '/api/public/health')).body).toContain('"ok":true');
}

describe('docs/OPS.md §4.6: the front door as documented', () => {
  it('run.sh is executable in a fresh checkout (git mode 100755): §4.6 calls it directly', () => {
    const mode = spawnSync('git', ['-c', 'safe.directory=*', 'ls-files', '-s', 'deploy/local-caddy/run.sh'], { cwd: ROOT, encoding: 'utf8' }).stdout;
    expect(mode.split(' ')[0]).toBe('100755');
  });

  it('the documented production build is release.sh\'s: the Taiga icon sync first (a bare `ng build` ships no icon)', () => {
    const release = /^\((cd apps\/web && node \.\.\/\.\.\/scripts\/sync-taiga-icons\.mjs && npx ng build --configuration production)\)$/m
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
  const sh = (args: string[], extra: Record<string, string> = {}) =>
    spawnSync('bash', [RUN, ...args], { env: { ...process.env, ...env, ...extra }, encoding: 'utf8', timeout: 30_000 });

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ecms-door-'));
    const web = join(dir, 'web');
    mkdirSync(web);
    writeFileSync(join(web, 'index.html'), '<!doctype html><base href="/"><script src="main-44L3RM36.js" type="module"></script><ecms-root></ecms-root>');
    writeFileSync(join(web, 'main-44L3RM36.js'), '/* */');
    api = createServer((req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(req.url === '/api/public/health' ? '{"ok":true}' : '{}'));
    site = createServer((req, res) => {
      res.setHeader('X-ECMS-Renderer', 'site');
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
    r = sh(['--validate']);
    expect(r.status, r.stdout + r.stderr).toBe(0);
  });

  it('the M1.0 state (default): the contract checks of §1.2, www, the access log; --stop stops it', async () => {
    const r = sh(['--background']);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain('(platform_site)');
    await contract(base, 'uidemo.ecms.localhost');
    const www = await get(base, 'www.ecms.localhost', '/pricing?x=1');
    expect(www.status).toBe(308);
    expect(www.headers['location']).toBe(`http://ecms.localhost:${env['ECMS_DOOR_PORT']}/pricing?x=1`);
    expect(readFileSync(join(dir, 'state/access.log'), 'utf8')).toContain('/admin/login');
    // a second one on the same port is refused
    expect(sh(['--background']).stderr).toContain(`port ${env['ECMS_DOOR_PORT']} is taken`);
    expect(sh(['--stop']).stdout).toMatch(/^stopped \d+/);
    await expect(get(base, 'ecms.localhost', '/')).rejects.toThrow();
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
    await contract(process.env['FRONT_DOOR']!, process.env['FRONT_DOOR_CENTER'] ?? 'uidemo.ecms.localhost');
  });
});
