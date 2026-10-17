/**
 * Center domains (primary subdomain + custom domains). Used by the platform console and by the center's
 * own settings page (scoped to its tenant). Every change that affects host resolution invalidates the resolver cache.
 *
 * A custom domain is a claim bound to the claiming center (review findings 15/18):
 * - add() creates a pending claim with a random verify token. Several centers may hold a pending claim on the same
 *   domain (at most one each), so an unverified claim never blocks the real owner; a domain already verified by
 *   another center does (409 domain_taken).
 * - verify() needs the TXT record carrying THIS claim's token plus routing to us (dns-check.ts). The partial unique
 *   index tenant_domains_verified_domain_uq keeps "one verified center per domain" true under races.
 * - A pending claim lives PENDING_CLAIM_TTL_HOURS: expired claims are purged (list/add/verify) and can no longer be
 *   verified; adding the domain again starts a fresh claim with a new token.
 * Primary subdomains are inserted verified by provisioning and never need a token.
 */
import { randomBytes } from 'node:crypto';
import { ConflictException, GoneException, Inject, Injectable, NotFoundException, Optional, UnprocessableEntityException } from '@nestjs/common';
import type { TenantDomainInfo } from '@ecms/shared';
import { and, asc, desc, eq, isNotNull, isNull, lt, sql, type SQL } from 'drizzle-orm';
import { env, isProd } from '../config/env.js';
import { findPgError } from '../core/http/error-mapping.js';
import { primaryDomainFor } from '../core/tenancy/host.js';
import { TenantResolver } from '../core/tenancy/tenant-resolver.service.js';
import { platformDb } from '../db/platform-db.js';
import { tenantDomains, tenants } from '../db/platform.schema.js';
import { platformAuditLog } from './audit.js';
import { forgetTlsDenial } from './tls-ask.controller.js';
import { checkDomainDns, systemDns, verifyRecordName, verifyRecordValue, type DnsLookup } from './dns-check.js';
import { customDomainProblem } from './validation.js';

type DomainRow = typeof tenantDomains.$inferSelect;

/** Unverified custom-domain claims are dropped after this many hours. */
export const PENDING_CLAIM_TTL_HOURS = 72;
const PENDING_CLAIM_TTL_MS = PENDING_CLAIM_TTL_HOURS * 3_600_000;

/** Nest token for the DNS port (tests provide a fake resolver). */
export const DNS_LOOKUP = Symbol('DNS_LOOKUP');

/** DNS records a center must create to verify one pending custom domain. */
export interface DomainVerificationInfo {
  /** TXT record name: `_ecms-verify.<domain>` */
  txtName: string;
  /** TXT record value: `ecms-verify=<token>` */
  txtValue: string;
  /** CNAME target: the center's own primary subdomain */
  cnameTarget: string;
  /** or an A record with this address (apex domains cannot have a CNAME) */
  aValue: string;
  /** the pending claim is dropped after this instant (ISO) */
  expiresAt: string;
}

/** TenantDomainInfo + the verification instructions of a pending custom domain (null otherwise). */
export type DomainInfo = TenantDomainInfo & { verification: DomainVerificationInfo | null };

interface Hints {
  primaryHost: string;
  publicIp: string;
}

const toInfo = (d: DomainRow, h: Hints): DomainInfo => ({
  id: d.id, domain: d.domain, kind: d.kind, isPrimary: d.isPrimary, verifiedAt: d.verifiedAt ? d.verifiedAt.toISOString() : null,
  verification: !d.verifiedAt && d.kind === 'custom' && d.verifyToken
    ? {
        txtName: verifyRecordName(d.domain), txtValue: verifyRecordValue(d.verifyToken), cnameTarget: h.primaryHost, aValue: h.publicIp,
        expiresAt: new Date(d.createdAt.getTime() + PENDING_CLAIM_TTL_MS).toISOString(),
      }
    : null,
});

/** 128 random bits, hex: unguessable and safe to paste into any DNS panel. */
export const newVerifyToken = (): string => randomBytes(16).toString('hex');

/** Pending custom claims older than the TTL (DB clock, like created_at). */
const expiredClaim = (): SQL => and(
  isNull(tenantDomains.verifiedAt), eq(tenantDomains.kind, 'custom'),
  lt(tenantDomains.createdAt, sql.raw(`now() - interval '${PENDING_CLAIM_TTL_HOURS} hours'`)),
)!;

