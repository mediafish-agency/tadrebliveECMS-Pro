/**
 * Center domains (primary subdomain + custom domains). Used by the platform console and by the center's
 * own settings page (scoped to its tenant). Every change invalidates the host resolver cache.
 */
import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { TenantDomainInfo } from '@ecms/shared';
import { and, asc, desc, eq } from 'drizzle-orm';
import { env, isProd } from '../config/env.js';
import { TenantResolver } from '../core/tenancy/tenant-resolver.service.js';
import { platformDb } from '../db/platform-db.js';
import { tenantDomains, tenants } from '../db/platform.schema.js';
import { platformAuditLog } from './audit.js';
import { checkDomainDns } from './dns-check.js';
import { customDomainProblem } from './validation.js';

type DomainRow = typeof tenantDomains.$inferSelect;

const toInfo = (d: DomainRow): TenantDomainInfo => ({
  id: d.id, domain: d.domain, kind: d.kind, isPrimary: d.isPrimary, verifiedAt: d.verifiedAt ? d.verifiedAt.toISOString() : null,
});

const MSG = {
  invalid: { ar: 'اسم الدومين مش صحيح', en: 'Invalid domain name' },
  reserved: { ar: 'الدومين ده محجوز للمنصة', en: 'This domain is reserved by the platform' },
  taken: { ar: 'الدومين ده متسجل لسنتر تاني', en: 'This domain is already in use' },
  primary: { ar: 'مينفعش تمسح الدومين الأساسي', en: 'The primary domain cannot be removed' },
  notPointed: { ar: 'الدومين لسه مش متوجّه علينا، راجع إعدادات الـ DNS واستنى شوية', en: 'The domain does not point to us yet; check its DNS records' },
};

@Injectable()
export class DomainsService {
  constructor(private readonly resolver: TenantResolver) {}

  async list(tenantId: number): Promise<TenantDomainInfo[]> {
    const rows = await platformDb().select().from(tenantDomains).where(eq(tenantDomains.tenantId, tenantId))
      .orderBy(desc(tenantDomains.isPrimary), asc(tenantDomains.id));
    return rows.map(toInfo);
  }

  async add(tenantId: number, rawDomain: string): Promise<TenantDomainInfo> {
    const e = env();
    const domain = rawDomain.trim().toLowerCase().replace(/\.+$/, '');
    const problem = customDomainProblem(domain, { baseDomain: e.TENANT_BASE_DOMAIN, platformHost: e.PLATFORM_HOST, allowLocalhost: !isProd() });
    if (problem) throw new UnprocessableEntityException({ code: problem, message: problem === 'domain_reserved' ? MSG.reserved : MSG.invalid, issues: [{ path: 'domain', code: problem }] });
    const [t] = await platformDb().select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    if (!t) throw new NotFoundException({ code: 'tenant_not_found' });
    const [row] = await platformDb().insert(tenantDomains).values({ tenantId, domain, kind: 'custom', isPrimary: false }).onConflictDoNothing().returning();
    if (!row) throw new ConflictException({ code: 'domain_taken', message: MSG.taken, issues: [{ path: 'domain', code: 'domain_taken' }] });
    this.resolver.invalidateHost(domain);
    await platformAuditLog('domain.added', tenantId, { domain });
    return toInfo(row);
  }

  /** DNS check, then verified_at = now(). `tenantId` scopes the lookup (center settings page). */
  async verify(domainId: number, tenantId?: number): Promise<TenantDomainInfo> {
    const d = await this.find(domainId, tenantId);
    if (d.verifiedAt) return toInfo(d);
    const e = env();
    const finding = await checkDomainDns(d.domain, { baseDomain: e.TENANT_BASE_DOMAIN, platformHost: e.PLATFORM_HOST, publicIp: e.PUBLIC_IP, allowLocalhost: !isProd() });
    if (!finding.ok) {
      throw new UnprocessableEntityException({
        code: 'domain_not_pointed', message: MSG.notPointed,
        details: { found: { cname: finding.cname, a: finding.a }, expected: { cname: e.PLATFORM_HOST, a: e.PUBLIC_IP } },
      });
    }
    const [row] = await platformDb().update(tenantDomains).set({ verifiedAt: new Date() }).where(eq(tenantDomains.id, d.id)).returning();
    this.resolver.invalidateHost(d.domain);
    this.resolver.invalidateTenant(d.tenantId);
    await platformAuditLog('domain.verified', d.tenantId, { domain: d.domain });
    return toInfo(row!);
  }

  async remove(domainId: number, tenantId?: number): Promise<void> {
    const d = await this.find(domainId, tenantId);
    if (d.isPrimary) throw new ConflictException({ code: 'domain_primary', message: MSG.primary });
    await platformDb().delete(tenantDomains).where(eq(tenantDomains.id, d.id));
    this.resolver.invalidateHost(d.domain);
    this.resolver.invalidateTenant(d.tenantId);
    await platformAuditLog('domain.removed', d.tenantId, { domain: d.domain });
  }

  private async find(domainId: number, tenantId?: number): Promise<DomainRow> {
    const where = tenantId === undefined ? eq(tenantDomains.id, domainId) : and(eq(tenantDomains.id, domainId), eq(tenantDomains.tenantId, tenantId));
    const [d] = await platformDb().select().from(tenantDomains).where(where).limit(1);
    if (!d) throw new NotFoundException({ code: 'domain_not_found' });
    return d;
  }
}
