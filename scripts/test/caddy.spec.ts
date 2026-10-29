/**
 * The production Caddy configuration — deploy/Caddyfile plus its snippets deploy/caddy/*.caddy (docs/SAAS-DESIGN.md
 * §1.2, §8.3; docs/OPS.md §4) — and scripts/deploy-caddy.sh.
 *   - always: the hashed-asset regex against Angular's real output names and the unhashed public/ files; the rules
 *     every host block must carry; the route lists equal @ecms/shared site/paths.ts; the SPA's top-level routes never
 *     overlap the site paths, nor do the files the SPA's build copies; no production value inside a snippet;
 *   - with a Caddy binary (CADDY_BIN, the pinned one in .tmp/caddy-bin/ — docs/OPS.md §4.6 — or `caddy` on PATH): the
 *     adapted routes against the Caddyfile Release 0 shipped (fixtures/Caddyfile.release0: center hosts in the switch-off
 *     state `center` unchanged but for /files/* and the builder's /__preview/* with the fonts' CORS header, the platform
 *     before M1.0 only gains /files/*, /__preview/* and the fonts' CORS header); the
 *     real configuration, rewritten for plain http on local ports, in front of an API stand-in and an ecms-site
 *     stand-in, probed host by host in both M1.0 states, both center-site states (each built from the committed file,
 *     whatever word its `(centers)` ships) and with both upstreams down; then deploy-caddy.sh rehearsed against that
 *     Caddy (an `ssh` stand-in runs the "remote" part here; the live release carries `center-sites` and the ecms-site
 *     stand-in answers a center as production's does): dry run, a good swap, a swap whose probes fail (restored), an
 *     older single-file Caddyfile, a rollback to a backup, an invalid snippet, the M1.0 and center-site pre-flight
 *     refusals and both switches themselves, wildcard TLS on a build without the DNS module, a connection that drops
 *     halfway, a script cut short. The center-site state in depth: caddy-center-site.spec.ts.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import {
  APP_LINK_PATHS, CENTER_NEVER_SITE_PATHS, CENTER_SPA_ROOT_PATHS, CONSOLE_MOVED_PATHS, LEGACY_CONSOLE_PATHS, MARKETING_API_PATHS, MARKETING_SPA_PATHS, MOBILE_APP_ID,
  PLATFORM_SITE_PATHS, SITE_PATHS, SPA_ROOT_PATHS, consoleMovedRedirect, legacyConsoleRedirect, matchesAnyPath,
} from '@ecms/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  APP_LINKS_MARKER, CADDY, CADDYFILE, COMMITTED_CENTERS, COMMITTED_PLATFORM, LEARN_CSP_MARKER, LOCAL_CADDYFILE, PROD_LINE, PROD_MARKETING_LINE, ROOT, SNIPPETS, SNIPPET_DIR, SNIPPET_FILES, SPA_CSP,
  SPA_HEADER_MARKERS, adapt, withApiBodyAsBefore, withoutCenterLearnCsp, withoutSpaNoindex, SPA_NOINDEX_HANDLER, caddyEnv, expectSpaHeadersAsRelease0, freePort, get, hasConsoleBlock, hostRoutes, localCaddyfile as harnessCaddyfile, matcherPaths, runCaddy, sample, siteBlocks,
  snippet, spaRoutePaths, waitFor, withCenters, withPlatform, withoutConsoleBlock, withoutRoutes, writeConfDir, type Adapted, type CenterWord, type PlatformState, type Running,
} from './fixtures/caddy-harness.js';

const DEPLOY = join(ROOT, 'deploy');

/** Names from a production `ng build` (Angular 22, esbuild): hashes of [0-9A-Za-z_-], with `-` and `_` inside. */
const HASHED = [
  'chunk-Bt0fa-qj.js', 'chunk-D_MeeKzo.js', 'chunk-4_zod2HZ.js', 'chunk-CtsQrVqp.js', 'chunk-27SKQGJB.js',
  'main-44L3RM36.js', 'styles-4SWBHYHM.css', 'media/rubik-latin-wght-normal-POJXRJOT.woff2', 'media/rubik-arabic-wght-normal-3Z32PKGB.woff2',
];

