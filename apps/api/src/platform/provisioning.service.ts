/**
 * Center provisioning, serialized by a platform-DB advisory lock and safe to re-run:
 *   database   CREATE DATABASE (over a connection to ecms_platform — the role may only reach ecms_*) + REVOKE PUBLIC
 *   migrations tenant drizzle migrations
 *   seed       roles, owner, settings, grades, plans, sequences (one transaction)
 *   domain     primary '<slug>.<TENANT_BASE_DOMAIN>' (verified) → status active
 * On failure: DROP DATABASE … WITH (FORCE) through the drop guard (wipe/db-guard.ts: only this center's own database),
 * status 'failed' + error; POST …/retry runs it again.
 * Owner credentials wait in tenants.settings.pendingOwner (hash only) until the seed commits.
 * buildTenantDb() is the four steps on their own: the wipe engine's `rebuild` (center-wipe.ts) creates a reset center's
 * database with them, its sequences above the old database's (applySeqFloors) and the owner kept.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { ProvisionStatus, ProvisionStep } from '@ecms/shared';
import { eq } from 'drizzle-orm';
import { env } from '../config/env.js';
import { primaryDomainFor } from '../core/tenancy/host.js';
import { TenantResolver } from '../core/tenancy/tenant-resolver.service.js';
import { errorText, migrateDb } from '../db/migrator.js';
import { platformDb, withClient } from '../db/platform-db.js';
import { tenantDomains, tenants } from '../db/platform.schema.js';
import { tenantPools } from '../db/tenant-pools.js';
import type { TenantRecord } from '../db/types.js';
import type { pg } from '../db/pg.js';
import { platformAuditLog } from './audit.js';
import { forgetTlsDenial } from './tls-ask.controller.js';
import { seedTenant, type OwnerSeed } from './tenant-seed.js';
import { dropTenantDatabase } from './wipe/db-guard.js';
import { applySeqFloors } from './wipe/wipe-facts.js';

export const PROVISION_STEPS: readonly ProvisionStep[] = ['database', 'migrations', 'seed', 'domain'];
/** The advisory lock serializing provisioning — and a wipe's drop and rebuild (platform/wipe) — on the platform database. */
export const PROVISION_LOCK = 727002;

type Steps = ProvisionStatus['steps'];
type StepState = Steps[number]['state'];

export const initialSteps = (): Steps => PROVISION_STEPS.map((step) => ({ step, state: 'pending' as const }));

export interface TenantSettings extends Record<string, unknown> {
  pendingOwner?: OwnerSeed;
}

/** CREATE DATABASE (when missing; over `admin`, a connection to the platform database) + REVOKE ALL FROM PUBLIC. */
export async function createDatabase(admin: pg.Client, dbName: string): Promise<void> {
  const ident = admin.escapeIdentifier(dbName);
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (!exists.rowCount) {
    await admin.query(`CREATE DATABASE ${ident} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`);
  }
  await admin.query(`REVOKE ALL ON DATABASE ${ident} FROM PUBLIC`);
}

/** Runs one step of buildTenantDb (provisioning records each in tenants.provision_steps). */
export type BuildStepRunner = <T>(step: ProvisionStep, fn: () => Promise<T>) => Promise<T>;

/**
 * A center's database from nothing, each step safe to re-run: `database` (createDatabase) → `migrations` (the tenant
 * migrations) → `seed` (the sequences raised to `floors` first, when given; then seedTenant: roles, the owner, settings,
 * grades, plans, sequences — one transaction, skipped when it already ran) → `domain` (the primary subdomain, verified;
 * kept when it exists). Resolves with the schema version.
 */
export async function buildTenantDb(
  admin: pg.Client, t: Pick<TenantRecord, 'id' | 'slug' | 'dbName' | 'nameAr' | 'nameEn'>, owner: OwnerSeed,
  o: { floors?: Record<string, number>; step?: BuildStepRunner } = {},
): Promise<number> {
  const step: BuildStepRunner = o.step ?? ((_s, fn) => fn());
  await step('database', () => createDatabase(admin, t.dbName));
  const version = await step('migrations', () => migrateDb(t.dbName, 'tenant'));
  await step('seed', async () => {
    const db = tenantPools().get(t.dbName).db;
    if (o.floors) await applySeqFloors(db, o.floors);
    return seedTenant(db, { nameAr: t.nameAr, nameEn: t.nameEn, owner });
  });
  const domain = primaryDomainFor(t.slug, env().TENANT_BASE_DOMAIN);
  await step('domain', () => platformDb().insert(tenantDomains)
    .values({ tenantId: t.id, domain, kind: 'subdomain', isPrimary: true, verifiedAt: new Date() }).onConflictDoNothing());
  return version;
}

