/**
 * The wipe engine (@ecms/shared center-wipe.ts; owner decision 2026-10-27): ONE asynchronous job runner behind three
 * entry points — the owner's «إعادة تهيئة بيانات المركز» (commerce/center-reset), the console's «إعادة تهيئة» and «حذف
 * المركز» (wipe.controller.ts). Every run is a `tenant_wipes` row (platform 0020).
 *
 * REQUEST (synchronous, one platform transaction, the `tenants` row FOR UPDATE): the status check (the owner's reset:
 * active; the console's reset: active / suspended; a delete: active / suspended / failed), 409 wipe_in_progress when a job
 * is live (or the center is `resetting`), a delete's billing preflight (a live payment reference → 409
 * center_payment_pending, nothing changes), then the job row, `tenants.status = resetting` and the audit row — 202.
 * After the commit the center is forgotten in this process (the gate answers 503 tenant_resetting at once) and the runner
 * is kicked.
 *
 * RUNNER: in-process, one job at a time on the platform (a single drain loop), each job under
 * pg_try_advisory_lock(727003, tenant id) on a dedicated platform connection (another process never runs it twice).
 * Steps (TENANT_WIPE_PLAN) are saved as they go and each is safe to re-run; WipeJobs resumes queued / running jobs at
 * boot.
 *   collect  readWipeFacts (the owner to keep, the token and sequence floors, the video prefixes, the counts); a reset
 *            parks the owner (hash + token floor) in tenants.settings.pendingOwner — provisioning's pattern
 *   dump     the verified safety dump (a HARD gate; kept WIPE_DUMP_KEEP_DAYS days); skipped only when the center has no
 *            database at all (a failed center)
 *   billing  (delete) WipeBilling: the live invoice / order voided, the subscription ended (subscriptions are kept)
 *   detach   queued learning jobs cancelled; wa_routes (the sealed secret with it), the published site
 *            (unpublishSite, then site_publications / site_refresh_queue), app_directory, tenant_activity, auth_handoffs
 *            deleted; a delete also deletes the center's otp_challenges
 *   drop     dropTenantDatabase (the guard; under the provisioning lock 727002)
 *   storage  purgeStorage (every store's prefix deleted and listed empty) — before a reset center reopens (content-
 *            addressed keys); `recheck_at` = +3 h (WipeJobs lists the prefixes again for late uploads)
 *   rebuild  (reset) buildTenantDb with the floors and the parked owner (under the provisioning lock), the status back,
 *            pendingOwner cleared, the center forgotten; then its starter site drafts and its activity row (best effort)
 *   cleanup  (delete) tenant_domains, the site_state row, learning_jobs / learning_usage_daily, the center's open ops
 *            alerts deleted; the row `archived` and scrubbed (owner name / phone, settings, limits, provision steps) —
 *            slug, names and db_name kept: the slug stays reserved, the invoices keep their name
 *   finish   the job `done`; platform_audit `tenant.reset_done` / `tenant.deleted` (counts, the dump's name); an ops alert
 *            `offsite_delete_cap` above WIPE_OFFSITE_DELETE_CAP deleted files (the nightly mirror's cap)
 * A FAILURE before `detach` (TENANT_WIPE_POINT_OF_NO_RETURN) puts the center back in its previous status (the job
 * `failed`). At or after it the job is `failed`, the center stays `resetting` with migration_error `reset_failed` (the
 * gate answers 503 tenant_reset_failed), a critical ops alert `tenant_wipe_failed` is raised and the console resumes it
 * («استكمال»: the same job, from its failed step). A failure of `finish` alone (the center is rebuilt or archived
 * already) leaves the center as it is: the job is resumable all the same, and the alert is a warning.
 * Nothing here logs or stores a password, a hash (beyond the parked owner's, as provisioning does), a phone or a code.
 */
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  TENANT_WIPE_ERRORS, TENANT_WIPE_PLAN, TENANT_WIPE_POINT_OF_NO_RETURN, WIPE_DUMP_KEEP_DAYS, WIPE_OFFSITE_DELETE_CAP, siteScopeForTenant,
  type CenterWipeCounts, type TenantWipeDto, type TenantWipeErrorCode, type TenantWipeKind, type TenantWipeResultCounts, type TenantWipeStep,
  type TenantWipeStepState,
} from '@ecms/shared';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { detachedContext } from '../../commerce/common/request.js';
import { tableError } from '../../core/http/errors.js';
import { runInPlatformTx, runWithContext } from '../../core/tenancy/tenant-context.js';
import { TenantResolver } from '../../core/tenancy/tenant-resolver.service.js';
import { env } from '../../config/env.js';
import { errorText } from '../../db/migrator.js';
import { platformDb, withClient } from '../../db/platform-db.js';
import {
  appDirectory, authHandoffs, learningJobs, learningUsageDaily, opsAlerts, otpChallenges, platformAudit, siteRefreshQueue, sitePublications, siteState, tenantActivity,
  tenantDomains, tenants, tenantWipes, waRoutes, type TenantWipeCollected,
} from '../../db/platform.schema.js';
import type { PlatformConn, TenantRecord } from '../../db/types.js';
import type { pg } from '../../db/pg.js';
import { generateStarterSiteFor } from '../../cms/center/starter.js';
import { unpublishSite } from '../../cms/center/settings.service.js';
import { refreshTenantActivity } from '../activity/center-activity.js';
import { consoleAudit } from '../admin-actions/console-audit.js';
import { platformAuditLog } from '../audit.js';
import { raiseOpsAlert } from '../ops-alerts.js';
import { buildTenantDb, PROVISION_LOCK, type TenantSettings } from '../provisioning.service.js';
import { dropTenantDatabase, tenantDatabaseExists } from './db-guard.js';
import { forgetTenantEverywhere } from './forget.js';
import { databaseBytes, safeDumpPath, safetyDump } from './safety-dump.js';
import { purgeStorage } from './storage-purge.js';
import { readWipeFacts } from './wipe-facts.js';

