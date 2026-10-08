/**
 * deploy/Caddyfile (Release 0, docs/SAAS-DESIGN.md §8.3) and scripts/deploy-caddy.sh.
 *   - always: the hashed-asset regex against Angular's real output names and the unhashed public/ files; the rules
 *     every host block must carry;
 *   - with a Caddy binary (CADDY_BIN, the pinned one in .tmp/caddy-bin/ — docs/OPS.md — or `caddy` on PATH): the real
 *     Caddyfile, rewritten for plain http on local ports, in front of a stand-in API, probed host by host; then
 *     deploy-caddy.sh rehearsed against that Caddy (an `ssh` stand-in runs the "remote" part here): dry run, a good
 *     swap, a swap whose probes fail (restored), an older file without this release's rules, a rollback to a backup on
 *     the "VPS", an invalid file (nothing touched), a connection that drops halfway (the script still runs to the end).
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const CADDYFILE = readFileSync(join(ROOT, 'deploy/Caddyfile'), 'utf8');

/** Names from a production `ng build` (Angular 22, esbuild): hashes of [0-9A-Za-z_-], with `-` and `_` inside. */
const HASHED = [
  'chunk-Bt0fa-qj.js', 'chunk-D_MeeKzo.js', 'chunk-4_zod2HZ.js', 'chunk-CtsQrVqp.js', 'chunk-27SKQGJB.js',
  'main-44L3RM36.js', 'styles-4SWBHYHM.css', 'media/rubik-latin-wght-normal-POJXRJOT.woff2', 'media/rubik-arabic-wght-normal-3Z32PKGB.woff2',
];

/** The two path_regexp patterns of the SPA handle (immutable / no-cache): they must be the same pattern. */
function assetPatterns(): string[] {
  return [...CADDYFILE.matchAll(/path_regexp (?:hashed )?`([^`]+)`/g)].map((m) => m[1]!);
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? filesUnder(p) : [p];
  });
}

/** The site blocks (address line → body), outside the snippets and the global options. */
function siteBlocks(src: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of src.matchAll(/^([^\s#({][^\n{]*?) \{\n([\s\S]*?)^\}/gm)) out.set(m[1]!.trim(), m[2]!);
  return out;
}

describe('deploy/Caddyfile: static rules', () => {
  it('marks every content-hashed Angular file immutable (the old [0-9A-Z]{8} missed most chunks)', () => {
    const patterns = assetPatterns();
    expect(patterns).toHaveLength(2);
    expect(new Set(patterns).size).toBe(1);
    // ...and only a file that is there: both matchers also need `file` (a gone chunk falls through to index.html)
    expect(CADDYFILE).toMatch(/@hashed \{\n\t+path_regexp hashed `[^`]+`\n\t+file\n\t+\}/);
    expect(CADDYFILE).toMatch(/@other not \{\n\t+path_regexp `[^`]+`\n\t+file\n\t+\}/);
    const hashed = new RegExp(patterns[0]!);
    for (const name of HASHED) expect(hashed.test('/' + name), name).toBe(true);
    expect(/-[0-9A-Z]{8}\.(js|css|woff2?)$/.test('/chunk-Bt0fa-qj.js'), 'the old pattern').toBe(false);
  });

  it('never marks an unhashed file immutable: apps/web/public is copied as is, and index.html', () => {
    const hashed = new RegExp(assetPatterns()[0]!);
    const pub = join(ROOT, 'apps/web/public');
    const files = filesUnder(pub).map((f) => '/' + relative(pub, f).split('\\').join('/'));
    expect(files).toContain('/boot/prefs.js');
    for (const f of [...files, '/index.html', '/favicon.ico']) expect(hashed.test(f), f).toBe(false);
  });

  it('answers /__site/* with 404 first in every site block, and nowhere proxies it', () => {
    const blocks = siteBlocks(CADDYFILE);
    expect([...blocks.keys()].sort()).toEqual(['ecms.tadreb.live', 'https://', 'www.ecms.tadreb.live']);
    for (const [address, body] of blocks) expect(body.trimStart().startsWith('import site_internal\n'), address).toBe(true);
    expect(CADDYFILE).toMatch(/\(site_internal\) \{\n\thandle \/__site\/\* \{\n\t\trespond 404\n\t\}\n\}/);
  });

  it('www → 308 to the platform host; X-Frame-Options is a default the API may override; robots.txt disallows all', () => {
    expect(siteBlocks(CADDYFILE).get('www.ecms.tadreb.live')).toContain('redir https://ecms.tadreb.live{uri} 308');
    // each `?` default is its own directive: in one `header { }` block they would apply only when ALL are absent
    for (const field of ['X-Frame-Options', 'Referrer-Policy', 'Content-Security-Policy']) {
      expect(CADDYFILE).toMatch(new RegExp(`^\\theader \\?${field} "`, 'm'));
    }
    expect(CADDYFILE).not.toMatch(/^\s*\?/m);
    expect(CADDYFILE).not.toMatch(/^\s*X-Frame-Options/m);
    expect(CADDYFILE).toMatch(/handle \/robots\.txt \{[\s\S]*?User-agent: \*\n\s*Disallow: \/\n/);
  });
});

