/**
 * A real Caddy for the specs (scripts/test/{caddy,caddy-center-site}.spec.ts): the pinned binary (CADDY_BIN, else
 * .tmp/caddy-bin/caddy — docs/OPS.md §4.6 — else `caddy` on PATH), the production Caddyfile rewritten for plain http on
 * local ports in front of stand-ins, its adapted (effective) routes, and plain HTTP requests with any Host.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';

export const ROOT = resolve(__dirname, '../../..');
export const DEPLOY = join(ROOT, 'deploy');
export const SNIPPET_DIR = join(DEPLOY, 'caddy');
export const CADDYFILE = readFileSync(join(DEPLOY, 'Caddyfile'), 'utf8');
export const SNIPPET_FILES = readdirSync(SNIPPET_DIR).filter((f) => f.endsWith('.caddy')).sort();
export const SNIPPETS = new Map(SNIPPET_FILES.map((f) => [f, readFileSync(join(SNIPPET_DIR, f), 'utf8')]));
export const ALL_SNIPPETS = [...SNIPPETS.values()].join('\n');
export const LOCAL_CADDYFILE = readFileSync(join(DEPLOY, 'local-caddy/Caddyfile'), 'utf8');

/** The two states of the center-site switch (docs/OPS.md §4.7): Release 0's centers, or the centers' websites. */
export type CenterWord = 'center' | 'center_site';
const CENTERS_BLOCK = /^\(centers\) \{\n\timport prod (center_site|center)\n\}$/m;
/** The word deploy/Caddyfile's `(centers)` ships: the state production runs. */
export const COMMITTED_CENTERS: CenterWord = (() => {
  const m = CENTERS_BLOCK.exec(CADDYFILE);
  if (!m) throw new Error('deploy/Caddyfile has no `(centers) { import prod center|center_site }`');
  return m[1] as CenterWord;
})();
/**
 * `src` with its `(centers)` switch set to `word` — either state, built from the committed file whatever word it ships
 * (the same text for that word; never a silent no-op: a file without the block throws).
 */
export function withCenters(src: string, word: CenterWord): string {
  if (!CENTERS_BLOCK.test(src)) throw new Error('no `(centers)` block to switch');
  return src.replace(CENTERS_BLOCK, `(centers) {\n\timport prod ${word}\n}`);
}

/** The production arguments of `(prod)`, in the order of caddy/common.caddy. */
export const PROD_ARGS = ['127.0.0.1:3000', '127.0.0.1:3001', '/srv/ecms/current/web', '/var/lib/ecms/files', '/srv/ecms/downloads', '/etc/caddy/caddy/static'];
export const PROD_LINE = `import {args[0]} ${PROD_ARGS.join(' ')}`;
/** Phase 7: production's console origin, `(prod_marketing)`'s seventh argument (the console paths' 308 target). */
export const PROD_CONSOLE_ORIGIN = 'https://admin.ecms.tadreb.live';
/** `(prod_marketing)`: the marketing state with production's arguments and the console's origin. */
export const PROD_MARKETING_LINE = `import platform_marketing ${PROD_ARGS.join(' ')} ${PROD_CONSOLE_ORIGIN}`;

/**
 * The platform block's state (docs/OPS.md §4.2, §4.8): Release 0's SPA, M1.0's site with the console under /admin, or
 * Phase 7's marketing host (the console on its own host).
 */
