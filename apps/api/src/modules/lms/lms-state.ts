/**
 * The subscription state machine (docs/LMS.md «State machine»), as pure functions the worker runs and the unit spec
 * tables: decide(row, ctx) → what to do with a claimed row; createResult / removeResult / suspendResult /
 * unsuspendResult → how the row changes after an LMS answer. No I/O here; times are passed in (database clock).
 *
 * Write protocol (money safety):
 * - a new operation takes a new key (op_seq + 1 once the row has used a key); a row IN DOUBT is resent with exactly the
 *   same op, key and params, and op_seq never moves while the row is in doubt;
 * - only an answer the LMS evaluated AFTER its idempotency ledger settles the doubt: ok / replay, conflict, account
 *   errors, course / group errors, not found, billed, window, (not) suspended. Answers given BEFORE the ledger — 401 /
 *   403 (credentials, production, subscriptions disabled), 400 (call, environment, data), a JSON-RPC error, a
 *   transport failure — prove nothing about an earlier attempt: an in-doubt row stays in doubt
 *   (`AnswerContext.prior`);
 * - an in-doubt create is not resent once the LMS may have forgotten its key (LMS_TIMING.inDoubtConfirmHours): it
 *   fails with reason in_doubt_expired and needs a staff confirmation;
 * - remove / suspend / unsuspend never stop on retryable failures (backoff, then every 6 h, then daily, same key);
 *   a 400 stops after the backoff schedule (failed, lms_rejected); a 404 never counts as removed (failed,
 *   not_found_on_lms); they never run with another developer account's keys (failed, key_changed).
 */
import { LMS_TIMING, parseLmsSlotKey, type LmsErrorCode, type LmsOp, type LmsSubscriptionType, type LmsSyncStatus } from '@ecms/shared';
import { conflictOf, lmsErrorCodeOf, type LmsOutcome } from './lms-errors.js';

/** The row fields decide() reads. */
export interface RowState {
  id: number;
  status: LmsSyncStatus;
  statusReason: string | null;
  desired: boolean;
  slotKey: string;
  periodMonth: string;
  inDoubt: boolean;
  op: LmsOp | null;
  opKey: string | null;
  opSeq: number;
  attempts: number;
  subscriptionId: number | null;
  subscribedAt: Date | string | null;
  doubtSince: Date | string | null;
  adopted?: boolean;
  /** key fingerprint the subscription was created / adopted with (null: unknown, older rows) */
  keyFp?: string | null;
  /** key fingerprint of the write in doubt (op_params.keyFp) */
  opKeyFp?: string | null;
  /**
   * «إيقاف مؤقت»: staff hold the row's course for this student (lms_holds). A paid month is kept suspended, never
   * created, unsuspended or re-created while held; an unpaid one is revoked as usual.
   */
  held?: boolean;
}

/** The slot's mapping at the time of the call. */
export interface SlotTarget {
  mappingId: number;
  courseId: number | null;
  groupId: number | null;
  courseName: string | null;
  groupName: string | null;
}

export interface DecideContext {
  /** database clock */
  nowMs: number;
  /** the mapping that resolves the row's slot now (null: none) */
  mapping: SlotTarget | null;
  /** production: another live, desired row of the student or account holds the same subscription_id */
  shared: boolean;
  /** seconds to wait before this lifecycle op (130 s spacing on one subscription); 0 = go */
  lifecycleWaitSec: number;
  /** fingerprint of the developer public key saved now */
  keyFp: string;
}

