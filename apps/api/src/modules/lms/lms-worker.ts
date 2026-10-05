/**
 * The LMS worker: drainCenter(db, tenant) reconciles the queued (student, month) pairs, then works the due rows of the
 * current (environment, instance), one LMS call at a time.
 *
 * Per batch, rows are CLAIMED (UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED) with a 3-minute lease and a
 * token): no transaction is held during HTTP, and two drains never work the same row. Per row:
 *   1. decide(row) (lms-state.ts, pure);
 *   2. persist the intent BEFORE the call — op, op_key, op_params, in_doubt = true — `WHERE lock_token = $token AND
 *      desired = $expected` (no row back → the month changed meanwhile: no call);
 *   3. the call; 4. the result, written `WHERE lock_token = $token` (API columns only, never desired / sources);
 *   5. one lms_events row per call (no personal data).
 * A write whose answer was lost stays in doubt and is resent with the same key. A 401 / 403 pauses the center
 * (lms_settings.paused_reason): no calls until the settings are saved, a test succeeds, or the 30-minute probe
 * (get_instances) passes. Budget per drain: DRAIN_BUDGET_MS or DRAIN_MAX_CALLS calls. Notifications are delivered at
 * the end, outside any transaction.
 */
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { LMS_TIMING, lmsOpKey, parseLmsSlotKey, type LmsOp } from '@ecms/shared';
import { secretBox } from '../../core/crypto/secret-box.js';
import { lmsSubscriptions } from '../../db/tenant.schema.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { pgArray, rows } from '../billing/sql.js';
import { resolveAccount, studentFacts } from './lms-accounts.js';
import { LmsTransportError, type LmsCallResult, type LmsClient } from './lms-client.js';
import { lmsErrorCodeOf } from './lms-errors.js';
import { emptyBatch, flushNotifications, type NotifyBatch, type RowRef } from './lms-notify.js';
import { monthMappings, reconcileQueued, resolveSlot } from './lms-reconcile.js';
import { lmsClient, lmsShutdownSignal, lmsTiming, recordEvents, type ClientContext } from './lms-runtime.js';
import { credentialsOf, loadSettings } from './lms-settings.js';
import {
  backoffSec, createResult, decide, removeResult, suspendResult, unsuspendResult, waitingRecheckSec,
  type OpAnswer, type ResultOf, type RowState, type SlotTarget,
} from './lms-state.js';
import type { SubscriptionRowDb } from './lms-subscriptions.js';
import { registerLmsDrainer } from './lms-wake.js';

const log = new Logger('LmsWorker');

export const DRAIN_BUDGET_MS = 60_000;
export const DRAIN_MAX_CALLS = 40;
const CLAIM_BATCH = 10;
const LEASE = sql`now() + interval '3 minutes'`;
/** a row handled this many times in one drain waits for the next one */
const PER_ROW_MAX = 4;

export interface DrainOptions {
  /** only these students (tests on a shared database) */
  studentIds?: readonly number[];
  budgetMs?: number;
  maxCalls?: number;
  /** the unpaid grace (default env LMS_OFF_GRACE_SEC / LMS_TIMING.offGraceSec) */
  offGraceSec?: number;
  /** probe a paused center now (instead of every 30 minutes) */
  probe?: boolean;
}

export interface DrainResult {
  reconciled: number;
  /** rows handled */
  processed: number;
  /** LMS calls made */
  calls: number;
  paused: boolean;
  skipped: null | 'disabled' | 'key_missing' | 'not_configured' | 'paused';
}

const keyMissingWarned = new Set<number>();
const lastProbe = new Map<number, number>();

type Scope = { environment: SubscriptionRowDb['environment']; instanceId: number };

interface Drain {
  db: TenantConn;
  tenant: TenantRecord;
  scope: Scope;
  token: string;
  client: LmsClient;
  calls: NonNullable<ClientContext['calls']>;
  callCount: number;
  graceSec: number;
  batch: NotifyBatch;
  paused: boolean;
  current: { rowId: number | null };
}

