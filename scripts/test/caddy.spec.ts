/**
 * The production Caddy configuration — deploy/Caddyfile plus its snippets deploy/caddy/*.caddy (docs/SAAS-DESIGN.md
 * §1.2, §8.3; docs/OPS.md §4) — and scripts/deploy-caddy.sh.
 *   - always: the hashed-asset regex against Angular's real output names and the unhashed public/ files; the rules
 *     every host block must carry; the route lists equal @ecms/shared site/paths.ts; the SPA's top-level routes never
 *     overlap the site paths, nor do the files the SPA's build copies; no production value inside a snippet;
 *   - with a Caddy binary (CADDY_BIN, the pinned one in .tmp/caddy-bin/ — docs/OPS.md §4.6 — or `caddy` on PATH): the
 *     adapted routes against the Caddyfile Release 0 shipped (fixtures/Caddyfile.release0: center hosts unchanged but
 *     for /files/*, the platform before M1.0 only gains /files/*, /__preview/* and the fonts' CORS header); the
 *     real configuration, rewritten for plain http on local ports, in front of an API stand-in and an ecms-site
 *     stand-in, probed host by host in both M1.0 states and with both upstreams down; then deploy-caddy.sh rehearsed
 *     against that Caddy (an `ssh` stand-in runs the "remote" part here): dry run, a good swap, a swap whose probes
 *     fail (restored), an older single-file Caddyfile, a rollback to a backup, an invalid snippet, the M1.0 pre-flight
 *     refusals and the switch itself, wildcard TLS on a build without the DNS module, a connection that drops halfway,
 *     a script cut short.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import {
  CENTER_SPA_ROOT_PATHS, LEGACY_CONSOLE_PATHS, PLATFORM_SITE_PATHS, SITE_PATHS, SPA_ROOT_PATHS, legacyConsoleRedirect, matchesAnyPath,
} from '@ecms/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const DEPLOY = join(ROOT, 'deploy');
const CADDYFILE = readFileSync(join(DEPLOY, 'Caddyfile'), 'utf8');
const SNIPPET_DIR = join(DEPLOY, 'caddy');
const SNIPPET_FILES = readdirSync(SNIPPET_DIR).filter((f) => f.endsWith('.caddy')).sort();
const SNIPPETS = new Map(SNIPPET_FILES.map((f) => [f, readFileSync(join(SNIPPET_DIR, f), 'utf8')]));
const ALL_SNIPPETS = [...SNIPPETS.values()].join('\n');
const LOCAL_CADDYFILE = readFileSync(join(DEPLOY, 'local-caddy/Caddyfile'), 'utf8');

/** The production arguments of `(prod)`, in the order of caddy/common.caddy. */
const PROD_ARGS = ['127.0.0.1:3000', '127.0.0.1:3001', '/srv/ecms/current/web', '/var/lib/ecms/files', '/srv/ecms/downloads', '/etc/caddy/caddy/static'];
const PROD_LINE = `import {args[0]} ${PROD_ARGS.join(' ')}`;

/** Names from a production `ng build` (Angular 22, esbuild): hashes of [0-9A-Za-z_-], with `-` and `_` inside. */
const HASHED = [
  'chunk-Bt0fa-qj.js', 'chunk-D_MeeKzo.js', 'chunk-4_zod2HZ.js', 'chunk-CtsQrVqp.js', 'chunk-27SKQGJB.js',
  'main-44L3RM36.js', 'styles-4SWBHYHM.css', 'media/rubik-latin-wght-normal-POJXRJOT.woff2', 'media/rubik-arabic-wght-normal-3Z32PKGB.woff2',
];
const SPA_CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'";