/** Every content-hash pattern of the SPA snippets (spa, assets): they must all be the same one. */
function assetPatterns(): string[] {
  return [...SNIPPETS.get('spa.caddy')!.matchAll(/path_regexp (?:\w+ )?`([^`]+)`/g)].map((m) => m[1]!);
}

/** Every snippet's rules, comment lines left out. */
const ALL_RULES = (): string => [...SNIPPETS.values()].join('\n').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

/** The file imports of a Caddyfile, as file names. */
const fileImports = (src: string) => [...src.matchAll(/^import (\S+\.caddy)$/gm)].map((m) => basename(m[1]!));

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? filesUnder(p) : [p];
  });
}

describe('deploy/Caddyfile + deploy/caddy: static rules', () => {
  it('SEO-A: every handle that serves the SPA\'s index.html imports spa_noindex (X-Robots-Tag on its HTML answers only)', () => {
    expect(snippet('spa_noindex').trim()).toBe('header {\n\t\tX-Robots-Tag "noindex, nofollow"\n\t\tmatch {\n\t\t\theader Content-Type text/html*\n\t\t}\n\t}');
    let serving = 0;
    let imports = 0;
    for (const [name, text] of SNIPPETS) {
      const rules = text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
      const n = (rules.match(/rewrite \* \/index\.html|try_files \{path\} \/index\.html/g) ?? []).length;
      const i = (rules.match(/import spa_noindex/g) ?? []).length;
      expect(i, name).toBe(n);
      serving += n;
      imports += i;
    }
    expect([serving, imports]).toEqual([4, 4]); // (spa), (spa_paths), the marketing host's SPA paths, the centers' fail-open
  });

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
    expect([...blocks.keys()].sort()).toEqual(['admin.ecms.tadreb.live', 'ecms.tadreb.live', 'https://', 'www.ecms.tadreb.live']);
    const wildcard = siteBlocks(SNIPPETS.get('wildcard-tls.caddy')!);
    expect([...wildcard.keys()]).toEqual(['*.ecms.tadreb.live']);
    const local = siteBlocks(LOCAL_CADDYFILE);
    expect(local.size).toBe(4); // the platform, the console (Phase 7), www, the centers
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

  it('the portal (Phase 4, Q4-B2): its pages never indexed; its login page — every spelling of a login link — and what it loads never in the access log', () => {
    const common = snippet('common');
    expect(common).toContain('\t@portalPages path /portal /portal/*\n\theader @portalPages X-Robots-Tag "noindex, nofollow"\n');
    expect(common).toContain('\t@portalLogin path /portal/login*\n\tlog_skip @portalLogin\n');
    expect(common).toContain('\t@portalLoginReferer header_regexp Referer (?i)^https?://[^/]+/portal/login\n\tlog_skip @portalLoginReferer\n');
    const re = /^https?:\/\/[^/]+\/portal\/login/i; // the same expression (RE2 and JavaScript agree on it)
    for (const ref of ['https://demo.ecms.tadreb.live/portal/login%23t=x', 'https://school.example.com/Portal/Login?t=x', 'http://demo.ecms.localhost:4450/portal/login']) {
      expect(re.test(ref), ref).toBe(true);
    }
    for (const ref of ['https://demo.ecms.tadreb.live/portal', 'https://demo.ecms.tadreb.live/portal/s/1', 'https://demo.ecms.tadreb.live/admin/portal/login', '/portal/login']) {
      expect(re.test(ref), ref).toBe(false);
    }
    // Phase 5: Meta's webhook — the hook key in the path, the verify token in the handshake's query (api.caddy's /api/* block)
    expect(snippet('api')).toContain('\t\t@waHook path /api/public/wa/hook/*\n\t\tlog_skip @waHook\n');
    // api.caddy no longer promises a rule "when it is routed": it is here
    expect(snippet('api')).not.toContain('when it is routed');
  });

  it('Phase 8: the app\'s well-known files — APP_LINK_PATHS on every host, from ECMS_APP_LINKS_DIR, JSON, an hour, no redirect; off while unset', () => {
    const common = snippet('common');
    // the matcher: exactly APP_LINK_PATHS, and only while the variable is set; an `invoke` (Caddy runs it before every
    // handle block, and it adds no handle to the ones Caddy sorts by path)
    expect(common).toContain(
      `\t@appLinks {\n\t\tpath ${APP_LINK_PATHS.join(' ')}\n\t\texpression \`"{$ECMS_APP_LINKS_DIR}" != ""\`\n\t}\n\tinvoke @appLinks app_links\n`,
    );
    expect(common).not.toMatch(/^\s*handle @appLinks/m);
    // the named route (top level of common.caddy): the directory, the file named from the path, JSON, an hour
    const named = /^&\(app_links\) \{\n([\s\S]*?)^\}/m.exec(SNIPPETS.get('common.caddy')!)?.[1];
    expect(named).toBe(
      '\troot * "{$ECMS_APP_LINKS_DIR}"\n'
      + '\t@aasa path /.well-known/apple-app-site-association\n\trewrite @aasa /apple-app-site-association\n'
      + '\t@assetLinks path /.well-known/assetlinks.json\n\trewrite @assetLinks /assetlinks.json\n'
      + '\theader Content-Type application/json\n\theader Cache-Control "public, max-age=3600"\n\tfile_server\n',
    );
    // the only place the variable is read, and the only well-known rules of the snippets (the matcher's two paths, the
    // named route's two)
    expect(ALL_RULES().match(/\{\$ECMS_APP_LINKS_DIR\}/g)).toHaveLength(2);
    expect(ALL_RULES().match(/\.well-known/g)).toHaveLength(4);
    // reserved on both kinds of host (never an SPA path, a site page or a CMS page)
    for (const p of APP_LINK_PATHS) {
      expect(PLATFORM_SITE_PATHS as readonly string[], p).toContain(p);
      expect(CENTER_NEVER_SITE_PATHS as readonly string[], p).toContain(p);
      expect(matchesAnyPath(SITE_PATHS, p), p).toBe(false);
      expect(matchesAnyPath([...SPA_ROOT_PATHS, ...CENTER_SPA_ROOT_PATHS, ...MARKETING_SPA_PATHS], p), p).toBe(false);
    }
  });

  it('Phase 8: the well-known templates are the app\'s (MOBILE_APP_ID), valid JSON, each id a placeholder until R3 or a real one', () => {
    const dir = join(SNIPPET_DIR, 'static/well-known');
    expect(readdirSync(dir).sort()).toEqual(APP_LINK_PATHS.map((p) => basename(p)).sort());
    const aasa = JSON.parse(readFileSync(join(dir, 'apple-app-site-association'), 'utf8')) as { applinks: { details: { appIDs: string[]; components: unknown[] }[] } };
    expect(Object.keys(aasa)).toEqual(['applinks']);
    expect(aasa.applinks.details).toHaveLength(1);
    const [team, ...app] = aasa.applinks.details[0]!.appIDs[0]!.split('.');
    expect(aasa.applinks.details[0]!.appIDs).toHaveLength(1);
    expect(app.join('.')).toBe(MOBILE_APP_ID);
    expect(team === '__APPLE_TEAM_ID__' || /^[A-Z0-9]{10}$/.test(team!), team).toBe(true);
    // the staff login link (its token only in the fragment), the poster's /app and the kiosk pairing's /app/pair
    expect(aasa.applinks.details[0]!.components).toEqual([{ '/': '/portal/login', '#': 't=*' }, { '/': '/app' }, { '/': '/app/*' }]);
    const links = JSON.parse(readFileSync(join(dir, 'assetlinks.json'), 'utf8')) as { relation: string[]; target: { namespace: string; package_name: string; sha256_cert_fingerprints: string[] } }[];
    expect(links).toHaveLength(1);
    expect(links[0]!.relation).toEqual(['delegate_permission/common.handle_all_urls']);
    expect(links[0]!.target.namespace).toBe('android_app');
    expect(links[0]!.target.package_name).toBe(MOBILE_APP_ID);
    // Play App Signing's certificate and the upload key's (internal builds)
    const prints = links[0]!.target.sha256_cert_fingerprints;
    expect(prints).toHaveLength(2);
    for (const [i, f] of prints.entries()) {
      expect(f === ['__PLAY_APP_SIGNING_SHA256__', '__UPLOAD_KEY_SHA256__'][i] || /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f), f).toBe(true);
    }
  });

  it('www → 308 to the platform host; X-Frame-Options is a default the upstream may override; robots.txt disallows all', () => {
    expect(siteBlocks(CADDYFILE).get('www.ecms.tadreb.live')).toContain('redir https://ecms.tadreb.live{uri} 308');
    // each `?` default is its own directive: in one `header { }` block they would apply only when ALL are absent
    const common = snippet('common');
    for (const field of ['X-Frame-Options', 'Referrer-Policy']) {
      expect(common).toMatch(new RegExp(`^\\theader \\?${field} "`, 'm'));
    }
    // the CSP (Phase 5): one `?` default per state of ECMS_MEDIA_ORIGIN, each its own directive too (caddy-media.spec.ts)
    expect(common).toContain(`header @spaCspPlain ?Content-Security-Policy "${SPA_CSP}"`);
    expect(common).toMatch(/^\theader @spaCspMedia \?Content-Security-Policy "/m);
    for (const [file, src] of [['Caddyfile', CADDYFILE], ...SNIPPETS] as const) {
      expect(src, file).not.toMatch(/^\s*\?/m);
      // only as a `?` default; the fallbacks set their own (error routes run without common.caddy's headers): the
      // platform's static page, the centers' fail-open to the SPA
      const fixed = src.match(/^\s*X-Frame-Options "DENY"$/gm) ?? [];
      // platform.caddy: the static page's error route of platform_site and of platform_marketing (Phase 7)
      expect(fixed, file).toHaveLength(file === 'platform.caddy' ? 2 : file === 'center.caddy' ? 1 : 0);
    }
    expect(snippet('platform_site')).toMatch(/handle_errors 502 503 504 \{[\s\S]*X-Frame-Options "DENY"[\s\S]*\}/);
    expect(snippet('platform_marketing')).toMatch(/handle_errors 502 503 504 \{[\s\S]*X-Frame-Options "DENY"[\s\S]*\}/);
    expect(snippet('center_site')).toMatch(/handle_errors 502 503 504 \{[\s\S]*X-Frame-Options "DENY"[\s\S]*\}/);
    expect(snippet('robots_disallow')).toMatch(/handle \/robots\.txt \{[\s\S]*?User-agent: \*\n\s*Disallow: \/\n/);
  });

  it('the route lists are @ecms/shared site/paths.ts: SPA_ROOT_PATHS, LEGACY_CONSOLE_PATHS', () => {
    expect(matcherPaths(snippet('spa_paths'), 'spaRoot')).toEqual([...SPA_ROOT_PATHS]);
    expect(matcherPaths(snippet('platform_site'), 'legacyConsole')).toEqual([...LEGACY_CONSOLE_PATHS]);
    expect(snippet('platform_site')).toContain('redir * /admin{uri} 308');
    for (const p of LEGACY_CONSOLE_PATHS) expect(legacyConsoleRedirect(sample(p) + '?q=1')).toBe(`/admin${sample(p)}?q=1`);
  });

  it('Phase 7: the marketing host\'s lists are paths.ts\' MARKETING_SPA_PATHS, MARKETING_API_PATHS and CONSOLE_MOVED_PATHS', () => {
    const m = snippet('platform_marketing');
    expect(matcherPaths(m, 'marketingSpa')).toEqual([...MARKETING_SPA_PATHS]);
    expect(matcherPaths(m, 'marketingApi')).toEqual([...MARKETING_API_PATHS]);
    expect(matcherPaths(m, 'consoleMoved')).toEqual([...CONSOLE_MOVED_PATHS]);
    // every moved path 308s to {args[6]} with the /admin prefix stripped, clearing the old refresh cookie (both names)
    expect(m).toMatch(/handle @consoleMoved \{\n\t\theader \+Set-Cookie "__Host-ecms_rt=; Max-Age=0; Path=\/; Secure; HttpOnly; SameSite=Strict"\n\t\theader \+Set-Cookie "ecms_rt=; Max-Age=0; Path=\/; HttpOnly; SameSite=Strict"\n\t\theader Cache-Control "no-store"\n[^\n]*\n\t\troute \{\n\t\t\turi path_regexp \^\/admin\(\/\|\$\) \/\n\t\t\tredir \* \{args\[6\]\}\{uri\} 308\n\t\t\}\n\t\}/);
    for (const p of CONSOLE_MOVED_PATHS) expect(consoleMovedRedirect(sample(p) + '?q=1', 'https://c'), p).toMatch(/^https:\/\/c\//);
    // the SPA keeps no console path here, and none of its own paths is moved
    for (const p of MARKETING_SPA_PATHS) expect(matchesAnyPath(CONSOLE_MOVED_PATHS, sample(p)), p).toBe(false);
    expect(MARKETING_SPA_PATHS.every((p) => (SPA_ROOT_PATHS as readonly string[]).includes(p))).toBe(true);
    expect(m).not.toContain('/subscription');
    // no API but the allowlist: no (api) import, and the one /api/* handle answers 404 for the rest (and dot segments)
    expect(m).not.toMatch(/import api /);
    expect(m).toMatch(/handle \/api\/\* \{\n\t\t@apiDotSegment expression [^\n]+\n\t\thandle @apiDotSegment \{\n\t\t\theader Cache-Control "no-store"\n\t\t\trespond 404\n/);
    expect(m).toMatch(/\t\thandle \{\n\t\t\theader Cache-Control "no-store"\n\t\t\trespond 404\n\t\t\}\n\t\}/);
    expect(m).toContain('\t@swScript header Service-Worker script\n\thandle @swScript {\n\t\theader Cache-Control "no-store"\n\t\trespond 403\n');
    expect(m).toContain('\t@signupPages path /signup*\n\theader @signupPages Cross-Origin-Opener-Policy "same-origin"\n');
    // the console's own block: the SPA at the root, its old /admin paths stripped, noindex and COOP on every answer
    const c = snippet('platform_console');
    expect(c.startsWith('\tvars ecms_surface console\n')).toBe(true);
    expect(matcherPaths(c, 'consoleOldBase')).toEqual(['/admin', '/admin/*']);
    expect(c).toContain('\thandle @consoleOldBase {\n\t\troute {\n\t\t\turi path_regexp ^/admin(/|$) /\n\t\t\tredir * {uri} 308\n\t\t}\n\t}\n');
    expect(c).toContain('\theader >X-Robots-Tag "noindex, nofollow"\n');
    expect(c).toContain('\theader >Cross-Origin-Opener-Policy "same-origin"\n');
    for (const want of ['import common', 'import api {args[0]}', 'import preview {args[0]}', 'import files {args[3]}', 'import robots_disallow', 'import spa {args[2]}']) {
      expect(c, want).toContain(`\t${want}\n`);
    }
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
    // Phase 7: the marketing state's arguments are production's six plus the console's origin
    expect(CADDYFILE).toContain(`(prod_marketing) {\n\t${PROD_MARKETING_LINE}\n}`);
    const rules = SNIPPET_FILES.filter((f) => f !== 'wildcard-tls.caddy');
    expect(fileImports(CADDYFILE).sort()).toEqual(rules);
    expect(fileImports(LOCAL_CADDYFILE).sort()).toEqual(rules);
    // wildcard TLS stays OFF until the owner supplies the token (docs/OPS.md §4.4)
    expect(CADDYFILE).toMatch(/^# import caddy\/wildcard-tls\.caddy$/m);
    expect(CADDYFILE).not.toMatch(/^import caddy\/wildcard-tls\.caddy$/m);
  });

  it('the M1.0 switch is one word on the platform block, the center-site switch one word in (centers); the front door has no default upstream', () => {
    const platform = siteBlocks(CADDYFILE).get('ecms.tadreb.live')!;
    // the platform's state: one import line (Phase 7 adds `import prod_marketing`, the console switch, docs/OPS.md §4.8)
    expect(platform.match(/^\timport (prod platform_(spa|site)|prod_marketing)$/gm)).toHaveLength(1);
    expect(platform.match(/^\timport /gm)).toHaveLength(3); // site_internal, the state, access_log
    // the console's own block (Phase 7): its own certificate (no tls / on_demand), the console snippet
    const consoleBlock = siteBlocks(CADDYFILE).get('admin.ecms.tadreb.live')!;
    expect(consoleBlock).toBe('\timport site_internal\n\timport prod platform_console\n\timport access_log\n');
    expect(hasConsoleBlock(CADDYFILE)).toBe(true);
    expect(COMMITTED_PLATFORM).toBe('platform_marketing');
    const local = siteBlocks(LOCAL_CADDYFILE);
    expect(local.get('http://admin.ecms.localhost:{$ECMS_DOOR_PORT}')).toBe('\timport site_internal\n\timport local platform_console\n\timport access_log\n');
    expect(local.get('http://ecms.localhost:{$ECMS_DOOR_PORT}')).toContain('\timport local_{$ECMS_PLATFORM:platform_marketing}\n');
    expect(LOCAL_CADDYFILE).toContain('import platform_marketing {$ECMS_API} {$ECMS_SITE} {$ECMS_WEB} {$ECMS_FILES} {$ECMS_DOWNLOADS} {$ECMS_STATIC} {$ECMS_CONSOLE_ORIGIN}');
    // every center block takes its state from (centers), the wildcard one too: one word switches them all
    expect(siteBlocks(CADDYFILE).get('https://')).toContain('\timport centers\n');
    expect(siteBlocks(SNIPPETS.get('wildcard-tls.caddy')!).get('*.ecms.tadreb.live')).toContain('\timport centers\n');
    expect(CADDYFILE.match(/^\(centers\) \{\n\timport prod center(_site)?\n\}$/gm)).toHaveLength(1);
    expect(CADDYFILE.match(/import prod center/g)).toHaveLength(1);
    // defined before the (commented) wildcard import that uses it
    expect(CADDYFILE.indexOf('(centers) {')).toBeLessThan(CADDYFILE.indexOf('# import caddy/wildcard-tls.caddy'));
    expect(LOCAL_CADDYFILE).toContain('import {args[0]} {$ECMS_API} {$ECMS_SITE} {$ECMS_WEB} {$ECMS_FILES} {$ECMS_DOWNLOADS} {$ECMS_STATIC}');
    // the door's centers default to the word production ships (run.sh reads it from deploy/Caddyfile too)
    expect(siteBlocks(LOCAL_CADDYFILE).get('http://:{$ECMS_DOOR_PORT}')).toContain(`\timport local {$ECMS_CENTER:${COMMITTED_CENTERS}}\n`);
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
  // P7-Q: the SRI-pinned bundles under their content's address (scripts/site-bundles.mjs)
  for (const n of ['site-0a1b2c3d.js', 'site-tags-0a1b2c3d.js']) writeFileSync(join(f.web, n), `/* ${n} */`);
  // uploaded media, as the API writes them (p/<aa>/<sha256>-<w>.<ext>), and what must never be served from there
  mkdirSync(join(f.files, 'p/ab'), { recursive: true });
  writeFileSync(join(f.files, 'p/ab/abc123-640.webp'), 'RIFF....WEBPVP8 ');
  writeFileSync(join(f.files, 'p/ab/abc123-640.png'), '\x89PNG\r\n');
  writeFileSync(join(f.files, 'p/ab/evil.svg'), '<svg onload="alert(1)"/>');
  writeFileSync(join(f.files, 'p/ab/page.html'), '<script>alert(1)</script>');
  writeFileSync(join(f.files, 'p/.hidden.png'), 'x');
  return f;
}

/** The production Caddyfile for plain http on local ports, in front of the stand-ins and the fixture (caddy-harness.ts). */
function localCaddyfile(src: string, o: { port: number; admin: number; api: number; site: number; fx: Fixture; dir: string; state?: PlatformState; centers?: CenterWord; console?: boolean }): string {
  return harnessCaddyfile(src, { ...o, web: o.fx.web, files: o.fx.files, downloads: o.fx.downloads });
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
  /**
   * what ecms-site answers a center host with (the center-site pre-flight and probes), as production's does: its
   * fallback for a center without a published site (the SPA's index.html of the build `web`, byte for byte, as
   * apps/api/src/site/center-seam.ts), a published site's own pages; or what the pre-flight refuses: a 503, or the
   * index.html of another build (an ecms-site left on an older release)
   */
  center: { mode: 'spa' | 'published' | '503' | 'stale'; web: string };
  /** what the API received (method, host, path as sent) */
  apiSeen: { method: string; host: string; path: string }[];
  /**
   * Phase 7: how the API boots the console's host (admin.ecms.localhost): `console` (CONSOLE_HOST set), `none` (unset:
   * an unknown center, 404) — deploy-caddy.sh's pre-flight asks it
   */
  consoleBoot: { mode: 'console' | 'none' };
}
async function standIns(): Promise<StandIns> {
  const s = { siteSeen: [], siteHome: { status: 200 }, center: { mode: 'spa', web: '' }, apiSeen: [], consoleBoot: { mode: 'console' } } as unknown as StandIns;
  s.api = createServer((req, res) => {
    s.apiSeen.push({ method: req.method ?? '', host: req.headers.host ?? '', path: req.url ?? '' });
    // the API's boot (apps/api/src/auth/boot.controller.ts) per host: the console's, the platform's, a center's
    if (req.url?.split('?')[0] === '/api/boot') {
      const host = (req.headers.host ?? '').split(':')[0];
      if (host === 'admin.ecms.localhost') {
        if (s.consoleBoot.mode === 'none') return void res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"code":"tenant_not_found"}');
        return void res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"kind":"platform","surface":"console","tenant":null}');
      }
      if (host === 'ecms.localhost') return void res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"kind":"platform","surface":"site","tenant":null}');
    }
    // helmet's own COOP, and a robots header of the API's own (the console block replaces both: exactly one value)
    if (req.url === '/api/coop') res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (req.url === '/api/robots-own') res.setHeader('X-Robots-Tag', 'all');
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
    if (req.headers.host !== 'ecms.localhost') {
      if (s.center.mode === '503') return void res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end('ECMS Pro');
      if (s.center.mode === 'published') {
        // a center with a published site: its own pages (its CSP, revalidated), its robots.txt with the sitemap
        if (req.url === '/robots.txt') {
          return void res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(`User-agent: *\nAllow: /\n\nSitemap: https://${req.headers.host}/sitemap.xml\n`);
        }
        return void res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8', ETag: 'W/"center-1"', 'Cache-Control': 'public, max-age=0, must-revalidate',
          'Content-Security-Policy': "default-src 'self'; script-src 'self'; frame-ancestors 'none'",
        }).end(`<!doctype html><html lang="ar"><title>center</title><main data-host="${req.headers.host}" data-path="${req.url}">${'مجموعات '.repeat(60)}</main>`);
      }
      // a center without a published site
      if (req.url === '/robots.txt') return void res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('User-agent: *\nDisallow: /\n');
      const index = readFileSync(join(s.center.web, 'index.html'));
      return void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' })
        .end(s.center.mode === 'stale' ? Buffer.from(index.toString().replace('main-44L3RM36.js', 'main-OLDOLDOL.js')) : index);
    }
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

/** The center-site switch's other state: the one the committed file does not ship. */
const OTHER_CENTERS: CenterWord = COMMITTED_CENTERS === 'center' ? 'center_site' : 'center';

describe.skipIf(!CADDY)('deploy/Caddyfile on a real Caddy', () => {
  let fx: Fixture;
  let up: StandIns;
  // the committed file as it ships (the centers in COMMITTED_CENTERS, production's state):
  let spa: Running; // the platform before the M1.0 switch (platform_spa); the deploy-caddy rehearsal's "VPS"
  let site: Running; // the platform after it (platform_site)
  let down: Running; // both upstreams down
  let mkt: Running; // Phase 7: the committed file as it ships — the marketing state and the console's own block
  // the same file with the centers in the other state (OTHER_CENTERS), in both M1.0 states
  let other: { spa: Running; site: Running };
  const running: ChildProcess[] = [];
  /** The Caddy of an M1.0 state with the centers in `centers` (both built from the committed file). */
  const inState = (state: 'platform_spa' | 'platform_site', centers: CenterWord): Running =>
    (centers === COMMITTED_CENTERS ? { spa, site } : other)[state === 'platform_spa' ? 'spa' : 'site'];
  /** Every Caddy of the committed file: both M1.0 states × both center-site states. */
  const every = (): { r: Running; centers: CenterWord }[] =>
    (['center', 'center_site'] as const).flatMap((centers) => [{ r: inState('platform_spa', centers), centers }, { r: inState('platform_site', centers), centers }]);

  beforeAll(async () => {
    fx = makeFixture();
    up = await standIns();
    up.center.web = fx.web;
    const conf = async (name: string, state: PlatformState, api: number, sitePort: number, centers: CenterWord = COMMITTED_CENTERS) => {
      const [port, admin] = [await freePort(), await freePort()];
      const dir = join(fx.dir, name);
      const r = await runCaddy(dir, localCaddyfile(CADDYFILE, { port, admin, api, site: sitePort, fx, dir, state, centers }), port, admin, name === 'down' ? 'uidemo.ecms.localhost' : 'ecms.localhost');
      running.push(r.proc);
      return r;
    };
    spa = await conf('etc', 'platform_spa', up.apiPort, up.sitePort);
    site = await conf('site', 'platform_site', up.apiPort, up.sitePort);
    down = await conf('down', 'platform_site', await freePort(), await freePort());
    mkt = await conf('marketing', 'platform_marketing', up.apiPort, up.sitePort);
    other = {
      spa: await conf(`spa-${OTHER_CENTERS}`, 'platform_spa', up.apiPort, up.sitePort, OTHER_CENTERS),
      site: await conf(`site-${OTHER_CENTERS}`, 'platform_site', up.apiPort, up.sitePort, OTHER_CENTERS),
    };
  }, 60_000);

  afterAll(async () => {
    for (const p of running) p.kill('SIGTERM');
    await new Promise<void>((ok) => up?.api.close(() => ok()) ?? ok());
    await new Promise<void>((ok) => up?.site.close(() => ok()) ?? ok());
    if (fx?.dir) rmSync(fx.dir, { recursive: true, force: true });
  });

  it('center hosts route exactly as the Caddyfile Release 0 shipped, /files/* and the draft preview aside; so does the platform before M1.0, plus the preview', () => {
    const r0 = adapt(join(fx.dir, 'adapt-r0'), readFileSync(join(__dirname, 'fixtures/Caddyfile.release0'), 'utf8'));
    // whichever states the file ships in (docs/OPS.md §4.2 and §4.7 flip them in a commit and run this spec), its Release 0
    // states are the comparison — the platform's platform_spa and the centers' `center`; the M1.0 state is probed below,
    // the center_site state against Release 0 in caddy-center-site.spec.ts
    expect(CADDYFILE).toMatch(/^\timport (prod platform_(spa|site)|prod_marketing)$/m);
    // Phase 7: the console's own block is a host Release 0 never had (its own certificate too): the sets before R2 step 2
    const now = adapt(join(fx.dir, 'adapt-now'), withCenters(withoutConsoleBlock(withPlatform(CADDYFILE, 'platform_spa')), 'center'));
    // (site_internal) gained a second rule, on the path as sent (common.caddy), and with it Caddy now sorts both first
    // among the host's handle blocks (Release 0 had /__site/* among the others; their paths never overlap): compared
    // apart from the rest, which keeps its order
    const siteRule = '"path":["/__site/*"]';
    const asSent = '"name":"siteInternalAsSent"';
    // Q1-B2 (docs/QA.md): every host also keeps the requests whose Referer is a token page out of the access log — a
    // log rule only (a `vars` handler: log_skip), so it changes no answer: compared apart too
    const tokenReferer = '"name":"tokenReferer"';
    // Phase 4 (Q4-B2): the portal's pages noindex, its login page and what it loads out of the access log — paths Release
    // 0 never had (/portal is new): present now, absent then, compared apart
    const portalRules = ['"/portal/*"', '"/portal/login*"', '"name":"portalLoginReferer"'];
    // Phase 5: Meta's webhook out of the access log — a log rule only (a `vars` handler: log_skip) inside the /api/*
    // block, on a path Release 0 never had: present now, absent then, compared apart
    const waHook = '"path":["/api/public/wa/hook/*"]';
    // Phase 9b (security review #7): protected playback's session paths out of the access log — a log rule only inside
    // the /api/* block, on paths Release 0 never had: present now, absent then, compared apart
    const learnPlay = '"path":["/api/portal/learn/play/*","/api/learning/play/*"]';
    // Phase 5: the SPA's CSP — a pair of `?` defaults, one per state of ECMS_MEDIA_ORIGIN — compared apart (caddy-harness.ts)
    // Phase 8 (P8-D): the desktop updater's /downloads/latest.json (no-cache; a 204 while none is published) — a path
    // Release 0 never had: present now, absent then, compared apart (desktop-downloads.spec.ts probes it)
    const latestJson = '"/latest.json"';
    // Phase 8 (P8-A4): the app's well-known files — a route on every host that imports (common), never matching while
    // ECMS_APP_LINKS_DIR is unset (here): present now, absent then, compared apart (its own tests below)
    const others = (lines: string[], also: string[] = []) =>
      withoutRoutes(lines, [siteRule, asSent, tokenReferer, ...SPA_HEADER_MARKERS, ...portalRules, APP_LINKS_MARKER, ...also]).filter((l) => !l.includes(waHook) && !l.includes(learnPlay) && !l.includes(latestJson));
    for (const host of [null, 'ecms.tadreb.live']) {
      expect(hostRoutes(now, host).filter((l) => l.includes(latestJson)), `${host}`).toHaveLength(2);
      expect(hostRoutes(r0, host).join('\n'), `${host}`).not.toContain(latestJson);
      expect(hostRoutes(now, host).filter((l) => l.includes(APP_LINKS_MARKER)), `${host}`).toEqual([
        '{"match":[{"expression":{"expr":"\\"\\" != \\"\\"","name":"appLinks"},"path":["/.well-known/apple-app-site-association","/.well-known/assetlinks.json"]}],"handle":[{"handler":"invoke","name":"app_links"}]}',
      ]);
      expect(hostRoutes(r0, host).join('\n'), `${host}`).not.toContain(APP_LINKS_MARKER);
    }
    expect(hostRoutes(now, 'www.ecms.tadreb.live').join('\n')).not.toContain(APP_LINKS_MARKER);
    // Phase 9: the centers' learning CSP — routes that never match while the learning origins are unset (here), inside
    // the SPA's own handle (center.caddy (center_spa)) — apart (caddy-learning.spec.ts checks them); never on the
    // platform host
    // — and the local learning store's bigger bodies on /api/* folded back (withApiBodyAsBefore)
    // — and SEO-A's noindex on the SPA's HTML answers (a response-matched header handler; checked on its own below)
    const nowRoutes = (host: string | null) => withoutSpaNoindex(withApiBodyAsBefore(host === null ? withoutCenterLearnCsp(hostRoutes(now, null)) : hostRoutes(now, host)));
    for (const host of [null, 'ecms.tadreb.live']) expectSpaHeadersAsRelease0(hostRoutes(r0, host), nowRoutes(host), `${host}`);
    expect(hostRoutes(now, null).filter((l) => l.includes(LEARN_CSP_MARKER))).toHaveLength(6);
    expect(hostRoutes(now, 'ecms.tadreb.live').join('\n')).not.toContain(LEARN_CSP_MARKER);
    for (const host of [null, 'ecms.tadreb.live']) {
      for (const m of portalRules) {
        expect(hostRoutes(now, host).join('\n'), `${host} ${m}`).toContain(m);
        expect(hostRoutes(r0, host).join('\n'), `${host} ${m}`).not.toContain(m);
      }
    }
    const center = nowRoutes(null);
    expect(center.join('\n')).toContain('"path":["/files/*"]');
    // Phase 3: the builder's draft preview (and its fonts in CORS mode) on center hosts, the center-site switch off too
    const centerAdded = ['"/files/*"', '"/__preview/*"', '"/media/*"'];
    for (const m of centerAdded) expect(center.join('\n'), m).toContain(m);
    for (const m of centerAdded) expect(hostRoutes(r0, null).join('\n'), m).not.toContain(m);
    for (const lines of [center, hostRoutes(now, 'ecms.tadreb.live')]) {
      const rule = lines.filter((l) => l.includes(tokenReferer));
      expect(rule).toEqual(['{"match":[{"header_regexp":{"Referer":{"name":"tokenReferer","pattern":"^https?://[^/]+(/admin)?/(r|s)/"}}}],"handle":[{"handler":"vars","log_skip":true}]}']);
    }
    for (const host of [null, 'ecms.tadreb.live']) expect(hostRoutes(r0, host).join('\n')).not.toContain(tokenReferer);
    for (const host of [null, 'ecms.tadreb.live', 'www.ecms.tadreb.live']) {
      expect(hostRoutes(r0, host).join('\n'), `${host}`).not.toContain(waHook);
      if (host !== 'www.ecms.tadreb.live') {
        expect(hostRoutes(now, host).filter((l) => l.includes(waHook)), `${host}`).toEqual(['  {"match":[{"path":["/api/public/wa/hook/*"]}],"handle":[{"handler":"vars","log_skip":true}]}']);
        expect(hostRoutes(now, host).filter((l) => l.includes(learnPlay)), `${host}`).toEqual([`  {"match":[{${learnPlay}}],"handle":[{"handler":"vars","log_skip":true}]}`]);
      }
      expect(hostRoutes(r0, host).join('\n'), `${host}`).not.toContain(learnPlay);
    }
    expect(others(center, centerAdded)).toEqual(others(hostRoutes(r0, null)));
    const platform = nowRoutes('ecms.tadreb.live');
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
    // Phase 8: the app's well-known named route (invoked only while ECMS_APP_LINKS_DIR is set) is a server's too
    // Cloudflare's proxy (2026-10-24): the server trusts CF-Connecting-IP from Cloudflare's ranges — settings Release 0
    // never had, compared apart (caddy-client-ip.spec.ts pins them)
    const servers = (c: Adapted) => Object.values(c.apps.http.servers).map(({ routes: _r, named_routes: _n, trusted_proxies: _t, client_ip_headers: _h, ...rest }) => rest);
    expect(servers(now)).toEqual(servers(r0));
    expect(Object.values(now.apps.http.servers).map((x) => x['client_ip_headers'])).toEqual([['CF-Connecting-IP']]);
    expect(Object.values(now.apps.http.servers).map((x) => Object.keys((x['named_routes'] ?? {}) as object))).toEqual([['app_links']]);
    expect(Object.values(r0.apps.http.servers).every((x) => !x['named_routes'])).toBe(true);
  });

  it('validates as it ships, in every platform state, both center-site states, with and without the console block (log path aside, which only exists on the VPS)', () => {
    for (const state of ['platform_spa', 'platform_site', 'platform_marketing'] as const) {
      for (const centers of ['center', 'center_site'] as const) {
        // the marketing state never ships without the console's block (deploy-caddy.sh refuses it)
        for (const withConsole of state === 'platform_marketing' ? [true] : [true, false]) {
          const dir = join(fx.dir, `validate-${state}-${centers}-${withConsole}`);
          const file = withPlatform(CADDYFILE.replaceAll('/var/log/caddy/ecms.log', join(dir, 'validate.log')), state);
          writeConfDir(dir, withCenters(withConsole ? file : withoutConsoleBlock(file), centers));
          expect(readFileSync(join(dir, 'Caddyfile'), 'utf8')).toContain(`(centers) {\n\timport prod ${centers}\n}`);
          expect(() => execFileSync(CADDY!, ['validate', '--config', join(dir, 'Caddyfile'), '--adapter', 'caddyfile'], { stdio: 'pipe', env: caddyEnv(dir) }), `${state} ${centers} ${withConsole}`).not.toThrow();
          // Phase 8: with the app's well-known files on (R3: /etc/caddy/caddy.env's ECMS_APP_LINKS_DIR)
          const appLinks = caddyEnv(dir, { ECMS_APP_LINKS_DIR: join(dir, 'caddy/static/well-known') });
          expect(() => execFileSync(CADDY!, ['validate', '--config', join(dir, 'Caddyfile'), '--adapter', 'caddyfile'], { stdio: 'pipe', env: appLinks }), `${state} ${centers} ${withConsole} app links`).not.toThrow();
        }
      }
    }
  });

  it('every host, both M1.0 states, both center-site states: /__site/* is 404 for GET and POST, and never reaches ecms-site', async () => {
    up.siteSeen.length = 0;
    // the platform, a center, www, a custom domain (the on-demand TLS block), IP literals, odd spellings of the platform
    const hosts = ['ecms.localhost', 'admin.ecms.localhost', 'uidemo.ecms.localhost', 'www.ecms.localhost', 'school.example.com', '127.0.0.1', '[::1]', 'ECMS.LOCALHOST', 'ecms.localhost.'];
    for (const { r } of [...every(), { r: mkt }]) {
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

  it('before M1.0 (platform_spa) the platform is the SPA as in Release 0; centers are the SPA in both M1.0 states — `center`: Caddy\'s, `center_site`: ecms-site\'s fallback, byte for byte', async () => {
    const index = readFileSync(join(fx.web, 'index.html'));
    const rows: [Running, string, CenterWord | null][] = [[spa, 'ecms.localhost', null], ...every().map(({ r, centers }) => [r, 'uidemo.ecms.localhost', centers] as [Running, string, CenterWord])];
    for (const [r, host, centers] of rows) {
      const what = `${host} (${centers ?? 'platform_spa'})`;
      up.siteSeen.length = 0;
      for (const path of ['/', '/admin/login', '/login', '/m/student/5', '/print/receipt/9', '/pos', '/pricing', '/__siteX', '/index.html']) {
        const res = await get(r.port, host, path);
        expect(res.status, `${what}${path}`).toBe(200);
        expect(res.body, `${what}${path}`).toContain('<ecms-root>');
        expect(res.headers['cache-control']).toBe('no-cache');
        expect(res.headers['x-frame-options']).toBe('DENY');
        expect(res.headers['content-security-policy']).toBe(SPA_CSP);
        // center_site: a center's `/` (a site path) is ecms-site's fallback — the very same file —, the rest Caddy's
        const viaSite = centers === 'center_site' && path === '/';
        expect(res.headers['x-ecms-renderer'], `${what}${path}`).toBe(viaSite ? 'site' : undefined);
        if (viaSite) expect(res.raw.equals(index), `${what}${path}: the SPA's index.html, byte for byte`).toBe(true);
      }
      const robots = await get(r.port, host, '/robots.txt');
      expect(robots.status).toBe(200);
      // Caddy's own; in center_site ecms-site's for a center without a published site: nothing indexed either way
      expect(robots.body, what).toBe(centers === 'center_site' ? 'User-agent: *\nDisallow: /\n' : 'User-agent: *\nDisallow: /');
      expect(robots.headers['x-ecms-renderer'], what).toBe(centers === 'center_site' ? 'site' : undefined);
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
      // what reached ecms-site from this host: nothing in Release 0's states; in center_site its SITE_PATHS only
      const seen = up.siteSeen.filter((s) => s.headers.host === host).map((s) => s.path);
      expect([...new Set(seen)].sort(), what).toEqual(centers === 'center_site' ? ['/', '/robots.txt'] : []);
    }
  });

  it('hashed assets are immutable, boot scripts and index.html are revalidated', async () => {
    for (const name of ['/boot/prefs.js', '/index.html']) {
      expect((await get(spa.port, 'ecms.localhost', name)).headers['cache-control'], name).toBe('no-cache');
    }
    expect((await get(spa.port, 'ecms.localhost', '/media/rubik-latin-wght-normal-POJXRJOT.woff2')).headers['access-control-allow-origin']).toBe('*');
    for (const centers of ['center', 'center_site'] as const) {
      const port = inState('platform_spa', centers).port;
      for (const name of HASHED.filter((n) => !n.includes('/')).concat('media/rubik-latin-wght-normal-POJXRJOT.woff2')) {
        const r = await get(port, 'uidemo.ecms.localhost', '/' + name);
        expect(r.status, `${centers} ${name}`).toBe(200);
        expect(r.headers['cache-control'], `${centers} ${name}`).toBe('public, max-age=31536000, immutable');
      }
      // a chunk gone with an older release: index.html answers, and must never be cached a year under the chunk's name
      const gone = await get(port, 'uidemo.ecms.localhost', '/chunk-GONEaway.js');
      expect(gone.status, centers).toBe(200);
      expect(gone.body, centers).toContain('<ecms-root>');
      expect(gone.headers['cache-control'], centers).toBe('no-cache');
      // the app's fonts load in CORS mode inside the sandboxed preview frame (the platform's, and a center's builder
      // preview from Phase 3 in both center states)
      expect((await get(port, 'uidemo.ecms.localhost', '/media/rubik-latin-wght-normal-POJXRJOT.woff2')).headers['access-control-allow-origin'], centers).toBe('*');
    }
  });

  it('/files/*: uploaded images only, immutable, sandboxed; anything else a plain 404 (never the SPA, never cached)', async () => {
    for (const { r } of every()) {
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
    // centers: the builder's preview (Phase 3) is the API's in both center states — the switch off too
    for (const { r, centers } of every()) {
      const center = await get(r.port, 'uidemo.ecms.localhost', '/__preview/x');
      expect(center.body, centers).toBe('{"path":"/__preview/x"}');
      expect(center.headers['x-robots-tag'], centers).toBe('noindex, nofollow');
      expect(center.headers['x-ecms-renderer'], centers).toBeUndefined();
    }
  });

  it('the token pages and previews stay out of the access log, at the root and under /admin', async () => {
    const tokens = ['/r/tok-r-1', '/s/tok-s-1', '/admin/r/tok-r-2', '/admin/s/tok-s-2', '/api/public/receipts/tok-r-3', '/api/public/results/tok-s-3'];
    for (const centers of ['center', 'center_site'] as const) {
      const r = inState('platform_spa', centers);
      for (const path of tokens) await get(r.port, 'uidemo.ecms.localhost', path);
      await get(r.port, 'ecms.localhost', '/__preview/tok-p-2');
      await get(r.port, 'uidemo.ecms.localhost', '/__preview/tok-p-3');
      await get(r.port, 'uidemo.ecms.localhost', '/m/logged-marker');
      const logged = () => (existsSync(join(r.dir, 'access.log')) ? readFileSync(join(r.dir, 'access.log'), 'utf8') : '');
      await waitFor(async () => logged().includes('/m/logged-marker'));
      for (const path of [...tokens, '/__preview/tok-p-2', '/__preview/tok-p-3']) expect(logged(), `${centers} ${path}`).not.toContain(path.split('/').pop()!);
    }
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
    for (const { r } of every()) {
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

  it('the portal (Q4-B2): its login page in every spelling of a login link, and what it loads, never in the access log; every portal page noindex', async () => {
    // a link whose `#` was percent-encoded on the way reaches the server as a PATH (/portal/login%23t=<token>)
    const hidden = ['/portal/login%23t=tok-pl-1', '/portal/login?t=tok-pl-2', '/Portal/Login%23t%3Dtok-pl-3', '/portal/login%2523t%253Dtok-pl-4',
      '/portal/login%3Ft%3Dtok-pl-5', '/portal/login/%23t=tok-pl-6', '/portal/%6Cogin%23t=tok-pl-7'];
    for (const { r, centers } of every()) {
      for (const host of ['uidemo.ecms.localhost', 'school.example.com', 'ecms.localhost']) {
        for (const path of hidden) {
          const res = await get(r.port, host, path);
          expect(res.status, `${centers} ${host}${path}`).toBeLessThan(500);
          expect(res.headers['x-robots-tag'], `${centers} ${host}${path}`).toBe('noindex, nofollow');
        }
        // what the page loads: Chromium sends inline styles' URLs with the page's full URL as Referer (Q1-B2)
        await get(r.port, host, '/main-44L3RM36.js', 'GET', { Referer: `https://${host}/portal/login%23t=tok-pl-ref` });
        await get(r.port, host, '/api/public/health', 'GET', { Referer: `http://${host}:4450/Portal/Login?t=tok-pl-ref2` });
        for (const path of ['/portal', '/portal/', '/portal/s/12', '/portal/devices']) {
          expect((await get(r.port, host, path)).headers['x-robots-tag'], `${centers} ${host}${path}`).toBe('noindex, nofollow');
        }
        // SEO-A: every other HTML answer of the SPA is noindex too (spa.caddy `spa_noindex`), a file of the build never;
        // the platform host answers these paths with the site (its own robots) or a 308 once the site is on
        for (const path of ['/portalx', '/login', '/admin/students']) {
          const res = await get(r.port, host, path);
          const spa = res.status === 200 && !res.headers['x-ecms-renderer'] && /^text\/html/.test(String(res.headers['content-type']));
          expect(res.headers['x-robots-tag'], `${centers} ${host}${path} (${res.status}${spa ? ', the SPA' : ''})`).toBe(spa ? 'noindex, nofollow' : undefined);
        }
        expect((await get(r.port, host, '/main-44L3RM36.js')).headers['x-robots-tag'], `${centers} ${host} a script`).toBeUndefined();
      }
      // the other portal pages stay logged (they carry no secret), as does a Referer from them
      await get(r.port, 'uidemo.ecms.localhost', '/portal/s/kept-pl-1');
      await get(r.port, 'uidemo.ecms.localhost', '/m/portal-marker', 'GET', { Referer: 'https://uidemo.ecms.localhost/portal/devices?kept-pl-2' });
      const logged = () => (existsSync(join(r.dir, 'access.log')) ? readFileSync(join(r.dir, 'access.log'), 'utf8') : '');
      await waitFor(async () => logged().includes('/m/portal-marker'));
      for (const t of ['tok-pl-1', 'tok-pl-2', 'tok-pl-3', 'tok-pl-4', 'tok-pl-5', 'tok-pl-6', 'tok-pl-7', 'tok-pl-ref', 'tok-pl-ref2']) expect(logged(), `${centers} ${t}`).not.toContain(t);
      for (const t of ['kept-pl-1', 'kept-pl-2']) expect(logged(), `${centers} ${t}`).toContain(t);
    }
  });

  it('Meta\'s WhatsApp webhook (Phase 5): its hook key and the handshake\'s verify token never in the access log, on any host; look-alikes logged', async () => {
    const key = 'k'.repeat(40) + 'w5a';
    const hidden: [string, string, string][] = [
      ['GET', 'ecms.localhost', `/api/public/wa/hook/${key}?hub.mode=subscribe&hub.verify_token=tok-vt-1&hub.challenge=1`],
      ['POST', 'ecms.localhost', `/api/public/wa/hook/${key}1`],
      ['POST', 'uidemo.ecms.localhost', `/api/public/wa/hook/${key}2`],
      ['GET', 'school.example.com', `/API/Public/WA/Hook/${key}3?hub.verify_token=tok-vt-2`],
      ['POST', 'ecms.localhost', `/api/public/wa/hook%2F${key}4`],
      ['POST', 'ecms.localhost', `/api/public/wa//hook/${key}5`],
    ];
    const shown = ['/api/public/wa/hookx/kept-wa-1', '/api/public/wa/kept-wa-2', '/api/public/health?kept-wa-3'];
    for (const { r, centers } of every()) {
      for (const [method, host, path] of hidden) {
        const res = await get(r.port, host, path, method);
        expect(res.status, `${centers} ${method} ${host}${path}`).toBeLessThan(500); // answered as ever: only the log changes
      }
      for (const path of shown) await get(r.port, 'ecms.localhost', path);
      await get(r.port, 'uidemo.ecms.localhost', '/m/wa-marker');
      const logged = () => (existsSync(join(r.dir, 'access.log')) ? readFileSync(join(r.dir, 'access.log'), 'utf8') : '');
      await waitFor(async () => logged().includes('/m/wa-marker'));
      expect(logged(), centers).not.toContain(key);
      for (const t of ['tok-vt-1', 'tok-vt-2']) expect(logged(), `${centers} ${t}`).not.toContain(t);
      for (const t of ['kept-wa-1', 'kept-wa-2', 'kept-wa-3']) expect(logged(), `${centers} ${t}`).toContain(t);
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

  // ── Phase 7 (docs/PHASE7-PLAN.md §A.4): the console on its own host, the platform as the marketing host ──

  it('Phase 7, the console\'s own host: the SPA at the root, its old /admin paths 308 without the prefix, noindex and COOP exactly once', async () => {
    const index = readFileSync(join(fx.web, 'index.html'));
    for (const path of ['/', '/login', '/dashboard', '/m/tenant/5', '/content/pages', '/print/receipt/9', '/administrator', '/signup']) {
      const res = await get(mkt.port, 'admin.ecms.localhost', path);
      expect(res.status, path).toBe(200);
      expect(res.raw.equals(index), path).toBe(true);
      expect(res.headers['x-robots-tag'], path).toBe('noindex, nofollow');
      expect(res.headers['cross-origin-opener-policy'], path).toBe('same-origin');
      expect(res.headers['content-security-policy'], path).toBe(SPA_CSP);
      expect(res.headers['x-frame-options'], path).toBe('DENY');
      expect(res.headers['x-ecms-renderer'], path).toBeUndefined();
    }
    for (const [from, to] of [['/admin', '/'], ['/admin/', '/'], ['/admin?x=1', '/?x=1'], ['/admin/login', '/login'], ['/admin/m/tenant/5?tab=a&b=2', '/m/tenant/5?tab=a&b=2'],
      ['/admin/content/pages', '/content/pages']] as const) {
      const res = await get(mkt.port, 'admin.ecms.localhost', from);
      expect(res.status, from).toBe(308);
      expect(res.headers['location'], from).toBe(to);
    }
    // the API: every route of the console, the SSE stream, the preview, the media; the API's own headers replaced once
    for (const path of ['/api/auth/login', '/api/platform/dashboard', '/api/m/tenant/search', '/api/notifications/stream', '/api/boot']) {
      const res = await get(mkt.port, 'admin.ecms.localhost', path, 'POST');
      expect(res.headers['x-robots-tag'], path).toBe('noindex, nofollow');
      if (path !== '/api/boot') expect(res.body, path).toBe(`{"path":"${path}"}`);
    }
    expect((await get(mkt.port, 'admin.ecms.localhost', '/api/coop')).headers['cross-origin-opener-policy']).toBe('same-origin');
    expect((await get(mkt.port, 'admin.ecms.localhost', '/api/robots-own')).headers['x-robots-tag']).toBe('noindex, nofollow');
    expect((await get(mkt.port, 'admin.ecms.localhost', '/__preview/x')).body).toBe('{"path":"/__preview/x"}');
    expect((await get(mkt.port, 'admin.ecms.localhost', '/files/p/ab/abc123-640.webp')).headers['content-type']).toBe('image/webp');
    expect((await get(mkt.port, 'admin.ecms.localhost', '/robots.txt')).body).toBe('User-agent: *\nDisallow: /');
    expect((await get(mkt.port, 'admin.ecms.localhost', '/main-44L3RM36.js')).headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect((await get(mkt.port, 'admin.ecms.localhost', '/downloads/manifest.json')).status).toBe(204);
  });

  it('Phase 7, the marketing host: every console path 308s to the console origin, the query kept, the old refresh cookie cleared', async () => {
    const samples = [...CONSOLE_MOVED_PATHS.map((p) => sample(p)), '/admin/', '/admin/m/tenant/5', '/settings/center/identity', '/notifications', '/attendance/5'];
    for (const path of samples) {
      const res = await get(mkt.port, 'ecms.localhost', `${path}?q=1&b=2`);
      expect(res.status, path).toBe(308);
      expect(res.headers['location'], path).toBe(consoleMovedRedirect(`${path}?q=1&b=2`, 'https://admin.ecms.localhost'));
      expect(res.headers['set-cookie'], path).toEqual([
        '__Host-ecms_rt=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict',
        'ecms_rt=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict',
      ]);
      expect(res.headers['cache-control'], path).toBe('no-store');
    }
    expect((await get(mkt.port, 'ecms.localhost', '/admin')).headers['location']).toBe('https://admin.ecms.localhost/');
    expect((await get(mkt.port, 'ecms.localhost', '/admin/login')).headers['location']).toBe('https://admin.ecms.localhost/login');
    // look-alikes are the site's: never a 308, never a cookie
    for (const path of ['/administrator', '/adminx', '/loginx', '/subscription', '/print/receipt/1', '/r/x', '/']) {
      const res = await get(mkt.port, 'ecms.localhost', path);
      expect(res.status, path).toBe(200);
      expect(res.headers['x-ecms-renderer'], path).toBe('site');
      expect(res.headers['set-cookie'], path).toBeUndefined();
    }
  });

  it('Phase 7, the marketing host: the SPA only for MARKETING_SPA_PATHS (COOP on /signup*), the marketing site everywhere else', async () => {
    const index = readFileSync(join(fx.web, 'index.html'));
    for (const p of MARKETING_SPA_PATHS) {
      const res = await get(mkt.port, 'ecms.localhost', sample(p) + '?x=1');
      expect(res.status, p).toBe(200);
      expect(res.raw.equals(index), p).toBe(true);
      expect(res.headers['cache-control'], p).toBe('no-cache');
      expect(res.headers['content-security-policy'], p).toBe(SPA_CSP);
      expect(res.headers['cross-origin-opener-policy'], p).toBe(p.startsWith('/signup') ? 'same-origin' : undefined);
    }
    for (const p of PLATFORM_SITE_PATHS) {
      const res = await get(mkt.port, 'ecms.localhost', sample(p));
      expect(res.headers['x-ecms-renderer'], p).toBe('site');
      expect(res.headers['cross-origin-opener-policy'], p).toBeUndefined();
    }
    expect((await get(mkt.port, 'ecms.localhost', '/downloads/manifest.json')).status).toBe(204);
    expect((await get(mkt.port, 'ecms.localhost', '/site.css?v=0a1b2c3d')).headers['cache-control']).toBe('public, max-age=31536000, immutable');
    // P7-Q: the SRI-pinned bundles under their content's address: the very file, immutable; an address the web directory
    // does not hold is never a cached file (it reaches ecms-site, as any unknown path)
    for (const p of ['/site-0a1b2c3d.js', '/site-tags-0a1b2c3d.js']) {
      const res = await get(mkt.port, 'ecms.localhost', p);
      expect(res.body, p).toBe(`/* ${p.slice(1)} */`);
      expect(res.headers['cache-control'], p).toBe('public, max-age=31536000, immutable');
    }
    expect((await get(mkt.port, 'ecms.localhost', '/site-99999999.js')).headers['x-ecms-renderer']).toBe('site');
    expect((await get(mkt.port, 'ecms.localhost', '/files/p/ab/abc123-640.webp')).status).toBe(200);
    // the preview lives on the console's host only (P7-Q): here Caddy's own 404 — never the API, noindex, no-store
    up.apiSeen.length = 0;
    const old = await get(mkt.port, 'ecms.localhost', '/__preview/tok-old-1');
    expect(old.status).toBe(404);
    expect(old.body).toBe('');
    expect(old.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(old.headers['cache-control']).toBe('no-store');
    expect(old.headers['x-ecms-renderer']).toBeUndefined();
    expect(up.apiSeen.filter((r) => r.path.includes('__preview'))).toEqual([]);
    expect((await get(mkt.port, 'admin.ecms.localhost', '/__preview/tok-new-1')).body).toBe('{"path":"/__preview/tok-new-1"}');
    // neither token reaches the access log
    await get(mkt.port, 'ecms.localhost', '/m/mkt-logged-marker');
    const logged = () => (existsSync(join(mkt.dir, 'access.log')) ? readFileSync(join(mkt.dir, 'access.log'), 'utf8') : '');
    await waitFor(async () => logged().includes('mkt-logged-marker'));
    expect(logged()).not.toContain('tok-old-1');
    expect(logged()).not.toContain('tok-new-1');
  });

  it('Phase 7, the marketing host: only MARKETING_API_PATHS reach the API; every other /api/* — whatever its spelling — is Caddy\'s 404', async () => {
    up.apiSeen.length = 0;
    const refused: [string, string][] = [];
    for (const method of ['GET', 'POST']) {
      for (const path of ['/api/auth/login', '/api/auth/refresh', '/api/auth/logout', '/api/auth/me', '/api/auth/totp', '/api/platform/health', '/api/platform/dashboard',
        '/api/m/tenant/search', '/api/m/tenant/1', '/api/settings/me', '/api/notifications/stream', '/api/website/pages', '/api/bootx', '/api/boot/x',
        '/API/AUTH/LOGIN', '/Api/Platform/Health', '/api//platform/health', '/api/public/../auth/refresh', '/api/public/%2e%2e/auth/refresh', '/api/public/%2E%2E/platform/health',
        '/api/public/x/../../platform/health', '/api/boot/../auth/me', '/api/public/./../auth/me', '/api/./auth/me', '/api/public/..%2fauth/refresh', '/api/public/health/..']) {
        refused.push([method, path]);
        const res = await get(mkt.port, 'ecms.localhost', path, method);
        expect(res.status, `${method} ${path}`).toBe(404);
        expect(res.body, `${method} ${path}`).toBe('');
        expect(res.headers['cache-control'], `${method} ${path}`).toBe('no-store');
      }
    }
    expect(up.apiSeen.filter((r) => r.host.startsWith('ecms.localhost')), 'nothing reached the API').toEqual([]);
    // the allowlist: the public endpoints and the exact boot, as sent
    for (const [method, path] of [['GET', '/api/boot'], ['GET', '/api/public/health'], ['GET', '/api/public/saas-plans'], ['POST', '/api/public/signup/start'],
      ['POST', '/api/public/leads'], ['POST', '/api/public/collect'], ['POST', '/api/public/wa/hook/kkk'], ['GET', '/API/PUBLIC/health']] as const) {
      const res = await get(mkt.port, 'ecms.localhost', path, method);
      expect(res.status, `${method} ${path}`).toBe(200);
    }
    expect(up.apiSeen.map((r) => `${r.method} ${r.path}`)).toEqual([
      'GET /api/boot', 'GET /api/public/health', 'GET /api/public/saas-plans', 'POST /api/public/signup/start', 'POST /api/public/leads', 'POST /api/public/collect',
      'POST /api/public/wa/hook/kkk', 'GET /API/PUBLIC/health',
    ]);
    expect(refused.length).toBeGreaterThan(40);
  });

  it('Phase 7, the marketing host: a service worker\'s script request is a 403, whatever the path; plain requests as before', async () => {
    for (const path of ['/site.js', '/main-44L3RM36.js', '/chunk-Bt0fa-qj.js', '/signup', '/', '/pricing', '/api/public/health', '/api/boot', '/boot/prefs.js', '/sw.js']) {
      const res = await get(mkt.port, 'ecms.localhost', path, 'GET', { 'Service-Worker': 'script' });
      expect(res.status, path).toBe(403);
      expect(res.headers['content-type'] ?? '', path).not.toMatch(/javascript/);
    }
    expect((await get(mkt.port, 'ecms.localhost', '/site.js')).status).toBe(200);
    expect((await get(mkt.port, 'ecms.localhost', '/site.js', 'GET', { 'Service-Worker': 'other' })).status).toBe(200);
  });

  it('Phase 8: with ECMS_APP_LINKS_DIR every host answers the two well-known files itself — JSON, an hour, no redirect; without it, as before', async () => {
    // the committed file as it ships (the marketing host, the console's block, the centers in their word), the variable set
    const [port, admin] = [await freePort(), await freePort()];
    const dir = join(fx.dir, 'app-links');
    const wk = join(dir, 'caddy/static/well-known');
    const on = await runCaddy(dir, localCaddyfile(CADDYFILE, { port, admin, api: up.apiPort, site: up.sitePort, fx, dir }), port, admin, 'ecms.localhost', { ECMS_APP_LINKS_DIR: wk });
    running.push(on.proc);
    up.siteSeen.length = 0;
    up.apiSeen.length = 0;
    for (const host of ['ecms.localhost', 'admin.ecms.localhost', 'uidemo.ecms.localhost', 'school.example.com']) {
      for (const p of APP_LINK_PATHS) {
        const file = readFileSync(join(wk, basename(p)));
        const res = await get(port, host, p);
        expect(res.status, `${host}${p}`).toBe(200);
        expect(res.headers['content-type'], `${host}${p}`).toBe('application/json');
        expect(res.headers['cache-control'], `${host}${p}`).toBe('public, max-age=3600');
        expect(res.headers['location'], `${host}${p}`).toBeUndefined();
        expect(res.raw.equals(file), `${host}${p}: the file, byte for byte`).toBe(true);
        expect(res.headers['strict-transport-security'], `${host}${p}`).toBe('max-age=31536000');
        expect(res.headers['x-content-type-options'], `${host}${p}`).toBe('nosniff');
        const head = await get(port, host, p, 'HEAD');
        expect(head.status, `HEAD ${host}${p}`).toBe(200);
        expect(head.headers['content-type'], `HEAD ${host}${p}`).toBe('application/json');
        // a query changes nothing; another method is the file server's 405
        expect((await get(port, host, `${p}?x=1`)).raw.equals(file), `${host}${p}?x=1`).toBe(true);
        expect((await get(port, host, p, 'POST')).status, `POST ${host}${p}`).toBe(405);
      }
    }
    // neither ecms-site nor the API ever saw them
    expect(up.siteSeen.filter((r) => r.path.includes('well-known'))).toEqual([]);
    expect(up.apiSeen.filter((r) => r.path.includes('well-known'))).toEqual([]);
    // only those two names: every other /.well-known/ path (security.txt included) and a trailing slash are as before
    expect((await get(port, 'ecms.localhost', '/.well-known/security.txt')).headers['x-ecms-renderer']).toBe('site');
    expect((await get(port, 'ecms.localhost', '/.well-known/assetlinks.json/')).headers['x-ecms-renderer']).toBe('site');
    expect((await get(port, 'ecms.localhost', '/.well-known/apple-app-site-association.json')).headers['x-ecms-renderer']).toBe('site');
    // the cleaned path decides, and each path is its own file: a dot segment, a doubled slash, a trailing `/.` or an
    // encoded slash never name anything else of the directory (nor list it)
    const links = readFileSync(join(wk, 'assetlinks.json'));
    for (const p of ['/x/../.well-known/assetlinks.json', '/.well-known//assetlinks.json', '/.well-known/assetlinks.json/.', '/.well-known/./assetlinks.json']) {
      const res = await get(port, 'ecms.localhost', p);
      if (res.status === 200 && res.headers['content-type'] === 'application/json') expect(res.raw.equals(links), p).toBe(true);
      else expect(res.headers['content-type'] ?? '', p).not.toBe('application/json');
      expect(res.body, p).not.toContain('apple-app-site-association');
      expect(res.headers['location'], p).toBeUndefined();
    }
    on.proc.kill('SIGTERM');

    // the committed file without the variable (production before R3): the platform's are ecms-site's (its 404 page), a
    // center's the SPA's (the center-site state: not a site path, so the SPA's index.html, as before)
    up.siteSeen.length = 0;
    for (const p of APP_LINK_PATHS) {
      const res = await get(mkt.port, 'ecms.localhost', p);
      expect(res.headers['x-ecms-renderer'], p).toBe('site');
      expect(res.headers['content-type'], p).not.toBe('application/json');
    }
    expect(up.siteSeen.map((r) => r.path).sort()).toEqual([...APP_LINK_PATHS].sort());
    const index = readFileSync(join(fx.web, 'index.html'));
    for (const p of APP_LINK_PATHS) expect((await get(mkt.port, 'uidemo.ecms.localhost', p)).raw.equals(index), p).toBe(true);
  });

  it('Phase 8, the front door (run.sh): ECMS_APP_LINKS_DIR defaults to the repo\'s templates; empty turns it off; only an absolute directory holding both files', () => {
    const state = join(fx.dir, 'door-state');
    const run = (mode: string, extra: Record<string, string>) => spawnSync('bash', [join(ROOT, 'deploy/local-caddy/run.sh'), mode], {
      encoding: 'utf8', env: { ...caddyEnv(fx.dir), CADDY_BIN: CADDY!, ECMS_DOOR_STATE: state, ECMS_WEB: fx.web, ECMS_DOOR_PORT: '4998', ...extra },
    });
    expect(run('--print-env', {}).stdout).toContain(`ECMS_APP_LINKS_DIR=${join(ROOT, 'deploy/caddy/static/well-known')}\n`);
    expect(run('--print-env', { ECMS_APP_LINKS_DIR: '' }).stdout).toContain('ECMS_APP_LINKS_DIR=\n');
    for (const ok of [{}, { ECMS_APP_LINKS_DIR: '' }, { ECMS_APP_LINKS_DIR: join(SNIPPET_DIR, 'static/well-known') }]) {
      const r = run('--validate', ok);
      expect(r.status, JSON.stringify(ok) + r.stderr + r.stdout).toBe(0);
    }
    for (const bad of ['relative/dir', '/tmp/x" respond 200', '/tmp/a b', '/tmp/x\nrespond 200', '~/x']) {
      const r = run('--validate', { ECMS_APP_LINKS_DIR: bad });
      expect(r.status, bad).not.toBe(0);
      expect(r.stderr, bad).toContain('ECMS_APP_LINKS_DIR must be an absolute directory');
    }
    // a directory without the two files (a typo) is refused, never served as a 404
    const r = run('--validate', { ECMS_APP_LINKS_DIR: SNIPPET_DIR });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain(`no ${SNIPPET_DIR}/apple-app-site-association`);
  });

  it('Phase 8: the well-known `invoke` re-sorts no host\'s routes but the platform\'s old preview, which now meets the /__site rules first', () => {
    // common.caddy without the app's hunk (its matcher + invoke, and the named route): the set before Phase 8
    const before = SNIPPETS.get('common.caddy')!
      .replace(/\n\t# The «ECMS Pro» app's App Links[\s\S]*?\tinvoke @appLinks app_links\n/, '\n')
      .replace(/^# Phase 8: the «ECMS Pro» app's two well-known files[\s\S]*?^&\(app_links\) \{\n[\s\S]*?^\}\n\n/m, '');
    expect(before).not.toContain('appLinks');
    expect(before).not.toContain('app_links');
    const adaptWith = (name: string, common: string, file: string): Adapted => {
      const dir = join(fx.dir, name);
      writeConfDir(dir, file);
      writeFileSync(join(dir, 'caddy/common.caddy'), common);
      return JSON.parse(execFileSync(CADDY!, ['adapt', '--config', join(dir, 'Caddyfile'), '--adapter', 'caddyfile'], { encoding: 'utf8', env: caddyEnv(dir) })) as Adapted;
    };
    /** a host's top-level routes, each with its sub-routes (one string per block) */
    const blocks = (cfg: Adapted, host: string | null) => {
      const out: string[] = [];
      for (const l of hostRoutes(cfg, host)) if (l.startsWith(' ')) out[out.length - 1] += `\n${l}`; else out.push(l);
      return out;
    };
    const siteFirst = (b: string[]) => b.filter((x) => x.includes('"handle":[]') || x.includes('"handler":"invoke"')).slice(0, 2);
    for (const state of ['platform_spa', 'platform_site', 'platform_marketing'] as const) {
      for (const centers of ['center', 'center_site'] as const) {
        const file = withCenters(withPlatform(CADDYFILE, state), centers);
        const then = adaptWith(`resort-before-${state}-${centers}`, before, file);
        const now = adaptWith(`resort-now-${state}-${centers}`, SNIPPETS.get('common.caddy')!, file);
        for (const host of [null, 'admin.ecms.tadreb.live', 'www.ecms.tadreb.live', 'ecms.tadreb.live']) {
          const was = blocks(then, host);
          const is = blocks(now, host).filter((b) => !b.includes(APP_LINKS_MARKER));
          const what = `${state} ${centers} ${host ?? 'centers'}`;
          if (host === 'www.ecms.tadreb.live') expect(blocks(now, host), what).toEqual(was); // no (common): no invoke
          else expect(blocks(now, host).filter((b) => b.includes(APP_LINKS_MARKER)), what).toHaveLength(1);
          // SEO-A: center_site's IndexNow key route (a path_regexp handle, not path-sortable) makes the invoke move the
          // centers' preview after the /__site rules too — exactly the platform's move below (their paths never overlap)
          const moves = (host === 'ecms.tadreb.live' && state !== 'platform_spa') || (host === null && centers === 'center_site');
          if (!moves) {
            expect(is, what).toEqual(was);
            continue;
          }
          // the platform host once the site answers there: the old preview's handle (the marketing state's 404, the
          // API before) moves after the two /__site rules — a `__site` segment as sent now meets their 404 first, as
          // on the centers — and nothing else moves
          const preview = (b: string) => b.startsWith('{"match":[{"path":["/__preview/*"]}],"handle":[]}');
          expect(is.filter((b) => !preview(b)), what).toEqual(was.filter((b) => !preview(b)));
          expect(is.filter(preview), what).toEqual(was.filter(preview));
          expect(siteFirst(is).map((b) => b.split('\n')[0]), what).toEqual([
            '{"match":[{"path":["/__site/*"]}],"handle":[]}',
            '{"match":[{"expression":{"expr":"{http.request.uri.path}.matches(\'(?i)(^|/)__site(/|$)\')","name":"siteInternalAsSent"}}],"handle":[]}',
          ]);
        }
      }
    }
  });

  it('Phase 7: the centers and www answer exactly as before (the console block and the marketing state touch only their hosts)', async () => {
    const lines = (cfg: Adapted, host: string | null) => hostRoutes(cfg, host);
    const now = adapt(join(fx.dir, 'adapt-p7-now'), CADDYFILE);
    const before = adapt(join(fx.dir, 'adapt-p7-before'), withoutConsoleBlock(withPlatform(CADDYFILE, 'platform_site')));
    for (const host of [null, 'www.ecms.tadreb.live']) expect(lines(now, host), String(host)).toEqual(lines(before, host));
  });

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
    /** The live release's VERSION, as production's since the Phase 3 code (docs/OPS.md §3): both markers. */
    const LIVE_VERSION = 'abc1234\nmarkers=admin-base-capable center-sites\n';
    /** The pre-flight's lines for a center without a published site and for one with a site (deploy-caddy.sh). */
    const FALLBACK_OK = "pre-flight: ecms-site answers uidemo.ecms.localhost/ (200 HTML: the SPA's index.html, byte for byte)";
    const PUBLISHED_OK = 'pre-flight: ecms-site answers uidemo.ecms.localhost/ (200 HTML: its published site)';
    /** A center's `/` and robots.txt probes in each center-site state (whole lines: the bare one is a prefix of the other). */
    const centerProbes = (centers: CenterWord) =>
      centers === 'center_site' ? ['  ✓ center / (ecms-site)\n', '  ✓ center /robots.txt (ecms-site)\n'] : ['  ✓ center / (SPA)\n', '  ✓ center /robots.txt\n'];

    beforeAll(() => {
      etc = spa.dir;
      bin = join(fx.dir, 'bin');
      mkdirSync(bin);
      release = join(fx.dir, 'release');
      mkdirSync(join(release, 'web'), { recursive: true });
      writeFileSync(join(release, 'VERSION'), LIVE_VERSION);
      // the live release's SPA, which Caddy serves (the fixture's web root) and ecms-site falls back to
      cpSync(join(fx.web, 'index.html'), join(release, 'web/index.html'));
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
          RELEASE_DIR: release, SITE_UPSTREAM: `127.0.0.1:${up.sitePort}`, CADDY_ENV_FILE: join(fx.dir, 'caddy.env'),
          // Phase 7: the console's host, its API and the marketing state's 308 target (the harness's https://admin.ecms.localhost)
          PROBE_CONSOLE: 'admin.ecms.localhost', API_UPSTREAM: `127.0.0.1:${up.apiPort}`, CONSOLE_ORIGIN: 'https://admin.ecms.localhost', ...extra,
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
    /**
     * The committed file (its centers in COMMITTED_CENTERS) without the console's block (the sets before Phase 7's R2 step
     * 2), the platform before M1.0 …
     */
    const good = () => localCaddyfile(CADDYFILE, { ...opts(), state: 'platform_spa', console: false });
    /** … and after it */
    const m10 = () => localCaddyfile(CADDYFILE, { ...opts(), state: 'platform_site', console: false });
    /** The center-site switch on / off (docs/OPS.md §4.7), from the committed file whatever it ships, the platform before or after M1.0. */
    const centersOn = (state: 'platform_spa' | 'platform_site' = 'platform_site') => localCaddyfile(CADDYFILE, { ...opts(), state, centers: 'center_site', console: false });
    const centersOff = (state: 'platform_spa' | 'platform_site' = 'platform_site') => localCaddyfile(CADDYFILE, { ...opts(), state, centers: 'center', console: false });
    /** A rewritten (local) file without the console's block. */
    const withoutConsoleBlockLocal = (src: string) => src.replace(/\n(?:#[^\n]*\n)*http:\/\/admin\.ecms\.localhost:\d+ \{\n[\s\S]*?\n\}\n/, '\n');
    /** Phase 7, R2 step 2: the console's own block added, the platform as before (the console under /admin too) … */
    const consoleAdded = () => localCaddyfile(CADDYFILE, { ...opts(), state: 'platform_site' });
    /** … R2 step 3: the committed file as it ships — the marketing state */
    const marketing = () => localCaddyfile(CADDYFILE, { ...opts() });
    /** The same rules in ONE file (the snippets inlined), as before the split: no caddy/ directory ships with it. */
    const singleFile = (src: string) => src.replace(/^import caddy\/(\S+)$/gm, (_l, f: string) => SNIPPETS.get(f)!);
    /**
     * A single-file Caddyfile from before Release 0: no /__site block, no robots.txt, no www block, no /files, no preview —
     * and its centers Release 0's (`center`)
     */
    const older = () =>
      singleFile(centersOff('platform_spa'))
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
      // the committed file's centers: in center_site the pre-flight checks ecms-site's answer for a center
      if (COMMITTED_CENTERS === 'center_site') expect(r.stdout).toContain(FALLBACK_OK);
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
      for (const probe of [...centerProbes(COMMITTED_CENTERS), '✓ center /admin/login (SPA)', '✓ platform GET /__site/purge', '✓ www → 308', '✓ center /portal/login (SPA, noindex)',
        '✓ platform /files/ miss → 404', '✓ center /files/*.svg → 404', '✓ platform /__preview/x (API, noindex)', '✓ platform GET /__site/health/.. (as sent)',
        '✓ center GET /__site/health/.. (as sent)', '✓ center /__preview/x (API, noindex)']) {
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
      writeFileSync(join(release, 'VERSION'), LIVE_VERSION);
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

    /** The live set: the center-site switch off (production until 2026-10-11 22:30), whatever the committed file ships. */
    async function liveOff(): Promise<void> {
      const r = await deploy(centersOff('platform_spa'));
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.stdout).toContain(centerProbes('center')[0]);
      clean();
    }

    it('center-site pre-flight: refused without the center-sites marker, or while ecms-site does not answer a center\'s `/` with its site or the live index.html', async () => {
      await liveOff();
      const before = live();
      const version = join(release, 'VERSION');
      try {
        // the code first: a release with the center renderer
        writeFileSync(version, 'abc1234\nmarkers=admin-base-capable\n');
        let r = await deploy(centersOn('platform_spa'));
        expect(r.status).toBe(1);
        expect(r.stdout).toMatch(/REFUSED: this set routes the centers' sites to ecms-site, but the live release \(\S+\/VERSION\) has no center-sites marker/);
        writeFileSync(version, LIVE_VERSION);
        // the set's route dials another address than the one the pre-flight would check
        r = await run(centersOn('platform_spa'), [], { SITE_UPSTREAM: '127.0.0.1:1' });
        expect(r.status).toBe(1);
        expect(r.stdout).toContain("REFUSED: this set routes the centers' sites to ecms-site, but not at 127.0.0.1:1 (SITE_UPSTREAM)");
        up.center.mode = '503';
        r = await deploy(centersOn('platform_spa'));
        expect(r.status).toBe(1);
        expect(r.stdout).toContain(`REFUSED: this set routes the centers' sites to ecms-site, but 127.0.0.1:${up.sitePort} answers uidemo.ecms.localhost/ with HTTP 503`);
        // an ecms-site left on an older release hands out an index.html whose chunks are gone
        up.center.mode = 'stale';
        r = await deploy(centersOn('platform_spa'));
        expect(r.status).toBe(1);
        expect(r.stdout).toContain(`REFUSED: this set routes the centers' sites to ecms-site, but its answer for uidemo.ecms.localhost/ (the SPA's fallback) is not the live release's ${release}/web/index.html: restart ecms-site`);
        // a dry run shows the pre-flight passing once ecms-site is right: the fallback, byte for byte …
        up.center.mode = 'spa';
        r = await run(centersOn('platform_spa'), ['--dry-run']);
        expect(r.status, r.stdout + r.stderr).toBe(0);
        expect(r.stdout).toContain(FALLBACK_OK);
        expect(r.stdout).toContain('-\timport prod center\n');
        expect(r.stdout).toContain('+\timport prod center_site\n');
        // … or the probe center's published site
        up.center.mode = 'published';
        r = await run(centersOn('platform_spa'), ['--dry-run']);
        expect(r.status, r.stdout + r.stderr).toBe(0);
        expect(r.stdout).toContain(PUBLISHED_OK);
      } finally {
        up.center.mode = 'spa';
        writeFileSync(version, LIVE_VERSION);
      }
      expect(live()).toBe(before);
      expect(calls()).toEqual([]);
      expect(leftovers()).toEqual([]);
    });

    it('the center-site switch ships: a center\'s `/` and robots.txt are ecms-site\'s, its preview the API\'s, its staff paths the SPA\'s; then back, Caddy first', async () => {
      await liveOff();
      const off = live();
      try {
        const r = await deploy(centersOn());
        expect(r.status, r.stdout + r.stderr).toBe(0);
        for (const probe of [FALLBACK_OK, ...centerProbes('center_site'), '✓ center /__preview/x (API, noindex)', '✓ center /admin/login (SPA)', '✓ center /login (SPA)',
          '✓ platform / (ecms-site)', '✓ center GET /__site/purge', '✓ center /files/*.svg → 404', '✓ center /r/x (noindex)']) {
          expect(r.stdout).toContain(probe);
        }
        expect(r.stdout).not.toContain('✗');
        const home = await get(spa.port, 'uidemo.ecms.localhost', '/');
        expect(home.headers['x-ecms-renderer']).toBe('site');
        expect(home.raw.equals(readFileSync(join(fx.web, 'index.html')))).toBe(true);
        // a later set whose fallback goes stale: refused by the pre-flight already, nothing changes
        up.center.mode = 'stale';
        const stale = await deploy(centersOn().replace('roll_keep 5', 'roll_keep 4'));
        expect(stale.status).toBe(1);
        expect(stale.stdout).toContain('REFUSED: ');
        // the probe center publishes its site: the next set ships too (its `/` is its page, robots.txt its own)
        up.center.mode = 'published';
        const published = await deploy(centersOn().replace('roll_keep 5', 'roll_keep 3'));
        expect(published.status, published.stdout + published.stderr).toBe(0);
        for (const probe of [PUBLISHED_OK, ...centerProbes('center_site')]) expect(published.stdout).toContain(probe);
        expect(published.stdout).not.toContain('✗');
        expect((await get(spa.port, 'uidemo.ecms.localhost', '/')).body).toContain('data-path="/"');
        up.center.mode = 'spa';
        // back: the set before the switch (centers as in Release 0) — its backup is the first one
        expect(readFileSync(join(etc, backups()[0]!), 'utf8')).toBe(off);
        const back = await run('', ['--rollback', backups()[0]!]);
        expect(back.status, back.stdout + back.stderr).toBe(0);
        for (const probe of centerProbes('center')) expect(back.stdout).toContain(probe);
        expect(live()).toBe(off);
        expect((await get(spa.port, 'uidemo.ecms.localhost', '/')).headers['x-ecms-renderer']).toBeUndefined();
      } finally {
        up.center.mode = 'spa';
        clean();
      }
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

    /** The live release's VERSION with the Phase 7 marker (docs/OPS.md §3). */
    const P7_VERSION = 'abc1234\nmarkers=admin-base-capable center-sites console-host\n';

    it('Phase 7 pre-flight: the console block needs the console-host marker, the API at API_UPSTREAM booting that host as the console; the marketing state never ships without the block', async () => {
      const before = live();
      const version = join(release, 'VERSION');
      try {
        // the code first: the live release must carry console-host
        writeFileSync(version, LIVE_VERSION);
        let r = await deploy(consoleAdded());
        expect(r.status).toBe(1);
        expect(r.stdout).toMatch(/REFUSED: this set serves the console on its own host, but the live release \(\S+\/VERSION\) has no console-host marker: deploy the code first/);
        writeFileSync(version, P7_VERSION);
        // the set routes the API elsewhere than the address the pre-flight would ask
        r = await run(consoleAdded(), [], { API_UPSTREAM: '127.0.0.1:1' });
        expect(r.status).toBe(1);
        expect(r.stdout).toContain('REFUSED: this set serves the console on its own host, but routes no API at 127.0.0.1:1 (API_UPSTREAM)');
        // the API without CONSOLE_HOST: the console's host is an unknown center to it
        up.consoleBoot.mode = 'none';
        r = await deploy(consoleAdded());
        expect(r.status).toBe(1);
        expect(r.stdout).toContain(`REFUSED: this set serves the console on admin.ecms.localhost, but the API at 127.0.0.1:${up.apiPort} does not boot it as the console: set CONSOLE_HOST in /etc/ecms/api.env and restart ecms-api first`);
        up.consoleBoot.mode = 'console';
        // the marketing state without the console's block: the console would be unreachable
        r = await deploy(withoutConsoleBlockLocal(marketing()));
        expect(r.status).toBe(1);
        expect(r.stdout).toContain('REFUSED: this set moves the console off ecms.localhost (platform_marketing) but has no console block (platform_console)');
        // all well: a dry run passes the pre-flight
        r = await run(consoleAdded(), ['--dry-run']);
        expect(r.status, r.stdout + r.stderr).toBe(0);
        expect(r.stdout).toContain('pre-flight: the API boots admin.ecms.localhost as the console');
      } finally {
        up.consoleBoot.mode = 'console';
        writeFileSync(version, LIVE_VERSION);
      }
      expect(live()).toBe(before);
      expect(calls()).toEqual([]);
      expect(leftovers()).toEqual([]);
    });

    it('Phase 7, R2: step 2 adds the console block (both hosts serve the console), step 3 the marketing set (308s, the API allowlist); back again, Caddy first', async () => {
      const version = join(release, 'VERSION');
      writeFileSync(version, P7_VERSION);
      const startSet = live();
      try {
        // step 2: the console's own block, the platform as before
        const step2 = await deploy(consoleAdded());
        expect(step2.status, step2.stdout + step2.stderr).toBe(0);
        for (const probe of ['pre-flight: the API boots admin.ecms.localhost as the console', '✓ console /login (SPA, noindex)', '✓ console /admin/m/tenant → 308 /m/tenant',
          '✓ console /api/boot (surface console)', '✓ platform /admin/login (SPA)', '✓ platform /m/tenant → 308 /admin/m/tenant', '✓ platform / (ecms-site)']) {
          expect(step2.stdout).toContain(probe);
        }
        expect(step2.stdout).not.toContain('✗');
        expect((await get(spa.port, 'admin.ecms.localhost', '/login')).headers['x-robots-tag']).toBe('noindex, nofollow');
        expect((await get(spa.port, 'ecms.localhost', '/admin/login')).body).toContain('<ecms-root>');
        const [step2Backup] = backups();
        // step 3: the marketing set
        const step3 = await deploy(marketing());
        expect(step3.status, step3.stdout + step3.stderr).toBe(0);
        for (const probe of ['✓ platform /admin/login → 308 https://admin.ecms.localhost/login (cookie cleared)', '✓ platform /signup (SPA, COOP same-origin)',
          '✓ platform POST /api/auth/refresh → 404', '✓ platform /api/platform/health → 404', '✓ platform /api/boot (the API: allowlisted)',
          '✓ platform /m/tenant → 308 https://admin.ecms.localhost/m/tenant', '✓ platform / (ecms-site)', '✓ console /login (SPA, noindex)', '✓ platform /api/public/health']) {
          expect(step3.stdout).toContain(probe);
        }
        expect(step3.stdout).not.toContain('✗');
        expect(step3.stdout).not.toContain('platform /admin/login (SPA)');
        expect((await get(spa.port, 'ecms.localhost', '/admin/login')).status).toBe(308);
        expect((await get(spa.port, 'ecms.localhost', '/api/auth/refresh', 'POST')).status).toBe(404);
        // a later marketing set whose 308s lost their cookie clearing (a snippet edit): its probe fails, the live set is restored
        const step3Live = live();
        const noCookie = await run(marketing().replace('roll_keep 5', 'roll_keep 4'), [], {}, (d) => {
          writeFileSync(join(d, 'platform.caddy'), readFileSync(join(d, 'platform.caddy'), 'utf8').replace(/\n\t\theader \+Set-Cookie "[^"]+"/g, ''));
        });
        expect(noCookie.status).toBe(1);
        expect(noCookie.stdout).toMatch(/✗ platform \/admin\/login → 308 https:\/\/admin\.ecms\.localhost\/login \(cookie cleared\) \(Location 'https:\/\/admin\.ecms\.localhost\/login', cookie clearings 0\)/);
        expect(noCookie.stdout).toContain('restored and reloaded');
        expect(live()).toBe(step3Live);
        expect((await get(spa.port, 'ecms.localhost', '/admin/login')).headers['set-cookie']).toBeDefined();
        // back: step 3 → step 2 → before, Caddy first (the code stays); the backups name the sets they replaced
        const backups3 = backups().filter((b) => readFileSync(join(etc, b), 'utf8') === consoleAdded());
        expect(backups3.length).toBeGreaterThanOrEqual(1);
        const toStep2 = await run('', ['--rollback', backups3[0]!]);
        expect(toStep2.status, toStep2.stdout + toStep2.stderr).toBe(0);
        expect(toStep2.stdout).toContain('✓ platform /admin/login (SPA)');
        expect((await get(spa.port, 'ecms.localhost', '/admin/login')).body).toContain('<ecms-root>');
        const toStart = await run('', ['--rollback', step2Backup!]);
        expect(toStart.status, toStart.stdout + toStart.stderr).toBe(0);
        expect(toStart.stdout).not.toContain('console /login');
        expect(live()).toBe(startSet);
      } finally {
        writeFileSync(version, LIVE_VERSION);
        clean();
      }
    });
  });
});