/** Work a center (see the file comment). Never throws for LMS failures. */
export async function drainCenter(db: TenantConn, tenant: TenantRecord, o: DrainOptions = {}): Promise<DrainResult> {
  const out: DrainResult = { reconciled: 0, processed: 0, calls: 0, paused: false, skipped: null };
  const s = await loadSettings(db);
  if (!s.enabled || s.instanceId == null) return { ...out, skipped: 'disabled' };
  const graceSec = o.offGraceSec ?? lmsTiming().offGraceSec;
  out.reconciled = await reconcileQueued(db, s, { studentIds: o.studentIds, offGraceSec: graceSec });

  if (!secretBox().ready) {
    if (!keyMissingWarned.has(tenant.id)) {
      keyMissingWarned.add(tenant.id);
      log.warn(`LMS sync skipped for ${tenant.slug}: ECMS_SECRET_KEY is not set`);
    }
    return { ...out, skipped: 'key_missing' };
  }
  let creds;
  try {
    creds = credentialsOf(s, tenant);
  } catch {
    return { ...out, skipped: 'not_configured' };
  }
  const calls: NonNullable<ClientContext['calls']> = [];
  const current = { rowId: null as number | null };
  const client = lmsClient(creds, { tenant, calls, rowId: () => current.rowId });
  const d: Drain = {
    db, tenant, scope: { environment: s.environment, instanceId: s.instanceId }, token: randomUUID(), client, calls, callCount: 0,
    graceSec, batch: emptyBatch(), paused: false, current,
  };
  const flushEvents = async () => {
    d.callCount += calls.length;
    await recordEvents(db, calls.splice(0)).catch((e: unknown) => log.warn(`lms_events: ${(e as Error).message}`));
  };

  if (s.pausedReason) {
    const since = Math.max(lastProbe.get(tenant.id) ?? 0, s.pausedAt ? new Date(s.pausedAt).getTime() : 0);
    if (!o.probe && Date.now() - since < LMS_TIMING.pauseProbeMin * 60_000) return { ...out, paused: true, skipped: 'paused' };
    lastProbe.set(tenant.id, Date.now());
    let ok = false;
    try {
      const r = await client.getInstances();
      ok = r.outcome.kind === 'ok' && !!r.data?.instances.some((i) => i.id === s.instanceId);
    } catch (e) {
      if (!(e instanceof LmsTransportError)) throw e;
    }
    await flushEvents();
    if (!ok) return { ...out, calls: d.callCount, paused: true, skipped: 'paused' };
    await db.execute(sql`update lms_settings set paused_reason = null, paused_at = null where id = 1`);
    log.log(`LMS sync resumed for ${tenant.slug}`);
  }

  const started = Date.now();
  const budget = o.budgetMs ?? DRAIN_BUDGET_MS;
  const maxCalls = o.maxCalls ?? DRAIN_MAX_CALLS;
  const handled = new Map<number, number>();
  const signal = lmsShutdownSignal();
  const stop = () => d.paused || signal.aborted || Date.now() - started >= budget || d.callCount >= maxCalls;
  try {
    outer: while (!stop()) {
      const claimed = await claim(d, o.studentIds);
      if (!claimed.length) break;
      for (let i = 0; i < claimed.length; i++) {
        const row = claimed[i]!;
        if (stop()) {
          await release(d, claimed.slice(i).map((r) => r.id));
          break outer;
        }
        const n = (handled.get(row.id) ?? 0) + 1;
        handled.set(row.id, n);
        if (n > PER_ROW_MAX) {
          await write(d, row, sql`next_attempt_at = now() + interval '30 seconds'`);
          continue;
        }
        current.rowId = row.id;
        try {
          await processRow(d, row);
          out.processed++;
        } catch (e) {
          log.warn(`lms row ${row.id} (${tenant.slug}): ${(e as Error).message.split('\n')[0]}`);
          await write(d, row, sql`next_attempt_at = now() + interval '60 seconds'`).catch(() => undefined);
        } finally {
          current.rowId = null;
          await flushEvents();
        }
      }
    }
  } finally {
    await flushNotifications(db, tenant, d.batch);
  }
  return { ...out, calls: d.callCount, paused: d.paused };
}

registerLmsDrainer((db, tenant) => drainCenter(db, tenant));

/* ------------------------------------------------------------------ claiming and writing */

