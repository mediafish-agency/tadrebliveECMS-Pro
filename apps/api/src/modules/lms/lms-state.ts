/**
 * The subscription state machine (docs/LMS.md «State machine»), as pure functions the worker runs and the unit spec
 * tables: decide(row, ctx) → what to do with a claimed row; resultOf(op, row, answer) → how the row changes after an
 * LMS answer. No I/O here; times are passed in.
 *
 * Write protocol: a new operation takes a new key (op_seq + 1 once the row already used a key); a row in doubt is
 * resent with exactly the same op, key and params. Retryable answers keep the row in doubt (same key next time).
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
  nowMs: number;
  /** the mapping that resolves the row's slot now (null: none) */
  mapping: SlotTarget | null;
  /** production: another live, desired row of the student holds the same subscription_id */
  shared: boolean;
  /** seconds to wait before this lifecycle op (130 s spacing on one subscription); 0 = go */
  lifecycleWaitSec: number;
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
  /** a status change without an LMS call; `requeue`: reconcile must look at the row too */
  | { kind: 'local'; status: LmsSyncStatus; reason: string | null; requeue?: boolean }
  | { kind: 'defer'; seconds: number }
  /** nothing to do now (next_attempt_at cleared) */
  | { kind: 'idle' }
  /** a row reconcile must handle (undesired and untouched: it is deleted there) */
  | { kind: 'requeue' };

const UNTOUCHED: ReadonlySet<LmsSyncStatus> = new Set(['pending', 'no_mapping', 'no_account', 'ambiguous', 'failed', 'disabled']);

const ms = (v: Date | string | null): number | null => (v == null ? null : new Date(v).getTime());

export function decide(row: RowState, ctx: DecideContext): Decision {
  if (row.inDoubt && row.op) return { kind: 'resend' };
  const slot = parseLmsSlotKey(row.slotKey);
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
        return { kind: 'local', status: 'active', reason: null };
      case 'suspended':
        return ctx.lifecycleWaitSec > 0 ? { kind: 'defer', seconds: ctx.lifecycleWaitSec } : { kind: 'unsuspend' };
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
      if (ctx.lifecycleWaitSec > 0) return { kind: 'defer', seconds: ctx.lifecycleWaitSec };
      // the LMS already refused the remove (billed / older than 7 days): suspend
      if (row.statusReason === 'billed' || row.statusReason === 'window_expired') return { kind: 'suspend' };
      const since = ms(row.subscribedAt) ?? ms(row.doubtSince);
      const young = since !== null && ctx.nowMs - since < LMS_TIMING.removeTryDays * 86_400_000;
      return young ? { kind: 'remove' } : { kind: 'suspend' };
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
  inDoubt: boolean;
  /** a new key next time (op_seq + 1, op_key cleared) */
  bumpSeq?: boolean;
  attempts?: number;
  nextSec: number | null;
  lastCode: string | null;
  lastError: string | null;
}

/** Side effects the worker performs after writing the patch. */
export interface Effects {
  /** pause the center (401 / 403) and stop the drain */
  pause?: Extract<LmsErrorCode, 'lms_auth_failed' | 'lms_forbidden'>;
  /** the account found by phone is wrong: drop the cached auto match */
  clearAuto?: boolean;
  /** run this op on the row next, in the same pass (remove refused → suspend) */
  followUp?: 'suspend';
  notify?: { kind: 'no_account' } | { kind: 'sync_failed'; code: LmsErrorCode } | { kind: 'access_revoked'; action: 'removed' | 'suspended'; billable: 0 | 1 };
  /** a key conflict means a bug on our side: log it */
  bug?: string;
}

export interface ResultOf {
  patch: RowPatch;
  effects: Effects;
}

/** Delay before attempt n+1 (n = attempts made, 1-based); null after the last one (→ failed). */
export function backoffSec(attempts: number): number | null {
  const list = LMS_TIMING.backoffSec;
  return attempts >= 1 && attempts <= list.length ? list[attempts - 1]! : attempts < 1 ? list[0]! : null;
}

/** Recheck of no_account / ambiguous: 10 min, 1 h, 6 h, then daily until period_month + 2 months, then never. */
export function waitingRecheckSec(times: number, periodMonth: string, nowMs: number): number | null {
  const [y, m] = periodMonth.split('-').map(Number) as [number, number];
  const until = Date.UTC(y, m - 1 + 2, 1);
  if (nowMs >= until) return null;
  const list = LMS_TIMING.waitingRecheckSec;
  return times >= 1 && times <= list.length ? list[times - 1]! : 86_400;
}

/** Retryable failure: same key next time, backoff; `failed` after the last attempt. */
function retryLater(row: Pick<RowState, 'attempts' | 'status'>, inDoubt: boolean, code: string, error: string | null): ResultOf {
  const delay = backoffSec(row.attempts);
  if (delay === null) {
    // a lifecycle op that keeps failing leaves the row where it is (the subscription still exists): staff are told
    const keep = row.status === 'removing' || row.status === 'suspended' || row.status === 'active';
    return {
      patch: { ...(keep ? {} : { status: 'failed' as const }), inDoubt, nextSec: null, lastCode: code, lastError: error },
      effects: { notify: { kind: 'sync_failed', code: 'lms_unreachable' } },
    };
  }
  return { patch: { inDoubt, nextSec: delay, lastCode: code, lastError: error }, effects: {} };
}

