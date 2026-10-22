/**
 * scripts/deploy.sh and deploy/site-check.mjs (docs/SAAS-DESIGN.md §8.5; docs/OPS.md §5, §12.3), rehearsed on this
 * machine: a temp directory is the VPS (releases/, current, api.env), stand-ins replace what would reach a server
 * (ssh, rsync, sudo, chown, systemctl, journalctl) and Caddy's admin API answers the "live" config. Releases are small
 * fakes: an API that is healthy or not, a migrate that passes or fails, an ecms-site whose health wants the site key
 * and whose `/` answers 200 HTML or 503, the key helpers of the API and of ecms-site (agreeing or not).
 * Covered: the site key's derivation (a pinned vector), the first deploy, ecms-site restarted and health-checked with
 * the key (never printed), the helpers' cross-check, the page check once Caddy routes the platform to ecms-site, the
 * automatic rollback of both processes, the pre-flight refusals (the media directories of the centers among them),
 * --rollback with its floors (admin-base-capable, ecms-site, center-sites), the centers' check once Caddy routes their
 * sites to ecms-site (its fallback is this release's index.html), ecms-site restarted before the API's health wait, an
 * unreadable Caddy config, the 5 releases kept; and deploy/ecms-backup.sh's off-site copy of the centers' media.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-ignore -- plain JS shipped as is (deploy/site-check.mjs), no declaration file
import { SITE_KEY_INFO, siteKeyOf } from '../../deploy/site-check.mjs';

const ROOT = resolve(__dirname, '../..');
const SECRET = randomBytes(32).toString('base64');
/** A helper as the API (cms/site-key.ts siteKeyFrom) and ecms-site (site-kit/site-key.ts deriveSiteKey) write it. */
const derive = (info: string) => `(s) => Buffer.from(hkdfSync('sha256', Buffer.from(s, 'base64'), Buffer.alloc(0), '${info}', 32)).toString('base64url')`;
const siteKey = (s: string): string => siteKeyOf(s);

describe('deploy/site-check.mjs: the site key', () => {
  it('is HKDF-SHA256(ECMS_SECRET_KEY bytes, empty salt, info ecms:site-key, 32 bytes) as base64url — a pinned vector', () => {
    expect(SITE_KEY_INFO).toBe('ecms:site-key');
    // the same vector belongs in the API's and ecms-site's own specs (docs/OPS.md §12.3)
    expect(siteKeyOf(Buffer.alloc(32, 1).toString('base64'))).toBe('rYKclfezB0jq-qTAjq-gIi173wOF9RS4efPvhv7kpl0');
    // the vector ecms-site's spec (S1, test/site/server.spec.ts) and the API's (A2, cms/site-key.ts) pin: 32 bytes of 7
    expect(siteKeyOf(Buffer.alloc(32, 7).toString('base64'))).toBe('06nGWvLkUJi3hQYxiu_vCSe3H27eSvihxK499mQRzL0');
    expect(siteKeyOf(SECRET)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(() => siteKeyOf(randomBytes(16).toString('base64'))).toThrow('not base64 of 32 bytes');
  });

  it('equals the one-line derivation of docs/OPS.md §12.3 (a manual check on the VPS)', () => {
    const ops = readFileSync(join(ROOT, 'docs/OPS.md'), 'utf8');
    const line = /node (?:--\S+ )*-e '(const c=require\("crypto"\);[^']+)'/.exec(ops)?.[1];
    expect(line, 'the one-liner in docs/OPS.md').toBeTruthy();
    const out = spawnSync(process.execPath, ['-e', line!], { env: { ...process.env, ECMS_SECRET_KEY: SECRET }, encoding: 'utf8' });
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toBe(siteKeyOf(SECRET));
  });
});