async function claim(d: Drain, studentIds?: readonly number[]): Promise<SubscriptionRowDb[]> {
  const only = studentIds ? sql`and student_id = any(${pgArray(studentIds)}::int[])` : sql``;
  return d.db.update(lmsSubscriptions).set({ lockedUntil: LEASE as unknown as Date, lockToken: d.token })
    .where(sql`${lmsSubscriptions.id} in (
      select id from lms_subscriptions
      where environment = ${d.scope.environment} and instance_id = ${d.scope.instanceId} and next_attempt_at <= now()
        and (locked_until is null or locked_until < now()) ${only}
      order by next_attempt_at, id limit ${CLAIM_BATCH}
      for update skip locked)`)
    .returning();
}

async function release(d: Drain, ids: readonly number[]): Promise<void> {
  if (!ids.length) return;
  await d.db.execute(sql`update lms_subscriptions set locked_until = null, lock_token = null
    where id = any(${pgArray(ids)}::int[]) and lock_token = ${d.token}`);
}

/** Write `set` on a row we hold and release it. */
async function write(d: Drain, row: Pick<SubscriptionRowDb, 'id'>, set: SQL): Promise<boolean> {
  const r = await d.db.execute(sql`update lms_subscriptions set ${set}, locked_until = null, lock_token = null, updated_at = now()
    where id = ${row.id} and lock_token = ${d.token}`);
  return (r.rowCount ?? 0) > 0;
}

/** After a result: a row whose wanted state still differs from its status gets a next attempt. */
async function fixNext(d: Drain, id: number): Promise<void> {
  await d.db.execute(sql`
    update lms_subscriptions set next_attempt_at = case when desired or subscription_id is null then now()
      else now() + make_interval(secs => ${d.graceSec}) end
    where id = ${id} and next_attempt_at is null and lock_token is null and not in_doubt and (
      (desired and status in ('removing', 'suspended', 'removed'))
      or (not desired and status in ('active', 'conflict', 'removing'))
      or (not desired and subscription_id is null and status in ('pending', 'no_mapping', 'no_account', 'ambiguous', 'failed')))`);
}

async function queuePair(d: Drain, row: Pick<SubscriptionRowDb, 'studentId' | 'periodMonth'>): Promise<void> {
  await d.db.execute(sql`insert into lms_queue (student_id, period_month, due_at) values (${row.studentId}, ${row.periodMonth}::date, now())
    on conflict (student_id, period_month) do update set due_at = excluded.due_at`);
}

const rowState = (r: SubscriptionRowDb): RowState => ({
  id: r.id, status: r.status, statusReason: r.statusReason ?? null, desired: r.desired, slotKey: r.slotKey, periodMonth: r.periodMonth,
  inDoubt: r.inDoubt, op: r.op ?? null, opKey: r.opKey ?? null, opSeq: r.opSeq, attempts: r.attempts, subscriptionId: r.subscriptionId ?? null,
  subscribedAt: r.subscribedAt ?? null, doubtSince: r.doubtSince ?? null, adopted: r.adopted,
});

const refOf = (r: SubscriptionRowDb, courseName?: string | null): RowRef => ({
  rowId: r.id, studentId: r.studentId, periodMonth: r.periodMonth, courseName: courseName ?? r.courseName ?? null,
});

/* ------------------------------------------------------------------ one row */

/** The mapping that resolves the row's slot now (null: none). */
async function slotTarget(d: Drain, row: SubscriptionRowDb): Promise<SlotTarget | null> {
  const p = parseLmsSlotKey(row.slotKey);
  if (!p) return null;
  const maps = await monthMappings(d.db, d.scope, row.periodMonth, [p.gradeId]);
  const m = p.kind === 'nomap'
    ? resolveSlot(maps, p.gradeId || null, p.subjectId).mapping
    : maps.find((x) => x.gradeId === p.gradeId && x.subjectId === p.subjectId) ?? null;
  return m ? { mappingId: m.id, courseId: m.courseId, groupId: m.groupId, courseName: m.courseName, groupName: m.groupName } : null;
}

/** Seconds until a lifecycle op on this subscription may run (130 s after the last one). */
async function lifecycleWait(d: Drain, row: SubscriptionRowDb): Promise<number> {
  if (row.subscriptionId == null) return 0;
  const r = await rows<{ wait: number | null }>(d.db, sql`
    select ceil(extract(epoch from (max(e.at) + make_interval(secs => ${LMS_TIMING.spacingSec}) - now())))::int as wait
    from lms_events e join lms_subscriptions r on r.id = e.row_id
    where r.subscription_id = ${row.subscriptionId} and (r.student_id = ${row.studentId} or r.account_number = ${row.accountNumber})
      and r.environment = ${d.scope.environment} and r.instance_id = ${d.scope.instanceId}
      and e.op in ('suspend_subscription', 'unsuspend_subscription', 'remove_subscription') and e.outcome = 'ok'
      and e.at > now() - make_interval(secs => ${LMS_TIMING.spacingSec})`);
  return Math.max(0, r[0]?.wait ?? 0);
}

