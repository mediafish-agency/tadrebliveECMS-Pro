/** Platform console operations on centers: create (+ async provisioning), status, suspend/activate, retry, migrate. */
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { e164ToLocal, normalizeEgMobile, type CreateTenantResponse, type ProvisionStatus } from '@ecms/shared';
import { desc, eq } from 'drizzle-orm';
import { env, isProd } from '../config/env.js';
import { primaryDomainFor, publicUrl } from '../core/tenancy/host.js';
import { TenantResolver } from '../core/tenancy/tenant-resolver.service.js';
import { forgetTenantActivity } from '../core/tenancy/tenant-activity.js';
import { notificationHub } from '../modules/notifications/hub.js';
import { migrateTenant } from '../db/migrator.js';
import { platformDb } from '../db/platform-db.js';
import { tenantDomains, tenants } from '../db/platform.schema.js';
import type { TenantRecord } from '../db/types.js';
import { generatePassword, hashPassword } from '../auth/password.js';
import { platformAuditLog } from './audit.js';
import { initialSteps, ProvisioningService, type TenantSettings } from './provisioning.service.js';
import { tenantDbName, type CreateTenantInput } from './validation.js';

export interface TenantListItem {
  id: number;
  slug: string;
  nameAr: string;
  nameEn: string | null;
  status: TenantRecord['status'];
  plan: TenantRecord['plan'];
  ownerName: string | null;
  ownerPhone: string | null;
  url: string;
  schemaVersion: number;
  migrationError: string | null;
  createdAt: string;
}

const MSG = {
  slugTaken: { ar: 'هذا الاسم المختصر مستخدم بالفعل، اختر اسمًا آخر', en: 'This slug is already taken' },
  badState: { ar: 'لا يمكن تنفيذ هذا الإجراء والمركز في حالته الحالية', en: 'Not allowed in the current center status' },
};

@Injectable()
export class TenantsService {
  constructor(private readonly provisioning: ProvisioningService, private readonly resolver: TenantResolver) {}

  /** Inserts the center as 'provisioning' and provisions it (in the background unless `wait`). */
  async create(input: CreateTenantInput, opts: { wait?: boolean } = {}): Promise<CreateTenantResponse> {
    const e = env();
    const phone = normalizeEgMobile(input.ownerPhone)!;
    const password = input.ownerPassword || generatePassword(10);
    const domain = primaryDomainFor(input.slug, e.TENANT_BASE_DOMAIN);
    const dbName = tenantDbName(input.slug, e.TENANT_DB_PREFIX);

    const taken = await platformDb().select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, input.slug)).limit(1);
    const domainTaken = await platformDb().select({ id: tenantDomains.id }).from(tenantDomains).where(eq(tenantDomains.domain, domain)).limit(1);
    if (taken.length || domainTaken.length) throw new ConflictException({ code: 'slug_taken', message: MSG.slugTaken, issues: [{ path: 'slug', code: 'slug_taken' }] });

    const settings: TenantSettings = { pendingOwner: { name: input.ownerName, phone, passwordHash: await hashPassword(password) } };
    const [t] = await platformDb().insert(tenants).values({
      slug: input.slug, nameAr: input.nameAr, nameEn: input.nameEn ?? null, plan: input.plan ?? 'trial', status: 'provisioning',
      dbName, ownerName: input.ownerName, ownerPhone: phone, settings, provisionSteps: initialSteps(),
    }).returning();
    await platformAuditLog('tenant.created', t!.id, { slug: input.slug });

    if (opts.wait) await this.provisioning.run(t!.id);
    else this.provisioning.start(t!.id);

    return {
      tenantId: t!.id, slug: t!.slug, url: publicUrl(domain, isProd(), e.DEV_WEB_PORT), ownerLogin: e164ToLocal(phone), ownerPassword: password,
      status: await this.status(t!.id),
    };
  }

  async list(): Promise<TenantListItem[]> {
    const rows = await platformDb().select().from(tenants).orderBy(desc(tenants.id));
    const base = env().TENANT_BASE_DOMAIN;
    return rows.map((t) => ({
      id: t.id, slug: t.slug, nameAr: t.nameAr, nameEn: t.nameEn, status: t.status, plan: t.plan, ownerName: t.ownerName, ownerPhone: t.ownerPhone,
      url: publicUrl(primaryDomainFor(t.slug, base), isProd(), env().DEV_WEB_PORT), schemaVersion: t.schemaVersion, migrationError: t.migrationError, createdAt: t.createdAt.toISOString(),
    }));
  }

  async status(id: number): Promise<ProvisionStatus> {
    const t = await this.get(id);
    const steps = t.provisionSteps.length ? (t.provisionSteps as ProvisionStatus['steps']) : initialSteps();
    return {
      tenantId: t.id, slug: t.slug, status: t.status, steps, error: t.migrationError,
      url: publicUrl(primaryDomainFor(t.slug, env().TENANT_BASE_DOMAIN), isProd(), env().DEV_WEB_PORT),
    };
  }

  async suspend(id: number): Promise<ProvisionStatus> {
    const status = await this.transition(id, ['active'], 'suspended', 'tenant.suspended');
    // live notification streams end now (bye suspended: no reconnect); the background sweep forgets the center
    notificationHub().closeTenant(id, 'suspended');
    forgetTenantActivity(id);
    return status;
  }

  activate(id: number): Promise<ProvisionStatus> {
    return this.transition(id, ['suspended'], 'active', 'tenant.activated');
  }

  /** Re-run provisioning of a failed (or stuck) center; owner credentials stay the ones shown at creation. */
  async retry(id: number): Promise<ProvisionStatus> {
    const t = await this.get(id);
    if (t.status !== 'failed' && t.status !== 'provisioning') throw new ConflictException({ code: 'tenant_bad_state', message: MSG.badState });
    await platformDb().update(tenants).set({ status: 'provisioning', migrationError: null, provisionSteps: initialSteps(), updatedAt: new Date() }).where(eq(tenants.id, id));
    this.resolver.invalidateTenant(id);
    await platformAuditLog('tenant.retry', id);
    this.provisioning.start(id);
    return this.status(id);
  }

  /** Apply pending migrations to one center now (records schema_version / migration_error). */
  async migrate(id: number): Promise<ProvisionStatus> {
    const t = await this.get(id);
    if (t.status !== 'active' && t.status !== 'suspended') throw new ConflictException({ code: 'tenant_bad_state', message: MSG.badState });
    try {
      await migrateTenant(t);
    } finally {
      this.resolver.invalidateTenant(id);
      await platformAuditLog('tenant.migrated', id);
    }
    return this.status(id);
  }

  async get(id: number): Promise<TenantRecord> {
    const [t] = await platformDb().select().from(tenants).where(eq(tenants.id, id)).limit(1);
    if (!t) throw new NotFoundException({ code: 'tenant_not_found' });
    return t;
  }

  private async transition(id: number, from: TenantRecord['status'][], to: TenantRecord['status'], action: string): Promise<ProvisionStatus> {
    const t = await this.get(id);
    if (t.status !== to) {
      if (!from.includes(t.status)) throw new ConflictException({ code: 'tenant_bad_state', message: MSG.badState });
      await platformDb().update(tenants).set({ status: to, updatedAt: new Date() }).where(eq(tenants.id, id));
      this.resolver.invalidateTenant(id);
      await platformAuditLog(action, id);
    }
    return this.status(id);
  }
}