/** Every content-hash pattern of the SPA snippets (spa, assets): they must all be the same one. */
function assetPatterns(): string[] {
  return [...SNIPPETS.get('spa.caddy')!.matchAll(/path_regexp (?:\w+ )?`([^`]+)`/g)].map((m) => m[1]!);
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
  for (const m of src.matchAll(/^([^\s#({][^\n]*?) \{\n([\s\S]*?)^\}/gm)) out.set(m[1]!.trim(), m[2]!);
  return out;
}

/** A snippet's body, from whichever file defines it. */
function snippet(name: string): string {
  const m = new RegExp(`^\\(${name}\\) \\{\\n([\\s\\S]*?)^\\}`, 'm').exec(ALL_SNIPPETS);
  if (!m) throw new Error(`no snippet (${name})`);
  return m[1]!;
}

/** The paths of a `@name path …` matcher. */
function matcherPaths(text: string, name: string): string[] {
  const m = new RegExp(`@${name} path (.+)$`, 'm').exec(text);
  if (!m) throw new Error(`no @${name} path matcher`);
  return m[1]!.trim().split(/\s+/);
}

/** The file imports of a Caddyfile, as file names. */
const fileImports = (src: string) => [...src.matchAll(/^import (\S+\.caddy)$/gm)].map((m) => basename(m[1]!));

/** One concrete path for a Caddy-style pattern ('/x' exact, '/x/*' under, '/x*' prefix). */
const sample = (p: string): string => (p.endsWith('/*') ? p.slice(0, -1) + 'probe' : p.endsWith('*') ? p.slice(0, -1) : p);

/** The SPA's top-level routes as root paths (app.routes.ts, the shell's children, ADMIN_ROUTES, CONTENT_ROUTES). */
function spaRoutePaths(): string[] {
  const files = ['apps/web/src/app/app.routes.ts', 'apps/web/src/app/features/admin/admin.routes.ts'];
  const paths = files.flatMap((f) => [...readFileSync(join(ROOT, f), 'utf8').matchAll(/\bpath: '([^']*)'/g)].map((m) => m[1]!));
  return [...new Set(paths.filter((p) => p !== '**').map((p) => '/' + p.replace(/:[A-Za-z]+/g, 'x')))];
}

describe('deploy/Caddyfile + deploy/caddy: static rules', () => {
  it('marks every content-hashed Angular file immutable (the old [0-9A-Z]{8} missed most chunks)', () => {
    const patterns = assetPatterns();
    expect(patterns).toHaveLength(4); // spa: hashed / other; assets: hashed / other
    expect(new Set(patterns).size).toBe(1);
    // ...and only a file that is there: both SPA matchers also need `file` (a gone chunk falls through to index.html)
    const spa = snippet('spa');
    expect(spa).toMatch(/@hashed \{\n\t+path_regexp hashed `[^`]+`\n\t+file\n\t+\}/);
    expect(spa).toMatch(/@other not \{\n\t+path_regexp `[^`]+`\n\t+file\n\t+\}/);
    const hashed = new RegExp(patterns[0]!);
    for (const name of HASHED) expect(hashed.test('/' + name), name).toBe(true);
    expect(/-[0-9A-Z]{8}\.(js|css|woff2?)$/.test('/chunk-Bt0fa-qj.js'), 'the old pattern').toBe(false);
  });

  it('never marks an unhashed file immutable: apps/web/public is copied as is, and index.html', () => {
    const hashed = new RegExp(assetPatterns()[0]!);
    const pub = join(ROOT, 'apps/web/public');
    const files = filesUnder(pub).map((f) => '/' + relative(pub, f).split('\\').join('/'));
    expect(files).toContain('/boot/prefs.js');
    for (const f of [...files, '/index.html', '/favicon.ico', '/site.css', '/site.js']) expect(hashed.test(f), f).toBe(false);
  });

  it('answers /__site/* with 404 first in every site block, in production, the wildcard file and the front door', () => {
    const blocks = siteBlocks(CADDYFILE);
    expect([...blocks.keys()].sort()).toEqual(['ecms.tadreb.live', 'https://', 'www.ecms.tadreb.live']);
    const wildcard = siteBlocks(SNIPPETS.get('wildcard-tls.caddy')!);
    expect([...wildcard.keys()]).toEqual(['*.ecms.tadreb.live']);
    const local = siteBlocks(LOCAL_CADDYFILE);
    expect(local.size).toBe(3);
    for (const [address, body] of [...blocks, ...wildcard, ...local]) expect(body.trimStart().startsWith('import site_internal\n'), address).toBe(true);
    expect(SNIPPETS.get('common.caddy')).toMatch(
      /\(site_internal\) \{\n\thandle \/__site\/\* \{\n\t\trespond 404\n\t\}\n\t@siteInternalAsSent expression `\{http\.request\.uri\.path\}\.matches\('\(\?i\)\(\^\|\/\)__site\(\/\|\$\)'\)`\n\thandle @siteInternalAsSent \{\n\t\trespond 404\n\t\}\n\}/,
    );
  });

  it('the token pages (/r, /s, at the root and under /admin): never indexed, never in the access log, nor what they load', () => {
    const common = snippet('common');
    expect(common).toContain('\t@receiptLinks path /r/* /admin/r/* /api/public/receipts/*\n\tlog_skip @receiptLinks\n');
    expect(common).toContain('\t@resultsLinks path /s/* /admin/s/* /api/public/results/*\n\tlog_skip @resultsLinks\n');
    // Q1-B2 (docs/QA.md): a request whose Referer is a token page (the pages' icon masks in Chromium)
    expect(common).toContain('\t@tokenReferer header_regexp Referer ^https?://[^/]+(/admin)?/(r|s)/\n\tlog_skip @tokenReferer\n');
    const re = /^https?:\/\/[^/]+(\/admin)?\/(r|s)\//; // the same expression (RE2 and JavaScript agree on it)
    for (const ref of ['https://demo.ecms.tadreb.live/r/AbC', 'https://demo.ecms.tadreb.live/admin/s/x?lang=en', 'http://school.example.com:8080/s/t']) {
      expect(re.test(ref), ref).toBe(true);
    }
    for (const ref of ['https://demo.ecms.tadreb.live/m/r/x', 'https://demo.ecms.tadreb.live/rx/1', 'https://demo.ecms.tadreb.live/', '/r/x', 'android-app://r/s/']) {
      expect(re.test(ref), ref).toBe(false);
    }
  });

  it('www → 308 to the platform host; X-Frame-Options is a default the upstream may override; robots.txt disallows all', () => {
    expect(siteBlocks(CADDYFILE).get('www.ecms.tadreb.live')).toContain('redir https://ecms.tadreb.live{uri} 308');
    // each `?` default is its own directive: in one `header { }` block they would apply only when ALL are absent
    const common = snippet('common');
    for (const field of ['X-Frame-Options', 'Referrer-Policy', 'Content-Security-Policy']) {
      expect(common).toMatch(new RegExp(`^\\theader \\?${field} "`, 'm'));
    }
    expect(common).toContain(`header ?Content-Security-Policy "${SPA_CSP}"`);
    for (const [file, src] of [['Caddyfile', CADDYFILE], ...SNIPPETS] as const) {
      expect(src, file).not.toMatch(/^\s*\?/m);
      // only as a `?` default; the static fallback page sets its own (error routes run without common.caddy's headers)
      const fixed = src.match(/^\s*X-Frame-Options "DENY"$/gm) ?? [];
      expect(fixed, file).toHaveLength(file === 'platform.caddy' ? 1 : 0);
    }
    expect(snippet('platform_site')).toMatch(/handle_errors 502 503 504 \{[\s\S]*X-Frame-Options "DENY"[\s\S]*\}/);
    expect(snippet('robots_disallow')).toMatch(/handle \/robots\.txt \{[\s\S]*?User-agent: \*\n\s*Disallow: \/\n/);
  });

  it('the route lists are @ecms/shared site/paths.ts: SPA_ROOT_PATHS, LEGACY_CONSOLE_PATHS', () => {
    expect(matcherPaths(snippet('spa_paths'), 'spaRoot')).toEqual([...SPA_ROOT_PATHS]);
    expect(matcherPaths(snippet('platform_site'), 'legacyConsole')).toEqual([...LEGACY_CONSOLE_PATHS]);
    expect(snippet('platform_site')).toContain('redir * /admin{uri} 308');
    for (const p of LEGACY_CONSOLE_PATHS) expect(legacyConsoleRedirect(sample(p) + '?q=1')).toBe(`/admin${sample(p)}?q=1`);
  });

  it('the SPA\'s top-level routes never overlap the site paths (center SITE_PATHS, PLATFORM_SITE_PATHS); only `/` is shared', () => {
    const spa = spaRoutePaths();
    for (const p of ['/login', '/download', '/downloads', '/signup', '/pos', '/kiosk', '/r/x', '/s/x', '/m/x', '/subscription', '/dashboard', '/centers/x']) {
      expect(spa, p).toContain(p);
    }
    for (const p of spa) {
      if (p === '/') continue; // the shell's home: on a center, ecms-site answers the SPA index while unpublished (§1.2)
      if (p === '/design') continue; // dev builds only (isDevMode)
      expect(matchesAnyPath(SITE_PATHS, p), `${p} vs SITE_PATHS`).toBe(false);
      expect(matchesAnyPath(PLATFORM_SITE_PATHS, p), `${p} vs PLATFORM_SITE_PATHS`).toBe(false);
    }
    // the center's own root paths are SPA routes, and so are the platform's
    for (const p of [...CENTER_SPA_ROOT_PATHS, ...SPA_ROOT_PATHS]) expect(matchesAnyPath(SITE_PATHS, sample(p)), p).toBe(false);
  });

  it('no file the SPA\'s build copies (apps/web/public) answers a marketing path: Caddy serves files before ecms-site', () => {
    const pub = join(ROOT, 'apps/web/public');
    const files = filesUnder(pub).map((f) => '/' + relative(pub, f).split('\\').join('/'));
    expect(files.length).toBeGreaterThan(10);
    for (const f of [...files, '/site.css', '/site.js']) expect(matchesAnyPath(PLATFORM_SITE_PATHS, f), `${f} would shadow ecms-site`).toBe(false);
  });

  it('production values live in deploy/Caddyfile only; the front door imports the same rule files', () => {
    for (const [file, src] of SNIPPETS) {
      if (file === 'wildcard-tls.caddy') continue; // production-only by design (its host, `import prod`)
      const rules = src.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
      expect(rules, file).not.toMatch(/127\.0\.0\.1|\/srv\/|\/var\/|\/etc\/|tadreb\.live/);
    }
    expect(CADDYFILE).toContain(`(prod) {\n\t${PROD_LINE}\n}`);
    const rules = SNIPPET_FILES.filter((f) => f !== 'wildcard-tls.caddy');
    expect(fileImports(CADDYFILE).sort()).toEqual(rules);
    expect(fileImports(LOCAL_CADDYFILE).sort()).toEqual(rules);
    // wildcard TLS stays OFF until the owner supplies the token (docs/OPS.md §4.4)
    expect(CADDYFILE).toMatch(/^# import caddy\/wildcard-tls\.caddy$/m);
    expect(CADDYFILE).not.toMatch(/^import caddy\/wildcard-tls\.caddy$/m);
  });

  it('the M1.0 switch is one word on the platform block; the front door has no default upstream', () => {
    const platform = siteBlocks(CADDYFILE).get('ecms.tadreb.live')!;
    expect(platform.match(/^\timport prod platform_(spa|site)$/gm)).toHaveLength(1);
    expect(siteBlocks(CADDYFILE).get('https://')).toContain('\timport prod center\n');
    expect(LOCAL_CADDYFILE).toContain('import {args[0]} {$ECMS_API} {$ECMS_SITE} {$ECMS_WEB} {$ECMS_FILES} {$ECMS_DOWNLOADS} {$ECMS_STATIC}');
  });
});