/** Seconds until a create of (student / account, course, group) may run (130 s after the last one). */
async function createWait(d: Drain, row: SubscriptionRowDb, courseId: number, groupId: number | null, account: string): Promise<number> {
  const r = await rows<{ wait: number | null }>(d.db, sql`
    select ceil(extract(epoch from (max(e.at) + make_interval(secs => ${LMS_TIMING.spacingSec}) - now())))::int as wait
    from lms_events e join lms_subscriptions r on r.id = e.row_id
    where e.op = 'create_subscription' and e.outcome = 'ok' and e.row_id <> ${row.id}
      and (r.student_id = ${row.studentId} or r.account_number = ${account})
      and r.lms_course_id = ${courseId} and r.lms_group_id is not distinct from ${groupId}::int
      and r.environment = ${d.scope.environment} and r.instance_id = ${d.scope.instanceId}
      and e.at > now() - make_interval(secs => ${LMS_TIMING.spacingSec})`);
  return Math.max(0, r[0]?.wait ?? 0);
}

/** Production: another live, desired row of the student holds the same subscription (a fixed-duration share). */
async function sharedHolder(d: Drain, row: SubscriptionRowDb): Promise<boolean> {
  if (d.scope.environment !== 'production' || row.subscriptionId == null) return false;
  const r = await rows<{ id: number }>(d.db, sql`
    select id from lms_subscriptions
    where id <> ${row.id} and student_id = ${row.studentId} and subscription_id = ${row.subscriptionId} and desired
      and status in ('active', 'suspended') and environment = ${d.scope.environment} and instance_id = ${d.scope.instanceId}
    limit 1`);
  return r.length > 0;
}

async function reload(d: Drain, id: number): Promise<SubscriptionRowDb | undefined> {
  const [r] = await d.db.select().from(lmsSubscriptions).where(sql`${lmsSubscriptions.id} = ${id}`).limit(1);
  return r;
}

async function processRow(d: Drain, claimed: SubscriptionRowDb, depth = 0): Promise<void> {
  // the lease is renewed for this row (claimed rows wait their turn)
  const [row] = await d.db.update(lmsSubscriptions).set({ lockedUntil: LEASE as unknown as Date })
    .where(sql`${lmsSubscriptions.id} = ${claimed.id} and ${lmsSubscriptions.lockToken} = ${d.token}`).returning();
  if (!row) return;
  const decision = decide(rowState(row), {
    nowMs: Date.now(), mapping: await slotTarget(d, row), shared: await sharedHolder(d, row), lifecycleWaitSec: await lifecycleWait(d, row),
  });
  switch (decision.kind) {
    case 'idle':
      await write(d, row, sql`next_attempt_at = null`);
      return;
    case 'requeue':
      await write(d, row, sql`next_attempt_at = null`);
      await queuePair(d, row);
      return;
    case 'defer':
      await write(d, row, sql`next_attempt_at = now() + make_interval(secs => ${decision.seconds})`);
      return;
    case 'local':
      await write(d, row, sql`status = ${decision.status}, status_reason = ${decision.reason}, next_attempt_at = null`);
      if (decision.requeue) await queuePair(d, row);
      await fixNext(d, row.id);
      return;
    case 'recreate': {
      // a new subscription for a wanted month whose subscription was removed: a new operation (new key)
      const ok = await d.db.execute(sql`update lms_subscriptions set status = 'pending', status_reason = null, op_seq = op_seq + 1, op = null,
        op_key = null, op_params = null, subscription_id = null, subscription_type = null, start_date = null, end_date = null, subscribed_at = null,
        adopted = false, attempts = 0, updated_at = now() where id = ${row.id} and lock_token = ${d.token}`);
      if ((ok.rowCount ?? 0) === 0 || depth > 0) return;
      const again = await reload(d, row.id);
      if (again) await processRow(d, again, depth + 1);
      return;
    }
    case 'create':
      await createFlow(d, row, decision.target);
      return;
    case 'remove':
    case 'suspend':
    case 'unsuspend':
      await lifecycleFlow(d, row, decision.kind);
      return;
    case 'resend':
      await resendFlow(d, row);
      return;
  }
}