export type Decision =
  /** the last write is in doubt: resend it with the same op, key and params */
  | { kind: 'resend' }
  | { kind: 'create'; target: SlotTarget & { courseId: number } }
  | { kind: 'remove' }
  | { kind: 'suspend' }
  | { kind: 'unsuspend' }
  /** a removed row is wanted again: a new subscription (op_seq + 1), created in the same pass */
  | { kind: 'recreate' }
  /**
   * a status change without an LMS call; `requeue`: reconcile must look at the row too; `notify`: staff are told
   * (lms.sync_failed with the reason)
   */
  | { kind: 'local'; status: LmsSyncStatus; reason: string | null; requeue?: boolean; notify?: boolean }
  | { kind: 'defer'; seconds: number }
  /** nothing to do now (next_attempt_at cleared) */
  | { kind: 'idle' }
  /** a row reconcile must handle (undesired and untouched: it is deleted there) */
  | { kind: 'requeue' };

const UNTOUCHED: ReadonlySet<LmsSyncStatus> = new Set(['pending', 'no_mapping', 'no_account', 'ambiguous', 'failed', 'disabled']);
const HOUR = 3_600_000;
const DAY = 86_400_000;

const ms = (v: Date | string | null | undefined): number | null => (v == null ? null : new Date(v).getTime());
const LIFECYCLE: ReadonlySet<string> = new Set(['remove', 'suspend', 'unsuspend']);
export const isLifecycleOp = (op: string | null | undefined): op is 'remove' | 'suspend' | 'unsuspend' => !!op && LIFECYCLE.has(op);

const keyChanged = (): Decision => ({ kind: 'local', status: 'failed', reason: 'key_changed', notify: true });

export function decide(row: RowState, ctx: DecideContext): Decision {
  if (row.inDoubt && row.op) {
    // never resend under another developer account (it is another ledger: a create would be a second subscription)
    if (row.opKeyFp && row.opKeyFp !== ctx.keyFp) return keyChanged();
    if (row.op === 'create') {
      // the LMS forgets keys after 24 h: an unconfirmed resend stops at 20 h, a staff-confirmed one at 24 h
      const limitH = row.statusReason === 'in_doubt_confirmed' ? LMS_TIMING.inDoubtForgetHours : LMS_TIMING.inDoubtConfirmHours;
      const since = ms(row.doubtSince);
      if (since !== null && ctx.nowMs - since > limitH * HOUR) {
        return { kind: 'local', status: 'failed', reason: 'in_doubt_expired', notify: true };
      }
    }
    return { kind: 'resend' };
  }
  const slot = parseLmsSlotKey(row.slotKey);
  const lifecycle = (op: 'remove' | 'suspend' | 'unsuspend'): Decision => {
    if (row.keyFp && row.keyFp !== ctx.keyFp) return keyChanged();
    if (ctx.lifecycleWaitSec > 0) return { kind: 'defer', seconds: ctx.lifecycleWaitSec };
    return { kind: op };
  };
  if (row.desired && row.held) {
    switch (row.status) {
      // a live subscription: suspended (staff hold); paid again before a remove ran: suspended instead
      case 'active':
      case 'removing':
        return row.subscriptionId == null ? { kind: 'idle' } : lifecycle('suspend');
      // suspended, removed, not created yet (a create bills and re-enrols the course unsuspended): nothing while held
      default:
        return { kind: 'idle' };
    }
  }
  if (row.desired) {
    switch (row.status) {
      case 'pending':
      case 'no_account':
      case 'ambiguous': {
        if (!slot || slot.kind === 'nomap') return ctx.mapping ? { kind: 'requeue' } : { kind: 'local', status: 'no_mapping', reason: null };
        if (slot.kind === 'none') return ctx.mapping?.courseId == null ? { kind: 'local', status: 'disabled', reason: 'no_course' } : { kind: 'requeue' };
        if (!ctx.mapping) return { kind: 'local', status: 'no_mapping', reason: null, requeue: true };
        if (ctx.mapping.courseId == null) return { kind: 'local', status: 'disabled', reason: 'no_course', requeue: true };
        return { kind: 'create', target: { ...ctx.mapping, courseId: ctx.mapping.courseId } };
      }
      case 'no_mapping':
        return ctx.mapping ? { kind: 'requeue' } : { kind: 'idle' };
      case 'removing':
        // paid again before the remove ran
        return { kind: 'local', status: 'active', reason: row.adopted ? 'adopted' : null };
      case 'suspended':
        return lifecycle('unsuspend');
      case 'removed':
        return { kind: 'recreate' };
      default:
        return { kind: 'idle' };
    }
  }
  // not desired (the month is no longer settled)
  if (UNTOUCHED.has(row.status) && row.subscriptionId == null) return { kind: 'requeue' };
  switch (row.status) {
    case 'active':
    case 'removing': {
      if (ctx.shared) return { kind: 'local', status: 'removed', reason: 'shared' };
      if (row.subscriptionId == null) return { kind: 'local', status: 'removed', reason: null };
      // the LMS already refused the remove (billed / older than 7 days): suspend
      if (row.statusReason === 'billed' || row.statusReason === 'window_expired') return lifecycle('suspend');
      const since = ms(row.subscribedAt) ?? ms(row.doubtSince);
      const young = since !== null && ctx.nowMs - since < LMS_TIMING.removeTryDays * DAY;
      return lifecycle(young ? 'remove' : 'suspend');
    }
    case 'conflict':
      return { kind: 'local', status: 'removed', reason: 'not_ours' };
    default:
      return { kind: 'idle' };
  }
}

