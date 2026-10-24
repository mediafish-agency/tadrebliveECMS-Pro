/**
 * Platform console operations on centers: create (+ async provisioning), status, suspend/activate, retry, migrate.
 *
 * create() also creates the center's «اشتراك المركز» in the SAME platform transaction as the tenant row
 * (docs/SAAS-DESIGN.md §2.1, §5.4): an explicit `subscription.planCode` — `founding` (free, never invoiced) or a
 * billable plan's trial (`standard`) — and `standard` when none is given, so a center created after the founding
 * cutoff is never founding by accident. The legacy `tenants.plan` is written 'trial' and never read. Self-serve
 * signups pass `source: 'signup'` + `signupId` + the signup's language (`ownerLang`: the owner's user_settings.lang),
 * and assisted ones the owner's scrypt hash (`ownerPasswordHash`: the password itself never reaches the server again).
 * A console conversion («تحويل إلى مركز») passes `leadId`: the lead is linked (`leads.tenant_id`) and won in the same
 * transaction (commerce/leads convertLead).
 */
import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { e164ToLocal, normalizeEgMobile, type CreateTenantResponse, type Lang, type ProvisionStatus, type SaasPeriod, type SubscriptionActor, type TenantSource } from '@ecms/shared';
import { desc, eq } from 'drizzle-orm';
import { env, isProd } from '../config/env.js';
import { primaryDomainFor, publicUrl } from '../core/tenancy/host.js';
import { TenantResolver } from '../core/tenancy/tenant-resolver.service.js';
import { maybeCtx, runInPlatformTx, runWithContext } from '../core/tenancy/tenant-context.js';
import { forgetTenantActivity } from '../core/tenancy/tenant-activity.js';
import { notificationHub } from '../modules/notifications/hub.js';
import { errorText, migrateTenant } from '../db/migrator.js';
import { platformDb } from '../db/platform-db.js';
import { tenantDomains, tenants } from '../db/platform.schema.js';
import type { TenantRecord } from '../db/types.js';
import { generatePassword, hashPassword } from '../auth/password.js';
import { detachedContext } from '../commerce/common/request.js';
import { convertLead } from '../commerce/leads/leads.service.js';
import { SubscriptionsService } from '../commerce/subscriptions/subscriptions.service.js';
import { generateStarterSiteFor } from '../cms/center/starter.js';
import { refreshTenantActivity } from './activity/center-activity.js';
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

/** Options of create() beyond the console's request body. */
export interface CreateTenantOptions {
  /** provision before answering (CLI, tests) instead of in the background */
  wait?: boolean;
  /** `signup` for self-serve centers (default `console`) */
  source?: TenantSource;
  /** signups.id of a self-serve center */
  signupId?: number | null;
  /** assisted signup: the owner's scrypt hash (auth/password.ts format); `ownerPassword` is then ignored */
  ownerPasswordHash?: string | null;
  /**
   * The owner's language (self-serve: the signup's `lang`, migration 0004): seeded as the owner's user_settings.lang, so
   * an owner who signed up in English lands in an English center. null / absent = the default `ar`.
   */
  ownerLang?: Lang | null;
  /** the period the signup preferred (kept on the trial) */
  periodPref?: SaasPeriod | null;
  /** the subscription event's actor (default: the signed-in platform admin, else `system`) */
  actor?: SubscriptionActor;
  /** called once provisioning succeeded / failed (in the background unless `wait`); errors are logged */
  onProvisioned?: (t: TenantRecord) => unknown;
  onFailed?: (tenantId: number, error: string) => unknown;
}

const MSG = {
  slugTaken: { ar: 'هذا الاسم المختصر مستخدم بالفعل، اختر اسمًا آخر', en: 'This slug is already taken' },
  badState: { ar: 'لا يمكن تنفيذ هذا الإجراء والمركز في حالته الحالية', en: 'Not allowed in the current center status' },
};

/** The signed-in platform admin of a console write, else null. */
function consoleAdminId(): number | null {
  const c = maybeCtx();
  return c?.kind === 'platform' && c.user ? c.user.id : null;
}

/** The actor of a console write: `admin:<id>` on the platform host, else `system`. */
function consoleActor(): SubscriptionActor {
  const id = consoleAdminId();
  return id !== null ? `admin:${id}` : 'system';
}

@Injectable()
export class TenantsService {
  private readonly log = new Logger('Tenants');

  constructor(
    private readonly provisioning: ProvisioningService,
    private readonly resolver: TenantResolver,
    // injected by Nest (PlatformModule); cli/provision.ts builds the service by hand with the first two
    private readonly subscriptions: SubscriptionsService = new SubscriptionsService(resolver),
  ) {}