/** Run one client call and normalize the answer. */
async function answerOf(fn: () => Promise<LmsCallResult<unknown>>): Promise<OpAnswer> {
  try {
    const r = await fn();
    return { kind: 'outcome', outcome: r.outcome, data: (r.data as Record<string, unknown> | null) ?? null, raw: r.raw, replayed: r.replayed };
  } catch (e) {
    if (e instanceof LmsTransportError) return { kind: 'transport', inDoubt: e.inDoubt, detail: e.kind };
    throw e;
  }
}

interface Intent {
  op: LmsOp;
  opSeq: number;
  key: string;
  params: Record<string, unknown>;
  resend: boolean;
  /** the row must still be wanted (create, unsuspend) / not wanted (remove, suspend); undefined = no check (resend) */
  desired?: boolean;
  extra?: SQL;
}

/** Persist the intent before the call. Returns the row as it now is, or null (the month changed meanwhile: no call). */
async function persistIntent(d: Drain, row: SubscriptionRowDb, i: Intent): Promise<SubscriptionRowDb | null> {
  const r = await d.db.execute(sql`
    update lms_subscriptions set op = ${i.op}, op_seq = ${i.opSeq}, op_key = ${i.key}, op_params = ${JSON.stringify(i.params)}::jsonb,
      in_doubt = true, doubt_since = ${i.resend ? sql`coalesce(doubt_since, now())` : sql`now()`}, attempts = attempts + 1,
      last_attempt_at = now(), locked_until = ${LEASE}, updated_at = now() ${i.extra ? sql`, ${i.extra}` : sql``}
    where id = ${row.id} and lock_token = ${d.token} ${i.desired === undefined ? sql`` : sql`and desired = ${i.desired}`}
    returning id`);
  if (!r.rowCount) {
    await d.db.execute(sql`update lms_subscriptions set locked_until = null, lock_token = null, next_attempt_at = now()
      where id = ${row.id} and lock_token = ${d.token}`);
    return null;
  }
  return (await reload(d, row.id)) ?? null;
}

/** Write a result patch, release the row, run the effects. */
async function applyResult(d: Drain, row: SubscriptionRowDb, res: ResultOf): Promise<void> {
  const p = res.patch;
  const parts: SQL[] = [];
  if (p.status !== undefined) parts.push(sql`status = ${p.status}`);
  if (p.statusReason !== undefined) parts.push(sql`status_reason = ${p.statusReason}`);
  if (p.subscriptionId !== undefined) parts.push(sql`subscription_id = ${p.subscriptionId}`);
  if (p.subscriptionType !== undefined) parts.push(sql`subscription_type = ${p.subscriptionType}`);
  if (p.startDate !== undefined) parts.push(sql`start_date = ${p.startDate}::date`);
  if (p.endDate !== undefined) parts.push(sql`end_date = ${p.endDate}::date`);
  if (p.subscribedAt !== undefined) parts.push(p.subscribedAt === 'now' ? sql`subscribed_at = now()` : sql`subscribed_at = null`);
  if (p.adopted !== undefined) parts.push(sql`adopted = ${p.adopted}`);
  if (p.attempts !== undefined) parts.push(sql`attempts = ${p.attempts}`);
  if (p.bumpSeq) parts.push(sql`op_seq = op_seq + 1, op_key = null, op_params = null`);
  parts.push(sql`in_doubt = ${p.inDoubt}`, p.inDoubt ? sql`doubt_since = coalesce(doubt_since, now())` : sql`doubt_since = null`);
  parts.push(p.nextSec === null ? sql`next_attempt_at = null` : sql`next_attempt_at = now() + make_interval(secs => ${p.nextSec})`);
  parts.push(sql`last_code = ${p.lastCode}, last_error = ${p.lastError ? p.lastError.slice(0, 500) : null}`);
  const written = await write(d, row, sql.join(parts, sql`, `));
  if (!written) return;
  await fixNext(d, row.id);

  const e = res.effects;
  if (e.pause) {
    d.paused = true;
    await d.db.execute(sql`update lms_settings set paused_reason = ${e.pause}, paused_at = coalesce(paused_at, now()) where id = 1`);
    if (!d.batch.paused) d.batch.paused = e.pause;
    lastProbe.set(d.tenant.id, Date.now());
    log.warn(`LMS sync paused for ${d.tenant.slug}: ${e.pause}`);
  }
  if (e.clearAuto && row.accountSource !== 'manual') {
    await d.db.execute(sql`update lms_student_accounts set auto_account_number = null, auto_source = null, auto_identifier = null,
      auto_environment = null, auto_instance_id = null, checked_at = now() where student_id = ${row.studentId}`);
  }
  if (e.bug) log.error(`LMS ${e.bug} on row ${row.id} (${d.tenant.slug}): a new key is used`);
  if (e.notify) {
    const ref = refOf(row);
    if (e.notify.kind === 'no_account') d.batch.noAccount.push(ref);
    else if (e.notify.kind === 'sync_failed') d.batch.failed.push({ ...ref, code: e.notify.code });
    else d.batch.revoked.push({ ...ref, action: e.notify.action, billable: e.notify.billable, opKey: row.opKey ?? null });
  }
}