export type PlatformState = 'platform_spa' | 'platform_site' | 'platform_marketing';
/** The platform block's import line of a state. */
const platformLine = (state: PlatformState): string => (state === 'platform_marketing' ? '\timport prod_marketing' : `\timport prod ${state}`);
const PLATFORM_LINE_RE = /^\timport (?:prod platform_(?:spa|site)|prod_marketing)$/m;
/** The state deploy/Caddyfile's platform block ships. */
export const COMMITTED_PLATFORM: PlatformState = (() => {
  const m = PLATFORM_LINE_RE.exec(CADDYFILE);
  if (!m) throw new Error('deploy/Caddyfile has no platform import line (import prod platform_spa|platform_site, or import prod_marketing)');
  return m[0] === '\timport prod_marketing' ? 'platform_marketing' : (m[0].slice('\timport prod '.length) as PlatformState);
})();
/** `src` with its platform block in `state` (built from the committed file whatever it ships; never a silent no-op). */
export function withPlatform(src: string, state: PlatformState): string {
  if (!PLATFORM_LINE_RE.test(src)) throw new Error('no platform import line to switch');
  return src.replace(PLATFORM_LINE_RE, platformLine(state));
}
const CONSOLE_BLOCK_RE = /\n(?:#[^\n]*\n)*admin\.ecms\.tadreb\.live \{\n[\s\S]*?\n\}\n/;
/** Whether `src` has the console's own block (Phase 7). */
export const hasConsoleBlock = (src: string): boolean => CONSOLE_BLOCK_RE.test(src);
/** `src` without the console's block and its comment (the sets before Phase 7's R2 step 2). */
export function withoutConsoleBlock(src: string): string {
  if (!hasConsoleBlock(src)) throw new Error('no console block to remove');
  return src.replace(CONSOLE_BLOCK_RE, '\n');
}
/** The SPA's CSP as Release 0 shipped it (and every release before Phase 5's inbox). */
export const SPA_CSP_RELEASE0 = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'";
/** Phase 5 (W2): the inbox plays voice notes and videos from blobs — the one directive the SPA's CSP gained. */
export const SPA_CSP_MEDIA_SRC = "media-src 'self' blob:; ";
/**
 * The SPA's CSP: common.caddy's `?` default (ecms-site's fallback answers and Caddy's own fail-open carry it) — while
 * ECMS_MEDIA_ORIGIN is unset or empty (its `@spaCspPlain` branch): Release 0's plus `media-src 'self' blob:`.
 */
export const SPA_CSP = SPA_CSP_RELEASE0.replace("img-src 'self' data: blob:; ", `img-src 'self' data: blob:; ${SPA_CSP_MEDIA_SRC}`);
/**
 * The SPA's CSP with the media CDN's origin in img-src (ECMS_MEDIA_ORIGIN set: the `@spaCspMedia` branch; Phase 5) and,
 * Phase 7 (P7-C), in media-src (the console plays the platform's MP4s from the CDN).
 */
export const spaCspWith = (origin: string): string => SPA_CSP.replace("img-src 'self' data: blob:", `img-src 'self' data: blob: ${origin}`).replace("media-src 'self' blob:", `media-src 'self' blob: ${origin}`);
/** A snippet's `header @<matcher> [?]Content-Security-Policy "…"` value. */
export function cspOf(text: string, matcher: string): string {
  const m = new RegExp(`^\\s*header @${matcher} \\??Content-Security-Policy "([^"]+)"$`, 'm').exec(text);
  if (!m) throw new Error(`no header @${matcher} Content-Security-Policy`);
  return m[1]!;
}

/** A snippet's body, from whichever file defines it. */
export function snippet(name: string): string {
  const m = new RegExp(`^\\(${name}\\) \\{\\n([\\s\\S]*?)^\\}`, 'm').exec(ALL_SNIPPETS);
  if (!m) throw new Error(`no snippet (${name})`);
  return m[1]!;
}

/** The site blocks (address line → body), outside the snippets and the global options. */
export function siteBlocks(src: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of src.matchAll(/^([^\s#({][^\n]*?) \{\n([\s\S]*?)^\}/gm)) out.set(m[1]!.trim(), m[2]!);
  return out;
}

/** The paths of a `@name path …` matcher. */
export function matcherPaths(text: string, name: string): string[] {
  const m = new RegExp(`@${name} path (.+)$`, 'm').exec(text);
  if (!m) throw new Error(`no @${name} path matcher`);
  return m[1]!.trim().split(/\s+/);
}

/** One concrete path for a Caddy-style pattern ('/x' exact, '/x/*' under, '/x*' prefix). */
export const sample = (p: string): string => (p.endsWith('/*') ? p.slice(0, -1) + 'probe' : p.endsWith('*') ? p.slice(0, -1) : p);

/** The SPA's top-level routes as root paths (app.routes.ts, the shell's children, ADMIN_ROUTES, CONTENT_ROUTES). */
export function spaRoutePaths(): string[] {
  const files = ['apps/web/src/app/app.routes.ts', 'apps/web/src/app/features/admin/admin.routes.ts'];
  const paths = files.flatMap((f) => [...readFileSync(join(ROOT, f), 'utf8').matchAll(/\bpath: '([^']*)'/g)].map((m) => m[1]!));
  return [...new Set(paths.filter((p) => p !== '**').map((p) => '/' + p.replace(/:[A-Za-z]+/g, 'x')))];
}

export function findCaddy(): string | null {
  const candidates = [process.env['CADDY_BIN'], join(ROOT, '.tmp/caddy-bin/caddy')].filter((c): c is string => !!c);
  for (const c of candidates) if (existsSync(c)) return c;
  const which = spawnSync('bash', ['-c', 'command -v caddy'], { encoding: 'utf8' });
  return which.status === 0 ? which.stdout.trim() : null;
}
export const CADDY = findCaddy();

/**
 * Caddy keeps its state (autosave, storage) under XDG dirs: the temp dir's, never the developer's home. The media CDN
 * variables (/etc/caddy/caddy.env in production, Phase 5), the learning switch and bucket's origins (Phase 9) and the
 * app's well-known directory (Phase 8, ECMS_APP_LINKS_DIR) are unset unless `extra` sets them.
 */
export const caddyEnv = (dir: string, extra: Record<string, string> = {}) => {
  const {
    ECMS_MEDIA_ORIGIN: _o, ECMS_MEDIA_CDN: _c, ECMS_LEARNING: _l, ECMS_LEARN_S3_ORIGIN: _ls, ECMS_LEARN_CDN_ORIGIN: _lc, ECMS_APP_LINKS_DIR: _al, ...outer
  } = process.env;
  return { ...outer, XDG_DATA_HOME: join(dir, 'xdg-data'), XDG_CONFIG_HOME: join(dir, 'xdg-config'), ...extra };
};
/**
 * Phase 8: the «ECMS Pro» app's well-known files (common.caddy `@appLinks`) — one route on every host that imports
 * (common), whose expression is false while ECMS_APP_LINKS_DIR is unset (as in every comparison with Release 0): left out
 * of those comparisons and checked on their own (caddy.spec.ts).
 */
export const APP_LINKS_MARKER = '"name":"appLinks"';

export function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createNetServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
  });
}

export interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
  /** the body's bytes as sent (no decoding) */
  raw: Buffer;
  /** milliseconds until the answer ended */
  ms: number;
}
export function get(port: number, host: string, path: string, method = 'GET', headers: Record<string, string> = {}): Promise<Reply> {
  const t0 = Date.now();
  return new Promise((ok, fail) => {
    // a new connection each time (no keep-alive pool): a Caddy restarted between two requests is never met through a
    // socket of the one before
    const req = request({ host: '127.0.0.1', port, path, method, headers: { Host: host, ...headers }, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        ok({ status: res.statusCode!, headers: res.headers, body: raw.toString('utf8'), raw, ms: Date.now() - t0 });
      });
    });
    req.on('error', fail);
    req.end();
  });
}

