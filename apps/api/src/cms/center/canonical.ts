/**
 * The website's canonical domain (`site_settings.canonical_domain`, docs/SAAS-DESIGN.md §1.5 / §2.4 / §6): `rel=canonical`
 * and the sitemap's URLs point to it. It must be a custom domain of THIS center that the existing domain verification
 * (platform/domains.service.ts: DNS TXT proof, `tenant_domains.verified_at`) has verified; the center's own `<slug>`
 * subdomain is the default and is stored as null. `tenant_domains.is_primary` is never read or changed here, so the
 * auto subdomain stays protected from removal. A canonical domain removed later (domains.service) no longer counts: the
 * snapshot and the status fall back to the subdomain (liveCanonical).
 */
import { and, eq, isNotNull } from 'drizzle-orm';
import { env, isProd } from '../../config/env.js';
import { normalizeHost, primaryDomainFor, publicUrl } from '../../core/tenancy/host.js';
import { tenantDomains } from '../../db/platform.schema.js';
import type { PlatformConn, TenantRecord } from '../../db/types.js';
import { siteError } from './errors.js';

/** The center's own subdomain (`<slug>.<TENANT_BASE_DOMAIN>`). */
export const slugHost = (t: Pick<TenantRecord, 'slug'>): string => primaryDomainFor(t.slug, env().TENANT_BASE_DOMAIN);

/** Whether `domain` is a verified custom domain of `tenantId`. */
async function verifiedCustom(conn: PlatformConn, tenantId: number, domain: string): Promise<boolean> {
  const [row] = await conn.select({ id: tenantDomains.id }).from(tenantDomains)
    .where(and(eq(tenantDomains.tenantId, tenantId), eq(tenantDomains.domain, domain), eq(tenantDomains.kind, 'custom'), isNotNull(tenantDomains.verifiedAt)))
    .limit(1);
  return !!row;
}

/**
 * The value to store for a requested canonical domain: null (the subdomain) for null / '' / the center's own slug
 * host, the normalized domain when it is a verified custom domain of this center; 422 site_canonical_invalid otherwise.
 */
export async function checkCanonicalDomain(conn: PlatformConn, t: Pick<TenantRecord, 'id' | 'slug'>, requested: string | null | undefined): Promise<string | null> {
  if (requested === null || requested === undefined || requested.trim() === '') return null;
  const domain = normalizeHost(requested);
  if (!domain || domain !== requested.trim().toLowerCase().replace(/\.+$/, '')) throw siteError('site_canonical_invalid', { domain: requested.slice(0, 253) });
  if (domain === slugHost(t)) return null;
  if (!(await verifiedCustom(conn, t.id, domain))) throw siteError('site_canonical_invalid', { domain });
  return domain;
}

/** The stored canonical domain while it is still verified for this center; null (the subdomain) otherwise. */
export async function liveCanonical(conn: PlatformConn, tenantId: number, stored: string | null): Promise<string | null> {
  if (!stored) return null;
  return (await verifiedCustom(conn, tenantId, stored)) ? stored : null;
}

/** The site's public URL: the canonical domain, else the subdomain (https in production, the dev web port otherwise). */
export function siteUrl(t: Pick<TenantRecord, 'slug'>, canonical: string | null): string {
  return publicUrl(canonical ?? slugHost(t), isProd(), env().DEV_WEB_PORT);
}