/* ------------------------------------------------------------------ results */

/** One LMS answer, normalized: a transport failure, or a business outcome with its data. */
export type OpAnswer =
  | { kind: 'transport'; inDoubt: boolean; detail: string }
  | { kind: 'outcome'; outcome: LmsOutcome; data: Record<string, unknown> | null; raw: unknown; replayed: boolean };

/** What the result functions need besides the row and the answer. */
export interface AnswerContext {
  /** the row was already in doubt BEFORE this attempt (a resend of the same key): an earlier attempt may have run */
  prior: boolean;
  /** database clock */
  nowMs: number;
}

/** Changes to a row after an answer (undefined = unchanged). `nextSec`: seconds from now, null = no next attempt. */
export interface RowPatch {
  status?: LmsSyncStatus;
  statusReason?: string | null;
  subscriptionId?: number | null;
  subscriptionType?: LmsSubscriptionType | null;
  startDate?: string | null;
  endDate?: string | null;
  /** 'now' = set to now */
  subscribedAt?: 'now' | null;
  adopted?: boolean;
  /** record the current key fingerprint as the subscription's (created / adopted) */
  stampKey?: boolean;
  inDoubt: boolean;
  /** a new key next time (op_seq + 1, op_key cleared); never while in doubt */
  bumpSeq?: boolean;
  attempts?: number;
  nextSec: number | null;
  lastCode: string | null;
  lastError: string | null;
}

export type NotifyEffect =
  | { kind: 'no_account' }
  /** the row needs staff: `code` an LMS error code, or `reason` a LMS_STATUS_REASONS key */
  | { kind: 'sync_failed'; code?: LmsErrorCode; reason?: string }
  /** a remove / suspend / unsuspend failing for a day (told once per key) */
  | { kind: 'stuck' }
  | { kind: 'access_revoked'; action: 'removed' | 'suspended'; billable: 0 | 1 };

/** Side effects the worker performs after writing the patch. */
export interface Effects {
  /** pause the center (401 / 403) and stop the drain */
  pause?: Extract<LmsErrorCode, 'lms_auth_failed' | 'lms_forbidden'>;
  /** the account found by phone is wrong: drop the cached auto match */
  clearAuto?: boolean;
  /** run this op on the row next, in the same pass (remove refused → suspend) */
  followUp?: 'suspend';
  notify?: NotifyEffect;
  /** a key conflict means a bug on our side: log it */
  bug?: string;
}

export interface ResultOf {
  patch: RowPatch;
  effects: Effects;
}