const MSG = {
  invalid: { ar: 'اسم النطاق غير صحيح', en: 'Invalid domain name' },
  reserved: { ar: 'هذا النطاق محجوز للمنصة', en: 'This domain is reserved by the platform' },
  taken: { ar: 'هذا النطاق مسجل لمركز آخر', en: 'This domain is already in use' },
  primary: { ar: 'لا يمكن حذف النطاق الأساسي', en: 'The primary domain cannot be removed' },
  txtMissing: {
    ar: 'لم يُعثر على سجل TXT الخاص بالتحقق بعد. تأكد من الاسم والقيمة بدقة، ثم انتظر قليلًا وحاول مرة أخرى.',
    en: 'The verification TXT record was not found yet. Check its exact name and value, then try again shortly',
  },
  notPointed: { ar: 'سجل التحقق صحيح، لكن النطاق لم يُوجَّه إلى المنصة بعد. راجع سجل CNAME أو سجل A، ثم انتظر قليلًا.', en: 'The TXT record is fine, but the domain does not point to us yet; check its CNAME or A record' },
  expired: {
    ar: `انتهت مهلة التحقق من هذا النطاق (المهلة بالساعات: ${PENDING_CLAIM_TTL_HOURS}). أضفه مرة أخرى لتحصل على رمز تحقق جديد`,
    en: `This domain claim expired after ${PENDING_CLAIM_TTL_HOURS} hours. Add the domain again to get a new verification code`,
  },
};

const taken = () => new ConflictException({ code: 'domain_taken', message: MSG.taken, issues: [{ path: 'domain', code: 'domain_taken' }] });

@Injectable()
export class DomainsService {
  private readonly dns: DnsLookup;

  constructor(private readonly resolver: TenantResolver, @Optional() @Inject(DNS_LOOKUP) dns?: DnsLookup | null) {
    this.dns = dns ?? systemDns();
  }

  async list(tenantId: number): Promise<DomainInfo[]> {
    await this.purgeExpired(eq(tenantDomains.tenantId, tenantId));
    const rows = await platformDb().select().from(tenantDomains).where(eq(tenantDomains.tenantId, tenantId))
      .orderBy(desc(tenantDomains.isPrimary), asc(tenantDomains.id));
    const claims = await Promise.all(rows.map((r) => this.ensureToken(r)));
    const hints = await this.hints(tenantId);
    return claims.map((r) => toInfo(r, hints));
  }

  async add(tenantId: number, rawDomain: string): Promise<DomainInfo> {
    const e = env();
    const domain = rawDomain.trim().toLowerCase().replace(/\.+$/, '');
    const problem = customDomainProblem(domain, { baseDomain: e.TENANT_BASE_DOMAIN, platformHost: e.PLATFORM_HOST, consoleHost: e.CONSOLE_HOST, allowLocalhost: !isProd() });
    if (problem) throw new UnprocessableEntityException({ code: problem, message: problem === 'domain_reserved' ? MSG.reserved : MSG.invalid, issues: [{ path: 'domain', code: problem }] });
    const [t] = await platformDb().select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    if (!t) throw new NotFoundException({ code: 'tenant_not_found' });

    await this.purgeExpired(eq(tenantDomains.domain, domain));
    const holder = await this.verifiedHolder(domain);
    if (holder !== null && holder !== tenantId) throw taken();

    const [row] = await platformDb().insert(tenantDomains)
      .values({ tenantId, domain, kind: 'custom', isPrimary: false, verifyToken: newVerifyToken() })
      .onConflictDoNothing({ target: [tenantDomains.domain, tenantDomains.tenantId] })
      .returning();
    if (!row) {
      // this center already holds the domain (verified, or a live pending claim): same row, same token
      const [own] = await platformDb().select().from(tenantDomains)
        .where(and(eq(tenantDomains.domain, domain), eq(tenantDomains.tenantId, tenantId))).limit(1);
      if (!own) throw taken();
      return toInfo(await this.ensureToken(own), await this.hints(tenantId));
    }
    await platformAuditLog('domain.added', tenantId, { domain });
    return toInfo(row, await this.hints(tenantId));
  }

