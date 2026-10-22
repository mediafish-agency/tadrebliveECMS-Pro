/**
 * One pass of a center's push worker — drainPushCenter(db, tenant), registered with push-wake.ts (P8-A3;
 * docs/PHASE8-APPS-PLAN.md §2.9 «The outbox and worker»):
 *   1. housekeeping: a `sending` row whose lease ran out (a crash mid-send) goes back to `queued` (at least once: a
 *      repeat replaces the shown one — Android tag / APNs collapse id where the kind has a collapse key); a queued row
 *      past its expiry (due_at + ttl_sec) becomes `expired`;
 *   2. the switch: `apps.push` off or the center no longer listed → every due row is `dropped` (push_off): nothing is sent;
 *   3. the sender: no usable service account (fcm-credentials.ts) → nothing is sent, the rows wait until their TTL;
 *   4. the due rows, claimed SKIP LOCKED in batches with a lease and a token, RE-CHECKED right before the send — a failed
 *      check drops the row (`last_error` says why):
 *        every row  the device live (not revoked, before its absolute cap), its token set, its switch on;
 *        staff      the user active; the category not muted now (user_settings.notification_prefs.muted); a staff
 *                   device (never a kiosk);
 *        portal     the identity active, a phone, the CURRENT privacy notice accepted, the kind's PortalPushPrefs switch
 *                   on; the portal OPEN for the center; the student still among the identity's followed students
 *                   (PORTAL_ACCESS_RESOLVER.studentIdsFor, live); the event still true (absent / late / arrived: the
 *                   attendance unchanged; the results: still published; a cancelled session: still cancelled; a moved
 *                   one: not cancelled since; a payment: not voided); a portal row due inside the quiet hours (22:00–
 *                   07:00 Cairo) waits until 07:00 instead (`queued` again);
 *   5. the send (fcm-client.ts; the process's 4 in flight): `sent`; UNREGISTERED / SENDER_ID_MISMATCH / INVALID_ARGUMENT
 *      on the token → the device's token is cleared (only while it is still that token) and the row `dropped`; a
 *      retryable answer → `queued` again after Retry-After or an exponential backoff (5 s × 2^attempt, ≤ 10 min), at
 *      most MOBILE_LIMITS.push.maxAttempts (5) attempts, never past its expiry; anything else `failed`.
 * Budget: PUSH_DRAIN_MAX_SENDS per pass; the result says when the next row falls due (the idle center's timer).
 * Logs: counts and FCM codes only — never a token, a device id or a message.
 */
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { MOBILE_LIMITS, NOTIF_KINDS, PORTAL_PRIVACY_NOTICE, isMutableCategory, isNotifKind, portalPushKindShown, portalPushPrefs, PORTAL_PUSH_KINDS, type PortalPushKind } from '@ecms/shared';
import { appsPushOn } from '../../auth/apps-state.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import type { PortalAccessResolver, PortalSettingsRow } from '../../portal/contracts.js';
import { PortalAccessService } from '../../portal/data/access.service.js';
import { portalState } from '../../portal/portal-state.js';
import { one, pgArray, rows } from '../billing/sql.js';
import type { FcmClient, FcmOutcome } from './fcm-client.js';
import { fcmClient } from './fcm-credentials.js';
import { buildFcmMessage, pushKindDef, pushRowPayloadOk, type PushTarget } from './push-message.js';
import { PORTAL_FAMILY_LIVE } from './portal-events.js';
import { STAFF_FAMILY_LIVE, quietSql } from './push-outbox.js';
import { registerPushDrainer } from './push-wake.js';

const log = new Logger('PushDrain');

export const PUSH_DRAIN_MAX_SENDS = 400;
export const PUSH_LEASE_SEC = 60;
const CLAIM_BATCH = 20;
/** a retry waits 5 s × 2^attempt (attempt 1 → 10 s), at most 10 minutes; Retry-After wins when given */
const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 10 * 60_000;
/** a pass that left rows due later wakes the center then (bounded by push-wake.ts) */