/** Delay before attempt n+1 (n = attempts made, 1-based); null after the last one. */
export function backoffSec(attempts: number): number | null {
  const list = LMS_TIMING.backoffSec;
  return attempts >= 1 && attempts <= list.length ? list[attempts - 1]! : attempts < 1 ? list[0]! : null;
}

/** Lifecycle ops never stop: the backoff schedule, then every 6 h (4 times), then daily. */
export function lifecycleRetrySec(attempts: number): number {
  const b = backoffSec(attempts);
  if (b !== null) return b;
  const slow = LMS_TIMING.lifecycleSlowRetrySec;
  const i = attempts - LMS_TIMING.backoffSec.length - 1;
  return i < slow.length ? slow[i]! : LMS_TIMING.lifecycleDailyRetrySec;
}

/** Recheck of no_account / ambiguous: 10 min, 1 h, 6 h, then daily until period_month + 2 months, then never. */
export function waitingRecheckSec(times: number, periodMonth: string, nowMs: number): number | null {
  const [y, m] = periodMonth.split('-').map(Number) as [number, number];
  const until = Date.UTC(y, m - 1 + 2, 1);
  if (nowMs >= until) return null;
  const list = LMS_TIMING.waitingRecheckSec;
  return times >= 1 && times <= list.length ? list[times - 1]! : 86_400;
}

type Op = 'create' | 'remove' | 'suspend' | 'unsuspend';

/**
 * A retryable failure: same key next time. A create stops after the backoff schedule (failed, still in doubt when it
 * was); a lifecycle op never stops, and staff are told once after LMS_TIMING.lifecycleStuckNotifyHours.
 */
function retryLater(op: Op, row: RowState, c: AnswerContext, inDoubt: boolean, code: string, error: string | null): ResultOf {
  if (isLifecycleOp(op)) {
    const since = ms(row.doubtSince);
    const stuck = since !== null && c.nowMs - since >= LMS_TIMING.lifecycleStuckNotifyHours * HOUR;
    return { patch: { inDoubt, nextSec: lifecycleRetrySec(row.attempts), lastCode: code, lastError: error }, effects: stuck ? { notify: { kind: 'stuck' } } : {} };
  }
  const delay = backoffSec(row.attempts);
  if (delay === null) {
    return { patch: { status: 'failed', inDoubt, nextSec: null, lastCode: code, lastError: error }, effects: { notify: { kind: 'sync_failed', code: 'lms_unreachable' } } };
  }
  return { patch: { inDoubt, nextSec: delay, lastCode: code, lastError: error }, effects: {} };
}

/** A permanent failure the LMS evaluated after its ledger (nothing ran under this key): failed, not in doubt. */
const failedOf = (o: LmsOutcome, reason: string | null = null): ResultOf => ({
  patch: { status: 'failed', statusReason: reason, inDoubt: false, nextSec: null, lastCode: String(o.code), lastError: o.message },
  effects: { notify: reason ? { kind: 'sync_failed', reason } : { kind: 'sync_failed', code: lmsErrorCodeOf(o) } },
});