/** The advisory lock (with the center's id) a job runs under. */
export const WIPE_LOCK = 727003;
/** After the purge, the prefixes are listed again this much later (presigned uploads outlive the drop). */
export const WIPE_RECHECK_MS = 3 * 3_600_000;

export type WipeRow = typeof tenantWipes.$inferSelect;
export type WipeActor = `owner:${number}` | `admin:${number}`;

export const wipeError = (code: TenantWipeErrorCode, details?: Record<string, unknown>) => tableError(TENANT_WIPE_ERRORS, code, details);

/** The statuses each entry point may start from. */
const STARTS: Record<'owner' | 'admin', Record<TenantWipeKind, readonly TenantRecord['status'][]>> = {
  owner: { reset: ['active'], delete: [] },
  admin: { reset: ['active', 'suspended'], delete: ['active', 'suspended', 'failed'] },
};

const LIVE_STATES = ['queued', 'running'] as const;

/** A step's failure that is not a bug (a refusal the job records as its error code). */
export class WipeStepError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'WipeStepError';
  }
}

export interface WipeRequest {
  tenantId: number;
  kind: TenantWipeKind;
  actor: WipeActor;
  /** the console's reason (trimmed, 2–500); null for the owner's reset */
  reason: string | null;
  /** the slug the person typed: compared with the center's inside the transaction (422 wipe_confirm_mismatch) */
  confirm?: string;
}

/** The billing side of a delete (wipe-billing.ts): the preflight (inside the request's transaction) and the step. */
export interface WipeBillingSide {
  /** Throws 409 center_payment_pending when a live payment reference would refuse the void; changes nothing. */
  preflight(tx: PlatformConn, tenantId: number): Promise<void>;
  /** Void the live offer and end the subscription (one transaction); the facts for the log. */
  run(tenantId: number, actor: WipeActor): Promise<Record<string, unknown>>;
  /** After the delete: the alert `center_delete_billing_pending` raised while a cancellation is unfinished; how many are. */
  check(tenantId: number, slug: string): Promise<number>;
}