describe('scripts/deploy-caddy.sh: how it runs caddy on the VPS', () => {
  const script = readFileSync(join(ROOT, 'scripts/deploy-caddy.sh'), 'utf8');

  it('as the caddy user with plain `sudo -u` (Release 0\'s proven call); only a wildcard set\'s token goes through runuser, never an argument', () => {
    expect(script).toContain('then AS=(sudo -u caddy); else AS=(); fi');
    // sudo resets the environment and sudo-rs (Ubuntu 26.04) is not sure to honour --preserve-env: runuser keeps it
    expect(script).not.toMatch(/^[^#\n]*sudo [^#\n]*--preserve-env/m);
    expect(script).toMatch(/WILDCARD=1\n[\s\S]*?AS=\(runuser -u caddy --\)[\s\S]*?\nfi\n/);
    expect(script).not.toMatch(/CF_API_TOKEN=\$|--env|env CF_API_TOKEN/);
    // probes send the path as written (curl would clean /__site/health/.. itself)
    expect(script).toMatch(/fetch\(\) \{\n\s+curl [^\n]*--path-as-is/);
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

interface AdaptedRoute {
  match?: Record<string, unknown>[];
  handle?: ({ handler: string; routes?: AdaptedRoute[] } & Record<string, unknown>)[];
}
interface Adapted {
  apps: { http: { servers: Record<string, { listen: string[]; routes: AdaptedRoute[] } & Record<string, unknown>> }; tls?: unknown };
  logging?: unknown;
}
/** `caddy adapt` of a Caddyfile written into `dir` (with the snippet directory next to it). */
function adapt(dir: string, caddyfile: string): Adapted {
  writeConfDir(dir, caddyfile);
  return JSON.parse(execFileSync(CADDY!, ['adapt', '--config', join(dir, 'Caddyfile'), '--adapter', 'caddyfile'], { encoding: 'utf8', env: caddyEnv(dir) })) as Adapted;
}
/**
 * One host's effective routes, one line per route (indented by depth), in the order Caddy runs them: what a request
 * meets. Group names and file_server's `hide` list (the config files' own paths) are left out: they differ by layout.
 */
function hostRoutes(cfg: Adapted, host: string | null): string[] {
  const server = Object.values(cfg.apps.http.servers).find((s) => s.listen.includes(':443'))!;
  const top = server.routes.find((r) => (host ? (r.match ?? []).some((m) => (m['host'] as string[] | undefined)?.includes(host)) : !r.match));
  expect(top, host ?? 'the catch-all').toBeDefined();
  const lines: string[] = [];
  const walk = (r: AdaptedRoute, depth: string) => {
    for (const h of r.handle ?? []) {
      if (h.handler !== 'subroute') continue;
      for (const sub of h.routes ?? []) {
        const own = { match: sub.match, handle: (sub.handle ?? []).filter((x) => x.handler !== 'subroute') };
        lines.push(depth + JSON.stringify(own, (k, v: unknown) => (k === 'group' || k === 'hide' ? undefined : v)));
        walk(sub, depth + '  ');
      }
    }
  };
  walk(top!, '');
  return lines;
}
/** `lines` without the top-level routes that mention one of `markers`, and their sub-routes. */
function withoutRoutes(lines: string[], markers: string[]): string[] {
  const out: string[] = [];
  let skipping = false;
  for (const l of lines) {
    if (!l.startsWith(' ')) skipping = markers.some((m) => l.includes(m));
    if (!skipping) out.push(l);
  }
  return out;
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

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}
function get(port: number, host: string, path: string, method = 'GET', headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { Host: host, ...headers } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (body += c));
      res.on('end', () => ok({ status: res.statusCode!, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.end();
  });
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

/** A SPA build, the media files and the installers' directory in miniature, shared by every Caddy below. */
interface Fixture {
  dir: string;
  web: string;
  files: string;
  downloads: string;
}
function makeFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-caddy-'));
  const f: Fixture = { dir, web: join(dir, 'web'), files: join(dir, 'files'), downloads: join(dir, 'downloads') };
  for (const d of ['boot', 'media', 'i18n']) mkdirSync(join(f.web, d), { recursive: true });
  mkdirSync(f.downloads);
  writeFileSync(join(f.web, 'index.html'), '<!doctype html><base href="/"><script src="main-44L3RM36.js" type="module"></script><ecms-root></ecms-root>');
  for (const n of HASHED.filter((n) => !n.includes('/')).concat('boot/prefs.js', 'media/rubik-latin-wght-normal-POJXRJOT.woff2', 'site.css', 'site.js', 'i18n/ar.json')) {
    writeFileSync(join(f.web, n), '/* */');
  }
  // uploaded media, as the API writes them (p/<aa>/<sha256>-<w>.<ext>), and what must never be served from there
  mkdirSync(join(f.files, 'p/ab'), { recursive: true });
  writeFileSync(join(f.files, 'p/ab/abc123-640.webp'), 'RIFF....WEBPVP8 ');
  writeFileSync(join(f.files, 'p/ab/abc123-640.png'), '\x89PNG\r\n');
  writeFileSync(join(f.files, 'p/ab/evil.svg'), '<svg onload="alert(1)"/>');
  writeFileSync(join(f.files, 'p/ab/page.html'), '<script>alert(1)</script>');
  writeFileSync(join(f.files, 'p/.hidden.png'), 'x');
  return f;
}

/**
 * The production Caddyfile for plain http on 127.0.0.1:`port`: platform ecms.localhost, www.ecms.localhost, any other
 * host a center (the `https://` block); `(prod)`'s arguments moved to the stand-ins and the fixture, the log to `dir`.
 * The snippets ship unchanged (they hold no production value).
 */
function localCaddyfile(src: string, o: { port: number; admin: number; api: number; site: number; fx: Fixture; dir: string; state?: 'platform_spa' | 'platform_site' }): string {
  const out = src
    .replace(/^\{\n[\s\S]*?\n\}\n/, `{\n\tadmin 127.0.0.1:${o.admin}\n\tauto_https off\n}\n`)
    .replace(PROD_LINE, `import {args[0]} 127.0.0.1:${o.api} 127.0.0.1:${o.site} ${o.fx.web} ${o.fx.files} ${o.fx.downloads} ${join(o.dir, 'caddy/static')}`)
    .replaceAll('ecms.tadreb.live', 'ecms.localhost')
    .replace(/^ecms\.localhost \{$/m, `http://ecms.localhost:${o.port} {`)
    .replace(/^www\.ecms\.localhost \{$/m, `http://www.ecms.localhost:${o.port} {`)
    .replace(/^https:\/\/ \{$/m, `http://:${o.port} {`)
    .replace(/\ttls \{\n\t\ton_demand\n\t\}\n/, '')
    .replaceAll('/var/log/caddy/ecms.log', join(o.dir, 'access.log'));
  return o.state ? out.replace(/^\timport prod platform_(spa|site)$/m, `\timport prod ${o.state}`) : out;
}

/** A configuration directory as on the VPS: Caddyfile + caddy/ (the snippets, the static pages). */
function writeConfDir(dir: string, caddyfile: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'Caddyfile'), caddyfile);
  rmSync(join(dir, 'caddy'), { recursive: true, force: true });
  cpSync(SNIPPET_DIR, join(dir, 'caddy'), { recursive: true });
}

interface Running {
  dir: string;
  port: number;
  admin: number;
  proc: ChildProcess;
}
async function runCaddy(dir: string, caddyfile: string, port: number, admin: number, readyHost = 'ecms.localhost'): Promise<Running> {
  writeConfDir(dir, caddyfile);
  const proc = spawn(CADDY!, ['run', '--config', join(dir, 'Caddyfile'), '--adapter', 'caddyfile'], { stdio: 'ignore', env: caddyEnv(dir) });
  await waitFor(async () => (await get(port, readyHost, '/api/public/health').catch(() => ({ status: 0 }))).status > 0);
  return { dir, port, admin, proc };
}

/** Stand-ins: the API (health, a header of its own Caddy's `?` defaults must keep, the preview) and ecms-site. */
interface StandIns {
  api: Server;
  apiPort: number;
  site: Server;
  sitePort: number;
  /** what ecms-site received */
  siteSeen: { path: string; headers: IncomingHttpHeaders }[];
  /** status ecms-site answers `/` with (the M1.0 pre-flight) */
  siteHome: { status: number };
}
async function standIns(): Promise<StandIns> {
  const s = { siteSeen: [], siteHome: { status: 200 } } as unknown as StandIns;
  s.api = createServer((req, res) => {
    if (req.url === '/api/csp-only') res.setHeader('Content-Security-Policy', "default-src 'none'");
    else if (req.url?.startsWith('/__preview/own')) res.setHeader('X-Robots-Tag', 'noindex');
    else if (!req.url?.startsWith('/__preview/')) res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Content-Type', 'application/json');
    if (req.url?.startsWith('/__preview/')) res.statusCode = 404; // an unknown token (Nest answers no X-Robots-Tag of its own)
    res.end(req.url === '/api/public/health' ? '{"ok":true}' : `{"path":"${req.url}"}`);
  });
  // ecms-site's contract (apps/api/src/site/server.ts): X-ECMS-Renderer on every answer, GET / HEAD only, its own CSP,
  // a weak ETag (304 on revisit), robots.txt of its own; /__site/* only for a caller without proxy headers
  s.site = createServer((req, res) => {
    s.siteSeen.push({ path: req.url ?? '', headers: req.headers });
    res.setHeader('X-ECMS-Renderer', 'site');
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    if (req.url?.startsWith('/__site/')) return void res.writeHead(req.headers['x-forwarded-for'] ? 404 : 200).end('internal');
    if (req.url === '/robots.txt') return void res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('User-agent: *\nAllow: /\n');
    if (req.url === '/' && s.siteHome.status !== 200) return void res.writeHead(s.siteHome.status, { 'Content-Type': 'text/plain' }).end('down');
    if (req.headers['if-none-match'] === 'W/"site-1"') return void res.writeHead(304, { ETag: 'W/"site-1"' }).end();
    const html = `<!doctype html><html lang="ar"><title>site</title><main data-path="${req.url}">${'محتوى '.repeat(100)}</main>`;
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', ETag: 'W/"site-1"', 'Cache-Control': 'public, max-age=0, must-revalidate',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; frame-ancestors 'none'", 'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
    res.end(html);
  });
  await new Promise<void>((ok) => s.api.listen(0, '127.0.0.1', ok));
  await new Promise<void>((ok) => s.site.listen(0, '127.0.0.1', ok));
  s.apiPort = (s.api.address() as { port: number }).port;
  s.sitePort = (s.site.address() as { port: number }).port;
  return s;
}

describe.skipIf(!CADDY)('deploy/Caddyfile on a real Caddy', () => {
  let fx: Fixture;
  let up: StandIns;
  let spa: Running; // the platform before the M1.0 switch (platform_spa); the deploy-caddy rehearsal's "VPS"
  let site: Running; // the platform after it (platform_site)
  let down: Running; // both upstreams down
  const running: ChildProcess[] = [];

  beforeAll(async () => {
    fx = makeFixture();
    up = await standIns();
    const conf = async (name: string, state: 'platform_spa' | 'platform_site', api: number, sitePort: number) => {
      const [port, admin] = [await freePort(), await freePort()];
      const dir = join(fx.dir, name);
      const r = await runCaddy(dir, localCaddyfile(CADDYFILE, { port, admin, api, site: sitePort, fx, dir, state }), port, admin, name === 'down' ? 'uidemo.ecms.localhost' : 'ecms.localhost');
      running.push(r.proc);
      return r;
    };
    spa = await conf('etc', 'platform_spa', up.apiPort, up.sitePort);
    site = await conf('site', 'platform_site', up.apiPort, up.sitePort);
    down = await conf('down', 'platform_site', await freePort(), await freePort());
  }, 60_000);

  afterAll(async () => {
    for (const p of running) p.kill('SIGTERM');
    await new Promise<void>((ok) => up?.api.close(() => ok()) ?? ok());
    await new Promise<void>((ok) => up?.site.close(() => ok()) ?? ok());
    if (fx?.dir) rmSync(fx.dir, { recursive: true, force: true });
  });

  it('center hosts route exactly as the Caddyfile Release 0 shipped, /files/* aside; so does the platform before M1.0, plus the preview', () => {
    const r0 = adapt(join(fx.dir, 'adapt-r0'), readFileSync(join(__dirname, 'fixtures/Caddyfile.release0'), 'utf8'));
    // whichever state the file ships in (docs/OPS.md §4.2 flips it in a commit and runs this spec), its Release 0 state
    // is the comparison; the M1.0 state is probed below
    expect(CADDYFILE).toMatch(/^\timport prod platform_(spa|site)$/m);
    const now = adapt(join(fx.dir, 'adapt-now'), CADDYFILE.replace(/^\timport prod platform_site$/m, '\timport prod platform_spa'));
    // (site_internal) gained a second rule, on the path as sent (common.caddy), and with it Caddy now sorts both first
    // among the host's handle blocks (Release 0 had /__site/* among the others; their paths never overlap): compared
    // apart from the rest, which keeps its order
    const siteRule = '"path":["/__site/*"]';
    const asSent = '"name":"siteInternalAsSent"';
    // Q1-B2 (docs/QA.md): every host also keeps the requests whose Referer is a token page out of the access log — a
    // log rule only (a `vars` handler: log_skip), so it changes no answer: compared apart too
    const tokenReferer = '"name":"tokenReferer"';
    const others = (lines: string[], also: string[] = []) => withoutRoutes(lines, [siteRule, asSent, tokenReferer, ...also]);
    const center = hostRoutes(now, null);
    expect(center.join('\n')).toContain('"path":["/files/*"]');
    for (const lines of [center, hostRoutes(now, 'ecms.tadreb.live')]) {
      const rule = lines.filter((l) => l.includes(tokenReferer));
      expect(rule).toEqual(['{"match":[{"header_regexp":{"Referer":{"name":"tokenReferer","pattern":"^https?://[^/]+(/admin)?/(r|s)/"}}}],"handle":[{"handler":"vars","log_skip":true}]}']);
    }
    for (const host of [null, 'ecms.tadreb.live']) expect(hostRoutes(r0, host).join('\n')).not.toContain(tokenReferer);
    expect(others(center, ['"/files/*"'])).toEqual(others(hostRoutes(r0, null)));
    const platform = hostRoutes(now, 'ecms.tadreb.live');
    const added = ['"/files/*"', '"/__preview/*"', '"/media/*"', asSent];
    for (const m of added) expect(platform.join('\n'), m).toContain(m);
    for (const m of added) expect(hostRoutes(r0, 'ecms.tadreb.live').join('\n'), m).not.toContain(m);
    expect(others(platform, added)).toEqual(others(hostRoutes(r0, 'ecms.tadreb.live')));
    expect(others(hostRoutes(now, 'www.ecms.tadreb.live'))).toEqual(others(hostRoutes(r0, 'www.ecms.tadreb.live')));
    for (const [cfg, host] of [[now, null], [now, 'ecms.tadreb.live'], [now, 'www.ecms.tadreb.live'], [r0, null], [r0, 'www.ecms.tadreb.live']] as const) {
      // the handle blocks are the top-level routes whose own handlers are all in their sub-routes (`"handle":[]`)
      const blocks = hostRoutes(cfg, host).filter((l) => !l.startsWith(' ') && l.includes('"handle":[]'));
      const rules = blocks.filter((l) => l.includes(siteRule) || l.includes(asSent));
      expect(rules, host ?? 'center').toHaveLength(cfg === now ? 2 : 1);
      // the first rules a request meets in every block (R0: the same /__site/* block, wherever Caddy sorted it)
      if (cfg === now) expect(blocks.slice(0, 2), host ?? 'center').toEqual(rules);
    }
    // the same certificates, the same access log, no error routes
    expect(now.apps.tls).toEqual(r0.apps.tls);
    expect(now.logging).toEqual(r0.logging);
    const servers = (c: Adapted) => Object.values(c.apps.http.servers).map(({ routes: _r, ...rest }) => rest);
    expect(servers(now)).toEqual(servers(r0));
  });

  it('validates as it ships, in both M1.0 states (log path aside, which only exists on the VPS)', () => {
    for (const state of ['platform_spa', 'platform_site'] as const) {
      const dir = join(fx.dir, `validate-${state}`);
      writeConfDir(dir, CADDYFILE.replaceAll('/var/log/caddy/ecms.log', join(dir, 'validate.log')).replace(/^\timport prod platform_(spa|site)$/m, `\timport prod ${state}`));
      expect(() => execFileSync(CADDY!, ['validate', '--config', join(dir, 'Caddyfile'), '--adapter', 'caddyfile'], { stdio: 'pipe', env: caddyEnv(dir) }), state).not.toThrow();
    }
  });

  it('every host, both states: /__site/* is 404 for GET and POST, and never reaches ecms-site', async () => {
    up.siteSeen.length = 0;
    // the platform, a center, www, a custom domain (the on-demand TLS block), IP literals, odd spellings of the platform
    const hosts = ['ecms.localhost', 'uidemo.ecms.localhost', 'www.ecms.localhost', 'school.example.com', '127.0.0.1', '[::1]', 'ECMS.LOCALHOST', 'ecms.localhost.'];
    for (const r of [spa, site]) {
      for (const host of hosts) {
        for (const method of ['GET', 'POST', 'HEAD']) {
          for (const path of ['/__site/purge', '/__site/health', '/__SITE/purge', '/%5F%5Fsite/purge', '/%5f%5fsite/health', '//__site/purge', '/__site//purge',
            '/__site%2Fpurge', '/__site%2fhealth', '/./__site/purge', '/x/../__site/purge', '/__site/purge?x=1',
            // cleaned by Caddy's matchers to `/` or `/__site`, but proxied as sent: the as-sent rule
            '/__site/..', '/__site/purge/..', '/__site/%2e%2e/', '/__SiTe/health/..', '/x/../__site/..', '/__site']) {
            expect((await get(r.port, host, path, method)).status, `${method} ${host}${path}`).toBe(404);
          }
        }
      }
    }
    expect(up.siteSeen.filter((s) => /(^|\/)__site(\/|$)/i.test(decodeURIComponent(s.path)))).toEqual([]);
    // a path that only starts like it is no internal endpoint: the site's (or the SPA's) as before
    expect((await get(site.port, 'ecms.localhost', '/__siteX')).headers['x-ecms-renderer']).toBe('site');
  });

  it('before M1.0 (platform_spa) the platform is the SPA as in Release 0; centers are the SPA in both states', async () => {
    for (const [r, host] of [[spa, 'ecms.localhost'], [spa, 'uidemo.ecms.localhost'], [site, 'uidemo.ecms.localhost']] as const) {
      for (const path of ['/', '/admin/login', '/login', '/m/student/5', '/print/receipt/9', '/pos', '/pricing', '/__siteX', '/index.html']) {
        const res = await get(r.port, host, path);
        expect(res.status, `${host}${path}`).toBe(200);
        expect(res.body, `${host}${path}`).toContain('<ecms-root>');
        expect(res.headers['cache-control']).toBe('no-cache');
        expect(res.headers['x-frame-options']).toBe('DENY');
        expect(res.headers['content-security-policy']).toBe(SPA_CSP);
      }
      const robots = await get(r.port, host, '/robots.txt');
      expect(robots.status).toBe(200);
      expect(robots.body).toBe('User-agent: *\nDisallow: /');
      expect(robots.headers['content-type']).toBe('text/plain; charset=utf-8');
      const health = await get(r.port, host, '/api/public/health');
      expect(health.body).toBe('{"ok":true}');
      // the API's own X-Frame-Options wins (a `?` default, like Referrer-Policy and the CSP)
      expect(health.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(health.headers['referrer-policy']).toBe('strict-origin');
      // an upstream CSP alone keeps the other two defaults
      const csp = await get(r.port, host, '/api/csp-only');
      expect(csp.headers['content-security-policy']).toBe("default-src 'none'");
      expect(csp.headers['x-frame-options']).toBe('DENY');
      expect(csp.headers['referrer-policy']).toBe('strict-origin');
      for (const path of ['/r/abc', '/s/abc', '/admin/r/abc', '/admin/s/abc']) {
        const res = await get(r.port, host, path);
        expect(res.status).toBe(200);
        expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
      }
      // nothing published: 204, as before
      expect((await get(r.port, host, '/downloads/manifest.json')).status).toBe(204);
    }
    expect(up.siteSeen.filter((s) => s.headers.host === 'uidemo.ecms.localhost')).toEqual([]);
  });

  it('hashed assets are immutable, boot scripts and index.html are revalidated', async () => {
    for (const name of HASHED.filter((n) => !n.includes('/')).concat('media/rubik-latin-wght-normal-POJXRJOT.woff2')) {
      const r = await get(spa.port, 'uidemo.ecms.localhost', '/' + name);
      expect(r.status, name).toBe(200);
      expect(r.headers['cache-control'], name).toBe('public, max-age=31536000, immutable');
    }
    for (const name of ['/boot/prefs.js', '/index.html']) {
      expect((await get(spa.port, 'ecms.localhost', name)).headers['cache-control'], name).toBe('no-cache');
    }
    // a chunk gone with an older release: index.html answers, and must never be cached a year under the chunk's name
    const gone = await get(spa.port, 'uidemo.ecms.localhost', '/chunk-GONEaway.js');
    expect(gone.status).toBe(200);
    expect(gone.body).toContain('<ecms-root>');
    expect(gone.headers['cache-control']).toBe('no-cache');
    // the app's fonts load in CORS mode inside the sandboxed preview frame (the platform's); center hosts as before
    expect((await get(spa.port, 'ecms.localhost', '/media/rubik-latin-wght-normal-POJXRJOT.woff2')).headers['access-control-allow-origin']).toBe('*');
    expect((await get(spa.port, 'uidemo.ecms.localhost', '/media/rubik-latin-wght-normal-POJXRJOT.woff2')).headers['access-control-allow-origin']).toBeUndefined();
  });

  it('/files/*: uploaded images only, immutable, sandboxed; anything else a plain 404 (never the SPA, never cached)', async () => {
    for (const r of [spa, site]) {
      for (const host of ['ecms.localhost', 'uidemo.ecms.localhost']) {
        for (const [path, type] of [['/files/p/ab/abc123-640.webp', 'image/webp'], ['/files/p/ab/abc123-640.png', 'image/png']]) {
          const res = await get(r.port, host, path!);
          expect(res.status, `${host}${path}`).toBe(200);
          expect(res.headers['content-type']).toBe(type);
          expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
          expect(res.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
          expect(res.headers['x-content-type-options']).toBe('nosniff');
        }
        for (const path of ['/files/p/ab/missing-640.webp', '/files/p/ab/evil.svg', '/files/p/ab/page.html', '/files/p/.hidden.png', '/files/p/ab/', '/files/p',
          '/files/p/ab/abc123-640.webp.html']) {
          const res = await get(r.port, host, path);
          expect(res.status, `${host}${path}`).toBe(404);
          expect(res.body, `${host}${path}`).not.toContain('<ecms-root>');
          expect(res.headers['cache-control'], `${host}${path}`).toBe('no-store');
        }
        // a way out of FILES_DIR: Caddy cleans the path first, so it is no /files/ request at all (the SPA or the site)
        for (const path of ['/files/%2e%2e/web/index.html', '/files/..%2fweb/index.html', '/files/p/../../web/site.css']) {
          const res = await get(r.port, host, path);
          expect(res.headers['content-security-policy'], `${host}${path}`).not.toBe("default-src 'none'; sandbox");
          expect(res.body, `${host}${path}`).not.toBe('/* */');
        }
        // an equivalent spelling of a real file is still that file
        expect((await get(r.port, host, '/files//p/ab/../ab/abc123-640.webp')).status).toBe(200);
      }
    }
  });

  it('/__preview/*: the API, never indexed (the API\'s own X-Robots-Tag wins), never in the access log', async () => {
    for (const r of [spa, site]) {
      const res = await get(r.port, 'ecms.localhost', '/__preview/tok-p-1');
      expect(res.status).toBe(404);
      expect(res.body).toBe('{"path":"/__preview/tok-p-1"}');
      expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
      expect((await get(r.port, 'ecms.localhost', '/__preview/own')).headers['x-robots-tag']).toBe('noindex');
    }
    // centers get the preview in Phase 3 only: today the SPA answers there, as before
    const center = await get(spa.port, 'uidemo.ecms.localhost', '/__preview/x');
    expect(center.body).toContain('<ecms-root>');
    expect(center.headers['x-robots-tag']).toBeUndefined();
  });

  it('the token pages and previews stay out of the access log, at the root and under /admin', async () => {
    const tokens = ['/r/tok-r-1', '/s/tok-s-1', '/admin/r/tok-r-2', '/admin/s/tok-s-2', '/api/public/receipts/tok-r-3', '/api/public/results/tok-s-3'];
    for (const path of tokens) await get(spa.port, 'uidemo.ecms.localhost', path);
    await get(spa.port, 'ecms.localhost', '/__preview/tok-p-2');
    await get(spa.port, 'uidemo.ecms.localhost', '/m/logged-marker');
    const logged = () => (existsSync(join(spa.dir, 'access.log')) ? readFileSync(join(spa.dir, 'access.log'), 'utf8') : '');
    await waitFor(async () => logged().includes('/m/logged-marker'));
    for (const path of [...tokens, '/__preview/tok-p-2']) expect(logged(), path).not.toContain(path.split('/').pop()!);
  });

  it('nor does what those pages load: a request whose Referer is a token page is never logged, on any host (Q1-B2)', async () => {
    // Chromium sends the URLs of inline styles (the pages' Taiga icon masks) with the page's full URL as Referer
    // whatever its referrer policy says; the access log records request headers (docs/QA.md Q1-B2)
    const hidden: [string, string][] = [
      ['uidemo.ecms.localhost', 'https://uidemo.ecms.localhost/r/tok-ref-1'],
      ['uidemo.ecms.localhost', 'https://uidemo.ecms.localhost/s/tok-ref-2'],
      ['uidemo.ecms.localhost', 'https://uidemo.ecms.localhost/admin/r/tok-ref-3?lang=en'],
      ['uidemo.ecms.localhost', 'http://uidemo.ecms.localhost:4400/admin/s/tok-ref-4'],
      ['school.example.com', 'https://school.example.com/r/tok-ref-5'], // a custom domain
      ['ecms.localhost', 'https://ecms.localhost/s/tok-ref-6'],
    ];
    // look-alikes stay logged: a token path deeper in the path, other first segments, a Referer that is no URL
    const shown: [string, string][] = [
      ['uidemo.ecms.localhost', 'https://uidemo.ecms.localhost/m/r/kept-ref-1'],
      ['uidemo.ecms.localhost', 'https://uidemo.ecms.localhost/rx/kept-ref-2'],
      ['uidemo.ecms.localhost', 'https://uidemo.ecms.localhost/print/receipt/kept-ref-3'],
      ['uidemo.ecms.localhost', 'https://uidemo.ecms.localhost/admin/m/s/kept-ref-4'],
      ['uidemo.ecms.localhost', '/r/kept-ref-5'],
    ];
    for (const r of [spa, site]) {
      for (const [host, referer] of [...hidden, ...shown]) {
        for (const path of ['/assets/taiga-ui/icons/printer.svg', '/main-44L3RM36.js', '/api/public/health']) {
          const res = await get(r.port, host, path, 'GET', { Referer: referer });
          expect(res.status, `${host}${path} ← ${referer}`).toBeLessThan(500); // answered as ever: only the log changes
        }
      }
      await get(r.port, 'uidemo.ecms.localhost', '/m/referer-marker');
      const logged = () => (existsSync(join(r.dir, 'access.log')) ? readFileSync(join(r.dir, 'access.log'), 'utf8') : '');
      await waitFor(async () => logged().includes('/m/referer-marker'));
      for (const [, referer] of hidden) expect(logged(), referer).not.toContain(referer.split('/').pop()!.split('?')[0]!);
      for (const [, referer] of shown) expect(logged(), referer).toContain(referer.split('/').pop()!);
    }
  });

  it('www → 308 https://<platform>{uri}', async () => {
    const r = await get(spa.port, 'www.ecms.localhost', '/m/student?q=1');
    expect(r.status).toBe(308);
    expect(r.headers['location']).toBe('https://ecms.localhost/m/student?q=1');
  });

  it('M1.0 (platform_site): `/` and every marketing path are ecms-site\'s, with its own headers; Host kept, X-Forwarded-For set', async () => {
    up.siteSeen.length = 0;
    for (const p of PLATFORM_SITE_PATHS) {
      const path = sample(p);
      const res = await get(site.port, 'ecms.localhost', path);
      expect(res.status, path).toBe(200);
      expect(res.headers['x-ecms-renderer'], path).toBe('site');
      if (path === '/robots.txt') {
        expect(res.body).toBe('User-agent: *\nAllow: /\n'); // the site's own, no Caddy Disallow on the platform
        continue;
      }
      expect(res.body, path).toContain(`data-path="${path}"`);
      expect(res.headers['content-security-policy'], path).toBe("default-src 'self'; script-src 'self'; frame-ancestors 'none'");
      expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(res.headers['x-frame-options']).toBe('DENY'); // the default (the site sets none)
      expect(res.headers['strict-transport-security']).toBe('max-age=31536000');
    }
    const seen = up.siteSeen.find((s) => s.path === '/pricing')!;
    expect(seen.headers.host).toBe('ecms.localhost');
    expect(seen.headers['x-forwarded-for']).toBe('127.0.0.1');
    // a query and an unknown path go to the site too (its 404 page); POST reaches it (its 405)
    expect((await get(site.port, 'ecms.localhost', '/pricing?utm_source=x')).headers['x-ecms-renderer']).toBe('site');
    expect((await get(site.port, 'ecms.localhost', '/no/such/page')).headers['x-ecms-renderer']).toBe('site');
    expect((await get(site.port, 'ecms.localhost', '/contact', 'POST')).status).toBe(405);
    // compressed by Caddy, the weak ETag kept, so a revisit gets the site's 304
    const gz = await get(site.port, 'ecms.localhost', '/', 'GET', { 'Accept-Encoding': 'gzip' });
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(gz.headers['etag']).toBe('W/"site-1"');
    expect((await get(site.port, 'ecms.localhost', '/', 'GET', { 'Accept-Encoding': 'gzip', 'If-None-Match': 'W/"site-1"' })).status).toBe(304);
  });

  it('M1.0: SPA_ROOT_PATHS → the SPA\'s index.html; LEGACY_CONSOLE_PATHS → 308 /admin{uri}; the build\'s files', async () => {
    for (const p of SPA_ROOT_PATHS) {
      const res = await get(site.port, 'ecms.localhost', sample(p) + '?x=1');
      expect(res.status, p).toBe(200);
      expect(res.body, p).toContain('<ecms-root>');
      expect(res.headers['cache-control'], p).toBe('no-cache');
      expect(res.headers['content-security-policy'], p).toBe(SPA_CSP);
      expect(res.headers['x-ecms-renderer'], p).toBeUndefined();
    }
    for (const p of LEGACY_CONSOLE_PATHS) {
      const res = await get(site.port, 'ecms.localhost', sample(p) + '?q=1&b=2');
      expect(res.status, p).toBe(308);
      expect(res.headers['location'], p).toBe(`/admin${sample(p)}?q=1&b=2`);
    }
    expect((await get(site.port, 'ecms.localhost', '/m/tenant')).headers['location']).toBe('/admin/m/tenant');
    // /downloads exact is the SPA's (it redirects to /download); the installers stay files
    expect((await get(site.port, 'ecms.localhost', '/downloads')).body).toContain('<ecms-root>');
    expect((await get(site.port, 'ecms.localhost', '/downloads/manifest.json')).status).toBe(204);
    // the build's files: hashed or ?v= immutable, the rest revalidated; never a directory, never /index.html
    const cc = async (path: string) => (await get(site.port, 'ecms.localhost', path)).headers['cache-control'];
    expect(await cc('/main-44L3RM36.js')).toBe('public, max-age=31536000, immutable');
    expect(await cc('/media/rubik-latin-wght-normal-POJXRJOT.woff2')).toBe('public, max-age=31536000, immutable');
    expect(await cc('/site.css?v=0a1b2c3d')).toBe('public, max-age=31536000, immutable');
    expect(await cc('/site.css')).toBe('no-cache');
    expect(await cc('/boot/prefs.js')).toBe('no-cache');
    expect(await cc('/i18n/ar.json')).toBe('no-cache');
    for (const path of ['/', '/index.html', '/boot/', '/chunk-GONEaway.js']) {
      expect((await get(site.port, 'ecms.localhost', path)).headers['x-ecms-renderer'], path).toBe('site');
    }
  });

  it('upstreams down: ecms-site → the static fallback page (503, after the 2 s retry); the API → a plain 502', async () => {
    const t0 = Date.now();
    const res = await get(down.port, 'ecms.localhost', '/pricing');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1900);
    expect(res.status).toBe(503);
    expect(res.body).toContain('الموقع غير متاح مؤقتًا');
    expect(res.body).toContain('The site is temporarily unavailable');
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['retry-after']).toBe('30');
    expect(res.headers['x-robots-tag']).toBe('noindex');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toMatch(/^default-src 'none'; /);
    expect(res.headers['server']).toBeUndefined();
    // the fallback page is self-contained: nothing for the CSP to block
    expect(res.body).not.toMatch(/<script|<link|src=|url\(/i);
    const api = await get(down.port, 'ecms.localhost', '/api/public/health');
    expect(api.status).toBe(502);
    expect(api.body).toBe('');
    // the SPA's paths do not depend on ecms-site
    expect((await get(down.port, 'ecms.localhost', '/admin/login')).body).toContain('<ecms-root>');
  }, 20_000);

  describe('scripts/deploy-caddy.sh, rehearsed against this Caddy', { timeout: 120_000 }, () => {
    let bin = '';
    let etc = '';
    let release = '';
    const calls = () => (existsSync(join(fx.dir, 'systemctl.log')) ? readFileSync(join(fx.dir, 'systemctl.log'), 'utf8').trim().split('\n') : []);
    const live = () => readFileSync(join(etc, 'Caddyfile'), 'utf8');
    const liveSnippets = () => (existsSync(join(etc, 'caddy')) ? readFileSync(join(etc, 'caddy/files.caddy'), 'utf8') : null);
    const leftovers = () => readdirSync(etc).filter((f) => f !== 'Caddyfile' && f !== 'caddy' && !['xdg-data', 'xdg-config', 'access.log'].includes(f)).sort();
    const backups = () => leftovers().filter((f) => f.startsWith('Caddyfile.bak-'));
    const logs = () => leftovers().filter((f) => /^deploy-caddy-\d{14}\.log$/.test(f));
    const clean = () => leftovers().forEach((f) => rmSync(join(etc, f), { recursive: true, force: true }));
    let beforeOlder = '';

    beforeAll(() => {
      etc = spa.dir;
      bin = join(fx.dir, 'bin');
      mkdirSync(bin);
      release = join(fx.dir, 'release');
      mkdirSync(release);
      writeFileSync(join(release, 'VERSION'), 'abc1234\nmarkers=admin-base-capable\n');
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
        `#!/usr/bin/env bash\necho "$*" >> '${join(fx.dir, 'systemctl.log')}'\n[ "$*" = "reload caddy" ] || exit 1\n` +
          `exec '${CADDY}' reload --config '${join(etc, 'Caddyfile')}' --adapter caddyfile --address 127.0.0.1:${spa.admin} --force\n`,
      );
      writeFileSync(join(bin, 'caddy'), `#!/usr/bin/env bash\nexec "\${CADDY_STANDIN_BIN:-${CADDY}}" "$@"\n`);
      for (const f of ['ssh', 'systemctl', 'caddy']) chmodSync(join(bin, f), 0o755);
    });

    /** Runs the script (async: the stand-ins live in this process and must keep answering the probes). */
    function run(file: string, args: string[], extra: Record<string, string> = {}, snippets?: (dir: string) => void): Promise<{ status: number | null; stdout: string; stderr: string }> {
      const ship = join(fx.dir, 'ship');
      rmSync(ship, { recursive: true, force: true });
      mkdirSync(ship);
      writeFileSync(join(ship, 'Caddyfile.ship'), file);
      if (/^import caddy\//m.test(file)) {
        cpSync(SNIPPET_DIR, join(ship, 'caddy'), { recursive: true });
        snippets?.(join(ship, 'caddy'));
      }
      rmSync(join(fx.dir, 'systemctl.log'), { force: true });
      const child = spawn('bash', [join(ROOT, 'scripts/deploy-caddy.sh'), ...args], {
        cwd: ROOT,
        env: {
          ...caddyEnv(etc), PATH: `${bin}:${process.env['PATH']}`, DEPLOY_HOST: 'test', CADDYFILE: join(ship, 'Caddyfile.ship'), CADDY_ETC: etc,
          PLATFORM_HOST: 'ecms.localhost', PROBE_CENTER: 'uidemo.ecms.localhost', PROBE_SCHEME: 'http', PROBE_PORT: String(spa.port),
          RELEASE_DIR: release, SITE_UPSTREAM: `127.0.0.1:${up.sitePort}`, CADDY_ENV_FILE: join(fx.dir, 'caddy.env'), ...extra,
        },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (c: Buffer) => (stdout += c.toString()));
      child.stderr.on('data', (c: Buffer) => (stderr += c.toString()));
      return new Promise((ok) => child.on('close', (status) => ok({ status, stdout, stderr })));
    }
    const deploy = (file: string, ...args: string[]) => run(file, args);
    const opts = () => ({ port: spa.port, admin: spa.admin, api: up.apiPort, site: up.sitePort, fx, dir: etc });
    const good = () => localCaddyfile(CADDYFILE, { ...opts(), state: 'platform_spa' });
    const m10 = () => localCaddyfile(CADDYFILE, { ...opts(), state: 'platform_site' });
    /** The same rules in ONE file (the snippets inlined), as before the split: no caddy/ directory ships with it. */
    const singleFile = (src: string) => src.replace(/^import caddy\/(\S+)$/gm, (_l, f: string) => SNIPPETS.get(f)!);
    /** A single-file Caddyfile from before Release 0: no /__site block, no robots.txt, no www block, no /files, no preview. */
    const older = () =>
      singleFile(good())
        .replaceAll('\timport site_internal\n', '')
        .replaceAll('\timport robots_disallow\n', '')
        .replaceAll('\timport files {args[3]}\n', '')
        .replaceAll('\timport preview {args[0]}\n', '')
        .replace(/\n# www: [\s\S]*?\n\}\n/, '\n');

    it('--dry-run validates, runs the pre-flight and shows the diff of the file AND the snippets; nothing swapped', async () => {
      const before = live();
      const r = await run(good().replace('roll_keep 5', 'roll_keep 9'), ['--dry-run'], {}, (d) => {
        writeFileSync(join(d, 'files.caddy'), readFileSync(join(d, 'files.caddy'), 'utf8').replace('max-age=300', 'max-age=600'));
      });
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.stdout).toContain('valid');
      expect(r.stdout).toContain('+\t\t\troll_keep 9');
      expect(r.stdout).toContain('+\t\theader Cache-Control "public, max-age=600"');
      expect(live()).toBe(before);
      expect(calls()).toEqual([]);
      expect(leftovers()).toEqual([]);
    });

    it('a good set: file and snippets backed up, swapped, reloaded, every probe passes; the run is logged on the "VPS"', async () => {
      const shipped = good().replace('roll_keep 5', 'roll_keep 6');
      const before = live();
      const r = await deploy(shipped);
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.stdout).not.toContain('✗');
      for (const probe of ['✓ center / (SPA)', '✓ center /admin/login (SPA)', '✓ platform GET /__site/purge', '✓ center /robots.txt', '✓ www → 308',
        '✓ platform /files/ miss → 404', '✓ center /files/*.svg → 404', '✓ platform /__preview/x (API, noindex)', '✓ platform GET /__site/health/.. (as sent)',
        '✓ center GET /__site/health/.. (as sent)']) {
        expect(r.stdout).toContain(probe);
      }
      expect(r.stdout).toMatch(/✓ hashed \/main-44L3RM36\.js immutable/);
      expect(live()).toBe(shipped);
      expect(calls()).toEqual(['reload caddy']);
      expect(backups()).toHaveLength(1);
      expect(backups()[0]).toMatch(/^Caddyfile\.bak-\d{14}$/);
      expect(readFileSync(join(etc, backups()[0]!), 'utf8')).toBe(before);
      expect(leftovers().filter((f) => f.startsWith('caddy.bak-'))).toEqual([backups()[0]!.replace('Caddyfile', 'caddy')]);
      expect(logs()).toHaveLength(1);
      expect(readFileSync(join(etc, logs()[0]!), 'utf8')).toContain('✓ platform GET /__site/purge');
      clean();
    });

    it('a set whose probes fail (the platform block lost its /__site rule): restored and reloaded, exit 1', async () => {
      const before = live();
      const r = await deploy(good().replace('\timport site_internal\n', ''));
      expect(r.status, r.stdout + r.stderr).toBe(1);
      expect(r.stdout).toContain('✗ platform GET /__site/purge (200)');
      expect(r.stdout).toContain('✓ center GET /__site/purge');
      expect(r.stdout).toContain('restored and reloaded');
      expect(live()).toBe(before);
      expect(liveSnippets()).toBe(SNIPPETS.get('files.caddy'));
      expect(calls()).toEqual(['reload caddy', 'reload caddy']);
      // the restored config is the one running
      expect((await get(spa.port, 'ecms.localhost', '/__site/purge')).status).toBe(404);
      clean();
    });

    it('a broken snippet: refused by caddy validate, nothing touched, nothing left behind', async () => {
      const before = live();
      const r = await run(good(), [], {}, (d) => writeFileSync(join(d, 'api.caddy'), readFileSync(join(d, 'api.caddy'), 'utf8').replace('flush_interval -1', 'flush_nope -1')));
      expect(r.status).not.toBe(0);
      expect(r.stdout).toContain('INVALID: nothing changed');
      expect(live()).toBe(before);
      expect(calls()).toEqual([]);
      expect(leftovers()).toEqual([]);
    });

    it('an older single-file Caddyfile ships: the snippet directory goes (backed up), its feature probes are skipped', async () => {
      beforeOlder = live();
      const r = await deploy(older());
      expect(r.status, r.stdout + r.stderr).toBe(0);
      for (const rule of ['/__site/*', 'robots.txt', 'www', '/files/*', '/__preview/*']) {
        expect(r.stdout).toContain(`- ${rule} probes skipped: the shipped set has no ${rule} rule`);
      }
      expect(r.stdout).toContain('✓ center /r/x (noindex)');
      expect(r.stdout).not.toContain('✗');
      expect(live()).toBe(older());
      expect(liveSnippets(), r.stdout).toBeNull();
    });

    it('--rollback <backup>: the backup and its snippets go back the same way (validated, backed up, probed)', async () => {
      const [backup] = backups();
      expect(backup).toBeDefined();
      const r = await run('', ['--rollback', backup!]);
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.stdout).toContain(`rollback: test:${etc}/${backup}`);
      expect(r.stdout).toContain('✓ platform GET /__site/purge');
      expect(live()).toBe(beforeOlder);
      expect(liveSnippets()).toBe(SNIPPETS.get('files.caddy'));
      expect(calls()).toEqual(['reload caddy']);
      // the single file it replaced is backed up too (without a snippet directory: it had none)
      expect(backups()).toHaveLength(2);
      expect(backups().map((f) => readFileSync(join(etc, f), 'utf8'))).toContain(older());
      expect(leftovers().filter((f) => f.startsWith('caddy.bak-'))).toHaveLength(1);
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

    it('M1.0 pre-flight: refused while the live release is not admin-base-capable, or ecms-site does not answer `/`', async () => {
      const before = live();
      writeFileSync(join(release, 'VERSION'), 'abc1234\nmarkers=\n');
      let r = await deploy(m10());
      expect(r.status).toBe(1);
      expect(r.stdout).toMatch(/REFUSED: this set redirects the console's old paths to \/admin, but the live release .* is not admin-base-capable/);
      writeFileSync(join(release, 'VERSION'), 'abc1234\nmarkers=admin-base-capable\n');
      // the set's ecms-site route dials another address than the one the pre-flight would check
      r = await run(m10(), [], { SITE_UPSTREAM: '127.0.0.1:1' });
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('REFUSED: this set routes the platform to ecms-site, but not at 127.0.0.1:1 (SITE_UPSTREAM)');
      up.siteHome.status = 503; // the p1-0 skeleton answers every page with 503
      r = await deploy(m10());
      expect(r.status).toBe(1);
      expect(r.stdout).toContain(`REFUSED: this set routes the platform to ecms-site, but 127.0.0.1:${up.sitePort} answers ecms.localhost/ with HTTP 503`);
      up.siteHome.status = 200;
      expect(live()).toBe(before);
      expect(calls()).toEqual([]);
      expect(leftovers()).toEqual([]);
    });

    it('the M1.0 switch ships: platform `/` is ecms-site\'s, old console paths 308, /downloads stays the SPA; then back', async () => {
      const r = await deploy(m10());
      expect(r.status, r.stdout + r.stderr).toBe(0);
      for (const probe of ['pre-flight: ecms-site answers ecms.localhost/ (200 HTML)', '✓ platform / (ecms-site)', '✓ platform /site.css', '✓ platform /m/tenant → 308 /admin/m/tenant',
        '✓ platform /downloads (SPA)', '✓ platform /robots.txt (ecms-site)', '✓ center /robots.txt', '✓ platform /admin/login (SPA)', '✓ platform POST /__site/purge']) {
        expect(r.stdout).toContain(probe);
      }
      expect(r.stdout).not.toContain('✗');
      expect((await get(spa.port, 'ecms.localhost', '/')).headers['x-ecms-renderer']).toBe('site');
      // Caddy first: the rollback takes the 308s and the ecms-site routes away again
      const back = await run('', ['--rollback', backups()[0]!]);
      expect(back.status, back.stdout + back.stderr).toBe(0);
      expect((await get(spa.port, 'ecms.localhost', '/')).body).toContain('<ecms-root>');
      clean();
    });

    it('wildcard TLS on a Caddy without caddy-dns/cloudflare: refused by validate, nothing changed', async () => {
      const before = live();
      const on = good().replace('# import caddy/wildcard-tls.caddy', 'import caddy/wildcard-tls.caddy');
      const r = await deploy(on);
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('module not registered: dns.providers.cloudflare');
      expect(r.stdout).toContain('INVALID: nothing changed');
      expect(live()).toBe(before);
      expect(leftovers()).toEqual([]);
    });

    it.skipIf(!existsSync(join(ROOT, '.tmp/caddy-cf-bin/caddy')))('wildcard TLS on the Cloudflare build: no token → refused; a token is never printed', async () => {
      const before = live();
      const on = good().replace('# import caddy/wildcard-tls.caddy', 'import caddy/wildcard-tls.caddy');
      const cf = { CADDY_STANDIN_BIN: join(ROOT, '.tmp/caddy-cf-bin/caddy') };
      rmSync(join(fx.dir, 'caddy.env'), { force: true });
      let r = await run(on, [], cf);
      expect(r.status).toBe(1);
      expect(r.stdout).toContain(`REFUSED: this set has wildcard TLS, but ${join(fx.dir, 'caddy.env')} has no CF_API_TOKEN`);
      // a token of the wrong shape: the provider names it in its error; the script must not
      writeFileSync(join(fx.dir, 'caddy.env'), 'CF_API_TOKEN=not-a-real-token-123\n');
      r = await run(on, ['--dry-run'], cf);
      expect(r.stdout + r.stderr).not.toContain('not-a-real-token-123');
      expect(r.stdout).toContain("API token '<redacted>'"); // the provider refuses it when the config loads
      expect(r.stdout).toContain('INVALID: nothing changed');
      rmSync(join(fx.dir, 'caddy.env'), { force: true });
      expect(live()).toBe(before);
      expect(leftovers()).toEqual([]);
    });

    it('the connection drops after the first line: the remote part still runs to the end (probes, restore) and logs it', async () => {
      const before = live();
      const r = await run(good().replace('\timport site_internal\n', ''), [], { SSH_MODE: 'drop' });
      expect(r.status).toBe(255);
      expect(r.stdout).not.toContain('restored'); // nothing reached the caller after the drop...
      await waitFor(async () => logs().length === 1 && readFileSync(join(etc, logs()[0]!), 'utf8').includes('restored and reloaded'), 30_000);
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
      expect(leftovers()[0]).toMatch(/^ship-\d{14}$/);
      clean();
    });
  });
});
