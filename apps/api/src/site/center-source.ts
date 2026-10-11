/**
 * ecms-site's reads for the center sites (S2; docs/SAAS-DESIGN.md §1.4 item 5, §2.3): the PLATFORM database only, with
 * the renderer's read-only pool (ecms_site_ro: column grants), NAMED columns only:
 *  - host → center: `tenant_domains (domain, tenant_id, verified_at)` ⋈ `tenants (id, slug, status, access)` — a
 *    verified domain only, exactly as the API's TenantResolver resolves it (the `<slug>` subdomain is a verified row);
 *  - the snapshot: `site_publications (tenant_id, version, published, payload, published_at, data_refreshed_at)` —
 *    never `prev_payload` (the role cannot read it anyway);
 *  - its stamp (the same row without the payload) to revalidate a cached snapshot cheaply.
 * NEVER a tenant database, never an API call: a crawl of every center site opens 0 tenant pools.
 */
import type { pg } from '../db/pg.js';

/** The center a host serves (only what the renderer needs). */
export interface CenterHostRow {
  tenantId: number;
  slug: string;
  /** tenants.status: provisioning | active | suspended | failed | archived */
  status: string;
  /** tenants.access: full | read_only | billing_only (§4.3) */
  access: string;
}

/** What changes when A5 publishes or the data refresher rewrites the catalog. */
export interface CenterPublicationStamp {
  version: number;
  published: boolean;
  /** ISO timestamps (null when unset) */
  publishedAt: string | null;
  dataRefreshedAt: string | null;
}

export interface CenterPublicationRow extends CenterPublicationStamp {
  tenantId: number;
  /** the payload as stored (JSON text: its UTF-8 size is what the payload LRU counts); null when there is none */
  payloadText: string | null;
}

export interface CenterSource {
  resolveHost(host: string): Promise<CenterHostRow | null>;
  publication(tenantId: number): Promise<CenterPublicationRow | null>;
  stamp(tenantId: number): Promise<CenterPublicationStamp | null>;
}

export const CENTER_HOST_SQL = `
  SELECT t.id AS "tenantId", t.slug, t.status, t.access
    FROM tenant_domains d JOIN tenants t ON t.id = d.tenant_id
   WHERE d.domain = $1 AND d.verified_at IS NOT NULL
   LIMIT 1`;
export const CENTER_PUBLICATION_SQL = `
  SELECT tenant_id AS "tenantId", version, published, payload::text AS "payloadText", published_at AS "publishedAt", data_refreshed_at AS "dataRefreshedAt"
    FROM site_publications
   WHERE tenant_id = $1`;
export const CENTER_STAMP_SQL = `
  SELECT version, published, published_at AS "publishedAt", data_refreshed_at AS "dataRefreshedAt"
    FROM site_publications
   WHERE tenant_id = $1`;

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null);

/** The SQL source over ecms-site's read-only platform pool. */
export class PgCenterSource implements CenterSource {
  constructor(private readonly pool: pg.Pool) {}

  async resolveHost(host: string): Promise<CenterHostRow | null> {
    const r = await this.pool.query<{ tenantId: number; slug: string; status: string; access: string | null }>(CENTER_HOST_SQL, [host]);
    const row = r.rows[0];
    return row ? { tenantId: Number(row.tenantId), slug: row.slug, status: row.status, access: row.access ?? 'full' } : null;
  }

  async publication(tenantId: number): Promise<CenterPublicationRow | null> {
    const r = await this.pool.query<{ tenantId: number; version: number | string; published: boolean; payloadText: string | null; publishedAt: unknown; dataRefreshedAt: unknown }>(CENTER_PUBLICATION_SQL, [tenantId]);
    const row = r.rows[0];
    if (!row) return null;
    return {
      tenantId: Number(row.tenantId), version: Number(row.version), published: row.published === true, payloadText: row.payloadText,
      publishedAt: iso(row.publishedAt), dataRefreshedAt: iso(row.dataRefreshedAt),
    };
  }

  async stamp(tenantId: number): Promise<CenterPublicationStamp | null> {
    const r = await this.pool.query<{ version: number | string; published: boolean; publishedAt: unknown; dataRefreshedAt: unknown }>(CENTER_STAMP_SQL, [tenantId]);
    const row = r.rows[0];
    return row ? { version: Number(row.version), published: row.published === true, publishedAt: iso(row.publishedAt), dataRefreshedAt: iso(row.dataRefreshedAt) } : null;
  }
}