/** A failed lookup / account step without an LMS write: backoff (or pause). */
async function lookupFailed(d: Drain, row: SubscriptionRowDb, a: OpAnswer): Promise<void> {
  if (a.kind === 'outcome' && (a.outcome.kind === 'auth' || a.outcome.kind === 'forbidden')) {
    await applyResult(d, row, { patch: { inDoubt: row.inDoubt, nextSec: 0, lastCode: String(a.outcome.code), lastError: a.outcome.message }, effects: { pause: a.outcome.kind === 'auth' ? 'lms_auth_failed' : 'lms_forbidden' } });
    return;
  }
  const attempts = row.attempts + 1;
  const delay = backoffSec(attempts);
  const code = a.kind === 'transport' ? a.detail : String(a.outcome.code);
  if (delay === null) {
    await write(d, row, sql`status = 'failed', attempts = ${attempts}, next_attempt_at = null, last_code = ${code}`);
    d.batch.failed.push({ ...refOf(row), code: a.kind === 'outcome' ? lmsErrorCodeOf(a.outcome) : 'lms_unreachable' });
    return;
  }
  await write(d, row, sql`attempts = ${attempts}, next_attempt_at = now() + make_interval(secs => ${delay}), last_attempt_at = now(), last_code = ${code}`);
}

/** The row's next key: a new operation takes op_seq + 1 once the row has used a key. */
const nextSeq = (row: SubscriptionRowDb): number => (row.opKey ? row.opSeq + 1 : row.opSeq);

async function createFlow(d: Drain, row: SubscriptionRowDb, target: SlotTarget & { courseId: number }): Promise<void> {
  const student = await studentFacts(d.db, row.studentId);
  if (!student) {
    await write(d, row, sql`next_attempt_at = null`);
    return;
  }
  const acct = await resolveAccount(d.db, d.client, d.scope, student);
  if (acct.kind === 'error') {
    await lookupFailed(d, row, acct.transport ? { kind: 'transport', inDoubt: false, detail: acct.transport.kind } : { kind: 'outcome', outcome: acct.outcome!, data: null, raw: null, replayed: false });
    return;
  }
  if (acct.kind === 'none' || acct.kind === 'ambiguous') {
    const status = acct.kind === 'none' ? 'no_account' : 'ambiguous';
    const times = row.status === status ? row.attempts + 1 : 1;
    const delay = waitingRecheckSec(times, row.periodMonth, Date.now());
    await write(d, row, sql`status = ${status}, status_reason = null, attempts = ${times}, last_attempt_at = now(), last_code = null,
      last_error = null, account_number = null, account_source = null,
      next_attempt_at = ${delay === null ? sql`null` : sql`now() + make_interval(secs => ${delay})`}`);
    if (acct.kind === 'none') d.batch.noAccount.push(refOf(row, target.courseName));
    return;
  }
  const wait = await createWait(d, row, target.courseId, target.groupId, acct.accountNumber);
  if (wait > 0) {
    await write(d, row, sql`next_attempt_at = now() + make_interval(secs => ${wait})`);
    return;
  }
  const opSeq = nextSeq(row);
  const key = lmsOpKey(d.tenant.id, row.id, opSeq);
  const params = { instanceId: d.scope.instanceId, accountNumber: acct.accountNumber, courseId: target.courseId, groupId: target.groupId };
  const held = await persistIntent(d, row, {
    op: 'create', opSeq, key, params, resend: false, desired: true,
    extra: sql`status = 'pending', mapping_id = ${target.mappingId}, lms_course_id = ${target.courseId}, lms_group_id = ${target.groupId}::int,
      course_name = ${target.courseName}, lms_group_name = ${target.groupName}, account_number = ${acct.accountNumber},
      account_source = ${acct.source}`,
  });
  if (!held) return;
  await sendCreate(d, held, key, params);
}

