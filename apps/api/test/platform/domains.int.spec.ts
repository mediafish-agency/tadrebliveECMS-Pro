/**
 * Review findings 15/18 (integration, local docker Postgres on 5433, throw-away platform DB, fake DNS):
 * custom-domain claims are bound to the claiming center.
 * - squatting: an unverified claim never blocks another center; unverified claims expire after 72 h;
 * - takeover: DNS that merely routes to the platform (CNAME to any center subdomain / the shared IP) is not
 *   enough, the TXT record must carry THIS claim's token; a domain verified by one center blocks the others.
 * Skipped when the database is not reachable.
 */
import { TEST_PUBLIC_IP, createTestPlatformDb, dropTestPlatformDb } from './platform-test-db.js';
import { HttpException } from '@nestjs/common';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { findPgError } from '../../src/core/http/error-mapping.js';
import { TenantResolver } from '../../src/core/tenancy/tenant-resolver.service.js';
import { platformDb } from '../../src/db/platform-db.js';
import { tenantDomains, tenants } from '../../src/db/platform.schema.js';
import { verifyRecordName } from '../../src/platform/dns-check.js';
import { DomainsService, PENDING_CLAIM_TTL_HOURS, type DomainInfo } from '../../src/platform/domains.service.js';
import { FakeDns } from './fake-dns.js';

const up = await createTestPlatformDb();
/** test-env TENANT_BASE_DOMAIN */
const BASE = 'ecms.localhost';

async function rejection(p: Promise<unknown>): Promise<{ status: number; code: string }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException) return { status: e.getStatus(), code: (e.getResponse() as { code: string }).code };
    throw e;
  }
  throw new Error('expected the call to fail');
}

const rowsFor = (domain: string) => platformDb().select().from(tenantDomains).where(eq(tenantDomains.domain, domain));