@Injectable()
export class ProvisioningService {
  private readonly logger = new Logger('provisioning');

  constructor(private readonly resolver: TenantResolver) {}

  /** Fire-and-forget (the console polls GET …/status). */
  start(tenantId: number): void {
    void this.run(tenantId).catch((e: unknown) => this.logger.error({ msg: 'provisioning failed', tenantId, err: errorText(e) }));
  }

  /** Provision (or finish provisioning) a center; resolves with the final row, rejects after marking it failed. */
  async run(tenantId: number): Promise<TenantRecord> {
    return withClient(env().PLATFORM_DB, 'ecms-provision', async (admin) => {
      await admin.query('SELECT pg_advisory_lock($1)', [PROVISION_LOCK]);
      try {
        return await this.runLocked(admin, tenantId);
      } finally {
        await admin.query('SELECT pg_advisory_unlock($1)', [PROVISION_LOCK]).catch(() => undefined);
      }
    });
  }

  private async runLocked(admin: pg.Client, tenantId: number): Promise<TenantRecord> {
    const t = await this.load(tenantId);
    if (t.status === 'active') return t;
    if (t.status !== 'provisioning') throw new Error(`tenant ${t.slug} is ${t.status}, not provisioning`);
    const owner = (t.settings as TenantSettings).pendingOwner;
    const steps = t.provisionSteps.length ? (t.provisionSteps as Steps) : initialSteps();
    const domain = primaryDomainFor(t.slug, env().TENANT_BASE_DOMAIN);
    let current: ProvisionStep = 'database';
    try {
      if (!owner) throw new Error('owner credentials are missing; recreate the center');
      const version = await buildTenantDb(admin, t, owner, { step: (s, fn) => this.step(t.id, steps, (current = s), fn) });
      const { pendingOwner: _done, ...settings } = t.settings as TenantSettings;
      const [done] = await platformDb().update(tenants).set({
        status: 'active', schemaVersion: version, migratedAt: new Date(), migrationError: null, settings, provisionSteps: steps, updatedAt: new Date(),
      }).where(eq(tenants.id, t.id)).returning();
      this.resolver.invalidateTenant(t.id);
      this.resolver.invalidateHost(domain);
      forgetTlsDenial(domain); // HTTPS for the new center's subdomain right away
      await platformAuditLog('tenant.provisioned', t.id, { slug: t.slug });
      return done!;
    } catch (e) {
      await this.fail(admin, t, steps, current, e);
      throw e;
    }
  }

  private async step<T>(tenantId: number, steps: Steps, step: ProvisionStep, fn: () => Promise<T>): Promise<T> {
    await this.setStep(tenantId, steps, step, 'running');
    const out = await fn();
    await this.setStep(tenantId, steps, step, 'done');
    return out;
  }

  private async setStep(tenantId: number, steps: Steps, step: ProvisionStep, state: StepState): Promise<void> {
    const s = steps.find((x) => x.step === step);
    if (s) s.state = state;
    await platformDb().update(tenants).set({ provisionSteps: steps, updatedAt: new Date() }).where(eq(tenants.id, tenantId));
  }

  private async fail(admin: pg.Client, t: TenantRecord, steps: Steps, step: ProvisionStep, e: unknown): Promise<void> {
    const error = errorText(e);
    this.logger.error({ msg: 'provisioning step failed', slug: t.slug, step, err: error });
    await dropTenantDatabase(admin, t)
      .catch((dropErr: unknown) => this.logger.error({ msg: 'drop after failed provisioning failed', slug: t.slug, err: errorText(dropErr) }));
    const failed = steps.map((s) => (s.step === step ? { ...s, state: 'failed' as const } : s));
    await platformDb().update(tenants).set({ status: 'failed', migrationError: error, provisionSteps: failed, updatedAt: new Date() }).where(eq(tenants.id, t.id));
    this.resolver.invalidateTenant(t.id);
    await platformAuditLog('tenant.provision_failed', t.id, { step, error });
  }

  private async load(tenantId: number): Promise<TenantRecord> {
    const [t] = await platformDb().select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    if (!t) throw new Error(`tenant ${tenantId} not found`);
    return t;
  }
}