// ── a real Caddy ──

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
  headers: Record<string, string | string[] | undefined>;
  body: string;
}
function get(port: number, host: string, path: string, method = 'GET'): Promise<Reply> {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { Host: host } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (body += c));
      res.on('end', () => ok({ status: res.statusCode!, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.end();
  });
}

interface Local {
  dir: string;
  port: number;
  admin: number;
  web: string;
}

/**
 * The production Caddyfile for plain http on 127.0.0.1:`port`: platform ecms.localhost, www.ecms.localhost, any other
 * host a center (the `https://` block); the API, web root, downloads and log moved to `api` and the temp dir.
 */
function localCaddyfile(src: string, l: Local, api: number): string {
  return src
    .replace(/^\{\n[\s\S]*?\n\}\n/, `{\n\tadmin 127.0.0.1:${l.admin}\n\tauto_https off\n}\n`)
    .replaceAll('ecms.tadreb.live', 'ecms.localhost')
    .replace(/^ecms\.localhost \{$/m, `http://ecms.localhost:${l.port} {`)
    .replace(/^www\.ecms\.localhost \{$/m, `http://www.ecms.localhost:${l.port} {`)
    .replace(/^https:\/\/ \{$/m, `http://:${l.port} {`)
    .replace(/\ttls \{\n\t\ton_demand\n\t\}\n/, '')
    .replaceAll('127.0.0.1:3000', `127.0.0.1:${api}`)
    .replaceAll('/srv/ecms/current/web', l.web)
    .replaceAll('/srv/ecms/downloads', join(l.dir, 'downloads'))
    .replaceAll('/var/log/caddy/ecms.log', join(l.dir, 'access.log'));
}

/** Caddy keeps its state (autosave, storage) under XDG dirs: the temp dir's, never the developer's home. */
const caddyEnv = (dir: string) => ({ ...process.env, XDG_DATA_HOME: join(dir, 'xdg-data'), XDG_CONFIG_HOME: join(dir, 'xdg-config') });

async function waitFor(check: () => Promise<boolean>, ms = 10_000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out');
}

describe.skipIf(!CADDY)('deploy/Caddyfile on a real Caddy', () => {
  let api: Server;
  let apiPort = 0;
  let caddy: ChildProcess | null = null;
  const l: Local = { dir: '', port: 0, admin: 0, web: '' };
  let etc = '';

  beforeAll(async () => {
    l.dir = mkdtempSync(join(tmpdir(), 'ecms-caddy-'));
    [l.port, l.admin] = [await freePort(), await freePort()];
    // the web root: a built SPA in miniature
    l.web = join(l.dir, 'web');
    for (const d of ['boot', 'media']) mkdirSync(join(l.web, d), { recursive: true });
    mkdirSync(join(l.dir, 'downloads'));
    writeFileSync(join(l.web, 'index.html'), '<!doctype html><base href="/"><script src="main-44L3RM36.js" type="module"></script><ecms-root></ecms-root>');
    for (const f of HASHED.filter((n) => !n.includes('/')).concat('boot/prefs.js', 'media/rubik-latin-wght-normal-POJXRJOT.woff2')) {
      writeFileSync(join(l.web, f), '/* */');
    }
    // the API stand-in: health, and a header of its own that Caddy's `?` defaults must not override; /api/csp-only sets
    // a CSP and nothing else (the ecms-site of Phase 1 does)
    api = createServer((req, res) => {
      if (req.url === '/api/csp-only') res.setHeader('Content-Security-Policy', "default-src 'none'");
      else res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Content-Type', 'application/json');
      res.end(req.url === '/api/public/health' ? '{"ok":true}' : `{"path":"${req.url}"}`);
    });
    await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok));
    apiPort = (api.address() as { port: number }).port;

    etc = join(l.dir, 'etc');
    mkdirSync(etc);
    writeFileSync(join(etc, 'Caddyfile'), localCaddyfile(CADDYFILE, l, apiPort));
    caddy = spawn(CADDY!, ['run', '--config', join(etc, 'Caddyfile'), '--adapter', 'caddyfile'], { stdio: 'ignore', env: caddyEnv(l.dir) });
    await waitFor(async () => (await get(l.port, 'ecms.localhost', '/robots.txt')).status === 200);
  }, 30_000);

  afterAll(async () => {
    caddy?.kill('SIGTERM');
    await new Promise<void>((ok) => api?.close(() => ok()) ?? ok());
    if (l.dir) rmSync(l.dir, { recursive: true, force: true });
  });

  it('validates as it ships (log path aside, which only exists on the VPS)', () => {
    const copy = join(l.dir, 'Caddyfile.validate');
    writeFileSync(copy, CADDYFILE.replaceAll('/var/log/caddy/ecms.log', join(l.dir, 'validate.log')));
    expect(() => execFileSync(CADDY!, ['validate', '--config', copy, '--adapter', 'caddyfile'], { stdio: 'pipe', env: caddyEnv(l.dir) })).not.toThrow();
  });

  it('platform and center: /__site/* is 404 for GET and POST; the SPA, the API and robots.txt answer as they should', async () => {
    for (const host of ['ecms.localhost', 'uidemo.ecms.localhost', 'www.ecms.localhost']) {
      for (const method of ['GET', 'POST']) {
        expect((await get(l.port, host, '/__site/purge', method)).status, `${method} ${host}/__site/purge`).toBe(404);
        expect((await get(l.port, host, '/__site/health', method)).status, `${method} ${host}/__site/health`).toBe(404);
      }
    }
    for (const host of ['ecms.localhost', 'uidemo.ecms.localhost']) {
      for (const path of ['/', '/admin/login', '/login', '/m/student/5', '/print/receipt/9', '/pos', '/__siteX']) {
        const r = await get(l.port, host, path);
        expect(r.status, `${host}${path}`).toBe(200);
        expect(r.body, `${host}${path}`).toContain('<ecms-root>');
        expect(r.headers['cache-control']).toBe('no-cache');
        expect(r.headers['x-frame-options']).toBe('DENY');
        expect(r.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      }
      const robots = await get(l.port, host, '/robots.txt');
      expect(robots.status).toBe(200);
      expect(robots.body).toBe('User-agent: *\nDisallow: /');
      expect(robots.headers['content-type']).toBe('text/plain; charset=utf-8');
      const health = await get(l.port, host, '/api/public/health');
      expect(health.body).toBe('{"ok":true}');
      // the API's own X-Frame-Options wins now (a `?` default, like Referrer-Policy and the CSP)
      expect(health.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(health.headers['referrer-policy']).toBe('strict-origin');
      // an upstream CSP alone keeps the other two defaults
      const csp = await get(l.port, host, '/api/csp-only');
      expect(csp.headers['content-security-policy']).toBe("default-src 'none'");
      expect(csp.headers['x-frame-options']).toBe('DENY');
      expect(csp.headers['referrer-policy']).toBe('strict-origin');
      for (const path of ['/r/abc', '/s/abc', '/admin/r/abc', '/admin/s/abc']) {
        const r = await get(l.port, host, path);
        expect(r.status).toBe(200);
        expect(r.headers['x-robots-tag']).toBe('noindex, nofollow');
      }
      // nothing published: 204, as before
      expect((await get(l.port, host, '/downloads/manifest.json')).status).toBe(204);
    }
  });

  it('hashed assets are immutable, boot scripts and index.html are revalidated', async () => {
    for (const name of HASHED.filter((n) => !n.includes('/')).concat('media/rubik-latin-wght-normal-POJXRJOT.woff2')) {
      const r = await get(l.port, 'uidemo.ecms.localhost', '/' + name);
      expect(r.status, name).toBe(200);
      expect(r.headers['cache-control'], name).toBe('public, max-age=31536000, immutable');
    }
    for (const name of ['/boot/prefs.js', '/index.html']) {
      expect((await get(l.port, 'ecms.localhost', name)).headers['cache-control'], name).toBe('no-cache');
    }
    // a chunk gone with an older release: index.html answers, and must never be cached a year under the chunk's name
    const gone = await get(l.port, 'uidemo.ecms.localhost', '/chunk-GONEaway.js');
    expect(gone.status).toBe(200);
    expect(gone.body).toContain('<ecms-root>');
    expect(gone.headers['cache-control']).toBe('no-cache');
  });

  it('the token pages stay out of the access log, at the root and under /admin', async () => {
    const tokens = ['/r/tok-r-1', '/s/tok-s-1', '/admin/r/tok-r-2', '/admin/s/tok-s-2', '/api/public/receipts/tok-r-3', '/api/public/results/tok-s-3'];
    for (const path of tokens) await get(l.port, 'uidemo.ecms.localhost', path);
    await get(l.port, 'uidemo.ecms.localhost', '/m/logged-marker');
    const logged = () => (existsSync(join(l.dir, 'access.log')) ? readFileSync(join(l.dir, 'access.log'), 'utf8') : '');
    await waitFor(async () => logged().includes('/m/logged-marker'));
    for (const path of tokens) expect(logged(), path).not.toContain(path.split('/').pop()!);
  });

  it('www → 308 https://<platform>{uri}', async () => {
    const r = await get(l.port, 'www.ecms.localhost', '/m/student?q=1');
    expect(r.status).toBe(308);
    expect(r.headers['location']).toBe('https://ecms.localhost/m/student?q=1');
  });

  describe('scripts/deploy-caddy.sh, rehearsed against this Caddy', { timeout: 90_000 }, () => {
    let bin = '';
    const calls = () => (existsSync(join(l.dir, 'systemctl.log')) ? readFileSync(join(l.dir, 'systemctl.log'), 'utf8').trim().split('\n') : []);
    const live = () => readFileSync(join(etc, 'Caddyfile'), 'utf8');
    const leftovers = () => readdirSync(etc).filter((f) => f !== 'Caddyfile').sort();
    const backups = () => leftovers().filter((f) => f.startsWith('Caddyfile.bak-'));
    const logs = () => leftovers().filter((f) => /^deploy-caddy-\d{14}\.log$/.test(f));
    const clean = () => leftovers().forEach((f) => rmSync(join(etc, f)));
    let beforeOlder = '';

    beforeAll(() => {
      bin = join(l.dir, 'bin');
      mkdirSync(bin);
      // ssh: drop the options and the host, run the command here (the "VPS" is this machine). SSH_MODE, for the remote
      // script only: drop = the connection goes after the first line of output (the script goes on; ssh says 255),
      // truncate = only the first SSH_CUT bytes of the script arrive
      writeFileSync(
        join(bin, 'ssh'),
        '#!/usr/bin/env bash\nwhile [[ $1 == -* ]]; do shift 2; done\nshift\n' +
          'if [[ $1 == bash && -n ${SSH_MODE:-} ]]; then\n' +
          '  case $SSH_MODE in drop) bash -c "$*" | head -n 1 ;; truncate) head -c "$SSH_CUT" | bash -c "$*" ;; esac\n  exit 255\nfi\n' +
          'exec bash -c "$*"\n',
      );
      // systemctl reload caddy → caddy reload through this Caddy's admin endpoint
      writeFileSync(
        join(bin, 'systemctl'),
        `#!/usr/bin/env bash\necho "$*" >> '${join(l.dir, 'systemctl.log')}'\n[ "$*" = "reload caddy" ] || exit 1\n` +
          `exec '${CADDY}' reload --config '${join(etc, 'Caddyfile')}' --adapter caddyfile --address 127.0.0.1:${l.admin} --force\n`,
      );
      writeFileSync(join(bin, 'caddy'), `#!/usr/bin/env bash\nexec '${CADDY}' "$@"\n`);
      for (const f of ['ssh', 'systemctl', 'caddy']) chmodSync(join(bin, f), 0o755);
    });

    /** Runs the script (async: the API stand-in lives in this process and must keep answering the probes). */
    function run(file: string, args: string[], extra: Record<string, string> = {}): Promise<{ status: number | null; stdout: string; stderr: string }> {
      const src = join(l.dir, 'Caddyfile.ship');
      writeFileSync(src, file);
      rmSync(join(l.dir, 'systemctl.log'), { force: true });
      const child = spawn('bash', [join(ROOT, 'scripts/deploy-caddy.sh'), ...args], {
        cwd: ROOT,
        env: {
          ...caddyEnv(l.dir), PATH: `${bin}:${process.env['PATH']}`, DEPLOY_HOST: 'test', CADDYFILE: src, CADDY_ETC: etc,
          PLATFORM_HOST: 'ecms.localhost', PROBE_CENTER: 'uidemo.ecms.localhost', PROBE_SCHEME: 'http', PROBE_PORT: String(l.port), ...extra,
        },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (c: Buffer) => (stdout += c.toString()));
      child.stderr.on('data', (c: Buffer) => (stderr += c.toString()));
      return new Promise((ok) => child.on('close', (status) => ok({ status, stdout, stderr })));
    }
    const deploy = (file: string, ...args: string[]) => run(file, args);
    const good = () => localCaddyfile(CADDYFILE, l, apiPort);
    /** A Caddyfile from before Release 0: no /__site block, no robots.txt, no www block. */
    const older = () =>
      good()
        .replaceAll('\timport site_internal\n', '')
        .replace(/\n\t# Nothing is indexed[\s\S]*?\n\t\}\n/, '\n')
        .replace(/\n# www: [\s\S]*?\n\}\n/, '\n');

    it('--dry-run validates and shows the diff; nothing swapped, nothing reloaded', async () => {
      const before = live();
      const r = await deploy(good().replace('max-age=300', 'max-age=600'), '--dry-run');
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.stdout).toContain('valid');
      expect(r.stdout).toContain('+\t\theader Cache-Control "public, max-age=600"');
      expect(live()).toBe(before);
      expect(calls()).toEqual([]);
      expect(leftovers()).toEqual([]);
    });

    it('a good file: backed up, swapped, reloaded, every probe passes; the run is logged on the "VPS"', async () => {
      const shipped = good().replace('roll_keep 5', 'roll_keep 6');
      const before = live();
      const r = await deploy(shipped);
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.stdout).not.toContain('✗');
      for (const probe of ['✓ center / (SPA)', '✓ center /admin/login (SPA)', '✓ platform GET /__site/purge', '✓ center /robots.txt', '✓ www → 308']) {
        expect(r.stdout).toContain(probe);
      }
      expect(r.stdout).toMatch(/✓ hashed \/main-44L3RM36\.js immutable/);
      expect(live()).toBe(shipped);
      expect(calls()).toEqual(['reload caddy']);
      expect(backups()).toHaveLength(1);
      expect(backups()[0]).toMatch(/^Caddyfile\.bak-\d{14}$/);
      expect(readFileSync(join(etc, backups()[0]!), 'utf8')).toBe(before);
      expect(logs()).toHaveLength(1);
      expect(readFileSync(join(etc, logs()[0]!), 'utf8')).toContain('✓ platform GET /__site/purge');
      clean();
    });

    it('a file whose probes fail (the platform block lost its /__site rule): restored and reloaded, exit 1', async () => {
      const before = live();
      const r = await deploy(good().replace('\timport site_internal\n', ''));
      expect(r.status, r.stdout + r.stderr).toBe(1);
      expect(r.stdout).toContain('✗ platform GET /__site/purge (200)');
      expect(r.stdout).toContain('✓ center GET /__site/purge');
      expect(r.stdout).toContain('restored and reloaded');
      expect(live()).toBe(before);
      expect(calls()).toEqual(['reload caddy', 'reload caddy']);
      // the restored config is the one running
      expect((await get(l.port, 'ecms.localhost', '/__site/purge')).status).toBe(404);
      clean();
    });

    it('an older file (no /__site, robots.txt or www rules) ships: their probes are skipped, the health ones pass', async () => {
      beforeOlder = live();
      const r = await deploy(older());
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.stdout).toContain("- /__site/* probes skipped: the shipped file has no 'import site_internal'");
      expect(r.stdout).toContain("- robots.txt probes skipped: the shipped file has no 'handle /robots.txt'");
      expect(r.stdout).toContain("- www probes skipped: the shipped file has no 'www.ecms.localhost'");
      expect(r.stdout).toContain('✓ center /r/x (noindex)');
      expect(r.stdout).not.toContain('✗');
      expect(live()).toBe(older());
    });

    it('--rollback <backup>: a backup on the "VPS" goes back the same way (validated, backed up, probed)', async () => {
      const [backup] = backups();
      expect(backup).toBeDefined();
      const r = await run('', ['--rollback', backup!]);
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.stdout).toContain(`rollback: test:${etc}/${backup}`);
      expect(r.stdout).toContain('✓ platform GET /__site/purge');
      expect(live()).toBe(beforeOlder);
      expect(calls()).toEqual(['reload caddy']);
      // the file it replaced is backed up too
      expect(backups()).toHaveLength(2);
      expect(backups().map((f) => readFileSync(join(etc, f), 'utf8'))).toContain(older());
      clean();
    });

    it('--rollback refuses a path or a missing backup; nothing touched', async () => {
      const before = live();
      const bad = await run('', ['--rollback', '../Caddyfile']);
      expect(bad.status).toBe(2);
      const missing = await run('', ['--rollback', 'Caddyfile.bak-19990101000000']);
      expect(missing.status).toBe(1);
      expect(missing.stdout).toContain('Caddyfile.bak-19990101000000: nothing changed');
      expect(live()).toBe(before);
      expect(calls()).toEqual([]);
      expect(leftovers()).toEqual([]);
    });

    it('an invalid file: refused by caddy validate, nothing touched', async () => {
      const before = live();
      const r = await deploy(good().replace('respond 404', 'respond_nope 404'));
      expect(r.status).not.toBe(0);
      expect(r.stdout).toContain('INVALID: nothing changed');
      expect(live()).toBe(before);
      expect(calls()).toEqual([]);
      expect(leftovers()).toEqual([]);
    });

    it('the connection drops after the first line: the remote part still runs to the end (probes, restore) and logs it', async () => {
      const before = live();
      const r = await run(good().replace('\timport site_internal\n', ''), [], { SSH_MODE: 'drop' });
      expect(r.status).toBe(255);
      expect(r.stdout).not.toContain('restored'); // nothing reached the caller after the drop...
      await waitFor(async () => logs().length === 1 && readFileSync(join(etc, logs()[0]!), 'utf8').includes('restored and reloaded'));
      // ...but the probes ran and the backup went back
      expect(readFileSync(join(etc, logs()[0]!), 'utf8')).toContain('✗ platform GET /__site/purge (200)');
      expect(live()).toBe(before);
      expect(calls()).toEqual(['reload caddy', 'reload caddy']);
      clean();
    });

    it('a script that arrives cut short runs nothing (one function, called on its last line)', async () => {
      const before = live();
      // cut right after the swap, before the reload: run as it arrives, this would leave an unprobed file in place
      const remote = readFileSync(join(ROOT, 'scripts/deploy-caddy.sh'), 'utf8').split("<<'REMOTE'\n")[1]!;
      const cut = Buffer.byteLength(remote.slice(0, remote.indexOf('systemctl reload caddy || restore')));
      expect(remote.slice(0, remote.indexOf('systemctl reload caddy || restore'))).toContain('mv -f "$NEW" "$LIVE"');
      const r = await run(good().replace('roll_keep 5', 'roll_keep 7'), [], { SSH_MODE: 'truncate', SSH_CUT: String(cut) });
      expect(r.status).toBe(255);
      expect(live()).toBe(before);
      expect(calls()).toEqual([]);
      // only the uploaded candidate is left: no backup, no log
      expect(leftovers()).toHaveLength(1);
      expect(leftovers()[0]).toMatch(/^Caddyfile\.new-\d{14}$/);
      clean();
    });
  });
});