let resolver: PortalAccessResolver = new PortalAccessService();
/** PushModule hands the portal's resolver in (PORTAL_ACCESS_RESOLVER); default: A7's own service. */
export function setPushAccessResolver(r: PortalAccessResolver | null): void {
  resolver = r ?? new PortalAccessService();
}

let quietOverride: Date | null | undefined;
/** Tests: the quiet hours (undefined = the clock's; null = never quiet; a date = quiet until then). */
export function setPushQuietForTests(v: Date | null | undefined): void {
  quietOverride = v;
}

let clientOverride: (() => Promise<FcmClient | null>) | null = null;
/** Tests: the sender (null = the stored credentials). */
export function setPushSenderForTests(fn: (() => Promise<FcmClient | null>) | null): void {
  clientOverride = fn;
}

export interface PushDrainResult {
  sent: number;
  dropped: number;
  failed: number;
  retried: number;
  expired: number;
  /** portal rows moved to the end of the quiet hours */
  quiet: number;
  /** why nothing was sent (null: the sends ran) */
  skipped: null | 'push_off' | 'no_credentials';
  nextDueInMs: number | null;
}

interface ClaimedRow {
  id: number;
  target: PushTarget;
  deviceId: number;
  kind: string;
  data: Record<string, string>;
  collapseKey: string | null;
  attempts: number;
  expiresAt: Date;
}

/** Why a row is not sent (its last_error), the end of the quiet hours it waits for, or the device to send to. */
type Check = { drop: string } | { quiet: Date } | { device: { publicId: string; token: string; id: number } };

/* ------------------------------------------------------------------ steps 1–2 */

async function housekeeping(db: TenantConn): Promise<number> {
  await db.execute(sql`update push_outbox set status = 'queued', lease_until = null, lock_token = null, updated_at = now()
    where status = 'sending' and lease_until < now()`);
  const r = await db.execute(sql`update push_outbox set status = 'expired', lease_until = null, lock_token = null, updated_at = now(), last_error = 'ttl'
    where status = 'queued' and due_at + make_interval(secs => ttl_sec) < now()`);
  return r.rowCount ?? 0;
}

async function dropAllDue(db: TenantConn, why: string): Promise<number> {
  const r = await db.execute(sql`update push_outbox set status = 'dropped', lease_until = null, lock_token = null, updated_at = now(), last_error = ${why}
    where status = 'queued' and due_at <= now()`);
  return r.rowCount ?? 0;
}

async function nextDue(db: TenantConn): Promise<number | null> {
  const r = await one<{ ms: number | null }>(db, sql`select (extract(epoch from (min(due_at) - now())) * 1000)::float8 as ms from push_outbox where status = 'queued'`);
  return r?.ms == null ? null : Math.max(0, r.ms);
}

/* ------------------------------------------------------------------ step 4: claim and re-check */

async function claim(db: TenantConn, token: string): Promise<ClaimedRow[]> {
  return (await rows<ClaimedRow & { expiresAt: Date | string }>(db, sql`
    update push_outbox set status = 'sending', lease_until = now() + make_interval(secs => ${PUSH_LEASE_SEC}), lock_token = ${token}, updated_at = now()
    where id in (select id from push_outbox where status = 'queued' and due_at <= now() order by due_at, id limit ${CLAIM_BATCH} for update skip locked)
    returning id, target, device_id as "deviceId", kind, data, collapse_key as "collapseKey", attempts,
      due_at + make_interval(secs => ttl_sec) as "expiresAt"`)).map((r) => ({ ...r, id: Number(r.id), expiresAt: new Date(r.expiresAt) }))
    .sort((a, b) => a.id - b.id);
}