export const initialWipeSteps = (kind: TenantWipeKind): WipeRow['steps'] => TENANT_WIPE_PLAN[kind].map((step) => ({ step, state: 'pending' as TenantWipeStepState, at: null }));

/** The hosts of a center (tenant_domains; forgotten by the resolver and the TLS answers). */
async function hostsOf(conn: PlatformConn, tenantId: number): Promise<string[]> {
  return (await conn.select({ d: tenantDomains.domain }).from(tenantDomains).where(eq(tenantDomains.tenantId, tenantId))).map((r) => r.d);
}

/**
 * Whether a failed job may be resumed: the newest job of its center, failed once something was destroyed (the center is
 * still `resetting`) or at `finish` (the center is rebuilt / archived already).
 */
export function isResumable(job: Pick<WipeRow, 'id' | 'state' | 'step'>, tenantStatus: string, newestId: number | null): boolean {
  return job.state === 'failed' && newestId === job.id && (tenantStatus === 'resetting' || job.step === 'finish');
}

let faultAt: TenantWipeStep | null = null;
/** Tests only: the next run of `step` fails before doing anything (null = none). */
export function setWipeFaultForTests(step: TenantWipeStep | null): void {
  faultAt = step;
}

export function wipeDto(j: WipeRow, resumable: boolean): TenantWipeDto {
  return {
    id: j.id, tenantId: j.tenantId, kind: j.kind, actor: j.actor, reason: j.reason, state: j.state, step: j.step ?? null,
    steps: j.steps.map((s) => ({ step: s.step, state: s.state, at: s.at })), counts: j.counts, dumpFile: j.dumpFile, dumpBytes: j.dumpBytes,
    dumpExpiresAt: j.dumpExpiresAt?.toISOString() ?? null, dumpDeletedAt: j.dumpDeletedAt?.toISOString() ?? null, error: j.error,
    resumable, createdAt: j.createdAt.toISOString(), updatedAt: j.updatedAt.toISOString(), finishedAt: j.finishedAt?.toISOString() ?? null,
  };
}

interface RunCtx {
  admin: pg.Client;
  job: WipeRow;
  t: TenantRecord;
}

@Injectable()
export class WipeService implements OnModuleDestroy {
  private readonly log = new Logger('Wipe');
  private draining: Promise<void> | null = null;
  private again = false;
  private stopped = false;
  /** the delete's billing side (wipe-billing.ts); a reset never touches billing */
  billing: WipeBillingSide | null = null;

  constructor(private readonly resolver: TenantResolver) {}

  onModuleDestroy(): void {
    this.stopped = true;
  }

  /* ---------------------------------------------------------------- the request */

  /** Start a job (see the file comment). 202 body: the job. */
  async request(r: WipeRequest): Promise<TenantWipeDto> {
    const by = r.actor.startsWith('owner:') ? 'owner' : 'admin';
    const { job, t, hosts } = await runInPlatformTx(async (tx) => {
      const [t] = await tx.select().from(tenants).where(eq(tenants.id, r.tenantId)).for('update');
      if (!t) throw tableError(TENANT_WIPE_ERRORS, 'wipe_not_found');
      if (r.confirm !== undefined && r.confirm !== t.slug) throw wipeError('wipe_confirm_mismatch');
      const [live] = await tx.select({ id: tenantWipes.id }).from(tenantWipes)
        .where(and(eq(tenantWipes.tenantId, t.id), inArray(tenantWipes.state, [...LIVE_STATES]))).limit(1);
      if (live || t.status === 'resetting') throw wipeError('wipe_in_progress');
      if (!STARTS[by][r.kind].includes(t.status)) throw wipeError('tenant_bad_state');
      if (r.kind === 'delete') {
        if (!this.billing) throw new Error('wipe: the billing side is not wired');
        await this.billing.preflight(tx, t.id);
      }
      const [job] = await tx.insert(tenantWipes).values({
        tenantId: t.id, kind: r.kind, actor: r.actor, reason: r.reason, prevStatus: t.status, state: 'queued', steps: initialWipeSteps(r.kind),
      }).returning();
      await tx.update(tenants).set({ status: 'resetting', updatedAt: new Date() }).where(eq(tenants.id, t.id));
      const details = { wipeId: job!.id, kind: r.kind, slug: t.slug, prevStatus: t.status, ...(r.reason ? { reason: r.reason } : {}) };
      const action = r.kind === 'reset' ? 'tenant.reset_requested' : 'tenant.delete_requested';
      if (by === 'admin') await consoleAudit(tx, action, details, t.id);
      // the owner's own reset: the row names the user, never the visitor's raw ip (docs/PRIVACY.md P12)
      else await tx.insert(platformAudit).values({ action, tenantId: t.id, adminId: null, ip: null, details: { ...details, userId: Number(r.actor.slice(6)) } });
      return { job: job!, t, hosts: await hostsOf(tx, t.id) };
    });
    forgetTenantEverywhere(this.resolver, t, hosts);
    this.log.log({ msg: 'wipe requested', tenant: t.slug, wipeId: job.id, kind: r.kind, actor: r.actor });
    this.kick();
    return wipeDto(job, false);
  }