async function sendCreate(d: Drain, row: SubscriptionRowDb, key: string, params: { instanceId: number; accountNumber: string; courseId: number; groupId: number | null }): Promise<void> {
  const a = await answerOf(() => d.client.createSubscription({ ...params, idempotencyKey: key }));
  let heldByOther = false;
  if (a.kind === 'outcome' && a.outcome.kind === 'ok' && a.replayed) {
    const sub = (a.data ?? {})['subscription_id'];
    // a collapse only joins writes of the same LMS account (its natural key): rows of this student / account
    const r = await rows<{ id: number }>(d.db, sql`select id from lms_subscriptions where id <> ${row.id} and subscription_id = ${sub as number}
      and (student_id = ${row.studentId} or account_number = ${params.accountNumber})
      and environment = ${d.scope.environment} and instance_id = ${d.scope.instanceId} and op_key is distinct from ${key} limit 1`);
    heldByOther = r.length > 0;
  }
  await applyResult(d, row, createResult(rowState(row), a, heldByOther));
}

async function lifecycleFlow(d: Drain, row: SubscriptionRowDb, op: 'remove' | 'suspend' | 'unsuspend', followUp = false): Promise<void> {
  const opSeq = nextSeq(row);
  const key = lmsOpKey(d.tenant.id, row.id, opSeq);
  const params = { subscriptionId: row.subscriptionId! };
  const held = await persistIntent(d, row, { op, opSeq, key, params, resend: false, desired: op === 'unsuspend' });
  if (!held) return;
  await sendLifecycle(d, held, op, key, params.subscriptionId, followUp);
}

async function sendLifecycle(d: Drain, row: SubscriptionRowDb, op: 'remove' | 'suspend' | 'unsuspend', key: string, subscriptionId: number, followUp: boolean): Promise<void> {
  const input = { subscriptionId, idempotencyKey: key };
  const a = await answerOf(() => (op === 'remove' ? d.client.remove(input) : op === 'suspend' ? d.client.suspend(input) : d.client.unsuspend(input)));
  const res = op === 'remove' ? removeResult(rowState(row), a) : op === 'suspend' ? suspendResult(rowState(row), a) : unsuspendResult(rowState(row), a);
  await applyResult(d, row, res);
  if (res.effects.followUp === 'suspend' && !followUp && !d.paused) {
    // remove refused (billed / window passed): suspend now, on the row we still hold
    const [again] = await d.db.update(lmsSubscriptions).set({ lockedUntil: LEASE as unknown as Date, lockToken: d.token })
      .where(sql`${lmsSubscriptions.id} = ${row.id} and (${lmsSubscriptions.lockToken} is null or ${lmsSubscriptions.lockToken} = ${d.token})`).returning();
    if (again && !again.desired) await lifecycleFlow(d, again, 'suspend', true);
    else if (again) await write(d, again, sql`next_attempt_at = now()`);
  }
}

/** The last write is in doubt: the same op, key and params again. */
async function resendFlow(d: Drain, row: SubscriptionRowDb): Promise<void> {
  const op = row.op!;
  const key = row.opKey!;
  const params = (row.opParams ?? {}) as Record<string, unknown>;
  const held = await persistIntent(d, row, { op, opSeq: row.opSeq, key, params, resend: true });
  if (!held) return;
  if (op === 'create') {
    await sendCreate(d, held, key, params as { instanceId: number; accountNumber: string; courseId: number; groupId: number | null });
  } else {
    await sendLifecycle(d, held, op, key, Number(params['subscriptionId']), false);
  }
}

/** Tests: forget the per-process probe / warning state. */
export function resetWorkerStateForTests(): void {
  keyMissingWarned.clear();
  lastProbe.clear();
}