describe.skipIf(!up)('custom domains are bound to the claiming center (integration)', () => {
  const dns = new FakeDns();
  const resolver = new TenantResolver();
  const svc = new DomainsService(resolver, dns);
  let A = 0;
  let B = 0;
  let seq = 0;
  const fresh = () => `portal-${++seq}.academy-test.com`;

  /** DNS records the domain's real owner creates for claim `d` (TXT token + routing). */
  const publish = (d: DomainInfo, routing: { cname?: string; a?: string } = { a: TEST_PUBLIC_IP }) => {
    expect(d.verification).not.toBeNull();
    dns.set(d.domain, { cname: routing.cname ? [routing.cname] : undefined, a: routing.a ? [routing.a] : undefined });
    dns.set(d.verification!.txtName, { txt: [[d.verification!.txtValue]] });
  };

  /** Moves a claim's creation time back past the pending TTL. */
  const age = (id: number) => platformDb().update(tenantDomains)
    .set({ createdAt: sql`now() - interval '${sql.raw(String(PENDING_CLAIM_TTL_HOURS))} hours' - interval '1 minute'` })
    .where(eq(tenantDomains.id, id));

  beforeAll(async () => {
    const center = async (slug: string) => {
      const [t] = await platformDb().insert(tenants).values({ slug, nameAr: slug, dbName: `ecms_t_${slug.replaceAll('-', '_')}`, status: 'active' }).returning();
      await platformDb().insert(tenantDomains).values({ tenantId: t!.id, domain: `${slug}.${BASE}`, kind: 'subdomain', isPrimary: true, verifiedAt: new Date() });
      return t!.id;
    };
    A = await center('center-a');
    B = await center('center-b');
  });

  afterAll(async () => {
    if (up) await dropTestPlatformDb();
  });

  beforeEach(() => {
    dns.clear();
    resolver.clear();
  });

  it('squatting: a pending claim does not block another center; each claim has its own token', async () => {
    const D = fresh();
    const a = await svc.add(A, D);
    const b = await svc.add(B, D); // used to be 409 domain_taken until a platform admin stepped in
    expect(b.id).not.toBe(a.id);
    expect(a.verifiedAt).toBeNull();
    expect(a.verification).toMatchObject({ txtName: `_ecms-verify.${D}`, cnameTarget: `center-a.${BASE}`, aValue: TEST_PUBLIC_IP });
    expect(a.verification!.txtValue).toMatch(/^ecms-verify=[0-9a-f]{32}$/);
    const ttl = Date.parse(a.verification!.expiresAt) - Date.now();
    expect(ttl).toBeGreaterThan((PENDING_CLAIM_TTL_HOURS - 1) * 3_600_000);
    expect(ttl).toBeLessThanOrEqual(PENDING_CLAIM_TTL_HOURS * 3_600_000);
    expect(b.verification!.cnameTarget).toBe(`center-b.${BASE}`);
    expect(b.verification!.txtValue).not.toBe(a.verification!.txtValue);

    // at most one claim per center per domain: adding again returns the same claim and token
    const again = await svc.add(A, D.toUpperCase());
    expect(again).toEqual(a);
    expect(await rowsFor(D)).toHaveLength(2);

    expect((await svc.list(A)).filter((d) => d.domain === D).map((d) => d.id)).toEqual([a.id]);
    expect((await svc.list(B)).filter((d) => d.domain === D).map((d) => d.id)).toEqual([b.id]);
  });

  it('takeover before the owner registers: DNS pointed at the owner\'s center does not let another center verify', async () => {
    const D = fresh();
    // B's owner pointed the domain at B's subdomain (wildcard → shared IP) but B has not added it yet
    dns.set(D, { cname: [`center-b.${BASE}`], a: [TEST_PUBLIC_IP] });
    const a = await svc.add(A, D);
    expect(await rejection(svc.verify(a.id, A))).toEqual({ status: 422, code: 'domain_txt_missing' });
    expect(await rejection(svc.verify(a.id))).toEqual({ status: 422, code: 'domain_txt_missing' }); // platform console too
    expect(await resolver.resolve(D)).toBeNull();

    // B adds it and publishes its own token: B verifies, A still cannot
    const b = await svc.add(B, D);
    publish(b, { cname: `center-b.${BASE}`, a: TEST_PUBLIC_IP });
    expect((await svc.verify(b.id, B)).verifiedAt).not.toBeNull();
    expect((await resolver.resolve(D))?.id).toBe(B);

    // a domain verified by another center blocks: verify and add both answer domain_taken
    expect(await rejection(svc.verify(a.id, A))).toEqual({ status: 409, code: 'domain_taken' });
    await svc.remove(a.id, A);
    expect(await rejection(svc.add(A, D))).toEqual({ status: 409, code: 'domain_taken' });
    // B re-adding its own verified domain is harmless
    expect((await svc.add(B, D)).id).toBe(b.id);
  });

  it('routing must reach the claiming center itself: CNAME to its own primary subdomain or A = PUBLIC_IP', async () => {
    const D = fresh();
    const a = await svc.add(A, D);
    publish(a, { cname: `center-b.${BASE}` }); // TXT ok, CNAME to someone else's subdomain, no A record
    expect(await rejection(svc.verify(a.id, A))).toEqual({ status: 422, code: 'domain_not_pointed' });

    publish(a, { cname: `center-a.${BASE}` });
    const v = await svc.verify(a.id, A);
    expect(v.verifiedAt).not.toBeNull();
    expect(v.verification).toBeNull();
    expect((await resolver.resolve(D))?.id).toBe(A);
    // already verified: answered without DNS
    dns.clear();
    expect((await svc.verify(a.id, A)).id).toBe(a.id);
    expect(dns.queried).toEqual([]);
  });

  it('only one center ends up verified, even when two verify at the same time', async () => {
    const D = fresh();
    const a = await svc.add(A, D);
    const b = await svc.add(B, D);
    // a DNS owner that (oddly) published both tokens
    dns.set(D, { a: [TEST_PUBLIC_IP] });
    dns.set(verifyRecordName(D), { txt: [[a.verification!.txtValue], [b.verification!.txtValue]] });

    const results = await Promise.allSettled([svc.verify(a.id, A), svc.verify(b.id, B)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(await rejection(Promise.reject(lost.reason))).toEqual({ status: 409, code: 'domain_taken' });
    const verified = await platformDb().select().from(tenantDomains).where(and(eq(tenantDomains.domain, D), isNotNull(tenantDomains.verifiedAt)));
    expect(verified).toHaveLength(1);

    // the partial unique index itself refuses a second verified row
    const loser = verified[0]!.id === a.id ? b.id : a.id;
    const err = await platformDb().update(tenantDomains).set({ verifiedAt: new Date() }).where(eq(tenantDomains.id, loser)).then(() => null, (e: unknown) => e);
    expect(findPgError(err)).toMatchObject({ code: '23505', constraint: 'tenant_domains_verified_domain_uq' });
  });

  it('expiry: pending claims older than 72 h are purged, cannot be verified, and re-adding issues a new token', async () => {
    const D = fresh();
    const a = await svc.add(A, D);
    publish(a); // even a correct DNS setup does not revive an expired claim
    await age(a.id);
    expect(await rejection(svc.verify(a.id, A))).toEqual({ status: 410, code: 'domain_claim_expired' });
    expect(await rowsFor(D)).toHaveLength(0);

    const renewed = await svc.add(A, D);
    expect(renewed.id).not.toBe(a.id);
    expect(renewed.verification!.txtValue).not.toBe(a.verification!.txtValue);

    // an expired claim disappears from its center's list; a live one stays
    const stale = await svc.add(B, fresh());
    const live = await svc.add(B, fresh());
    await age(stale.id);
    const listed = (await svc.list(B)).map((d) => d.id);
    expect(listed).toContain(live.id);
    expect(listed).not.toContain(stale.id);

    // another center adding the domain purges the expired claim
    const D2 = fresh();
    const old = await svc.add(A, D2);
    await age(old.id);
    await svc.add(B, D2);
    expect((await rowsFor(D2)).map((r) => r.tenantId)).toEqual([B]);
  });

  it('legacy pending claims (no token) get one on first use; routing alone still does not verify them', async () => {
    const D = fresh();
    const [legacy] = await platformDb().insert(tenantDomains).values({ tenantId: A, domain: D, kind: 'custom', isPrimary: false }).returning();
    expect(legacy!.verifyToken).toBeNull();
    dns.set(D, { cname: [`center-a.${BASE}`], a: [TEST_PUBLIC_IP] });
    expect(await rejection(svc.verify(legacy!.id, A))).toEqual({ status: 422, code: 'domain_txt_missing' });

    const listed = (await svc.list(A)).find((d) => d.id === legacy!.id)!;
    const [row] = await rowsFor(D);
    expect(row!.verifyToken).toMatch(/^[0-9a-f]{32}$/);
    expect(listed.verification!.txtValue).toBe(`ecms-verify=${row!.verifyToken}`);
    publish(listed, { cname: `center-a.${BASE}` });
    expect((await svc.verify(legacy!.id, A)).verifiedAt).not.toBeNull();
  });

  it('primary subdomains stay auto-verified, carry no instructions and cannot be removed', async () => {
    const [primary] = (await svc.list(A)).filter((d) => d.isPrimary);
    expect(primary).toMatchObject({ domain: `center-a.${BASE}`, kind: 'subdomain', verification: null });
    expect(primary!.verifiedAt).not.toBeNull();
    expect(await rejection(svc.remove(primary!.id, A))).toEqual({ status: 409, code: 'domain_primary' });
    expect((await resolver.resolve(`center-a.${BASE}`))?.id).toBe(A);
  });

  it('a center cannot verify or remove another center\'s claim by id', async () => {
    const b = await svc.add(B, fresh());
    publish(b);
    expect(await rejection(svc.verify(b.id, A))).toEqual({ status: 404, code: 'domain_not_found' });
    expect(await rejection(svc.remove(b.id, A))).toEqual({ status: 404, code: 'domain_not_found' });
  });
});