  /** «استكمال»: a failed job of a center that is still `resetting` runs again from its failed step. */
  async resume(tenantId: number, wipeId: number): Promise<TenantWipeDto> {
    const job = await runInPlatformTx(async (tx) => {
      const [t] = await tx.select().from(tenants).where(eq(tenants.id, tenantId)).for('update');
      const [j] = await tx.select().from(tenantWipes).where(and(eq(tenantWipes.id, wipeId), eq(tenantWipes.tenantId, tenantId))).for('update');
      if (!t || !j) throw wipeError('wipe_not_found');
      if (!isResumable(j, t.status, await this.newestId(tx, tenantId))) throw wipeError('wipe_not_resumable');
      const [row] = await tx.update(tenantWipes).set({ state: 'queued', error: null, updatedAt: new Date() }).where(eq(tenantWipes.id, j.id)).returning();
      await tx.update(tenants).set({ migrationError: null, updatedAt: new Date() }).where(eq(tenants.id, t.id));
      await tx.update(opsAlerts).set({ ackedAt: new Date() })
        .where(and(eq(opsAlerts.kind, 'tenant_wipe_failed'), eq(opsAlerts.subject, `t:${t.id}`), isNull(opsAlerts.ackedAt)));
      await consoleAudit(tx, 'tenant.wipe_resumed', { wipeId: j.id, kind: j.kind, step: j.step, slug: t.slug }, t.id);
      return row!;
    });
    this.resolver.invalidateTenant(tenantId);
    this.kick();
    return wipeDto(job, false);
  }

  /** The center's jobs, newest first (the console's panel). */
  async list(tenantId: number, limit = 20): Promise<TenantWipeDto[]> {
    const [t] = await platformDb().select({ status: tenants.status }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    if (!t) throw tableError(TENANT_WIPE_ERRORS, 'wipe_not_found');
    const rows = await platformDb().select().from(tenantWipes).where(eq(tenantWipes.tenantId, tenantId)).orderBy(desc(tenantWipes.id)).limit(limit);
    return rows.map((j, i) => wipeDto(j, i === 0 && isResumable(j, t.status, j.id)));
  }

  private async newestId(conn: PlatformConn, tenantId: number): Promise<number | null> {
    const [n] = await conn.select({ id: tenantWipes.id }).from(tenantWipes).where(eq(tenantWipes.tenantId, tenantId)).orderBy(desc(tenantWipes.id)).limit(1);
    return n?.id ?? null;
  }

  /* ---------------------------------------------------------------- the runner */

  /** Run every queued / running job, one at a time (never two drains in this process). Never throws. */
  kick(): void {
    if (this.stopped) return;
    if (this.draining) {
      this.again = true;
      return;
    }
    // its own context: the request that kicked it ends long before the job
    this.draining = runWithContext(detachedContext(), () => this.drain())
      .catch((e: unknown) => this.log.error({ msg: 'wipe runner failed', err: errorText(e) }))
      .finally(() => {
        this.draining = null;
        if (this.again) {
          this.again = false;
          this.kick();
        }
      });
  }

  /** Resolves once the runner is idle (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.draining) await this.draining;
  }

  private async drain(): Promise<void> {
    const tried = new Set<number>();
    for (;;) {
      if (this.stopped) return;
      const live = await platformDb().select({ id: tenantWipes.id, tenantId: tenantWipes.tenantId }).from(tenantWipes)
        .where(inArray(tenantWipes.state, [...LIVE_STATES])).orderBy(tenantWipes.id);
      // a job another process holds is tried once per drain (the next kick or boot tries it again)
      const job = live.find((j) => !tried.has(j.id));
      if (!job) return;
      tried.add(job.id);
      await this.runJob(job.id, job.tenantId);
    }
  }

  /** One job under its advisory lock (skipped when another process holds it). */
  async runJob(wipeId: number, tenantId: number): Promise<'ran' | 'busy'> {
    return withClient(env().PLATFORM_DB, 'ecms-wipe', async (admin) => {
      const got = await admin.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1, $2) AS ok', [WIPE_LOCK, tenantId]);
      if (!got.rows[0]?.ok) return 'busy';
      try {
        await this.runLocked(admin, wipeId);
        return 'ran';
      } finally {
        await admin.query('SELECT pg_advisory_unlock($1, $2)', [WIPE_LOCK, tenantId]).catch(() => undefined);
      }
    });
  }