  /**
   * Inserts the center as 'provisioning' with its subscription (one platform transaction), then provisions it (in
   * the background unless `wait`). 409 slug_taken, 422 plan_not_found.
   */
  async create(input: CreateTenantInput, opts: CreateTenantOptions = {}): Promise<CreateTenantResponse> {
    const e = env();
    const phone = normalizeEgMobile(input.ownerPhone)!;
    const password = opts.ownerPasswordHash ? '' : input.ownerPassword || generatePassword(10);
    const passwordHash = opts.ownerPasswordHash ?? (await hashPassword(password));
    const domain = primaryDomainFor(input.slug, e.TENANT_BASE_DOMAIN);
    const dbName = tenantDbName(input.slug, e.TENANT_DB_PREFIX);
    const source = opts.source ?? 'console';
    const actor = opts.actor ?? consoleActor();

    const t = await runInPlatformTx(async (tx) => {
      const taken = await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, input.slug)).limit(1);
      const domainTaken = await tx.select({ id: tenantDomains.id }).from(tenantDomains).where(eq(tenantDomains.domain, domain)).limit(1);
      if (taken.length || domainTaken.length) throw new ConflictException({ code: 'slug_taken', message: MSG.slugTaken, issues: [{ path: 'slug', code: 'slug_taken' }] });
      const settings: TenantSettings = { pendingOwner: { name: input.ownerName, phone, passwordHash, ...(opts.ownerLang ? { lang: opts.ownerLang } : {}) } };
      const [row] = await tx.insert(tenants).values({
        slug: input.slug, nameAr: input.nameAr, nameEn: input.nameEn ?? null, plan: 'trial', status: 'provisioning', dbName,
        ownerName: input.ownerName, ownerPhone: phone, settings, provisionSteps: initialSteps(), source, signupId: opts.signupId ?? null,
      }).onConflictDoNothing({ target: tenants.slug }).returning();
      if (!row) throw new ConflictException({ code: 'slug_taken', message: MSG.slugTaken, issues: [{ path: 'slug', code: 'slug_taken' }] });
      const sub = await this.subscriptions.create(tx, {
        tenantId: row.id, planCode: input.subscription?.planCode ?? null, periodPref: opts.periodPref ?? null, source, actor,
      });
      if (input.leadId) await convertLead(tx, input.leadId, row.id, consoleAdminId());
      return { row, plan: sub.billingMode === 'free' ? 'free' : 'trial' };
    });
    // a visitor's request (a self-serve signup: nobody is signed in): the center's audit rows and its provisioning run in
    // a context of their own, so they never record the visitor's raw ip (docs/PRIVACY.md P12) nor share the request's
    const visitor = !!maybeCtx() && !maybeCtx()?.user;
    const own = <T>(fn: () => Promise<T>): Promise<T> => (visitor ? runWithContext(detachedContext(), fn) : fn());
    await own(() => platformAuditLog('tenant.created', t.row.id, {
      slug: input.slug, source, subscription: input.subscription?.planCode ?? null, billing: t.plan, ...(input.leadId ? { leadId: input.leadId } : {}),
    }));

    const run = own(() => this.provisioning.run(t.row.id)).then(
      async (done) => {
        // the website's starter (Phase 3): DRAFTS of the fixed pages from the new center's data — nothing published, the
        // site stays off until the owner turns it on; a failure is logged and never fails the signup
        await this.callback(() => generateStarterSiteFor(t.row.id), t.row.id);
        await this.callback(() => opts.onProvisioned?.(done), t.row.id);
        // its activity row from the start (sales.ts: the centers list and the card read «0 · 0 · 0», «في أيامه الأولى»)
        await this.callback(() => refreshTenantActivity(done), t.row.id);
        return done;
      },
      async (err: unknown) => {
        this.log.error({ msg: 'provisioning failed', tenantId: t.row.id, err: errorText(err) });
        await this.callback(() => opts.onFailed?.(t.row.id, errorText(err)), t.row.id);
        throw err;
      },
    );
    if (opts.wait) await run;
    else void run.catch(() => undefined); // logged above; the console polls GET …/status

    return {
      tenantId: t.row.id, slug: t.row.slug, url: publicUrl(domain, isProd(), e.DEV_WEB_PORT), ownerLogin: e164ToLocal(phone), ownerPassword: password,
      status: await this.status(t.row.id),
    };
  }

  /**
   * A provisioning callback runs in its own job context: it outlives the request that created the center, and must
   * never pick up a platform transaction that request (or a later one sharing its context) has open.
   */
  private async callback(fn: () => unknown, tenantId: number): Promise<void> {
    try {
      await runWithContext(detachedContext(), async () => fn());
    } catch (err) {
      this.log.error({ msg: 'provisioning callback failed', tenantId, err: errorText(err) });
    }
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
