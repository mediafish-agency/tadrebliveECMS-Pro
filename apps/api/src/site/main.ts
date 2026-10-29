/**
 * ecms-site — the public-site renderer (docs/SAAS-DESIGN.md §1.1, §1.2, §1.4, §8.2; work package S1). A second Node
 * process built from apps/api (`npm run build:site` → dist/site/main.js; systemd unit ecms-site, SITE_PORT on loopback).
 * It reads only PUBLISHED data from ecms_platform with the SELECT-only role (SITE_DATABASE_URL; pool 2), renders with
 * apps/api/src/site-kit, and never opens a tenant pool or loads Nest.
 *
 * Boot: hash the web build's site.css / site.js, derive the site key, load the snapshot (retrying until the DB answers),
 * THEN listen — a restart never answers a bare 503: until the port opens Caddy retries and then shows its fallback page
 * (deploy/site-check.mjs waits for the port) — and poll `site_state` every 15 s. SIGTERM / SIGINT close the server and
 * the pool.
 * Contracts: @ecms/shared site/dto.ts (headers, SitePurgeRequest), site/paths.ts (SITE_INTERNAL_PATHS).
 */
import { env } from '../config/env.js';
import { mediaCdnBase } from '../core/storage/object-store.js';
import { consoleIsolated } from '../core/tenancy/console-host.js';
import { normalizeHost } from '../core/tenancy/host.js';
import { deriveSiteKey } from '../site-kit/api.js';
import { loadWebAssets, resolveWebDist } from './assets.js';
import { HtmlCache, PayloadCache, isPlatformKey } from './cache.js';
import { createCenterSiteHandler } from './center-handler.js';
import { createSitePool, PgSiteSource } from './db.js';
import { WindowLimiter } from './limiter.js';
import { createSiteServer } from './server.js';
import { SiteStore } from './store.js';

const EPOCH_POLL_MS = 15_000;

const log = (level: 'info' | 'warn' | 'error', msg: string, extra: Record<string, unknown> = {}) =>
  console[level === 'info' ? 'log' : level](JSON.stringify({ level, msg, ...extra }));

const e = env();
const production = e.NODE_ENV === 'production';
const webDir = resolveWebDist(e.WEB_DIST_DIR);
if (!webDir) log('warn', 'ecms-site: no web build found (WEB_DIST_DIR); site.css / site.js are linked unversioned');
const assets = loadWebAssets(webDir);
const siteKey = e.ECMS_SECRET_KEY ? deriveSiteKey(e.ECMS_SECRET_KEY) : null;
if (!siteKey) log('warn', 'ecms-site: ECMS_SECRET_KEY is not set; /__site/purge is refused (the 15 s epoch poll still applies)');

const pool = createSitePool();
// Phase 7 (A.1's invariant, P7-A's single source core/tenancy/console-host.ts): third-party tags only once the console
// has left this host — CONSOLE_HOST set and CONSOLE_ALSO_ON_PLATFORM off
const tagsAllowed = consoleIsolated(e);
const store = new SiteStore(new PgSiteSource(pool), { tagsAllowed });
log('info', `ecms-site: browser tags ${tagsAllowed ? 'allowed (analytics.browserTags decides)' : 'off (CONSOLE_HOST unset or CONSOLE_ALSO_ON_PLATFORM on)'}`);
const html = new HtmlCache(e.SITE_CACHE_MB * 1024 * 1024);
const payloads = new PayloadCache();
const platformHost = normalizeHost(e.PLATFORM_HOST) ?? e.PLATFORM_HOST;
const tenantBaseDomain = e.TENANT_BASE_DOMAIN.toLowerCase();
// Phase 5: uploaded files linked through the media CDN while MEDIA_STORAGE=spaces (read once: a change is a restart)
const mediaBase = mediaCdnBase();
if (mediaBase) log('info', 'ecms-site: media linked through the CDN', { mediaBase });

const server = createSiteServer({
  store, html, payloads, assets, siteKey,
  platformHost, tenantBaseDomain, production, devWebPort: e.DEV_WEB_PORT,
  devStatic: production ? null : { filesDir: e.FILES_DIR },
  limits: { signin: new WindowLimiter(20, 60_000), search: new WindowLimiter(30, 60_000) },
  log, mediaBase,
  // SEO-A: the IndexNow key file on every host (cms/indexnow.ts pings with it); unset = no file
  indexNowKey: e.INDEXNOW_KEY ?? null,
  // Phase 3: the center sites (S2); every failure there falls back to the SPA index (site/center-seam.ts)
  center: createCenterSiteHandler({ pool, payloads, html, assets, production, platformHost, tenantBaseDomain, log, mediaBase }),
});

/** Load until the DB answers (the port stays closed meanwhile), then keep polling the epoch. */
async function boot(): Promise<void> {
  for (let attempt = 1; !store.snapshot; attempt++) {
    try {
      const s = await store.reload();
      log('info', 'ecms-site snapshot loaded', { epoch: s.epoch, pages: s.pages.length, bytes: s.bytes });
    } catch (err) {
      store.lastError = String((err as Error)?.message ?? err);
      log('error', 'ecms-site snapshot load failed', { attempt, error: store.lastError });
      await new Promise((r) => setTimeout(r, Math.min(30_000, 1000 * attempt)));
    }
  }
}

let polling = false;
const poll = setInterval(() => {
  if (polling || !store.snapshot) return;
  polling = true;
  store.refreshIfChanged()
    .then((changed) => {
      if (!changed) return;
      // the platform's pages only (SEO-A): a center's entries follow its own stamp
      html.deleteWhere(isPlatformKey);
      log('info', 'ecms-site snapshot reloaded (epoch change)', { epoch: store.snapshot?.epoch });
    })
    .catch((err: unknown) => {
      store.lastError = String((err as Error)?.message ?? err);
      log('error', 'ecms-site epoch poll failed', { error: store.lastError });
    })
    .finally(() => { polling = false; });
}, EPOCH_POLL_MS);
poll.unref();

void boot().then(() => {
  server.listen(e.SITE_PORT, e.BIND, () => log('info', `ecms-site listening on ${e.BIND}:${e.SITE_PORT}`, { web: webDir, css: assets.urls.css }));
});

const stop = () => {
  clearInterval(poll);
  server.close(() => {
    void pool.end().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 5_000).unref();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