  /**
   * DNS proof for THIS center's claim (TXT token + routing), then verified_at = now().
   * `tenantId` scopes the lookup (center settings page); the platform console passes none.
   */
  async verify(domainId: number, tenantId?: number): Promise<DomainInfo> {
    const d = await this.find(domainId, tenantId);
    if (d.verifiedAt) return toInfo(d, await this.hints(d.tenantId));
    if ((await this.purgeExpired(eq(tenantDomains.id, d.id))).length) {
      throw new GoneException({ code: 'domain_claim_expired', message: MSG.expired });
    }
    const holder = await this.verifiedHolder(d.domain);
    if (holder !== null && holder !== d.tenantId) throw taken();

    const claim = await this.ensureToken(d);
    const own = await this.ownHosts(d.tenantId);
    const e = env();
    const finding = await checkDomainDns(claim.domain, { cnameTargets: own, publicIp: e.PUBLIC_IP, token: claim.verifyToken, allowLocalhost: !isProd() }, this.dns);
    if (!finding.ok) {
      throw new UnprocessableEntityException({
        code: finding.owned ? 'domain_not_pointed' : 'domain_txt_missing',
        message: finding.owned ? MSG.notPointed : MSG.txtMissing,
        details: {
          found: { cname: finding.cname, a: finding.a, txt: finding.txt },
          expected: { txt: { name: verifyRecordName(claim.domain), value: verifyRecordValue(claim.verifyToken!) }, cname: own[0] ?? null, a: e.PUBLIC_IP },
          checks: { txt: finding.owned, pointed: finding.pointed },
        },
      });
    }

    let row: DomainRow | undefined;
    try {
      [row] = await platformDb().update(tenantDomains).set({ verifiedAt: new Date() })
        .where(and(eq(tenantDomains.id, claim.id), isNull(tenantDomains.verifiedAt))).returning();
    } catch (err) {
      // tenant_domains_verified_domain_uq: another center verified the same domain first
      if (findPgError(err)?.code === '23505') throw taken();
      throw err;
    }
    if (!row) return toInfo(await this.find(claim.id), await this.hints(claim.tenantId)); // verified concurrently (same claim)
    this.resolver.invalidateHost(row.domain);
    this.resolver.invalidateTenant(row.tenantId);
    forgetTlsDenial(row.domain); // a cached "no certificate" answer must not delay HTTPS for the newly verified domain
    await platformAuditLog('domain.verified', row.tenantId, { domain: row.domain });
    return toInfo(row, await this.hints(row.tenantId));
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

  /** The center that has `domain` verified, or null. */
  private async verifiedHolder(domain: string): Promise<number | null> {
    const [v] = await platformDb().select({ tenantId: tenantDomains.tenantId }).from(tenantDomains)
      .where(and(eq(tenantDomains.domain, domain), isNotNull(tenantDomains.verifiedAt))).limit(1);
    return v?.tenantId ?? null;
  }

  /** Deletes expired pending claims within `scope`; returns them. */
  private async purgeExpired(scope: SQL): Promise<DomainRow[]> {
    const gone = await platformDb().delete(tenantDomains).where(and(expiredClaim(), scope)).returning();
    for (const d of gone) await platformAuditLog('domain.claim_expired', d.tenantId, { domain: d.domain });
    return gone;
  }

  /** Pending claims created before verify tokens existed get one on first use. */
  private async ensureToken(d: DomainRow): Promise<DomainRow> {
    if (d.verifiedAt || d.kind !== 'custom' || d.verifyToken) return d;
    const [row] = await platformDb().update(tenantDomains).set({ verifyToken: newVerifyToken() })
      .where(and(eq(tenantDomains.id, d.id), isNull(tenantDomains.verifyToken))).returning();
    return row ?? (await this.find(d.id));
  }

  /** The center's own hosts, primary first: a custom domain's CNAME must point at one of them. */
  private async ownHosts(tenantId: number): Promise<string[]> {
    const rows = await platformDb().select({ domain: tenantDomains.domain }).from(tenantDomains)
      .where(and(eq(tenantDomains.tenantId, tenantId), eq(tenantDomains.kind, 'subdomain'), isNotNull(tenantDomains.verifiedAt)))
      .orderBy(desc(tenantDomains.isPrimary), asc(tenantDomains.id));
    const [t] = await platformDb().select({ slug: tenants.slug }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    const hosts = rows.map((r) => r.domain);
    if (t) hosts.push(primaryDomainFor(t.slug, env().TENANT_BASE_DOMAIN));
    return [...new Set(hosts)];
  }

  private async hints(tenantId: number): Promise<Hints> {
    return { primaryHost: (await this.ownHosts(tenantId))[0] ?? '', publicIp: env().PUBLIC_IP };
  }
}