export async function waitFor(check: () => Promise<boolean>, ms = 10_000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out');
}

/** A configuration directory as on the VPS: Caddyfile + caddy/ (the snippets, the static pages). */
export function writeConfDir(dir: string, caddyfile: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'Caddyfile'), caddyfile);
  rmSync(join(dir, 'caddy'), { recursive: true, force: true });
  cpSync(SNIPPET_DIR, join(dir, 'caddy'), { recursive: true });
}

/** Where the rewritten Caddyfile sends what production sends to its upstreams and directories. */
export interface LocalTargets {
  port: number;
  admin: number;
  api: number;
  site: number;
  web: string;
  files: string;
  downloads: string;
  dir: string;
}
/**
 * The production Caddyfile for plain http on 127.0.0.1:`port`: platform ecms.localhost, admin.ecms.localhost (the
 * console's block, Phase 7), www.ecms.localhost, any other host a center (the `https://` block); `(prod)`'s and
 * `(prod_marketing)`'s arguments moved to the stand-ins and the fixture (the console origin becomes
 * https://admin.ecms.localhost), the log to `dir`. The snippets ship unchanged (they hold no production value). `state` /
 * `centers` flip the two switches, `console: false` drops the console's block (left out: as `src` ships).
 */
export function localCaddyfile(src: string, o: LocalTargets & { state?: PlatformState; centers?: CenterWord; console?: boolean }): string {
  let out = o.state ? withPlatform(src, o.state) : src;
  if (o.console === false) out = withoutConsoleBlock(out);
  out = out
    .replace(/^\{\n[\s\S]*?\n\}\n/, `{\n\tadmin 127.0.0.1:${o.admin}\n\tauto_https off\n}\n`)
    .replaceAll(PROD_ARGS.join(' '), `127.0.0.1:${o.api} 127.0.0.1:${o.site} ${o.web} ${o.files} ${o.downloads} ${join(o.dir, 'caddy/static')}`)
    .replaceAll('ecms.tadreb.live', 'ecms.localhost')
    .replace(/^ecms\.localhost \{$/m, `http://ecms.localhost:${o.port} {`)
    .replace(/^admin\.ecms\.localhost \{$/m, `http://admin.ecms.localhost:${o.port} {`)
    .replace(/^www\.ecms\.localhost \{$/m, `http://www.ecms.localhost:${o.port} {`)
    .replace(/^https:\/\/ \{$/m, `http://:${o.port} {`)
    .replace(/\ttls \{\n\t\ton_demand\n\t\}\n/, '')
    .replaceAll('/var/log/caddy/ecms.log', join(o.dir, 'access.log'));
  if (o.centers) out = withCenters(out, o.centers);
  return out;
}

export interface Running {
  dir: string;
  port: number;
  admin: number;
  proc: ChildProcess;
}
export async function runCaddy(dir: string, caddyfile: string, port: number, admin: number, readyHost = 'ecms.localhost', env: Record<string, string> = {}): Promise<Running> {
  writeConfDir(dir, caddyfile);
  const proc = spawn(CADDY!, ['run', '--config', join(dir, 'Caddyfile'), '--adapter', 'caddyfile'], { stdio: 'ignore', env: caddyEnv(dir, env) });
  await waitFor(async () => (await get(port, readyHost, '/api/public/health').catch(() => ({ status: 0 }))).status > 0);
  return { dir, port, admin, proc };
}

export interface AdaptedRoute {
  match?: Record<string, unknown>[];
  handle?: ({ handler: string; routes?: AdaptedRoute[] } & Record<string, unknown>)[];
}
export interface AdaptedServer {
  listen: string[];
  routes: AdaptedRoute[];
  errors?: { routes: AdaptedRoute[] };
}
export interface Adapted {
  apps: { http: { servers: Record<string, AdaptedServer & Record<string, unknown>> }; tls?: unknown };
  logging?: unknown;
}
/** `caddy adapt` of a Caddyfile written into `dir` (with the snippet directory next to it). */
export function adapt(dir: string, caddyfile: string, env: Record<string, string> = {}): Adapted {
  writeConfDir(dir, caddyfile);
  return JSON.parse(execFileSync(CADDY!, ['adapt', '--config', join(dir, 'Caddyfile'), '--adapter', 'caddyfile'], { encoding: 'utf8', env: caddyEnv(dir, env) })) as Adapted;
}

/** The :443 server's top-level route of `host` (null: the catch-all, i.e. the centers' block). */
function topRoute(routes: AdaptedRoute[], host: string | null): AdaptedRoute | undefined {
  return routes.find((r) => (host ? (r.match ?? []).some((m) => (m['host'] as string[] | undefined)?.includes(host)) : !r.match));
}
const server443 = (cfg: Adapted) => Object.values(cfg.apps.http.servers).find((s) => s.listen.includes(':443'))!;

/**
 * One host's effective routes, one line per route (indented by depth), in the order Caddy runs them: what a request
 * meets. Group names and file_server's `hide` list (the config files' own paths) are left out: they differ by layout.
 * `errors`: the host's error routes (handle_errors) instead.
 */
/**
 * A reverse_proxy handler without the client-address header every hop to the API / ecms-site sets since Cloudflare's
 * proxy (`header_up X-Forwarded-For {client_ip}`, caddy-client-ip.spec.ts pins it): the routes compare as before it.
 */
function withoutClientIpHeader<T extends { handler: string } & Record<string, unknown>>(h: T): T {
  const headers = h.headers as { request?: { set?: Record<string, string[]> } } | undefined;
  const set = headers?.request?.set;
  if (h.handler !== 'reverse_proxy' || JSON.stringify(set?.['X-Forwarded-For']) !== '["{http.vars.client_ip}"]') return h;
  const rest = Object.fromEntries(Object.entries(set!).filter(([k]) => k !== 'X-Forwarded-For'));
  const request = { ...headers!.request, set: Object.keys(rest).length ? rest : undefined };
  if (!request.set) delete request.set;
  const out = { ...h, headers: { ...headers, request: Object.keys(request).length ? request : undefined } } as T & { headers: Record<string, unknown> };
  if (!out.headers.request) delete out.headers.request;
  if (!Object.keys(out.headers).length) delete (out as Record<string, unknown>).headers;
  return out;
}

export function hostRoutes(cfg: Adapted, host: string | null, errors = false): string[] {
  const server = server443(cfg);
  const top = topRoute(errors ? server.errors?.routes ?? [] : server.routes, host);
  if (!errors) expect(top, host ?? 'the catch-all').toBeDefined();
  const lines: string[] = [];
  const walk = (r: AdaptedRoute, depth: string) => {
    for (const h of r.handle ?? []) {
      if (h.handler !== 'subroute') continue;
      for (const sub of h.routes ?? []) {
        const own = { match: sub.match, handle: (sub.handle ?? []).filter((x) => x.handler !== 'subroute').map(withoutClientIpHeader) };
        lines.push(depth + JSON.stringify(own, (k, v: unknown) => (k === 'group' || k === 'hide' ? undefined : v)));
        walk(sub, depth + '  ');
      }
    }
  };
  if (top) walk(top, '');
  return lines;
}

/**
 * Phase 5: the SPA's CSP is a pair of `?` defaults, one per state of ECMS_MEDIA_ORIGIN (/etc/caddy/caddy.env). Unset — as
 * in every comparison with Release 0 — the plain one applies: Release 0's directive (+ the inbox's media-src), now under a matcher that is
 * always true, and so out of the route Caddy merges a host's unmatched header directives into. The markers of those
 * routes (left out of a route-by-route comparison), and the check that they still give Release 0's headers: the merged
 * route plus the plain CSP is Release 0's merged route.
 */
export const SPA_HEADER_MARKERS = ['"Content-Security-Policy":["default-src \'self\'; img-src', '"Referrer-Policy":["strict-origin"]'] as const;
/**
 * Phase 9 «التعلّم»: the centers' learning CSP (common.caddy `(learn_csp)`, center.caddy's fail-open pair) — routes whose
 * expressions are false while the learning origins are unset (as in every comparison with Release 0), left out of those
 * comparisons and checked on their own (scripts/test/caddy-learning.spec.ts).
 */
export const LEARN_CSP_MARKER = '"name":"learnCsp';
/**
 * Phase 9: a center host's effective routes as before Phase 9 — the learning CSP's routes dropped (they hold no
 * sub-route) and the SPA's (spa) back at its old depth: center.caddy's `(center_spa)` wraps it in a catch-all handle of
 * its own (the learning CSP first, then (spa)'s catch-all). Lines of `hostRoutes()`.
 */
export function withoutCenterLearnCsp(lines: string[]): string[] {
  const kept = lines.filter((l) => !l.includes(LEARN_CSP_MARKER));
  const out: string[] = [];
  for (let i = 0; i < kept.length; i++) {
    out.push(kept[i]!);
    if (kept[i] !== '{"handle":[]}') continue;
    let end = i + 1;
    while (end < kept.length && kept[end]!.startsWith('  ')) end++;
    const children = kept.slice(i + 1, end);
    // (center_spa): its only direct child is (spa)'s catch-all handle — unwrap it
    if (children.filter((l) => /^ {2}\S/.test(l)).length === 1 && children[0] === '  {"handle":[]}') {
      out.push(...children.slice(1).map((l) => l.slice(2)));
      i = end - 1;
    }
  }
  return out;
}
export function expectSpaHeadersAsRelease0(r0: string[], now: string[], what: string): void {
  type Route = { match?: { expression?: { expr: string; name: string } }[]; handle: unknown[] };
  const tops = (lines: string[], m: string) => lines.filter((l) => !l.startsWith(' ') && l.includes(m)).map((l) => JSON.parse(l) as Route);
  const [cspRule, headersRule] = SPA_HEADER_MARKERS;
  const r0Headers = tops(r0, headersRule);
  const nowHeaders = tops(now, headersRule);
  const nowCsp = tops(now, cspRule);
  expect(r0Headers, what).toHaveLength(1);
  expect(nowHeaders, what).toHaveLength(1);
  expect(nowCsp.map((r) => r.match?.[0]?.expression), what).toEqual([{ expr: '"" != ""', name: 'spaCspMedia' }, { expr: '"" == ""', name: 'spaCspPlain' }]);
  // the plain CSP is Release 0's but for the inbox's media-src (Phase 5, W2)
  const plain = JSON.parse(JSON.stringify(nowCsp[1]!.handle).replace(SPA_CSP_MEDIA_SRC, '')) as unknown[];
  expect(JSON.stringify(nowCsp[1]!.handle), what).toContain(SPA_CSP_MEDIA_SRC);
  expect({ handle: [...nowHeaders[0]!.handle, ...plain] }, what).toEqual(r0Headers[0]);
}

/**
 * Phase 9 (L-X): `/api/*` still caps a body at 12 MB but takes the local learning store's PUTs up to the largest PDF
 * (api.caddy: two `request_body` routes with exclusive matchers, where Release 0 had one, merged into the proxy's route) —
 * `lines` (of `hostRoutes()`) with them folded back as before. Phase 11 (M1): a third, the platform library's video upload
 * (26 MB on API.platform.cms.mediaVideo alone), folded away the same way.
 */
export function withApiBodyAsBefore(lines: string[]): string[] {
  const learn = '{"match":[{"path":["/api/public/learn-files/*"]}],"handle":[{"handler":"request_body","max_size":50000000}]}';
  // …and their tokens kept out of the access log (p9-int): part of the same learning hunk
  const learnLogSkip = '{"match":[{"path":["/api/public/learn-files/*"]}],"handle":[{"handler":"vars","log_skip":true}]}';
  const video = '{"match":[{"path":["/api/platform/cms/media/video"]}],"handle":[{"handler":"request_body","max_size":26000000}]}';
  const rest = '{"match":[{"not":[{"path":["/api/public/learn-files/*","/api/platform/cms/media/video"]}]}],"handle":[{"handler":"request_body","max_size":12000000}]}';
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const indent = l.slice(0, l.length - l.trimStart().length);
    if (l.trim() === learn || l.trim() === learnLogSkip || l.trim() === video) continue;
    const next = lines[i + 1];
    if (l.trim() === rest && next?.startsWith(`${indent}{"handle":[{"handler":"reverse_proxy"`)) {
      out.push(`${indent}{"handle":[{"handler":"request_body","max_size":12000000},${next.trim().slice('{"handle":['.length)}`);
      i++;
      continue;
    }
    out.push(l);
  }
  return out;
}

/** `lines` without the top-level routes that mention one of `markers`, and their sub-routes. */
/**
 * SEO-A: the SPA's noindex (spa.caddy `(spa_noindex)`: X-Robots-Tag on every HTML answer of the SPA) — one `headers`
 * handler with a response matcher, in a route of its own inside each SPA handle (or merged into another route's
 * handlers) — left out of the comparisons with Release 0 (scripts/test/caddy.spec.ts checks it on its own). Lines of
 * `hostRoutes()`.
 */
export const SPA_NOINDEX_HANDLER = '{"handler":"headers","response":{"require":{"headers":{"Content-Type":["text/html*"]}},"set":{"X-Robots-Tag":["noindex, nofollow"]}}}';
export function withoutSpaNoindex(lines: string[]): string[] {
  const indent = (l: string) => l.length - l.trimStart().length;
  return lines.flatMap((l, i) => {
    if (!l.includes(SPA_NOINDEX_HANDLER)) return [l];
    const out = l.split(`,${SPA_NOINDEX_HANDLER}`).join('').split(`${SPA_NOINDEX_HANDLER},`).join('').split(SPA_NOINDEX_HANDLER).join('');
    // a route of its own (Caddy keeps the header in a route of its own): gone with it, unless it holds sub-routes
    const leaf = !(lines[i + 1] && indent(lines[i + 1]!) > indent(l));
    return out.trim() === '{"handle":[]}' && leaf ? [] : [out];
  });
}

/** SEO-A: the IndexNow key file's route on a center host (center.caddy `@indexNowKey` → ecms-site). */
export const INDEXNOW_KEY_MARKER = '"name":"indexNowKey"';

export function withoutRoutes(lines: string[], markers: string[]): string[] {
  const out: string[] = [];
  let skipping = false;
  for (const l of lines) {
    if (!l.startsWith(' ')) skipping = markers.some((m) => l.includes(m));
    if (!skipping) out.push(l);
  }
  return out;
}