describe('scripts/release.sh: the center-sites and console-host markers (docs/OPS.md §3)', () => {
  it('is stamped exactly when the build has the center renderer (api/dist/site-kit/blocks/center/*.js), beside admin-base-capable', () => {
    const release = readFileSync(join(ROOT, 'scripts/release.sh'), 'utf8');
    const lines = release.split('\n').filter((l) => /^MARKERS(\+)?=|MARKERS\+=/.test(l) || l.includes('MARKERS+=('));
    expect(lines).toEqual([
      'MARKERS=(admin-base-capable)', "compgen -G 'apps/api/dist/site-kit/blocks/center/*.js' >/dev/null && MARKERS+=(center-sites)",
      "grep -qs 'CONSOLE_HOST' apps/api/dist/core/tenancy/console-host.js && MARKERS+=(console-host)",
    ]);
    // the two lines run as release.sh runs them (set -euo pipefail), from a build without and with the renderer
    const dir = mkdtempSync(join(tmpdir(), 'ecms-release-'));
    try {
      const markers = () => spawnSync('bash', ['-c', `set -euo pipefail\n${lines.join('\n')}\necho "markers=\${MARKERS[*]}"`], { cwd: dir, encoding: 'utf8' });
      let r = markers();
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toBe('markers=admin-base-capable\n');
      mkdirSync(join(dir, 'apps/api/dist/site-kit/blocks/center'), { recursive: true });
      r = markers();
      expect(r.stdout).toBe('markers=admin-base-capable\n'); // an empty directory is no renderer
      writeFileSync(join(dir, 'apps/api/dist/site-kit/blocks/center/hero.js'), 'export {};\n');
      r = markers();
      expect(r.stdout).toBe('markers=admin-base-capable center-sites\n');
      expect(/^markers=(.* )?center-sites( |$)/m.test(r.stdout)).toBe(true); // what deploy.sh and deploy-caddy.sh grep for
      // Phase 7: console-host when the build's console-host module reads CONSOLE_HOST (an empty file is no such build)
      mkdirSync(join(dir, 'apps/api/dist/core/tenancy'), { recursive: true });
      writeFileSync(join(dir, 'apps/api/dist/core/tenancy/console-host.js'), 'export {};\n');
      expect(markers().stdout).toBe('markers=admin-base-capable center-sites\n');
      writeFileSync(join(dir, 'apps/api/dist/core/tenancy/console-host.js'), 'export const consoleOrigin = (e) => e.CONSOLE_HOST ? 1 : null;\n');
      r = markers();
      expect(r.stdout).toBe('markers=admin-base-capable center-sites console-host\n');
      expect(/^markers=(.* )?console-host( |$)/m.test(r.stdout)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the console-host marker\'s source exists and reads CONSOLE_HOST (the build stamps it from it)', () => {
    expect(readFileSync(join(ROOT, 'apps/api/src/core/tenancy/console-host.ts'), 'utf8')).toContain('CONSOLE_HOST');
  });

  it('the web build must hold site-tags.js once its source exists (Phase 7: the consent-gated tags)', () => {
    const release = readFileSync(join(ROOT, 'scripts/release.sh'), 'utf8');
    expect(release).toContain('[[ ! -f apps/web/src/site/site-tags.js || -f apps/web/dist/web/browser/site-tags.js ]] ||');
  });
});

describe('deploy/systemd/ecms-api.service', () => {
  const unit = readFileSync(join(ROOT, 'deploy/systemd/ecms-api.service'), 'utf8');
  const values = (key: string) => [...unit.matchAll(new RegExp(`^${key}=(.*)$`, 'gm'))].map((m) => m[1]!);

  it('never writes a core dump (cart payments: a wallet phone lives in its memory for one request, docs/PCI.md §2 row 9)', () => {
    expect(values('LimitCORE')).toEqual(['0']);
    expect(values('NoNewPrivileges')).toEqual(['true']);
    expect(values('ProtectSystem')).toEqual(['strict']);
  });
});

describe('deploy/systemd/ecms-site.service', () => {
  const unit = readFileSync(join(ROOT, 'deploy/systemd/ecms-site.service'), 'utf8');
  const values = (key: string) => [...unit.matchAll(new RegExp(`^${key}=(.*)$`, 'gm'))].map((m) => m[1]!);
  const execStart = values('ExecStart')[0] ?? '';

  it('runs the release\'s dist/site/main.js with a 256 MB heap, under 400M / 512M, from the API\'s env file', () => {
    expect(values('ExecStart')).toHaveLength(1);
    expect(execStart).toMatch(/ \/usr\/bin\/node --max-old-space-size=256 (--\S+ )*dist\/site\/main\.js$/);
    expect(values('WorkingDirectory')).toEqual(['/srv/ecms/current/api']);
    expect(values('EnvironmentFile')).toEqual(['/etc/ecms/api.env']);
    expect(values('MemoryHigh')).toEqual(['400M']);
    expect(values('MemoryMax')).toEqual(['512M']);
    expect(values('Restart')).toEqual(['always']);
    // a live release without the renderer (scripts/deploy.sh stops it then) is skipped at boot, never a restart loop
    expect(values('ConditionPathExists')).toEqual(['/srv/ecms/current/api/dist/site/main.js']);
  });

  it('is confined: its own user, read-only /srv/ecms, strict system protection, loopback only', () => {
    expect(values('DynamicUser')).toEqual(['yes']);
    expect(values('User')).toEqual([]); // never `ecms`: it could read .pgpass, the backups, /etc/ecms/*
    expect(values('ProtectSystem')).toEqual(['strict']);
    expect(values('ReadOnlyPaths')).toEqual(['/srv/ecms']);
    expect(values('ReadWritePaths')).toEqual([]);
    expect(values('NoNewPrivileges')).toEqual(['true']);
    expect(values('CapabilityBoundingSet')).toEqual(['']);
    // BIND forced to loopback whatever api.env says; SITE_PORT (3001 = Caddy's `(prod)` upstream) from the env file
    expect(execStart).toMatch(/^\/usr\/bin\/env (\S+=\S+ )*BIND=127\.0\.0\.1 /);
    expect(execStart).not.toMatch(/SITE_PORT=/);
  });

  it('runs in production mode whatever api.env says (else origins and cache keys follow the Host header)', () => {
    // an EnvironmentFile value wins over Environment=: only the `env` overrides of ExecStart are sure to apply
    expect(execStart).toMatch(/^\/usr\/bin\/env (\S+=\S+ )*NODE_ENV=production /);
    expect(values('Environment').join(' ')).not.toMatch(/NODE_ENV/);
  });

  it('never holds the staff secrets: no DB_PASSWORD or retired keys, a JWT_SECRET that is no secret (env.ts wants ≥ 32)', () => {
    expect(values('UnsetEnvironment').join(' ').split(/\s+/)).toEqual(expect.arrayContaining(['DB_PASSWORD', 'ECMS_SECRET_KEYS_OLD']));
    const jwt = / JWT_SECRET=(\S+) /.exec(execStart)?.[1] ?? '';
    expect(jwt).toBe('ecms-site-never-signs-or-verifies-a-token');
    expect(jwt.length).toBeGreaterThanOrEqual(32);
    // the DB server's CA reaches it as a credential copy (the dynamic user cannot read /etc/ecms)
    expect(values('LoadCredential')).toEqual(['db-ca.pem:/etc/ecms/db-ca.pem']);
    expect(execStart).toContain(' DB_SSL_CA=${CREDENTIALS_DIRECTORY}/db-ca.pem ');
  });
});

describe('ecms-site\'s database: the documented fallback URL and the local role', () => {
  /** ecms-site's own session settings (S1, apps/api/src/site/db.ts SITE_SESSION_OPTIONS). */
  const SESSION = ['default_transaction_read_only=on', 'statement_timeout=5000', 'lock_timeout=2000', 'idle_in_transaction_session_timeout=30000'];

  it('the fallback URL (app role) carries every session setting: a URL `options` replaces the ones ecms-site sets', () => {
    const urls = [readFileSync(join(ROOT, 'deploy/api.env.example'), 'utf8'), readFileSync(join(ROOT, 'docs/OPS.md'), 'utf8')]
      .flatMap((t) => [...t.matchAll(/postgres:\/\/ecms_app:[^\s`]+/g)].map((m) => m[0]));
    expect(urls.length).toBeGreaterThanOrEqual(2);
    for (const url of urls) {
      const options = new URL(url).searchParams.get('options') ?? '';
      expect(options.split(/\s*-c\s+/).filter(Boolean).sort(), url).toEqual([...SESSION].sort());
    }
  });

  it('deploy/local-init.sql grants the local role CONNECT (revoked from PUBLIC; migration 0002 grants tables only)', () => {
    const sql = readFileSync(join(ROOT, 'deploy/local-init.sql'), 'utf8');
    expect(sql).toMatch(/REVOKE ALL ON DATABASE ecms_platform FROM PUBLIC;/);
    expect(sql).toMatch(/^GRANT CONNECT ON DATABASE ecms_platform TO ecms_site_ro;$/m);
  });
});

async function until(f: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}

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

function script(path: string, body: string): void {
  writeFileSync(path, `#!/usr/bin/env bash\n${body}`);
  chmodSync(path, 0o755);
}

interface ReleaseOpts {
  /** the API answers its health check */
  healthy?: boolean;
  migrateFails?: boolean;
  /** dist/site/main.js: none, or ecms-site answering `/` with this status */
  site?: 'none' | 200 | 503;
  /**
   * the key helpers the release ships (dist/cms/site-key.js, dist/site-kit/site-key.js): none, both right, or one of
   * them deriving another key (a drift between the API's sender and ecms-site's check)
   */
  helpers?: 'none' | 'ok' | 'api-differs' | 'site-differs';
  /** ecms-site expects a key from another secret than the API's (what the cross-check cannot see) */
  wrongSecret?: boolean;
  /** S1's renderer (health + purge, as apps/api/src/site/server.ts) or the p1-0 skeleton (health only, 405 on POST) */
  renderer?: 'site' | 'skeleton';
  markers?: string;
  /** api/dist/core/media: the release stores uploaded media (every Phase 1 release; default true) */
  media?: boolean;
  /** what ecms-site answers a center host's `/` with: its fallback (this release's index.html), or another build's */
  centerIndex?: 'release' | 'stale';
  /**
   * Phase 7: how the API boots the console's host (admin.ecms.localhost): as the console (CONSOLE_HOST set; default), or
   * as an unknown center (404: CONSOLE_HOST unset in api.env)
   */
  consoleBoot?: 'console' | 'none';
  /** the API answers its health check only after this long (ms) */
  apiDelayMs?: number;
  /** web/site.js with these bytes, and its content-addressed copy site-<sha8>.js (scripts/site-bundles.mjs) */
  bundle?: string;
}

describe('scripts/deploy.sh, rehearsed on a temp "VPS"', { timeout: 60_000 }, () => {
  let dir = '';
  let bin = '';
  let vps = '';
  let apiPort = 0;
  let sitePort = 0;
  let admin: Server;
  /** what Caddy's admin API answers: the live config's markers, or an error */
  const caddy = { redirects: false, toSite: false, toCenters: false, console: false, down: false };
  /** the "VPS"'s api.env (key names the scripts read; SITE_DATABASE_URL is a placeholder, never connected to) */
  const ENV = (o: { siteDb?: boolean; files?: string | null } = {}) =>
    `SITE_PORT=${sitePort}\nFAKE_API_PORT=${apiPort}\nECMS_SECRET_KEY=${SECRET}\nBIND=127.0.0.1\n` +
    (o.siteDb === false ? '' : 'SITE_DATABASE_URL=postgres://ecms_site_ro:x@127.0.0.1:1/ecms_platform\n') +
    (o.files === null ? '' : `FILES_DIR=${o.files ?? join(dir, 'files')}\n`);

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ecms-deploy-'));
    bin = join(dir, 'bin');
    vps = join(dir, 'vps');
    mkdirSync(bin);
    mkdirSync(join(vps, 'releases'), { recursive: true });
    mkdirSync(join(dir, 'files'));
    [apiPort, sitePort] = [await freePort(), await freePort()];
    writeFileSync(join(vps, 'api.env'), ENV());
    admin = createServer((_req, res) => {
      if (caddy.down) return void res.writeHead(500).end();
      // as Caddy writes them: the 308 of the console's old paths, the marked ecms-site route (deploy/caddy/platform.caddy)
      const routes = [
        caddy.redirects ? '{"handler":"static_response","headers":{"Location":["/admin{http.request.uri}"]},"status_code":308}' : '',
        caddy.toSite ? '{"handler":"vars","ecms_upstream":"site"},{"handler":"reverse_proxy","upstreams":[{"dial":"127.0.0.1:3001"}]}' : '',
        // deploy/caddy/center.caddy (center_site): the centers' SITE_PATHS, marked
        caddy.toCenters ? '{"handler":"vars","ecms_upstream":"center"},{"handler":"reverse_proxy","upstreams":[{"dial":"127.0.0.1:3001"}]}' : '',
        // Phase 7: deploy/caddy/platform.caddy (platform_console) marks the console's own block
        caddy.console ? '{"handler":"vars","ecms_surface":"console"}' : '',
        '{"handler":"reverse_proxy","upstreams":[{"dial":"127.0.0.1:3000"}]}',
      ].filter(Boolean);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(`{"apps":{"http":{"servers":{"srv0":{"routes":[${routes.join(',')}]}}}}}`);
    });
    await new Promise<void>((ok) => admin.listen(0, '127.0.0.1', ok));

    // ssh: drop the options and the host, run the (quoted) command here
    // ssh: drop the options and the host, run the (quoted) command here; FAKE_SSH_DROP=1: the connection of the switch
    // step (`bash -s … deploy`) goes after the first line of output (the script goes on; ssh says 255)
    script(join(bin, 'ssh'), 'while [[ $1 == -* ]]; do shift 2; done\nshift\n' +
      'if [[ -n ${FAKE_SSH_DROP:-} && $* == *" deploy "* ]]; then bash -c "$*" | head -n 1; exit 255; fi\nexec bash -c "$*"\n');
    // rsync -az --delete SRC/ HOST:DST/; FAKE_RSYNC_CUT=1: the connection goes after VERSION and api/ (rsync's order)
    script(join(bin, 'rsync'), 'src=${@: -2:1}; dst=${@: -1}; dst=${dst#*:}; mkdir -p "$dst" || exit 1\n' +
      'if [ -n "${FAKE_RSYNC_CUT:-}" ]; then cp -a "$src/VERSION" "$src/api" "$dst/"; echo "rsync: connection unexpectedly closed" >&2; exit 12; fi\n' +
      'cp -a "$src/." "$dst/"\n');
    // sudo -u <user> CMD: logged (who runs what), then run as this user
    script(join(bin, 'sudo'), 'echo "$*" >> "$FAKE/sudo.log"\nwhile [[ $1 == -* ]]; do shift 2; done\nexec "$@"\n');
    script(join(bin, 'chown'), 'exit 0\n');
    script(join(bin, 'journalctl'), 'echo "(journal: $*)"\n');
    script(join(bin, 'caddy'), 'exit 1\n'); // `caddy adapt`: the admin API above is the live config
    // systemctl: units are processes started from <vps>/current (the env file loaded as systemd would); `cat ecms-site`
    // says whether its unit is installed (FAKE/site-unit); the backup (a oneshot) is `activating` while FAKE/backup-running
    script(join(bin, 'systemctl'), `echo "$*" >> "$FAKE/systemctl.log"
unit=$2; pidf="$FAKE/$unit.pid"
case $1 in
  cat) [ "$unit" = ecms-api ] || [ -f "$FAKE/site-unit" ] ;;
  is-active) if [ "$unit" = ecms-backup ] && [ -f "$FAKE/backup-running" ]; then echo activating; else echo inactive; fi; exit 3 ;;
  restart|stop)
    if [ -f "$pidf" ]; then p=$(cat "$pidf"); kill "$p" 2>/dev/null; while kill -0 "$p" 2>/dev/null; do sleep 0.05; done; rm -f "$pidf"; fi
    [ "$1" = stop ] && exit 0
    main=dist/main.js; [ "$unit" = ecms-site ] && main=dist/site/main.js
    cd "$FAKE/vps/current/api" || exit 1
    set -a; . "$FAKE/vps/api.env"; set +a
    node "$main" </dev/null >>"$FAKE/$unit.out" 2>&1 &
    echo $! > "$pidf" ;;
  *) exit 1 ;;
esac
`);
  });

  afterAll(async () => {
    for (const unit of ['ecms-api', 'ecms-site']) {
      const pidf = join(dir, `${unit}.pid`);
      if (existsSync(pidf)) try { process.kill(Number(readFileSync(pidf, 'utf8'))); } catch { /* gone */ }
    }
    await new Promise<void>((ok) => admin?.close(() => ok()) ?? ok());
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    Object.assign(caddy, { redirects: false, toSite: false, toCenters: false, console: false, down: false });
    rmSync(join(dir, 'systemctl.log'), { force: true });
  });

  /** A release directory as scripts/release.sh builds it, in miniature. */
  function makeRelease(at: string, o: ReleaseOpts = {}): string {
    const api = join(at, 'api/dist');
    mkdirSync(join(api, 'cli'), { recursive: true });
    mkdirSync(join(at, 'ops'), { recursive: true });
    writeFileSync(join(at, 'VERSION'), `${at.split('/').pop()}\nmarkers=${o.markers ?? 'admin-base-capable'}\n`);
    writeFileSync(join(at, 'api/package.json'), '{"type":"module"}');
    mkdirSync(join(at, 'web'), { recursive: true });
    writeFileSync(join(at, 'web/index.html'), `<!doctype html><script src="main-${at.split('/').pop()}.js"></script><ecms-root></ecms-root>`);
    if (o.bundle !== undefined) {
      writeFileSync(join(at, 'web/site.js'), o.bundle);
      writeFileSync(join(at, `web/site-${createHash('sha256').update(o.bundle).digest('hex').slice(0, 8)}.js`), o.bundle);
    }
    writeFileSync(join(api, 'main.js'), `import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
setTimeout(() => createServer((req, res) => {
  // Phase 7: the boot of the console's host (apps/api/src/auth/boot.controller.ts)
  if (req.url === '/api/boot') {
    if (req.headers.host === 'admin.ecms.localhost' && ${o.consoleBoot !== 'none'}) return void res.writeHead(200).end('{"kind":"platform","surface":"console"}');
    return void res.writeHead(404).end('{"code":"tenant_not_found"}');
  }
  res.writeHead(${o.healthy === false ? 500 : 200}).end('{"ok":${o.healthy !== false}}');
})
  .listen(Number(process.env.FAKE_API_PORT), '127.0.0.1', () => writeFileSync(process.env.FAKE + '/api-listening', String(Date.now()))), ${o.apiDelayMs ?? 0});\n`);
    // the migrations: each run logged with the release it ran from (its working directory) and its arguments
    writeFileSync(join(api, 'cli/migrate.js'), `import { appendFileSync } from 'node:fs';
if (process.env.FAKE) appendFileSync(process.env.FAKE + '/migrate.log', process.cwd().replace(/\\/api$/, '') + ' ' + process.argv.slice(2).join(' ') + '\\n');
process.exit(${o.migrateFails ? 1 : 0});\n`);
    if (o.media !== false) {
      mkdirSync(join(api, 'core/media'), { recursive: true });
      writeFileSync(join(api, 'core/media/media.module.js'), 'export {};\n');
    }
    const helpers = o.helpers ?? 'none';
    if (helpers !== 'none') {
      mkdirSync(join(api, 'cms'), { recursive: true });
      mkdirSync(join(api, 'site-kit'), { recursive: true });
      const info = (side: 'api' | 'site') => (helpers === `${side}-differs` ? 'ecms:site-key:v2' : 'ecms:site-key');
      writeFileSync(join(api, 'cms/site-key.js'), `import { hkdfSync } from 'node:crypto';\nexport const siteKeyFrom = ${derive(info('api'))};\n`);
      writeFileSync(join(api, 'site-kit/site-key.js'), `import { hkdfSync } from 'node:crypto';\nexport const deriveSiteKey = ${derive(info('site'))};\n`);
    }
    if ((o.site ?? 200) !== 'none') {
      mkdirSync(join(api, 'site'), { recursive: true });
      // ecms-site's contract (S1's apps/api/src/site/server.ts): /__site/* only without proxy headers; health 200 once
      // the content is loaded, whatever the key (a valid key only adds detail); purge 403 without the key derived from
      // ECMS_SECRET_KEY. The p1-0 skeleton: health only, 405 for any POST.
      writeFileSync(join(api, 'site/main.js'), `import { createServer } from 'node:http';
import { hkdfSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
writeFileSync(process.env.FAKE + '/site-started', String(Date.now()));
const key = (${derive('ecms:site-key')})(${o.wrongSecret ? `'${randomBytes(32).toString('base64')}'` : 'process.env.ECMS_SECRET_KEY'});
const skeleton = ${o.renderer === 'skeleton'};
// the SPA's index.html of the release it runs from, read at its start (apps/api/src/site/assets.ts)
const index = readFileSync('../web/index.html', 'utf8');
createServer((req, res) => {
  res.setHeader('X-ECMS-Renderer', 'site');
  // a center without a published site: the fallback (apps/api/src/site/center-seam.ts)
  if (req.headers.host !== 'ecms.localhost' && req.url === '/') {
    return void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(${o.centerIndex === 'stale' ? "index.replace('main-', 'main-OLD')" : 'index'});
  }
  if (req.method !== 'GET' && req.method !== 'HEAD' && (skeleton || !req.url.startsWith('/__site/'))) return void res.writeHead(405).end();
  if (req.url.startsWith('/__site/')) {
    if (req.headers['x-forwarded-for'] !== undefined || req.headers['via'] !== undefined) return void res.writeHead(404).end();
    const keyed = req.headers['x-ecms-site-key'] === key;
    if (req.url === '/__site/health') return void res.writeHead(200).end(JSON.stringify({ ok: true, renderer: skeleton ? 'skeleton' : 'site', ...(keyed ? { epoch: 7 } : {}) }));
    if (req.url === '/__site/purge' && !skeleton) {
      if (req.method !== 'POST') return void res.writeHead(405).end();
      if (!keyed) return void res.writeHead(403).end('Forbidden');
      let body = '';
      req.on('data', (c) => (body += c));
      return void req.on('end', () => {
        const b = JSON.parse(body);
        res.writeHead(b.scope === 'platform' && b.epoch === 0 ? 200 : 400).end(JSON.stringify({ ok: true, epoch: 7 }));
      });
    }
    return void res.writeHead(404).end();
  }
  res.writeHead(${o.site ?? 200}, { 'Content-Type': ${o.site === 503 ? "'text/plain'" : "'text/html; charset=utf-8'"} }).end('<!doctype html>');
}).listen(Number(process.env.SITE_PORT), '127.0.0.1');\n`);
    }
    copyFileSync(join(ROOT, 'deploy/site-check.mjs'), join(at, 'ops/site-check.mjs'));
    return at;
  }

  /** An older release already on the "VPS" (releases/<ts>). */
  const existing = (ts: string, o: ReleaseOpts = {}): string => makeRelease(join(vps, 'releases', ts), o);
  const current = () => realpathSync(join(vps, 'current'));
  const calls = () => (existsSync(join(dir, 'systemctl.log')) ? readFileSync(join(dir, 'systemctl.log'), 'utf8').trim().split('\n') : []);
  /** releases/<ts> (an upload in progress is releases/.upload-<ts>) */
  const releases = () => readdirSync(join(vps, 'releases')).filter((f) => /^\d{14}$/.test(f)).sort();
  const uploads = () => readdirSync(join(vps, 'releases')).filter((f) => f.startsWith('.upload-'));

  let lastSecond = '';
  /** Runs deploy.sh; a deploy waits for a new second (its release is named by the timestamp). */
  async function run(args: string[], o: ReleaseOpts = {}, extra: Record<string, string> = {}): Promise<{ status: number | null; out: string }> {
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>), PATH: `${bin}:${process.env['PATH']}`, FAKE: dir, DEPLOY_HOST: 'test', ECMS_HOME: vps,
      API_ENV: join(vps, 'api.env'), CADDY_ADMIN: `http://127.0.0.1:${(admin.address() as { port: number }).port}`, CADDY_CONFIG: join(dir, 'none'),
      API_HEALTH: `http://127.0.0.1:${apiPort}/api/public/health`, RUN_AS: 'nobody', PLATFORM_HOST: 'ecms.localhost', PROBE_CENTER: 'uidemo.ecms.localhost',
      CADDY_USER: 'no-such-user-ecms', HEALTH_WAIT: '8', ...extra,
    };
    if (args[0] === '--skip-build') {
      const src = join(dir, 'src');
      rmSync(src, { recursive: true, force: true });
      makeRelease(src, o);
      env['DEPLOY_SRC'] = src;
      while (new Date().toISOString().slice(0, 19) === lastSecond) await new Promise((r) => setTimeout(r, 50));
    }
    const child = spawn('bash', [join(ROOT, 'scripts/deploy.sh'), ...args], { cwd: ROOT, env });
    let out = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on('data', (c: Buffer) => (out += c.toString()));
    const status = await new Promise<number | null>((ok) => child.on('close', ok));
    lastSecond = new Date().toISOString().slice(0, 19);
    return { status, out };
  }
  const newest = () => join(vps, 'releases', releases().at(-1)!);

  it('the first deploy: no live release, no ecms-site unit → the API is health-checked, the site skipped', async () => {
    const r = await run(['--skip-build'], { site: 503 });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('live Caddy: /admin redirects off, platform → ecms-site off, center sites → ecms-site off, console host off; ecms-site unit not installed');
    expect(r.out).toContain('ecms-api healthy');
    expect(current()).toBe(newest());
    expect(calls()).toEqual(['cat ecms-site', 'is-active ecms-backup', 'cat ecms-site', 'restart ecms-api']);
    expect(uploads()).toEqual([]);
    expect(readdirSync(vps).filter((f) => /^deploy-\d{14}\.log$/.test(f))).toHaveLength(1);
  });

  it('with the unit: ecms-site restarted and health-checked with the site key (never printed), as the app\'s user', async () => {
    writeFileSync(join(dir, 'site-unit'), '');
    const r = await run(['--skip-build'], { site: 503, renderer: 'skeleton' }); // the p1-0 skeleton: 503 pages, healthy, no purge or key helper yet
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('/__site/health: 200');
    expect(r.out).toContain('purge with the site key: 405, no purge endpoint');
    expect(r.out).not.toContain('serves ecms.localhost/'); // Caddy does not route to it: no page check yet
    expect(r.out).not.toContain(siteKey(SECRET));
    expect(r.out).not.toContain(SECRET);
    expect(calls()).toContain('restart ecms-site');
    expect(readFileSync(join(dir, 'sudo.log'), 'utf8')).toMatch(/^-u nobody node --env-file=\S+api\.env \S+\/ops\/site-check\.mjs --release /m);
  });

  it('the release\'s key helpers (the API\'s sender, ecms-site\'s check) must derive the same key; a drift fails the deploy', async () => {
    const r = await run(['--skip-build'], { helpers: 'ok' });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('/__site/health: 200');
    expect(r.out).toContain('purge with the site key: 200, the site key accepted');
    const live = current();
    for (const [helpers, who] of [['api-differs', "the API's purge sender (api/dist/cms/site-key.js)"], ['site-differs', "ecms-site's check (api/dist/site-kit/site-key.js)"]] as const) {
      const bad = await run(['--skip-build'], { helpers });
      expect(bad.status, bad.out).toBe(1);
      expect(bad.out).toContain(`ecms-site health: ${who} derives another site key: purges would be refused`);
      expect(bad.out).toContain('ecms-site UNHEALTHY');
      expect(current()).toBe(live);
      expect(newest()).toBe(live);
    }
    // ecms-site expects another key than the deploy sends (another secret): its health still answers 200 (the key only
    // adds detail there), the purge — the API's real call — refuses it
    const wrong = await run(['--skip-build'], { wrongSecret: true });
    expect(wrong.status).toBe(1);
    expect(wrong.out).toContain('/__site/health: 200');
    expect(wrong.out).toContain('purge with the site key: 403, the site key REFUSED');
    expect(wrong.out).toContain('ecms-site UNHEALTHY');
    expect(current()).toBe(live);
  });

  it('the unit installed but no SITE_DATABASE_URL (the unit drops DB_PASSWORD): refused before anything is uploaded', async () => {
    writeFileSync(join(vps, 'api.env'), ENV({ siteDb: false }));
    const count = releases().length;
    const live = current();
    const r = await run(['--skip-build']);
    expect(r.status).toBe(1);
    expect(r.out).toContain('REFUSED: the ecms-site unit is installed, but');
    expect(r.out).toContain('sets no SITE_DATABASE_URL');
    expect(releases()).toHaveLength(count);
    expect((await run(['--rollback'])).out).toContain('sets no SITE_DATABASE_URL');
    expect(current()).toBe(live);
    writeFileSync(join(vps, 'api.env'), ENV());
  });

  it('SITE_SERVES=1 checks `/` before Caddy routes to ecms-site (the deploy before the M1.0 switch); it never turns it off', async () => {
    const r = await run(['--skip-build'], { site: 503 }, { SITE_SERVES: '1' });
    expect(r.status).toBe(1);
    expect(r.out).toContain('ecms-site does NOT serve ecms.localhost/: HTTP 503 text/plain');
    caddy.toSite = true;
    const off = await run(['--skip-build'], { site: 503 }, { SITE_SERVES: '0' });
    expect(off.status).toBe(1);
    expect(off.out).toContain('ecms-site does NOT serve ecms.localhost/');
  });

  it('once Caddy routes the platform to ecms-site, `/` must answer 200 HTML: a 503 release is rolled back, both processes', async () => {
    caddy.toSite = true;
    const before = current();
    const r = await run(['--skip-build'], { site: 503 });
    expect(r.status).toBe(1);
    expect(r.out).toContain('platform → ecms-site on');
    expect(r.out).toContain('ecms-site does NOT serve ecms.localhost/: HTTP 503 text/plain');
    expect(r.out).toMatch(new RegExp(`FAILED on ${vps}/releases/\\d{14} → back to ${before}`));
    expect(r.out).toContain('rolled back');
    expect(current()).toBe(before);
    expect(newest()).toBe(before);
    expect(calls().filter((c) => c.startsWith('restart'))).toEqual(['restart ecms-api', 'restart ecms-site', 'restart ecms-api', 'restart ecms-site']);
    const ok = await run(['--skip-build'], { site: 200 });
    expect(ok.status, ok.out).toBe(0);
    expect(ok.out).toContain('ecms-site serves ecms.localhost/ (200 HTML)');
    expect(current()).toBe(newest());
  });

  it('an unhealthy API: back to the previous release, exit 1; a failed migration stops before the switch', async () => {
    const before = current();
    const r = await run(['--skip-build'], { healthy: false });
    expect(r.status).toBe(1);
    expect(r.out).toContain('ecms-api UNHEALTHY');
    expect(current()).toBe(before);
    const m = await run(['--skip-build'], { migrateFails: true });
    expect(m.status).not.toBe(0);
    expect(m.out).toContain('MIGRATION FAILED');
    expect(m.out).not.toContain('→ switch');
    expect(current()).toBe(before);
    // neither release stays behind (a later --rollback never picks one that failed)
    expect(newest()).toBe(before);
  });

  it('every way back runs the target release\'s own migrate --all: an older release\'s jobs skip a center whose schema version is not theirs', async () => {
    // migrate.js stamps tenants.schema_version with ITS newest migration; the jobs of a release (monthly billing, the
    // attendance sweep, LMS sync) take only the centers stamped with exactly theirs. After this release's migrate, an
    // older release put back (rolled back by hand, by a failed deploy, or left live by a failed migration) would skip
    // every center until the next deploy — so the way back re-stamps with that release's own migrate (a no-op on the
    // schema: it is behind the database, and the migrations are expand-only)
    const log = join(dir, 'migrate.log');
    const migrations = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
    const before = current();
    rmSync(log, { force: true });
    const r = await run(['--skip-build'], { healthy: false });
    expect(r.status).toBe(1);
    expect(current()).toBe(before);
    expect(migrations().map((l) => l.split(' ')[0])).toEqual([expect.stringMatching(/\/releases\/\d{14}$/), before]);
    expect(migrations()[1]).toBe(`${before} --all`);
    expect(r.out).toContain(`schema versions re-stamped by ${before}`);

    rmSync(log, { force: true });
    const m = await run(['--skip-build'], { migrateFails: true });
    expect(m.out).toContain('MIGRATION FAILED');
    expect(migrations().at(-1)).toBe(`${before} --all`); // the live release re-stamps what did apply

    const ok = await run(['--skip-build']);
    expect(ok.status, ok.out).toBe(0);
    const live = current();
    rmSync(log, { force: true });
    const back = await run(['--rollback']);
    expect(back.status, back.out).toBe(0);
    expect(current()).toBe(before);
    expect(migrations()).toEqual([`${before} --all`]);
    // a re-stamp that fails never blocks the way back (it says so)
    makeRelease(live, { migrateFails: true });
    rmSync(log, { force: true });
    const fwd = await run(['--rollback', live.split('/').pop()!]);
    expect(fwd.status, fwd.out).toBe(0);
    expect(current()).toBe(live);
    expect(fwd.out).toContain('! WARN the schema versions were not re-stamped');
  });

  it('pre-flight: Caddy routes to ecms-site but its unit is not installed → refused before anything is uploaded', async () => {
    caddy.toSite = true;
    rmSync(join(dir, 'site-unit'));
    const count = releases().length;
    const r = await run(['--skip-build']);
    expect(r.status).toBe(1);
    expect(r.out).toContain('REFUSED: Caddy routes the platform to ecms-site, but its unit is not installed');
    expect(releases()).toHaveLength(count);
    writeFileSync(join(dir, 'site-unit'), '');
  });

  it('pre-flight: a release that stores uploaded media needs an absolute FILES_DIR that exists (§12.4); refused before the upload', async () => {
    const count = releases().length;
    const live = current();
    try {
      for (const [files, why] of [
        [null, 'sets no absolute FILES_DIR (production: FILES_DIR=/var/lib/ecms/files'],
        ['./.data/files', 'sets no absolute FILES_DIR'],
        [join(dir, 'no-such-dir'), `FILES_DIR=${join(dir, 'no-such-dir')} does not exist`],
      ] as const) {
        writeFileSync(join(vps, 'api.env'), ENV({ files }));
        const r = await run(['--skip-build']);
        expect(r.status, r.out).toBe(1);
        expect(r.out).toContain(`REFUSED: ${why.startsWith('FILES_DIR') ? '' : 'this release stores uploaded media, but '}`);
        expect(r.out).toContain(why);
        expect(r.out).not.toContain('→ upload');
        expect(releases()).toHaveLength(count);
        expect(current()).toBe(live);
      }
      // a release without the media module (Release 0) needs none
      writeFileSync(join(vps, 'api.env'), ENV({ files: null }));
      const r = await run(['--skip-build'], { media: false });
      expect(r.status, r.out).toBe(0);
      expect(r.out).not.toContain('uploaded media');
    } finally {
      writeFileSync(join(vps, 'api.env'), ENV());
    }
    const ok = await run(['--skip-build']);
    expect(ok.status, ok.out).toBe(0);
    expect(ok.out).toContain(`uploaded media: FILES_DIR=${join(dir, 'files')}`);
  });

  it('pre-flight with MEDIA_STORAGE=spaces (Phase 5, §12.4): what is wrong with FILES_DIR is a warning — uploads go to the bucket', async () => {
    const ro = join(dir, 'files-ro-spaces');
    mkdirSync(ro, { recursive: true });
    chmodSync(ro, 0o555);
    try {
      for (const [files, why] of [
        [null, 'sets no absolute FILES_DIR'], [join(dir, 'no-such-dir'), `FILES_DIR=${join(dir, 'no-such-dir')} does not exist`], [ro, `FILES_DIR=${ro} is not writable by nobody`],
      ] as const) {
        writeFileSync(join(vps, 'api.env'), `${ENV({ files })}MEDIA_STORAGE=spaces\n`);
        const r = await run(['--skip-build']);
        expect(r.status, r.out).toBe(0);
        expect(r.out).toContain(`WARN: ${why.startsWith('FILES_DIR') ? '' : 'this release stores uploaded media, but '}`);
        expect(r.out).toContain(why);
        expect(r.out).toContain('— MEDIA_STORAGE=spaces: uploads go to the bucket, the deploy goes on');
        expect(r.out).toContain('uploaded media: the bucket (MEDIA_STORAGE=spaces)');
        expect(r.out).not.toContain('REFUSED');
      }
      // local storage (said or by default) keeps refusing
      writeFileSync(join(vps, 'api.env'), `${ENV({ files: ro })}MEDIA_STORAGE=local\n`);
      const r = await run(['--skip-build']);
      expect(r.status).toBe(1);
      expect(r.out).toContain(`REFUSED: FILES_DIR=${ro} is not writable by nobody`);
      expect(r.out).not.toContain('→ upload');
    } finally {
      chmodSync(ro, 0o755);
      writeFileSync(join(vps, 'api.env'), ENV());
    }
  });

  it('pre-flight: refused while the nightly backup runs (its locks hold up migrations), or SITE_SERVES=1 without the unit', async () => {
    const count = releases().length;
    const live = current();
    writeFileSync(join(dir, 'backup-running'), '');
    try {
      const r = await run(['--skip-build']);
      expect(r.status).toBe(1);
      expect(r.out).toContain('REFUSED: the nightly backup (ecms-backup) is running');
      expect(r.out).not.toContain('→ upload');
    } finally {
      rmSync(join(dir, 'backup-running'));
    }
    rmSync(join(dir, 'site-unit'));
    try {
      const r = await run(['--skip-build'], {}, { SITE_SERVES: '1' });
      expect(r.status).toBe(1);
      expect(r.out).toContain("REFUSED: SITE_SERVES=1 checks ecms-site's `/`, but its unit is not installed");
      expect(r.out).not.toContain('→ upload');
    } finally {
      writeFileSync(join(dir, 'site-unit'), '');
    }
    // FILES_DIR there, but the app's user cannot write it
    const ro = join(dir, 'files-ro');
    mkdirSync(ro, { recursive: true });
    chmodSync(ro, 0o555);
    writeFileSync(join(vps, 'api.env'), ENV({ files: ro }));
    try {
      const r = await run(['--skip-build']);
      expect(r.status).toBe(1);
      expect(r.out).toContain(`REFUSED: FILES_DIR=${ro} is not writable by nobody`);
    } finally {
      writeFileSync(join(vps, 'api.env'), ENV());
    }
    expect(releases()).toHaveLength(count);
    expect(current()).toBe(live);
  });

  it('an upload cut short never becomes a release: the next deploy clears it, --rollback still picks the release live before', async () => {
    const before = current();
    const count = releases().length;
    const cut = await run(['--skip-build'], {}, { FAKE_RSYNC_CUT: '1' });
    expect(cut.status).not.toBe(0);
    expect(cut.out).toContain('connection unexpectedly closed');
    expect(cut.out).not.toContain('→ migrate');
    expect(releases()).toHaveLength(count);
    expect(uploads()).toHaveLength(1);
    expect(current()).toBe(before);
    const ok = await run(['--skip-build']);
    expect(ok.status, ok.out).toBe(0);
    expect(uploads()).toEqual([]);
    expect(current()).toBe(newest());
    // the incident command: back to the release that was live, not to an upload that never completed
    const back = await run(['--rollback']);
    expect(back.status, back.out).toBe(0);
    expect(current()).toBe(before);
    expect((await run(['--rollback', newest().split('/').pop()!])).status).toBe(0);
  });

  it('--rollback refuses a release directory that is not whole (no VERSION, api/dist/main.js or web/index.html)', async () => {
    const live = current();
    const broken = existing('20200101000003');
    rmSync(join(broken, 'web/index.html'));
    const r = await run(['--rollback', '20200101000003']);
    expect(r.status).toBe(1);
    expect(r.out).toContain(`REFUSED: ${broken} is not a complete release (no web/index.html)`);
    expect(current()).toBe(live);
    expect(calls().filter((c) => c.startsWith('restart'))).toEqual([]);
    rmSync(broken, { recursive: true });
  });

  it('--rollback: the release before the live one by default, or a named one; both processes health-checked', async () => {
    const live = current();
    const older = releases().filter((r) => join(vps, 'releases', r) < live).at(-1)!;
    const r = await run(['--rollback']);
    expect(r.status, r.out).toBe(0);
    expect(current()).toBe(join(vps, 'releases', older));
    expect(calls().filter((c) => c.startsWith('restart'))).toEqual(['restart ecms-api', 'restart ecms-site']);
    const back = await run(['--rollback', live.split('/').pop()!]);
    expect(back.status, back.out).toBe(0);
    expect(current()).toBe(live);
    expect((await run(['--rollback', '../x'])).status).toBe(2);
    expect((await run(['--rollback', '19990101000000'])).out).toContain('no release');
  });

  it('floors: never below admin-base-capable while Caddy redirects to /admin, never to a release without ecms-site while Caddy routes to it', async () => {
    const live = current();
    existing('20200101000001', { markers: '' });
    existing('20200101000002', { site: 'none' });
    caddy.redirects = true;
    let r = await run(['--rollback', '20200101000001']);
    expect(r.status).toBe(1);
    expect(r.out).toContain('is below the admin-base-capable marker while Caddy redirects the console to /admin: roll Caddy back first');
    caddy.toSite = true;
    r = await run(['--rollback', '20200101000002']);
    expect(r.status).toBe(1);
    expect(r.out).toContain('has no ecms-site (dist/site/main.js) while Caddy routes the platform to it');
    expect(current()).toBe(live);
    expect(calls().filter((c) => c.startsWith('restart'))).toEqual([]);
    // Caddy rolled back first: allowed; the older release has no renderer, so ecms-site is stopped
    Object.assign(caddy, { redirects: false, toSite: false });
    r = await run(['--rollback', '20200101000002']);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('ecms-site stopped');
    expect(calls()).toContain('stop ecms-site');
    expect((await run(['--rollback', live.split('/').pop()!])).status).toBe(0);
  });

  it('floors: while Caddy routes the centers\' sites to ecms-site, never below the center-sites marker, nor to a release without ecms-site', async () => {
    const live = current();
    writeFileSync(join(live, 'VERSION'), readFileSync(join(live, 'VERSION'), 'utf8').replace(/^markers=.*$/m, 'markers=admin-base-capable center-sites'));
    existing('20200101000004', { markers: 'admin-base-capable' });
    existing('20200101000005', { markers: 'admin-base-capable center-sites' });
    caddy.toCenters = true;
    let r = await run(['--rollback', '20200101000004']);
    expect(r.status).toBe(1);
    expect(r.out).toContain('center sites → ecms-site on');
    expect(r.out).toContain("is below the center-sites marker while Caddy routes the centers' sites to ecms-site: roll Caddy back first");
    r = await run(['--rollback', '20200101000002']); // no ecms-site at all
    expect(r.status).toBe(1);
    expect(r.out).toContain("has no ecms-site (dist/site/main.js) while Caddy routes the centers' sites to it");
    expect(current()).toBe(live);
    expect(calls().filter((c) => c.startsWith('restart'))).toEqual([]);
    // a release with the marker: allowed, and ecms-site's fallback for a center checked
    r = await run(['--rollback', '20200101000005']);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('ecms-site serves uidemo.ecms.localhost/ (200 HTML)');
    // Caddy rolled back first: below the marker is fine again
    caddy.toCenters = false;
    r = await run(['--rollback', '20200101000004']);
    expect(r.status, r.out).toBe(0);
    expect(r.out).not.toContain('uidemo.ecms.localhost');
    expect((await run(['--rollback', live.split('/').pop()!])).status).toBe(0);
    for (const ts of ['20200101000004', '20200101000005']) rmSync(join(vps, 'releases', ts), { recursive: true });
  });

  it('center sites on: a deploy checks ecms-site\'s answer for a center — this release\'s index.html, byte for byte — and rolls back when it is another', async () => {
    caddy.toCenters = true;
    const before = current();
    const stale = await run(['--skip-build'], { markers: 'admin-base-capable center-sites', centerIndex: 'stale' });
    expect(stale.status).toBe(1);
    expect(stale.out).toMatch(/ecms-site's fallback for uidemo\.ecms\.localhost\/ is not \S+\/web\/index\.html/);
    expect(stale.out).toContain('rolled back');
    expect(current()).toBe(before);
    const ok = await run(['--skip-build'], { markers: 'admin-base-capable center-sites' });
    expect(ok.status, ok.out).toBe(0);
    expect(ok.out).toContain('ecms-site serves uidemo.ecms.localhost/ (200 HTML)');
    expect(current()).toBe(newest());
  });

  it('ecms-site restarts right after the switch, not after the API\'s health wait (its fallback is the index.html it read at its start)', async () => {
    rmSync(join(dir, 'site-started'), { force: true });
    rmSync(join(dir, 'api-listening'), { force: true });
    const r = await run(['--skip-build'], { apiDelayMs: 2500 });
    expect(r.status, r.out).toBe(0);
    const started = Number(readFileSync(join(dir, 'site-started'), 'utf8'));
    const listening = Number(readFileSync(join(dir, 'api-listening'), 'utf8'));
    expect(started).toBeLessThan(listening);
    expect(calls().filter((c) => c.startsWith('restart'))).toEqual(['restart ecms-api', 'restart ecms-site']);
  });

  it('the SRI-pinned site bundles (P7-Q): the live release\'s site-<sha8>.js is carried into the next one before the switch — and back on a rollback', async () => {
    const addr = (b: string) => `site-${createHash('sha256').update(b).digest('hex').slice(0, 8)}.js`;
    const bundles = (rel: string) => readdirSync(join(rel, 'web')).filter((f) => /^site-[0-9a-f]{8}\.js$/.test(f)).sort();
    let r = await run(['--skip-build'], { bundle: 'site A' });
    expect(r.status, r.out).toBe(0);
    const a = current();
    r = await run(['--skip-build'], { bundle: 'site B' });
    expect(r.status, r.out).toBe(0);
    const b = current();
    // the old process links site A's address until it restarts: B's web dir (what Caddy serves) must answer it, byte for byte
    expect(r.out).toContain(`site bundle carried: ${addr('site A')}`);
    expect(r.out.indexOf('site bundle carried')).toBeLessThan(r.out.indexOf('ecms-api healthy'));
    expect(bundles(b)).toEqual([addr('site A'), addr('site B')].sort());
    expect(readFileSync(join(b, 'web', addr('site A')), 'utf8')).toBe('site A');
    expect(readFileSync(join(b, 'web/site.js'), 'utf8')).toBe('site B');
    // only the live release's own pair: A's copy goes no further than B
    r = await run(['--skip-build'], { bundle: 'site C' });
    expect(r.status, r.out).toBe(0);
    expect(bundles(current())).toEqual([addr('site B'), addr('site C')].sort());
    const c = current();
    // a rollback carries the newer one back the other way (the newer ecms-site still links it until it restarts)
    r = await run(['--rollback', b.split('/').pop()!]);
    expect(r.status, r.out).toBe(0);
    expect(bundles(b)).toEqual([addr('site A'), addr('site B'), addr('site C')].sort());
    expect(readFileSync(join(b, 'web', addr('site C')), 'utf8')).toBe('site C');
    // and forward again (the releases before Phase 7, without bundles, carried nothing and failed nothing above)
    r = await run(['--rollback', c.split('/').pop()!]);
    expect(r.status, r.out).toBe(0);
    expect(a).not.toBe(b);
  });

  it('pre-flight: a media directory under FILES_DIR (p/, a center\'s t<id>/) the app cannot write, or Caddy cannot read → refused before the upload', async () => {
    const files = join(dir, 'files');
    const count = releases().length;
    const live = current();
    mkdirSync(join(files, 't7/ab'), { recursive: true });
    mkdirSync(join(files, 'p/cd'), { recursive: true });
    try {
      chmodSync(join(files, 't7'), 0o555); // restored as another user: the API cannot add a file there
      let r = await run(['--skip-build']);
      expect(r.status).toBe(1);
      expect(r.out).toContain(`REFUSED: ${join(files, 't7')} (under FILES_DIR) is not writable by nobody`);
      expect(r.out).not.toContain('→ upload');
      chmodSync(join(files, 't7'), 0o755);
      // Caddy's user (the one running here, for the rehearsal) cannot list a center's directory: every image a 404
      chmodSync(join(files, 't7/ab'), 0o300);
      r = await run(['--skip-build'], {}, { CADDY_USER: userInfo().username });
      expect(r.status).toBe(1);
      expect(r.out).toContain(`REFUSED: ${join(files, 't7/ab')} (under FILES_DIR) cannot be read by ${userInfo().username}, which serves /files/*`);
      // no such user on this box (a machine without Caddy): that check is skipped
      r = await run(['--skip-build']);
      expect(r.status, r.out).toBe(0);
      chmodSync(join(files, 't7/ab'), 0o755);
      r = await run(['--skip-build'], {}, { CADDY_USER: userInfo().username });
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain(`uploaded media: FILES_DIR=${files}`);
    } finally {
      chmodSync(join(files, 't7'), 0o755);
      chmodSync(join(files, 't7/ab'), 0o755);
    }
    expect(releases().length).toBeGreaterThanOrEqual(count);
    expect(current()).not.toBe(live);
  });

  it('floors (Phase 7): while Caddy serves the console on its own host, never below console-host; a deploy whose API does not boot that host as the console is rolled back', async () => {
    const live = current();
    writeFileSync(join(live, 'VERSION'), readFileSync(join(live, 'VERSION'), 'utf8').replace(/^markers=.*$/m, 'markers=admin-base-capable console-host'));
    existing('20200101000007', { markers: 'admin-base-capable' });
    existing('20200101000008', { markers: 'admin-base-capable console-host' });
    caddy.console = true;
    let r = await run(['--rollback', '20200101000007']);
    expect(r.status).toBe(1);
    expect(r.out).toContain('console host on');
    expect(r.out).toContain('is below the console-host marker while Caddy serves the console on its own host: roll Caddy back first');
    expect(current()).toBe(live);
    expect(calls().filter((c) => c.startsWith('restart'))).toEqual([]);
    // a release with the marker: allowed, and the console host's boot checked after the switch
    r = await run(['--rollback', '20200101000008']);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('ecms-api boots admin.ecms.localhost as the console');
    // a deploy whose API answers the console's host as an unknown center (CONSOLE_HOST lost from api.env): rolled back
    const before = current();
    const lost = await run(['--skip-build'], { markers: 'admin-base-capable console-host', consoleBoot: 'none' });
    expect(lost.status).toBe(1);
    expect(lost.out).toContain('ecms-api does NOT boot admin.ecms.localhost as the console (CONSOLE_HOST in');
    expect(lost.out).toContain('rolled back');
    expect(current()).toBe(before);
    const ok = await run(['--skip-build'], { markers: 'admin-base-capable console-host' });
    expect(ok.status, ok.out).toBe(0);
    expect(ok.out).toContain('ecms-api boots admin.ecms.localhost as the console');
    const deployed = current();
    // Caddy rolled back first (no console block): below the marker is fine again, and no console check runs (the
    // deploys above may have pruned the older release: made again)
    caddy.console = false;
    if (!existsSync(join(vps, 'releases', '20200101000007'))) existing('20200101000007', { markers: 'admin-base-capable' });
    r = await run(['--rollback', '20200101000007']);
    expect(r.status, r.out).toBe(0);
    expect(r.out).not.toContain('as the console');
    expect((await run(['--rollback', deployed.split('/').pop()!])).status).toBe(0);
    for (const ts of ['20200101000007', '20200101000008']) rmSync(join(vps, 'releases', ts), { recursive: true, force: true });
  });

  it('an unreadable Caddy config: the floors assume the worst', async () => {
    caddy.down = true;
    // a release below the marker (the deploys above may have pruned the one the floor test made)
    if (!existsSync(join(vps, 'releases', '20200101000001'))) existing('20200101000001', { markers: '' });
    const r = await run(['--rollback', '20200101000001']);
    expect(r.status).toBe(1);
    expect(r.out).toContain('! WARN the live Caddy config could not be read');
    expect(r.out).toContain('below the admin-base-capable marker');
    // ...the center-sites one included
    const centerless = existing('20200101000006', { markers: 'admin-base-capable' });
    const c = await run(['--rollback', '20200101000006']);
    expect(c.status).toBe(1);
    expect(c.out).toContain('below the center-sites marker');
    rmSync(centerless, { recursive: true });
    // ...and the console-host one (Phase 7)
    const consoleless = existing('20200101000009', { markers: 'admin-base-capable center-sites' });
    const k = await run(['--rollback', '20200101000009']);
    expect(k.status).toBe(1);
    expect(k.out).toContain('below the console-host marker');
    rmSync(consoleless, { recursive: true });
  });

  it('the connection drops during the switch: the VPS part still runs to the end (checks included) and logs it', async () => {
    const before = current();
    const logsBefore = readdirSync(vps).filter((f) => /^deploy-\d{14}\.log$/.test(f));
    const r = await run(['--skip-build'], {}, { FAKE_SSH_DROP: '1' });
    expect(r.status).toBe(255);
    expect(r.out).not.toContain('live:'); // nothing reached the caller after the drop...
    const log = readdirSync(vps).filter((f) => /^deploy-\d{14}\.log$/.test(f) && !logsBefore.includes(f));
    expect(log).toHaveLength(1);
    // ...but the switch, both checks and the cleanup ran
    const text = readFileSync(join(vps, log[0]!), 'utf8');
    expect(text).toContain('ecms-api healthy');
    expect(text).toContain('purge with the site key: 200');
    expect(text).toMatch(/^live: /m);
    expect(current()).not.toBe(before);
    expect(current()).toBe(newest());
    expect(statSync(join(vps, log[0]!)).mode & 0o077).toBe(0); // root-only: it holds journal lines
  });

  it('Phase 9b: the transcoding worker is paused (its flag) from the migrations through the checks, and resumed on every way out', async () => {
    const trun = join(dir, 'transcode-run');
    // root's flag directory (security review #8b): the flags never go into the worker's own runtime directory
    const tflags = join(dir, 'transcode-flags');
    mkdirSync(trun, { recursive: true });
    mkdirSync(tflags, { recursive: true });
    const TV = { TRANSCODE_RUN: trun, TRANSCODE_FLAGS: tflags };
    // a stand-in worker: its state.json follows the flag within 50 ms (the real one: within 2 s), every change logged
    const worker = spawn(process.execPath, ['-e', `
      const { appendFileSync, existsSync, writeFileSync } = require('node:fs');
      const r = ${JSON.stringify(trun)};
      const f = ${JSON.stringify(tflags)};
      let s = '';
      setInterval(() => {
        const n = existsSync(f + '/pause') ? 'paused' : 'idle';
        if (n !== s) { s = n; writeFileSync(r + '/state.json', JSON.stringify({ v: 1, state: n, job: null })); appendFileSync(r + '/seen.log', n + '\\n'); }
      }, 50);`], { stdio: 'ignore' });
    const seen = () => (existsSync(join(trun, 'seen.log')) ? readFileSync(join(trun, 'seen.log'), 'utf8').trim().split('\n') : []);
    try {
      await until(() => seen().length > 0);
      const order = (out: string, ...marks: string[]) => marks.map((m) => out.indexOf(m));
      // a deploy: paused before the migrations, resumed after the checks
      const ok = await run(['--skip-build'], {}, TV);
      expect(ok.status, ok.out).toBe(0);
      const [p, m, live, res] = order(ok.out, 'ecms-transcode paused', '→ migrate platform', '\nlive: ', 'ecms-transcode resumed');
      expect(p).toBeGreaterThan(-1);
      expect(p).toBeLessThan(m);
      expect(live).toBeLessThan(res);
      expect(existsSync(join(tflags, 'pause'))).toBe(false);
      expect(existsSync(join(trun, 'pause'))).toBe(false);
      // a deploy whose checks fail (rolled back), a failed migration, a rollback: resumed every time
      existing('20190101000009'); // something to roll back to, whatever ran before
      for (const [args, o, status] of [[['--skip-build'], { healthy: false }, 1], [['--skip-build'], { migrateFails: true }, 1], [['--rollback'], {}, 0]] as const) {
        const r = await run([...args], o, TV);
        expect(r.status, r.out).toBe(status);
        expect(r.out).toContain('ecms-transcode paused');
        expect(r.out).toContain('ecms-transcode resumed');
        expect(existsSync(join(tflags, 'pause')), args.join(' ')).toBe(false);
      }
      // the stand-in saw the pauses (two back to back may read as one) and is running again
      await until(() => seen().at(-1) === 'idle');
      expect(seen()).toContain('paused');
      // the worker's state.json never said paused (stopped, or still starting): the deploy goes on after 5 s
      worker.kill();
      writeFileSync(join(trun, 'state.json'), '{"v":1,"state":"idle","job":null}');
      const slow = await run(['--skip-build'], {}, TV);
      expect(slow.status, slow.out).toBe(0);
      expect(slow.out).toContain('ecms-transcode: pause flag set (its state.json does not say paused');
      expect(slow.out).toContain('ecms-transcode resumed');
      expect(existsSync(join(tflags, 'pause'))).toBe(false);
      // a flag directory that is a symlink (or missing): not this script's to write — no worker paused, the deploy goes on
      const link = join(dir, 'transcode-flags-link');
      symlinkSync(trun, link);
      const odd = await run(['--skip-build'], {}, { TRANSCODE_RUN: trun, TRANSCODE_FLAGS: link });
      expect(odd.status, odd.out).toBe(0);
      expect(odd.out).not.toContain('ecms-transcode paused');
      expect(existsSync(join(trun, 'pause'))).toBe(false);
    } finally {
      worker.kill();
    }
  });

  it('keeps 5 releases: never the live one or the one before it', async () => {
    for (const ts of ['20190101000001', '20190101000002', '20190101000003']) existing(ts);
    const r = await run(['--skip-build']);
    expect(r.status, r.out).toBe(0);
    expect(releases()).toHaveLength(5);
    expect(releases()).toContain(current().split('/').pop());
  });
});

describe('deploy/ecms-backup.sh: the centers\' media (FILES_DIR/t<id>/) go into the off-site copy', () => {
  let dir = '';
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ecms-backup-media-'));
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    script(join(bin, 'psql'), 'case "${@: -1}" in *to_regclass*) echo t ;; esac\n');
    script(join(bin, 'pg_dump'), 'while [ $# -gt 0 ]; do case $1 in -f) out=$2; shift ;; esac; shift; done\necho dump > "$out"\n');
    // rclone: logged; the remote is a crypt one
    script(join(bin, 'rclone'), 'echo "$*" >> "$FAKE_LOG/rclone.log"\n[[ " $* " == *" listremotes --long "* ]] && echo "ecms-offsite: crypt"\nexit 0\n');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const backup = (files: string) => {
    const run = mkdtempSync(join(dir, 'run-'));
    const r = spawnSync('bash', [join(ROOT, 'deploy/ecms-backup.sh')], {
      encoding: 'utf8',
      env: { PATH: `${join(dir, 'bin')}:${process.env['PATH']}`, HOME: run, FAKE_LOG: run, BACKUP_ROOT: join(run, 'backups'), DB_HOST: 'db.invalid', PGPASSFILE: '/dev/null', OFFSITE_REMOTE: 'ecms-offsite:', FILES_DIR: files },
    });
    const log = existsSync(join(run, 'rclone.log')) ? readFileSync(join(run, 'rclone.log'), 'utf8') : '';
    return { ...r, sync: log.split('\n').filter((l) => l.includes(' sync ')) };
  };

  it('a FILES_DIR whose only files are a center\'s (t<id>/<aa>/…) is mirrored whole; one with empty directories only is left alone', () => {
    const files = join(dir, 'files');
    mkdirSync(join(files, 't7/ab'), { recursive: true });
    mkdirSync(join(files, 'p'), { recursive: true });
    const empty = backup(files);
    expect(empty.status, empty.stdout + empty.stderr).toBe(0);
    expect(empty.stdout).toContain(`offsite: ${files} holds no file; files skipped`);
    expect(empty.sync).toEqual([]);
    writeFileSync(join(files, `t7/ab/${'ab'.repeat(32)}-640.webp`), 'RIFF');
    const r = backup(files);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain('[ecms-backup] offsite ok files');
    // the whole tree (rclone sync is recursive): every center's t<id>/ with the platform's p/, deletions kept 30 nights
    expect(r.sync).toHaveLength(1);
    expect(r.sync[0]).toMatch(new RegExp(`sync ${files} ecms-offsite:files/current --backup-dir ecms-offsite:files/changed/\\d{4}-\\d{2}-\\d{2} --max-delete 1000$`));
  });
});

describe('deploy/ecms-backup.sh: the transcoding worker\'s pause flag around the dumps (Phase 9b, docs/OPS.md §16.5)', () => {
  let dir = '';
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ecms-backup-transcode-'));
    mkdirSync(join(dir, 'bin'));
    // pg_dump notes whether the flag was there during each dump
    script(join(dir, 'bin', 'psql'), 'case "${@: -1}" in *to_regclass*) [ -n "${FAKE_PSQL_DOWN:-}" ] && exit 2; echo t ;; esac\n');
    script(join(dir, 'bin', 'pg_dump'), 'while [ $# -gt 0 ]; do case $1 in -f) out=$2; shift ;; esac; shift; done\n[ -e "$TRANSCODE_FLAGS/pause" ] && echo flag >> "$FAKE_LOG/dumps.log" || echo none >> "$FAKE_LOG/dumps.log"\necho dump > "$out"\n');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const backup = (trun: string, extra: Record<string, string> = {}) => {
    const run = mkdtempSync(join(dir, 'run-'));
    const r = spawnSync('bash', [join(ROOT, 'deploy/ecms-backup.sh')], {
      encoding: 'utf8',
      env: { PATH: `${join(dir, 'bin')}:${process.env['PATH']}`, HOME: run, FAKE_LOG: run, BACKUP_ROOT: join(run, 'backups'), DB_HOST: 'db.invalid', PGPASSFILE: '/dev/null', TRANSCODE_FLAGS: trun, ...extra },
    });
    const dumps = existsSync(join(run, 'dumps.log')) ? readFileSync(join(run, 'dumps.log'), 'utf8').trim().split('\n') : [];
    return { ...r, dumps };
  };

  it('the flag is there during every dump and gone after; an unwritable or missing runtime directory changes nothing', () => {
    const trun = mkdtempSync(join(dir, 'trun-'));
    const r = backup(trun);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.dumps).toEqual(['flag']);
    expect(r.stdout).toContain('[ecms-backup] transcode: paused for the dumps');
    expect(r.stdout).toContain('[ecms-backup] transcode: resumed');
    expect(existsSync(join(trun, 'pause'))).toBe(false);
    // the unit runs it as ecms under ProtectSystem=strict: no flag (the worker pauses on the unit's cgroup itself)
    chmodSync(trun, 0o555);
    try {
      const ro = backup(trun);
      if (userInfo().uid !== 0) {
        expect(ro.dumps).toEqual(['none']);
        expect(ro.stdout).not.toContain('transcode:');
      }
    } finally {
      chmodSync(trun, 0o755);
    }
    const none = backup(join(dir, 'no-such-dir'));
    expect(none.status).toBe(0);
    expect(none.dumps).toEqual(['none']);
    // a flag directory that is a symlink (the worker's doing?) is never written through (security review #8b)
    const target = mkdtempSync(join(dir, 'target-'));
    const link = join(dir, 'flags-link');
    symlinkSync(target, link);
    const viaLink = backup(link);
    expect(viaLink.dumps).toEqual(['none']);
    expect(existsSync(join(target, 'pause'))).toBe(false);
  });

  it('a backup that ends early (the platform DB unreachable) still removes the flag', () => {
    const trun = mkdtempSync(join(dir, 'trun-'));
    const r = backup(trun, { FAKE_PSQL_DOWN: '1' });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('ERROR: cannot connect');
    expect(r.stdout).toContain('transcode: paused for the dumps');
    expect(existsSync(join(trun, 'pause'))).toBe(false);
  });
});