  private async runLocked(admin: pg.Client, wipeId: number): Promise<void> {
    let [job] = await platformDb().select().from(tenantWipes).where(eq(tenantWipes.id, wipeId)).limit(1);
    if (!job || (job.state !== 'queued' && job.state !== 'running')) return;
    const plan = TENANT_WIPE_PLAN[job.kind];
    const steps = job.steps.length ? job.steps : initialWipeSteps(job.kind);
    job = await this.save(job, { state: 'running', steps });
    let current: TenantWipeStep = plan[0]!;
    try {
      for (const step of plan) {
        const s = job.steps.find((x) => x.step === step);
        if (s?.state === 'done') continue;
        current = step;
        job = await this.setStep(job, step, 'running');
        const t = await this.tenant(job.tenantId);
        const ctx: RunCtx = { admin, job, t };
        await this.step(step, ctx);
        job = await this.setStep(ctx.job, step, 'done');
      }
    } catch (e) {
      await this.fail(job, current, e);
    }
  }

  private async tenant(id: number): Promise<TenantRecord> {
    const [t] = await platformDb().select().from(tenants).where(eq(tenants.id, id)).limit(1);
    if (!t) throw new Error(`tenant ${id} not found`);
    return t;
  }

  private async save(job: WipeRow, patch: Partial<WipeRow>): Promise<WipeRow> {
    const [row] = await platformDb().update(tenantWipes).set({ ...patch, updatedAt: new Date() }).where(eq(tenantWipes.id, job.id)).returning();
    return row!;
  }

  private async setStep(job: WipeRow, step: TenantWipeStep, state: TenantWipeStepState): Promise<WipeRow> {
    const at = new Date().toISOString();
    const steps = job.steps.map((s) => (s.step === step ? { ...s, state, at } : s));
    return this.save(job, { steps, step });
  }

