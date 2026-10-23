/**
 * ecms-site's database access (docs/SAAS-DESIGN.md §2.1 "Read-only role", §8.2): the platform DB only, a pool of 2,
 * SELECT-only. With SITE_DATABASE_URL the role is `ecms_site_ro` (column-level grants on `tenants`: id, slug, status,
 * access, name_ar, name_en). Without it (development) the app's connection is used with
 * `default_transaction_read_only=on`, which guards against bugs, not a compromise. Every query is parameterized.
 */
import { env } from '../config/env.js';
import { baseConn, pg } from '../db/pg.js';
import type { RawAddonRow, RawCategory, RawMedia, RawPage, RawPlanRow, RawPost, RawRedirect, SiteData, SiteSource } from './store.js';

export const SITE_POOL_MAX = 2;

/**
 * Session settings of every connection: read-only, and no statement may wait long — a lock held by a migration or a
 * stalled server must never pin one of the two connections (the epoch poll would stop, `/signin` lookups would queue).
 */
export const SITE_SESSION_OPTIONS = '-c default_transaction_read_only=on -c statement_timeout=5000 -c lock_timeout=2000 -c idle_in_transaction_session_timeout=30000';

/**
 * Client-side bound of a query: a network that drops packets (no RST) leaves the server's statement_timeout unheard,
 * so the client gives up too; the pool then discards that connection (released with the error).
 */
export const SITE_QUERY_TIMEOUT_MS = 8_000;

/**
 * SITE_DATABASE_URL as the pool takes it: an `options` in the URL (the read-only fallback URL of docs/OPS.md §12.1) is
 * MERGED with SITE_SESSION_OPTIONS — node-postgres would otherwise let the URL's `options` replace them and lose the
 * timeouts. SITE_SESSION_OPTIONS come last, so they win over the same setting in the URL.
 */
export function siteUrlConfig(raw: string): { connectionString: string; options: string } {
  const url = new URL(raw);
  const urlOptions = url.searchParams.get('options') ?? '';
  url.searchParams.delete('options');
  return { connectionString: url.toString(), options: `${urlOptions} ${SITE_SESSION_OPTIONS}`.trim() };
}

export function createSitePool(): pg.Pool {
  const e = env();
  const common = {
    max: SITE_POOL_MAX, idleTimeoutMillis: 60_000, connectionTimeoutMillis: 8_000, query_timeout: SITE_QUERY_TIMEOUT_MS, keepAlive: true, application_name: 'ecms-site',
  };
  const pool = e.SITE_DATABASE_URL
    ? new pg.Pool({ ...common, ...siteUrlConfig(e.SITE_DATABASE_URL), ssl: baseConn().ssl })
    : new pg.Pool({ ...baseConn(), ...common, database: e.PLATFORM_DB, options: SITE_SESSION_OPTIONS });
  // a dropped connection must reject its query, never crash the process
  pool.on('error', () => undefined);
  pool.on('connect', (client) => client.on('error', () => undefined));
  return pool;
}

/** A live post: published, or published before and waiting for a scheduled re-publish (A2's cms/links.ts rule). */
const LIVE_POST = `(status = 'published' OR (status = 'scheduled' AND published_at IS NOT NULL)) AND body_published IS NOT NULL`;
const PAGES_SQL = `
  SELECT p.id, p.slug, p.kind, p.title, p.langs, p.legal_version AS "legalVersion", v.doc, v.published_at AS "publishedAt"
    FROM cms_pages p JOIN cms_page_versions v ON v.id = p.published_version_id
   WHERE p.status <> 'archived'
   ORDER BY p.id`;
const GLOBALS_SQL = `SELECT key, published FROM cms_globals WHERE published IS NOT NULL`;
/** The live posts, newest first (exported: the API's draft preview loads the same rows for blog-latest / help-search). */
export const POSTS_SQL = `
  SELECT id, kind, slug, category_id AS "categoryId", title, excerpt, body_published AS body, cover_media_id AS "coverMediaId",
         author_name AS "authorName", tags, seo, langs, published_at AS "publishedAt", updated_at AS "updatedAt", featured
    FROM cms_posts
   WHERE ${LIVE_POST} AND (published_at IS NULL OR published_at <= now())
   ORDER BY published_at DESC NULLS LAST, id DESC`;