/** The staff rows' checks (one query for the batch). */
async function checkStaff(db: TenantConn, list: ClaimedRow[]): Promise<Map<number, Check>> {
  const out = new Map<number, Check>();
  if (!list.length) return out;
  const found = await rows<{ id: number; publicId: string | null; token: string | null; deviceOk: boolean; userOk: boolean; muted: string[] | null }>(db, sql`
    select o.id, d.public_id::text as "publicId", d.push_token as token,
      coalesce(d.revoked_at is null and d.hard_expires_at > now() and d.push_token is not null and d.push_enabled and d.mode = 'staff' and ${STAFF_FAMILY_LIVE}, false) as "deviceOk",
      coalesce(u.active, false) as "userOk",
      (select array(select jsonb_array_elements_text(coalesce(us.notification_prefs -> 'muted', '[]'::jsonb)))
        from user_settings us where us.user_id = d.user_id) as muted
    from push_outbox o left join staff_devices d on d.id = o.device_id left join users u on u.id = d.user_id
    where o.id = any(${pgArray(list.map((r) => r.id))}::bigint[])`);
  const by = new Map(found.map((f) => [Number(f.id), f]));
  for (const row of list) {
    const f = by.get(row.id);
    if (!f || !f.deviceOk || !f.token || !f.publicId) out.set(row.id, { drop: 'device' });
    else if (!f.userOk) out.set(row.id, { drop: 'user' });
    else {
      const cat = isNotifKind(row.kind) ? NOTIF_KINDS[row.kind].category : null;
      if (cat && isMutableCategory(cat) && (f.muted ?? []).includes(cat)) out.set(row.id, { drop: 'muted' });
      else out.set(row.id, { device: { publicId: f.publicId, token: f.token, id: row.deviceId } });
    }
  }
  return out;
}

/** Is the portal event still true? (step 4's last portal check) */
async function eventStillTrue(db: TenantConn, kind: PortalPushKind, params: Record<string, unknown>, studentId: number): Promise<boolean> {
  const n = (k: string): number | null => (typeof params[k] === 'number' ? (params[k] as number) : null);
  const q = async (s: ReturnType<typeof sql>): Promise<boolean> => !!(await one<{ ok: number }>(db, s));
  switch (kind) {
    case 'attendance.absent':
    case 'attendance.late':
    case 'attendance.arrived': {
      const st = kind === 'attendance.absent' ? ['absent'] : kind === 'attendance.late' ? ['late'] : ['present', 'late'];
      return q(sql`select 1 as ok from attendance where session_id = ${n('sessionId')}::int and student_id = ${studentId}::int and status = any(${pgArray(st)}::text[])`);
    }
    case 'exam.results_published':
      return q(sql`select 1 as ok from exams where id = ${n('examId')}::int and published_at is not null`);
    case 'session.cancelled':
      return q(sql`select 1 as ok from class_sessions where id = ${n('sessionId')}::int and state = 'cancelled'`);
    case 'session.moved':
      return q(sql`select 1 as ok from class_sessions where id = ${n('sessionId')}::int and state <> 'cancelled'`);
    case 'payment.recorded':
      return q(sql`select 1 as ok from payments where id = ${n('paymentId')}::int and state = 'posted'`);
    default:
      return false;
  }
}