  /** The center's status is set back (a failure before the point of no return) or kept `resetting` (resumable). */
  private async fail(job: WipeRow, step: TenantWipeStep, e: unknown): Promise<void> {
    const plan = TENANT_WIPE_PLAN[job.kind];
    const destroyed = plan.indexOf(step) >= plan.indexOf(TENANT_WIPE_POINT_OF_NO_RETURN);
    const error = (e instanceof WipeStepError ? e.code : errorText(e)).slice(0, 500);
    this.log.error({ msg: 'wipe step failed', wipeId: job.id, tenantId: job.tenantId, kind: job.kind, step, destroyed, err: error });
    const failed = job.steps.map((s) => (s.step === step ? { ...s, state: 'failed' as const, at: new Date().toISOString() } : s));
    await this.save(job, { state: 'failed', steps: failed, step, error });
    const t = await this.tenant(job.tenantId);
    if (step === 'finish') {
      // the center is rebuilt / archived already: it stays as it is; «استكمال» only finishes the job
      await raiseOpsAlert({ kind: 'tenant_wipe_failed', severity: 'warning', subject: `t:${t.id}`, details: { slug: t.slug, kind: job.kind, why: step, error } });
      return;
    }
    if (!destroyed) {
      const { pendingOwner: _parked, ...settings } = t.settings as TenantSettings;
      await platformDb().update(tenants).set({ status: job.prevStatus as TenantRecord['status'], settings, updatedAt: new Date() })
        .where(and(eq(tenants.id, t.id), eq(tenants.status, 'resetting')));
      forgetTenantEverywhere(this.resolver, t, await hostsOf(platformDb(), t.id));
      await platformAuditLog('tenant.wipe_failed', t.id, { wipeId: job.id, kind: job.kind, step, error, restored: job.prevStatus });
      return;
    }
    await platformDb().update(tenants).set({ migrationError: 'reset_failed', updatedAt: new Date() }).where(eq(tenants.id, t.id));
    this.resolver.invalidateTenant(t.id);
    await raiseOpsAlert({ kind: 'tenant_wipe_failed', severity: 'critical', subject: `t:${t.id}`, details: { slug: t.slug, kind: job.kind, why: step, error } });
    await platformAuditLog('tenant.wipe_failed', t.id, { wipeId: job.id, kind: job.kind, step, error });
  }

  /* ---------------------------------------------------------------- the steps */

  private step(step: TenantWipeStep, c: RunCtx): Promise<void> {
    if (faultAt === step) {
      faultAt = null;
      return Promise.reject(new Error(`injected fault at ${step}`));
    }
    switch (step) {
      case 'collect': return this.collect(c);
      case 'dump': return this.dump(c);
      case 'billing': return this.billingStep(c);
      case 'detach': return this.detach(c);
      case 'drop': return this.drop(c);
      case 'storage': return this.storage(c);
      case 'rebuild': return this.rebuild(c);
      case 'cleanup': return this.cleanup(c);
      case 'finish': return this.finish(c);
    }
  }

  private async collect(c: RunCtx): Promise<void> {
    const { t, job } = c;
    if (!(await tenantDatabaseExists(c.admin, t))) {
      // a failed center whose database was dropped by provisioning: nothing to read, dump or drop
      if (job.kind === 'reset') throw new WipeStepError('database_missing');
      c.job = await this.save(job, { collected: { at: new Date().toISOString(), missingDb: true } });
      return;
    }
    const ownerUserId = job.actor.startsWith('owner:') ? Number(job.actor.slice(6)) : null;
    const f = await readWipeFacts(t.dbName, { ownerUserId, ownerPhone: t.ownerPhone });
    if (job.kind === 'reset' && !f.owner) throw new WipeStepError('owner_not_found');
    const collected: TenantWipeCollected = {
      at: new Date().toISOString(), seqFloors: f.seqFloors, tokenVersionFloor: f.tokenVersionMax + 1, videoPrefixes: f.videoPrefixes,
      ...(f.owner ? { ownerUserId: f.owner.id } : {}),
    };
    if (job.kind === 'reset') {
      const { id: _id, ...owner } = f.owner!;
      const settings: TenantSettings = { ...(t.settings as TenantSettings), pendingOwner: { ...owner, tokenVersion: collected.tokenVersionFloor } };
      await platformDb().update(tenants).set({ settings, updatedAt: new Date() }).where(eq(tenants.id, t.id));
    }
    c.job = await this.save(job, { collected, counts: { ...f.counts } satisfies CenterWipeCounts });
  }

  private async dump(c: RunCtx): Promise<void> {
    const { t, job } = c;
    if (job.collected.missingDb) return;
    if (job.dumpFile && (await safeDumpPath(job.dumpFile))) return; // verified and kept by an earlier run
    const d = await safetyDump(t, job.id, await databaseBytes(t.dbName));
    c.job = await this.save(job, { dumpFile: d.file, dumpBytes: d.bytes, dumpExpiresAt: new Date(Date.now() + WIPE_DUMP_KEEP_DAYS * 86_400_000), dumpDeletedAt: null });
  }