/** Answers every op handles the same way; null = op-specific. */
function common(op: Op, row: RowState, a: OpAnswer, c: AnswerContext): ResultOf | null {
  // answers given before the LMS ledger (or lost) prove nothing about an earlier attempt of this key
  if (a.kind === 'transport') return retryLater(op, row, c, c.prior || a.inDoubt, a.detail, null);
  const o = a.outcome;
  const code = String(o.code);
  switch (o.kind) {
    case 'auth':
    case 'forbidden':
      // the row runs again (same key when in doubt) once the center is un-paused
      return { patch: { inDoubt: c.prior, nextSec: 0, lastCode: code, lastError: o.message }, effects: { pause: o.kind === 'auth' ? 'lms_auth_failed' : 'lms_forbidden' } };
    case 'retry':
    case 'unknown':
      return retryLater(op, row, c, true, code, o.message);
    case 'in_progress':
      return { patch: { inDoubt: true, nextSec: 15, lastCode: code, lastError: o.message }, effects: {} };
    case 'key_conflict':
      if (c.prior) {
        // the key holds other parameters on the LMS and an earlier attempt may have run: staff must look
        return { patch: { status: 'failed', inDoubt: true, nextSec: null, lastCode: code, lastError: o.message }, effects: { bug: 'idempotency_key_conflict', notify: { kind: 'sync_failed', code: 'lms_unreachable' } } };
      }
      return { patch: { inDoubt: false, bumpSeq: true, nextSec: 0, lastCode: code, lastError: o.message }, effects: { bug: 'idempotency_key_conflict' } };
    case 'bad_request': {
      // a 400 is answered before the ledger: keep the doubt; a lifecycle op is retried through the backoff schedule
      if (isLifecycleOp(op) || c.prior) {
        const delay = backoffSec(row.attempts);
        if (delay !== null) return { patch: { inDoubt: c.prior, nextSec: delay, lastCode: code, lastError: o.message }, effects: {} };
        return {
          patch: { status: 'failed', statusReason: isLifecycleOp(op) ? 'lms_rejected' : null, inDoubt: c.prior, nextSec: null, lastCode: code, lastError: o.message },
          effects: { notify: isLifecycleOp(op) ? { kind: 'sync_failed', reason: 'lms_rejected' } : { kind: 'sync_failed', code: lmsErrorCodeOf(o) } },
        };
      }
      return failedOf(o);
    }
    default:
      return null;
  }
}

/**
 * create_subscription answered. `heldByOther`: the returned subscription_id belongs to another row of the same LMS
 * account with another key (the LMS collapsed our create into that one within its 120 s window).
 */
export function createResult(row: RowState, a: OpAnswer, heldByOther: boolean, c: AnswerContext): ResultOf {
  const done = common('create', row, a, c);
  if (done) return done;
  if (a.kind !== 'outcome') throw new Error('unreachable');
  const o = a.outcome;
  const code = String(o.code);
  switch (o.kind) {
    case 'ok': {
      const d = a.data ?? {};
      if (a.replayed && heldByOther) {
        return { patch: { status: 'pending', inDoubt: false, bumpSeq: true, nextSec: LMS_TIMING.spacingSec, lastCode: code, lastError: null }, effects: {} };
      }
      return {
        patch: {
          status: 'active', statusReason: null, subscriptionId: d['subscription_id'] as number, subscriptionType: (d['type_of_subscription'] as LmsSubscriptionType | null) ?? null,
          startDate: (d['start_date'] as string | null) ?? null, endDate: (d['end_date'] as string | null) ?? null, subscribedAt: 'now', adopted: false,
          stampKey: true, inDoubt: false, attempts: 0, nextSec: null, lastCode: code, lastError: null,
        },
        effects: {},
      };
    }
    case 'conflict': {
      const cf = conflictOf(a.raw);
      if (cf?.subscriptionId != null) {
        // our own subscription already covers the period: adopt it (unsuspend it when suspended)
        return {
          patch: {
            status: cf.suspended ? 'suspended' : 'active', statusReason: 'adopted', subscriptionId: cf.subscriptionId, startDate: cf.startDate,
            endDate: cf.endDate, subscribedAt: 'now', adopted: true, stampKey: true, inDoubt: false, attempts: 0, nextSec: cf.suspended ? 0 : null,
            lastCode: code, lastError: null,
          },
          effects: {},
        };
      }
      return { patch: { status: 'conflict', statusReason: 'not_ours', inDoubt: false, attempts: 0, nextSec: null, lastCode: code, lastError: o.message }, effects: {} };
    }
    case 'no_account':
      return { patch: { status: 'no_account', statusReason: null, inDoubt: false, nextSec: null, lastCode: code, lastError: o.message }, effects: { clearAuto: true, notify: { kind: 'no_account' } } };
    case 'ambiguous':
      return { patch: { status: 'ambiguous', statusReason: null, inDoubt: false, nextSec: null, lastCode: code, lastError: o.message }, effects: { clearAuto: true } };
    default:
      // invalid_target, not_found, billed, … : evaluated after the ledger, nothing was created: needs staff
      return failedOf(o);
  }
}