const pauseOf = (o: LmsOutcome): ResultOf => ({
  // refused before running: not in doubt; the row runs again once the center is un-paused
  patch: { inDoubt: false, nextSec: 0, lastCode: String(o.code), lastError: o.message },
  effects: { pause: o.kind === 'auth' ? 'lms_auth_failed' : 'lms_forbidden' },
});

const failedOf = (o: LmsOutcome, keepStatus = false): ResultOf => ({
  patch: { ...(keepStatus ? {} : { status: 'failed' as const }), inDoubt: false, nextSec: null, lastCode: String(o.code), lastError: o.message },
  effects: { notify: { kind: 'sync_failed', code: lmsErrorCodeOf(o) } },
});

/** Answers every op handles the same way; null = op-specific. */
function common(row: RowState, a: OpAnswer, lifecycle: boolean): ResultOf | null {
  if (a.kind === 'transport') return retryLater(row, a.inDoubt, a.detail, null);
  const o = a.outcome;
  switch (o.kind) {
    case 'auth':
    case 'forbidden': return pauseOf(o);
    case 'retry':
    case 'unknown': return retryLater(row, true, String(o.code), o.message);
    case 'in_progress': return { patch: { inDoubt: true, nextSec: 15, lastCode: String(o.code), lastError: o.message }, effects: {} };
    case 'key_conflict':
      return { patch: { inDoubt: false, bumpSeq: true, nextSec: 0, lastCode: String(o.code), lastError: o.message }, effects: { bug: 'idempotency_key_conflict' } };
    case 'bad_request': return failedOf(o, lifecycle);
    default: return null;
  }
}

/**
 * create_subscription answered. `heldByOther`: the returned subscription_id belongs to another row with another key
 * (the LMS collapsed our create into that one within its 120 s window).
 */
export function createResult(row: RowState, a: OpAnswer, heldByOther: boolean): ResultOf {
  const c = common(row, a, false);
  if (c) return c;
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
          inDoubt: false, attempts: 0, nextSec: null, lastCode: code, lastError: null,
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
            endDate: cf.endDate, subscribedAt: 'now', adopted: true, inDoubt: false, attempts: 0, nextSec: cf.suspended ? 0 : null,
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
      // invalid_target, not_found, billed, … : needs staff
      return failedOf(o);
  }
}

/** remove_subscription answered. */
export function removeResult(row: RowState, a: OpAnswer): ResultOf {
  const c = common(row, a, true);
  if (c) return c;
  if (a.kind !== 'outcome') throw new Error('unreachable');
  const o = a.outcome;
  const code = String(o.code);
  switch (o.kind) {
    case 'ok':
    case 'not_found':
      return {
        patch: { status: 'removed', statusReason: null, inDoubt: false, attempts: 0, nextSec: null, lastCode: code, lastError: null },
        effects: { notify: { kind: 'access_revoked', action: 'removed', billable: 0 } },
      };
    case 'billed':
    case 'window_expired':
      // the LMS keeps it (billed / older than 7 days): suspend it instead, right away
      return {
        patch: { statusReason: o.kind === 'billed' ? 'billed' : 'window_expired', inDoubt: false, attempts: 0, nextSec: 0, lastCode: code, lastError: o.message },
        effects: { followUp: 'suspend' },
      };
    default:
      return failedOf(o, true);
  }
}

/** suspend_subscription answered (`reason`: why it is suspended instead of removed). */
export function suspendResult(row: RowState, a: OpAnswer): ResultOf {
  const c = common(row, a, true);
  if (c) return c;
  if (a.kind !== 'outcome') throw new Error('unreachable');
  const o = a.outcome;
  const code = String(o.code);
  switch (o.kind) {
    case 'ok':
    case 'already_suspended':
      return {
        patch: { status: 'suspended', statusReason: row.statusReason === 'billed' ? 'billed' : 'window_expired', inDoubt: false, attempts: 0, nextSec: null, lastCode: code, lastError: null },
        effects: { notify: { kind: 'access_revoked', action: 'suspended', billable: 1 } },
      };
    case 'not_found':
      return { patch: { status: 'removed', statusReason: null, inDoubt: false, attempts: 0, nextSec: null, lastCode: code, lastError: o.message }, effects: {} };
    default:
      return failedOf(o, true);
  }
}

/** unsuspend_subscription answered (the month is paid again). */
export function unsuspendResult(row: RowState, a: OpAnswer): ResultOf {
  const c = common(row, a, true);
  if (c) return c;
  if (a.kind !== 'outcome') throw new Error('unreachable');
  const o = a.outcome;
  const code = String(o.code);
  switch (o.kind) {
    case 'ok':
    case 'not_suspended':
      return { patch: { status: 'active', statusReason: row.adopted ? 'adopted' : null, inDoubt: false, attempts: 0, nextSec: null, lastCode: code, lastError: null }, effects: {} };
    case 'not_found':
      // gone on the LMS: removed here, then created again (the row is wanted)
      return { patch: { status: 'removed', statusReason: null, inDoubt: false, attempts: 0, nextSec: 0, lastCode: code, lastError: o.message }, effects: {} };
    default:
      return failedOf(o, true);
  }
}