  private async billingStep(c: RunCtx): Promise<void> {
    if (!this.billing) throw new Error('wipe: the billing side is not wired');
    const facts = await this.billing.run(c.t.id, c.job.actor as WipeActor);
    this.log.log({ msg: 'wipe billing done', wipeId: c.job.id, tenantId: c.t.id, ...facts });
  }

  private async detach(c: RunCtx): Promise<void> {
    const { t, job } = c;
    const now = new Date();
    await runInPlatformTx(async (tx) => {
      await tx.update(learningJobs).set({ status: 'cancelled', lastError: 'center_wiped', finishedAt: now, updatedAt: now })
        .where(and(eq(learningJobs.tenantId, t.id), eq(learningJobs.status, 'queued')));
      await tx.delete(waRoutes).where(eq(waRoutes.tenantId, t.id));
      await tx.delete(appDirectory).where(eq(appDirectory.tenantId, t.id));
      await tx.delete(tenantActivity).where(eq(tenantActivity.tenantId, t.id));
      await tx.delete(authHandoffs).where(eq(authHandoffs.tenantId, t.id));
      if (job.kind === 'delete') await tx.delete(otpChallenges).where(eq(otpChallenges.tenantId, t.id));
    });
    // the public site goes down first (the renderer's epoch: its cache is purged), then its rows
    await unpublishSite(t.id);
    await runInPlatformTx(async (tx) => {
      await tx.delete(sitePublications).where(eq(sitePublications.tenantId, t.id));
      await tx.delete(siteRefreshQueue).where(eq(siteRefreshQueue.tenantId, t.id));
    });
    forgetTenantEverywhere(this.resolver, t, await hostsOf(platformDb(), t.id));
  }

  private async drop(c: RunCtx): Promise<void> {
    if (c.job.collected.missingDb) return;
    await this.withProvisionLock(c.admin, () => dropTenantDatabase(c.admin, c.t));
  }

  private async storage(c: RunCtx): Promise<void> {
    const r = await purgeStorage(c.t, c.job.collected.videoPrefixes ?? []);
    const counts: TenantWipeResultCounts = { ...c.job.counts, files: (c.job.counts.files ?? 0) + r.files };
    c.job = await this.save(c.job, { counts, recheckAt: new Date(Date.now() + WIPE_RECHECK_MS) });
  }

  private async rebuild(c: RunCtx): Promise<void> {
    const { t, job } = c;
    const owner = (t.settings as TenantSettings).pendingOwner;
    if (!owner) throw new WipeStepError('owner_missing');
    const version = await this.withProvisionLock(c.admin, () => buildTenantDb(c.admin, t, owner, { floors: job.collected.seqFloors ?? {} }));
    const { pendingOwner: _done, ...settings } = t.settings as TenantSettings;
    await platformDb().update(tenants).set({
      status: job.prevStatus as TenantRecord['status'], schemaVersion: version, migratedAt: new Date(), migrationError: null, settings, updatedAt: new Date(),
    }).where(eq(tenants.id, t.id));
    forgetTenantEverywhere(this.resolver, t, await hostsOf(platformDb(), t.id));
    // the new center as a new one is: its website's starter drafts (only when active) and its activity row — best effort
    for (const [what, fn] of [['starter site', () => generateStarterSiteFor(t.id)], ['activity', async () => refreshTenantActivity(await this.tenant(t.id))]] as const) {
      try {
        await fn();
      } catch (e) {
        this.log.warn({ msg: `reset center's ${what} failed`, tenantId: t.id, err: errorText(e) });
      }
    }
  }