/** The portal rows' checks (see the module comment). */
async function checkPortal(db: TenantConn, list: ClaimedRow[], settings: PortalSettingsRow, quietUntil: Date | null): Promise<Map<number, Check>> {
  const out = new Map<number, Check>();
  if (!list.length) return out;
  const found = await rows<{
    id: number; publicId: string | null; token: string | null; deviceOk: boolean; identityId: number | null; phone: string | null; identityOk: boolean;
    prefs: unknown; notifId: number | null; studentId: number | null; notifKind: string | null; params: Record<string, unknown> | null;
  }>(db, sql`
    select o.id, d.public_id::text as "publicId", d.push_token as token,
      coalesce(d.revoked_at is null and d.hard_expires_at > now() and d.push_token is not null and d.push_enabled and ${PORTAL_FAMILY_LIVE}, false) as "deviceOk",
      i.id as "identityId", i.phone_e164 as phone,
      coalesce(i.status = 'active' and i.kind = 'phone' and i.accepted_notice_version = ${PORTAL_PRIVACY_NOTICE.version}::int, false) as "identityOk",
      i.push_prefs as prefs, pn.id as "notifId", pn.student_id as "studentId", pn.kind as "notifKind", pn.params
    from push_outbox o left join portal_devices d on d.id = o.device_id left join portal_identities i on i.id = d.identity_id
    left join portal_notifications pn on pn.id = (o.data ->> 'id')::bigint and pn.identity_id = i.id
    where o.id = any(${pgArray(list.map((r) => r.id))}::bigint[])`);
  const by = new Map(found.map((f) => [Number(f.id), f]));
  const follows = new Map<number, Set<number>>();
  for (const row of list) {
    const f = by.get(row.id);
    if (!f || !f.deviceOk || !f.token || !f.publicId) {
      out.set(row.id, { drop: 'device' });
      continue;
    }
    if (!f.identityOk || !f.phone || f.identityId == null) {
      out.set(row.id, { drop: 'identity' });
      continue;
    }
    const kind = row.kind as PortalPushKind;
    const def = PORTAL_PUSH_KINDS[kind];
    if (!def || f.notifId == null || f.studentId == null || f.notifKind !== row.kind) {
      out.set(row.id, { drop: 'notification' });
      continue;
    }
    if (!portalPushKindShown(kind, settings)) {
      // the center hid the kind's section (or money) since it was queued (P8-Q)
      out.set(row.id, { drop: 'section_off' });
      continue;
    }
    if (!portalPushPrefs(f.prefs)[def.pref]) {
      out.set(row.id, { drop: 'prefs' });
      continue;
    }
    let set = follows.get(f.identityId);
    if (!set) {
      set = new Set(await resolver.studentIdsFor(db, f.phone, settings));
      follows.set(f.identityId, set);
    }
    if (!set.has(f.studentId)) {
      out.set(row.id, { drop: 'follow' });
      continue;
    }
    if (!(await eventStillTrue(db, kind, f.params ?? {}, f.studentId))) {
      out.set(row.id, { drop: 'stale' });
      continue;
    }
    out.set(row.id, quietUntil ? { quiet: quietUntil } : { device: { publicId: f.publicId, token: f.token, id: row.deviceId } });
  }
  return out;
}

/* ------------------------------------------------------------------ step 5: the outcome */

const backoffMs = (attempt: number): number => Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(1, attempt));

async function settle(db: TenantConn, token: string, row: ClaimedRow, check: Check, outcome: FcmOutcome | null, res: PushDrainResult): Promise<void> {
  const mine = sql`id = ${row.id} and lock_token = ${token}`;
  const done = sql`lease_until = null, lock_token = null, updated_at = now()`;
  if ('drop' in check) {
    await db.execute(sql`update push_outbox set status = 'dropped', last_error = ${check.drop}, ${done} where ${mine}`);
    res.dropped++;
    return;
  }
  if ('quiet' in check) {
    await db.execute(sql`update push_outbox set status = 'queued', due_at = ${check.quiet.toISOString()}::timestamptz, ${done} where ${mine}`);
    res.quiet++;
    return;
  }
  const attempts = row.attempts + 1;
  if (!outcome) return;
  switch (outcome.kind) {
    case 'sent':
      await db.execute(sql`update push_outbox set status = 'sent', attempts = ${attempts}, sent_at = now(), last_error = null, ${done} where ${mine}`);
      res.sent++;
      return;
    case 'unregistered': {
      const table = row.target === 'staff' ? sql`staff_devices` : sql`portal_devices`;
      // only while it is still that token (the app may have registered a new one meanwhile)
      await db.execute(sql`update ${table} set push_token = null, push_token_at = null where id = ${check.device.id} and push_token = ${check.device.token}`);
      await db.execute(sql`update push_outbox set status = 'dropped', attempts = ${attempts}, last_error = ${outcome.code}, ${done} where ${mine}`);
      res.dropped++;
      return;
    }
    case 'retry': {
      const wait = outcome.retryAfterMs ?? backoffMs(attempts);
      const tooLate = Date.now() + wait > row.expiresAt.getTime();
      if (attempts >= MOBILE_LIMITS.push.maxAttempts || tooLate) {
        await db.execute(sql`update push_outbox set status = ${tooLate && attempts < MOBILE_LIMITS.push.maxAttempts ? 'expired' : 'failed'},
          attempts = ${attempts}, last_error = ${outcome.code}, ${done} where ${mine}`);
        if (tooLate && attempts < MOBILE_LIMITS.push.maxAttempts) res.expired++;
        else res.failed++;
        return;
      }
      await db.execute(sql`update push_outbox set status = 'queued', attempts = ${attempts}, last_error = ${outcome.code},
        due_at = now() + make_interval(secs => ${Math.ceil(wait / 1000)}), ${done} where ${mine}`);
      res.retried++;
      return;
    }
    case 'failed':
      await db.execute(sql`update push_outbox set status = 'failed', attempts = ${attempts}, last_error = ${outcome.code}, ${done} where ${mine}`);
      res.failed++;
  }
}

