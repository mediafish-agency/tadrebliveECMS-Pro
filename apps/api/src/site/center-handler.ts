/**
 * ecms-site's center sites (Phase 3, work package S2 — S2 owns this file and site/center-*.ts from now on; the seam it
 * implements is site/center-seam.ts, the lead's). p3-0 PLACEHOLDER: answers nothing, so every center host gets the
 * fail-open fallback — exactly ecms-site before Phase 3.
 *
 * What S2 builds behind `createCenterSiteHandler()` (docs/SAAS-DESIGN.md §1.2, §1.4 item 5, §6):
 *  - the host → center: `<slug>.<TENANT_BASE_DOMAIN>` or a VERIFIED custom domain (tenant_domains, the columns
 *    ecms_site_ro may read), `tenants.status` / `access` (a locked / suspended center → the 503 page);
 *  - its published snapshot: `SELECT tenant_id, version, published, payload, published_at, data_refreshed_at FROM
 *    site_publications WHERE tenant_id = $1` (named columns only: the role has column grants), cached in `payloads`
 *    (48 MB, ≤ 512 KB each; `/__site/purge {scope: 't:<id>'}` drops the entry — server.ts already does), asserting
 *    `payload.tenantId === resolved.id` and `payload.v === CENTER_PAYLOAD_VERSION`;
 *  - SITE_PATHS only: the pages, `/courses/<slug>` / `/teachers/<slug>`, robots.txt, sitemap.xml, the 404 page;
 *    any other path → null (Caddy sends only SITE_PATHS here once I2 ships the center routes);
 *  - rendering only through site-kit/center-api.ts; HTML cached in `html` (key host|lang|path|query|version), weak ETag;
 *  - NEVER a tenant database (no tenant pool, no API call): a crawl of center sites opens 0 tenant pools (Q3).
 */
import type { pg } from '../db/pg.js';
import type { WebAssets } from './assets.js';
import type { HtmlCache, PayloadCache } from './cache.js';
import { NO_CENTER_SITES, type CenterSiteHandler } from './center-seam.js';

export interface CenterHandlerDeps {
  /** ecms-site's read-only platform pool (2 connections, SITE_SESSION_OPTIONS) */
  pool: pg.Pool;
  payloads: PayloadCache<unknown>;
  html: HtmlCache;
  assets: WebAssets;
  production: boolean;
  /** PLATFORM_HOST, normalized (the «Powered by» link's origin) */
  platformHost: string;
  /** TENANT_BASE_DOMAIN */
  tenantBaseDomain: string;
  log: (level: 'info' | 'warn' | 'error', msg: string, extra?: Record<string, unknown>) => void;
}

export function createCenterSiteHandler(_deps: CenterHandlerDeps): CenterSiteHandler {
  return NO_CENTER_SITES;
}