  private async cleanup(c: RunCtx): Promise<void> {
    const { t } = c;
    const hosts = await runInPlatformTx(async (tx) => {
      const hosts = await hostsOf(tx, t.id);
      await tx.delete(tenantDomains).where(eq(tenantDomains.tenantId, t.id));
      await tx.delete(siteState).where(eq(siteState.scopeKey, siteScopeForTenant(t.id)));
      await tx.delete(learningJobs).where(eq(learningJobs.tenantId, t.id));
      await tx.delete(learningUsageDaily).where(eq(learningUsageDaily.tenantId, t.id));
      // the center's open alerts (their subjects name it: t:<id>, tenant:<id>, its slug, its portal's OTP budget)
      await tx.delete(opsAlerts).where(and(isNull(opsAlerts.ackedAt),
        inArray(opsAlerts.subject, [`t:${t.id}`, `tenant:${t.id}`, t.slug, `portal_login:t${t.id}`, `portal_login:t${t.id}:ip_share`])));
      await tx.update(tenants).set({
        status: 'archived', ownerName: null, ownerPhone: null, settings: {}, limits: {}, provisionSteps: [], migrationError: null, updatedAt: new Date(),
      }).where(eq(tenants.id, t.id));
      return hosts;
    });
    forgetTenantEverywhere(this.resolver, t, hosts);
  }

  private async finish(c: RunCtx): Promise<void> {
    const { t } = c;
    const job = await this.save(c.job, { state: 'done', finishedAt: new Date() });
    c.job = job;
    await platformAuditLog(job.kind === 'reset' ? 'tenant.reset_done' : 'tenant.deleted', t.id, {
      wipeId: job.id, slug: t.slug, actor: job.actor, ...(job.reason ? { reason: job.reason } : {}), counts: job.counts, dump: job.dumpFile,
    });
    // a delete's cancellations go to mediafish after the commit: watched until none is left (WipeJobs, hourly)
    if (job.kind === 'delete' && this.billing) await this.billing.check(t.id, t.slug).catch((e: unknown) => this.log.warn({ msg: 'billing check failed', err: errorText(e) }));
    const files = job.counts.files ?? 0;
    if (files > WIPE_OFFSITE_DELETE_CAP) {
      // the nightly off-site mirror stops above OFFSITE_MAX_DELETE: the operator runs it once with a higher cap (OPS §18)
      await raiseOpsAlert({ kind: 'offsite_delete_cap', severity: 'warning', subject: `t:${t.id}`, details: { slug: t.slug, total: files, limit: WIPE_OFFSITE_DELETE_CAP } });
    }
    this.log.log({ msg: 'wipe done', tenant: t.slug, wipeId: job.id, kind: job.kind, files });
  }

  /** `fn` under the provisioning lock (727002): no CREATE / DROP DATABASE of provisioning runs meanwhile. */
  private async withProvisionLock<T>(admin: pg.Client, fn: () => Promise<T>): Promise<T> {
    await admin.query('SELECT pg_advisory_lock($1)', [PROVISION_LOCK]);
    try {
      return await fn();
    } finally {
      await admin.query('SELECT pg_advisory_unlock($1)', [PROVISION_LOCK]).catch(() => undefined);
    }
  }

  /* ---------------------------------------------------------------- the hourly upkeep (wipe.jobs.ts) */

  /** The done jobs whose re-check time came: their prefixes are purged again (late uploads); the files added to the counts. */
  async recheckStorage(now: Date = new Date()): Promise<number> {
    const due = await platformDb().select().from(tenantWipes)
      .where(and(eq(tenantWipes.state, 'done'), sql`${tenantWipes.recheckAt} <= ${now}`));
    let n = 0;
    for (const j of due) {
      try {
        const t = await this.tenant(j.tenantId);
        const r = await purgeStorage(t, j.collected.videoPrefixes ?? []);
        n += r.files;
        await this.save(j, { recheckAt: null, counts: { ...j.counts, files: (j.counts.files ?? 0) + r.files } });
        if (r.files) this.log.warn({ msg: 'late files of a wiped center deleted', wipeId: j.id, tenantId: j.tenantId, files: r.files });
      } catch (e) {
        this.log.warn({ msg: 'wiped center re-check failed', wipeId: j.id, err: errorText(e) });
      }
    }
    return n;
  }
}