/* ------------------------------------------------------------------ the pass */

export interface PushDrainOptions {
  maxSends?: number;
}

/** One pass for a center (see the module comment). */
export async function drainPushCenter(db: TenantConn, tenant: TenantRecord, o: PushDrainOptions = {}): Promise<PushDrainResult> {
  const res: PushDrainResult = { sent: 0, dropped: 0, failed: 0, retried: 0, expired: 0, quiet: 0, skipped: null, nextDueInMs: null };
  res.expired += await housekeeping(db);
  if (!(await appsPushOn(tenant.id))) {
    res.dropped += await dropAllDue(db, 'push_off');
    res.skipped = 'push_off';
    res.nextDueInMs = await nextDue(db);
    return res;
  }
  const client = await (clientOverride ?? fcmClient)();
  if (!client) {
    res.skipped = 'no_credentials';
    const next = await nextDue(db);
    // the credentials are re-read every 5 minutes: look again then (not sooner)
    res.nextDueInMs = next === null ? null : Math.max(next, 5 * 60_000);
    return res;
  }
  const portal = await portalState(db, tenant);
  // the portal's quiet hours: their end when now is inside them — read per batch, so a long pass that crosses 22:00
  // holds its later portal rows (P8-Q)
  const quietNow = async (): Promise<Date | null> => {
    if (quietOverride !== undefined) return quietOverride;
    const q = await one<{ until: Date | string; now: Date | string }>(db, sql`select ${quietSql(sql`now()`)} as until, now() as now`);
    return q && new Date(q.until) > new Date(q.now) ? new Date(q.until) : null;
  };
  const max = o.maxSends ?? PUSH_DRAIN_MAX_SENDS;
  const token = randomUUID();
  let handled = 0;
  while (handled < max) {
    const batch = await claim(db, token);
    if (!batch.length) break;
    handled += batch.length;
    const staff = await checkStaff(db, batch.filter((r) => r.target === 'staff'));
    const portalRows = batch.filter((r) => r.target === 'portal');
    const checks = portal.open && portal.settings
      ? await checkPortal(db, portalRows, portal.settings, portalRows.length ? await quietNow() : null)
      : new Map(portalRows.map((r) => [r.id, { drop: 'portal_closed' } as Check]));
    for (const [k, v] of staff) checks.set(k, v);
    const sends = batch.map(async (row) => {
      const check = checks.get(row.id) ?? { drop: 'unknown' };
      let outcome: FcmOutcome | null = null;
      if ('device' in check) {
        if (!pushKindDef(row.target, row.kind)) {
          await settle(db, token, row, { drop: 'kind' }, null, res);
          return;
        }
        if (!pushRowPayloadOk(row)) {
          await settle(db, token, row, { drop: 'payload' }, null, res);
          return;
        }
        outcome = await client.send(buildFcmMessage({ target: row.target, kind: row.kind, data: row.data, collapseKey: row.collapseKey, expiresAt: row.expiresAt }, check.device));
      }
      await settle(db, token, row, check, outcome, res);
    });
    await Promise.all(sends);
  }
  if (res.failed) log.warn(`push ${tenant.slug}: sent ${res.sent}, dropped ${res.dropped}, failed ${res.failed}, retried ${res.retried}`);
  res.nextDueInMs = await nextDue(db);
  return res;
}

/** The sweep's precheck: is any row due now (or a lease to recover)? */
export async function hasPushWork(db: TenantConn): Promise<boolean> {
  return !!(await one<{ ok: number }>(db, sql`select 1 as ok from push_outbox where status in ('queued', 'sending') and (due_at <= now() or lease_until < now()) limit 1`));
}

registerPushDrainer(drainPushCenter);