/** A lifecycle 404: never taken for a removal (removed elsewhere, instance unlinked, another developer account). */
const notFoundOf = (o: LmsOutcome): ResultOf => failedOf(o, 'not_found_on_lms');

/** remove_subscription answered. */
export function removeResult(row: RowState, a: OpAnswer, c: AnswerContext): ResultOf {
  const done = common('remove', row, a, c);
  if (done) return done;
  if (a.kind !== 'outcome') throw new Error('unreachable');
  const o = a.outcome;
  const code = String(o.code);
  switch (o.kind) {
    case 'ok':
      return {
        patch: { status: 'removed', statusReason: null, inDoubt: false, attempts: 0, nextSec: null, lastCode: code, lastError: null },
        effects: { notify: { kind: 'access_revoked', action: 'removed', billable: 0 } },
      };
    case 'not_found':
      // our own remove in doubt for longer than the LMS keeps keys: the lost answer was most likely the removal itself
      if (c.prior && row.op === 'remove' && (ms(row.doubtSince) ?? c.nowMs) < c.nowMs - LMS_TIMING.inDoubtForgetHours * HOUR) {
        return {
          patch: { status: 'removed', statusReason: null, inDoubt: false, attempts: 0, nextSec: null, lastCode: code, lastError: o.message },
          effects: { notify: { kind: 'access_revoked', action: 'removed', billable: 0 } },
        };
      }
      return notFoundOf(o);
    case 'billed':
    case 'window_expired':
      // the LMS keeps it (billed / older than 7 days): suspend it instead, right away
      return {
        patch: { statusReason: o.kind === 'billed' ? 'billed' : 'window_expired', inDoubt: false, attempts: 0, nextSec: 0, lastCode: code, lastError: o.message },
        effects: { followUp: 'suspend' },
      };
    default:
      return failedOf(o);
  }
}

/** suspend_subscription answered. */
export function suspendResult(row: RowState, a: OpAnswer, c: AnswerContext): ResultOf {
  const done = common('suspend', row, a, c);
  if (done) return done;
  if (a.kind !== 'outcome') throw new Error('unreachable');
  const o = a.outcome;
  const code = String(o.code);
  switch (o.kind) {
    case 'ok':
    case 'already_suspended':
      // a staff hold of a paid month: no «access revoked after a void» notice
      if (row.held && row.desired) {
        return { patch: { status: 'suspended', statusReason: 'staff_hold', inDoubt: false, attempts: 0, nextSec: null, lastCode: code, lastError: null }, effects: {} };
      }
      return {
        patch: { status: 'suspended', statusReason: row.statusReason === 'billed' ? 'billed' : 'window_expired', inDoubt: false, attempts: 0, nextSec: null, lastCode: code, lastError: null },
        effects: { notify: { kind: 'access_revoked', action: 'suspended', billable: 1 } },
      };
    case 'not_found':
      return notFoundOf(o);
    default:
      return failedOf(o);
  }
}

/** unsuspend_subscription answered (the month is paid again). */
export function unsuspendResult(row: RowState, a: OpAnswer, c: AnswerContext): ResultOf {
  const done = common('unsuspend', row, a, c);
  if (done) return done;
  if (a.kind !== 'outcome') throw new Error('unreachable');
  const o = a.outcome;
  const code = String(o.code);
  switch (o.kind) {
    case 'ok':
    case 'not_suspended':
      return { patch: { status: 'active', statusReason: row.adopted ? 'adopted' : null, inDoubt: false, attempts: 0, nextSec: null, lastCode: code, lastError: null }, effects: {} };
    case 'not_found':
      return notFoundOf(o);
    default:
      return failedOf(o);
  }
}