export const CATEGORIES_SQL = `SELECT id, kind, slug, name, description, icon, sort FROM cms_categories WHERE active ORDER BY sort, id`;
const REDIRECTS_SQL = `SELECT from_path AS "fromPath", to_path AS "toPath", code FROM cms_redirects`;
const MEDIA_SQL = `SELECT id, mime, width, height, variants, og_variant AS "ogVariant", alt, focal, kind, duration_ms AS "durationMs", poster_media_id AS "posterMediaId" FROM cms_media WHERE deleted_at IS NULL`;
const PLANS_SQL = `
  SELECT p.code, p.name, p.tagline, p.features, p.highlight, p.trial_days AS "trialDays", pr.period, pr.amount_gross AS "amountGross", pr.currency,
         p.entitlements, p.limits->'learningStorageBytes' AS "learningStorageBytes"
    FROM plans p LEFT JOIN plan_prices pr ON pr.plan_id = p.id AND pr.active
   WHERE p.active AND p.is_public
   ORDER BY p.sort, p.id, pr.period`;
/**
 * Phase 10 (platform 0018, which grants ecms_site_ro SELECT on both tables): the public add-ons with their active prices
 * per unit — the storage pack's line under the Learning plan's card. Read under a savepoint: a database without the
 * tables or the grant serves the pages without the line, never a failed snapshot.
 */
const ADDONS_SQL = `
  SELECT a.code, a.name, a.description, a.limit_key AS "limitKey", a.unit_value AS "unitValue", a.requires_entitlement AS "requires",
         a.max_quantity AS "maxQuantity", pr.period, pr.amount_gross AS "amountGross"
    FROM addons a LEFT JOIN addon_prices pr ON pr.addon_id = a.id AND pr.active
   WHERE a.active AND a.is_public
   ORDER BY a.sort, a.id, pr.period`;
const SETTINGS_SQL = `SELECT key, value FROM platform_settings WHERE key IN ('brand', 'signup', 'lifecycle', 'analytics')`;
const EPOCH_SQL = `SELECT epoch FROM site_state WHERE scope_key = 'platform'`;

/** The SQL source of the snapshot. */
export class PgSiteSource implements SiteSource {
  constructor(private readonly pool: pg.Pool) {}

  async epoch(): Promise<number> {
    const r = await this.pool.query<{ epoch: number }>(EPOCH_SQL);
    return Number(r.rows[0]?.epoch ?? 0);
  }

  async load(): Promise<SiteData> {
    const c = await this.pool.connect();
    let failed: Error | undefined;
    try {
      // one consistent view of everything a publish changes together
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const q = async <T extends pg.QueryResultRow>(sql: string) => (await c.query<T>(sql)).rows;
      const [epochRows, pages, globals, posts, categories, redirects, media, plans, settings] = [
        await q<{ epoch: number }>(EPOCH_SQL), await q<RawPage>(PAGES_SQL), await q<{ key: string; published: unknown }>(GLOBALS_SQL), await q<RawPost>(POSTS_SQL),
        await q<RawCategory>(CATEGORIES_SQL), await q<RawRedirect>(REDIRECTS_SQL), await q<RawMedia>(MEDIA_SQL), await q<RawPlanRow>(PLANS_SQL),
        await q<{ key: string; value: unknown }>(SETTINGS_SQL),
      ];
      await c.query('SAVEPOINT site_addons');
      const addons = await q<RawAddonRow>(ADDONS_SQL).then(
        async (rows) => { await c.query('RELEASE SAVEPOINT site_addons'); return rows; },
        async () => { await c.query('ROLLBACK TO SAVEPOINT site_addons'); return [] as RawAddonRow[]; },
      );
      await c.query('COMMIT');
      return { epoch: Number(epochRows[0]?.epoch ?? 0), pages, globals, posts, categories, redirects, media, plans, settings, addons };
    } catch (e) {
      failed = e instanceof Error ? e : new Error(String(e));
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      // a failed load (a timeout above all) may leave the connection mid-query: the pool discards it
      c.release(failed);
    }
  }

  async tenantExists(slug: string): Promise<boolean> {
    const r = await this.pool.query(`SELECT 1 FROM tenants WHERE slug = $1 AND status <> 'archived' LIMIT 1`, [slug]);
    return (r.rowCount ?? 0) > 0;
  }

  async searchHelp(q: string, limit: number): Promise<number[]> {
    // the same normalization as the stored search_text (ecms_norm: Arabic letters, case, diacritics)
    const r = await this.pool.query<{ id: number }>(
      `SELECT id FROM cms_posts
        WHERE kind = 'help' AND ${LIVE_POST} AND (published_at IS NULL OR published_at <= now())
          AND search_text LIKE '%' || replace(replace(replace(ecms_norm($1), '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'
        ORDER BY featured DESC, published_at DESC NULLS LAST
        LIMIT $2`,
      [q, limit],
    );
    return r.rows.map((x) => x.id);
  }
}
