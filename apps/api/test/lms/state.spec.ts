/** lms-state.ts: the decide() table, the answers of every op, backoff and rechecks (docs/LMS.md «State machine»). */
import { describe, expect, it } from 'vitest';
import { LMS_TIMING, lmsCanRetry, lmsNeedsSync } from '@ecms/shared';
import { classify } from '../../src/modules/lms/lms-errors.js';
import {
  backoffSec, createResult, decide, lifecycleRetrySec, removeResult, suspendResult, unsuspendResult, waitingRecheckSec,
  type DecideContext, type OpAnswer, type RowState,
} from '../../src/modules/lms/lms-state.js';

const NOW = Date.UTC(2026, 9, 15, 10);
const DAY = 86_400_000;
const HOUR = 3_600_000;
const row = (o: Partial<RowState> = {}): RowState => ({
  id: 1, status: 'pending', statusReason: null, desired: true, slotKey: 'g5', periodMonth: '2026-10-01', inDoubt: false, op: null, opKey: null,
  opSeq: 0, attempts: 0, subscriptionId: null, subscribedAt: null, doubtSince: null, ...o,
});
const MAP = { mappingId: 3, courseId: 9001, groupId: 9501, courseName: 'Physics 101', groupName: 'Group A' };
const FP = 'fp-current';
const ctx = (o: Partial<DecideContext> = {}): DecideContext => ({ nowMs: NOW, mapping: MAP, shared: false, lifecycleWaitSec: 0, keyFp: FP, ...o });
/** the answer of a first attempt (a fresh key) / of a resend of a key in doubt */
const NEW = { prior: false, nowMs: NOW };
const RESEND = { prior: true, nowMs: NOW };

const ok = (data: Record<string, unknown> = {}, replayed = false): OpAnswer => ({ kind: 'outcome', outcome: classify({ code: 200, status: 'success' }), data, raw: data, replayed });
const err = (code: number, message: string, raw: unknown = {}): OpAnswer => ({ kind: 'outcome', outcome: classify({ code, status: 'error', message, data: raw }), data: null, raw, replayed: false });
const transport = (inDoubt = true, detail = 'timeout'): OpAnswer => ({ kind: 'transport', inDoubt, detail });
const ago = (h: number) => new Date(NOW - h * HOUR);

describe('decide()', () => {
  const doubtCreate = (h: number, o: Partial<RowState> = {}) => row({ inDoubt: true, op: 'create', opKey: 'k', doubtSince: ago(h), opKeyFp: FP, ...o });
  const cases: [string, RowState, DecideContext, string, Record<string, unknown>?][] = [
    ['in doubt → resend', doubtCreate(1), ctx(), 'resend'],
    ['create in doubt for 21 h → not resent: failed, staff told', doubtCreate(21), ctx(), 'local', { status: 'failed', reason: 'in_doubt_expired', notify: true }],
    ['confirmed create in doubt for 21 h → resend', doubtCreate(21, { statusReason: 'in_doubt_confirmed' }), ctx(), 'resend'],
    ['confirmed create in doubt for 25 h → failed again', doubtCreate(25, { statusReason: 'in_doubt_confirmed' }), ctx(), 'local', { reason: 'in_doubt_expired' }],
    ['lifecycle in doubt for 30 h → resend (the LMS checks the state)', row({ inDoubt: true, op: 'remove', opKey: 'k', doubtSince: ago(30), opKeyFp: FP, subscriptionId: 1, desired: false, status: 'removing' }), ctx(), 'resend'],
    ['in doubt under other keys → never resent', doubtCreate(1, { opKeyFp: 'fp-old' }), ctx(), 'local', { status: 'failed', reason: 'key_changed' }],
    ['pending + mapped → create', row(), ctx(), 'create', { target: { ...MAP, courseId: 9001 } }],
    ['no_account (recheck) → create', row({ status: 'no_account' }), ctx(), 'create'],
    ['pending, slot unmapped now → no_mapping (+ reconcile)', row(), ctx({ mapping: null }), 'local', { status: 'no_mapping', requeue: true }],
    ['pending, slot mapped to «بدون دورة» → disabled', row(), ctx({ mapping: { ...MAP, courseId: null, groupId: null } }), 'local', { status: 'disabled', reason: 'no_course' }],
    ['nomap row, a mapping now exists → reconcile', row({ slotKey: 'nomap:g5s2', status: 'no_mapping' }), ctx(), 'requeue'],
    ['nomap row, still no mapping → idle', row({ slotKey: 'nomap:g5s2', status: 'no_mapping' }), ctx({ mapping: null }), 'idle'],
    ['removing, paid again before the call → active', row({ status: 'removing', subscriptionId: 8001 }), ctx(), 'local', { status: 'active' }],
    ['suspended, paid again → unsuspend', row({ status: 'suspended', subscriptionId: 8001 }), ctx(), 'unsuspend'],
    ['suspended, paid again, a lifecycle op 60 s ago → defer', row({ status: 'suspended', subscriptionId: 8001 }), ctx({ lifecycleWaitSec: 70 }), 'defer', { seconds: 70 }],
    ['suspended under other keys → failed, never sent', row({ status: 'suspended', subscriptionId: 8001, keyFp: 'fp-old' }), ctx(), 'local', { status: 'failed', reason: 'key_changed' }],
    ['removed, paid again → recreate', row({ status: 'removed', subscriptionId: 8001 }), ctx(), 'recreate'],
    ['active and wanted → idle', row({ status: 'active', subscriptionId: 8001 }), ctx(), 'idle'],
    ['unpaid untouched row → reconcile deletes it', row({ desired: false, status: 'no_account' }), ctx(), 'requeue'],
    ['unpaid active, young → remove', row({ desired: false, status: 'removing', subscriptionId: 8001, subscribedAt: new Date(NOW - 2 * DAY), keyFp: FP }), ctx(), 'remove'],
    ['unpaid active, older than 8 days → suspend', row({ desired: false, status: 'active', subscriptionId: 8001, subscribedAt: new Date(NOW - 9 * DAY) }), ctx(), 'suspend'],
    ['unpaid, remove already refused (billed) → suspend', row({ desired: false, status: 'removing', statusReason: 'billed', subscriptionId: 8001, subscribedAt: new Date(NOW) }), ctx(), 'suspend'],
    ['unpaid, created under other keys → failed, never sent', row({ desired: false, status: 'removing', subscriptionId: 8001, subscribedAt: new Date(NOW), keyFp: 'fp-old' }), ctx(), 'local', { reason: 'key_changed', notify: true }],
    ['unpaid, shared subscription → released locally', row({ desired: false, status: 'removing', subscriptionId: 8001, subscribedAt: new Date(NOW) }), ctx({ shared: true }), 'local', { status: 'removed', reason: 'shared' }],
    ['unpaid conflict (not ours) → released locally', row({ desired: false, status: 'conflict' }), ctx(), 'local', { status: 'removed', reason: 'not_ours' }],
    ['unpaid, suspended → idle', row({ desired: false, status: 'suspended', subscriptionId: 8001 }), ctx(), 'idle'],
    ['unpaid, removed → idle', row({ desired: false, status: 'removed', subscriptionId: 8001 }), ctx(), 'idle'],
    // «إيقاف مؤقت» (lms_holds): a paid month is kept suspended, never created / unsuspended / re-created; unpaid as usual
    ['held, paid, active → suspend', row({ status: 'active', subscriptionId: 8001, held: true }), ctx(), 'suspend'],
    ['held, paid, active, a lifecycle op 60 s ago → defer', row({ status: 'active', subscriptionId: 8001, held: true }), ctx({ lifecycleWaitSec: 70 }), 'defer', { seconds: 70 }],
    ['held, paid, active under other keys → failed, never sent', row({ status: 'active', subscriptionId: 8001, keyFp: 'fp-old', held: true }), ctx(), 'local', { status: 'failed', reason: 'key_changed' }],
    ['held, paid again before a remove ran → suspend', row({ status: 'removing', subscriptionId: 8001, held: true }), ctx(), 'suspend'],
    ['held, paid, suspended → idle (no unsuspend)', row({ status: 'suspended', subscriptionId: 8001, held: true }), ctx(), 'idle'],
    ['held, paid, removed → idle (no re-create)', row({ status: 'removed', subscriptionId: 8001, held: true }), ctx(), 'idle'],
    ['held, paid, not created yet → idle (no create)', row({ held: true }), ctx(), 'idle'],
    ['held, paid, no_account → idle', row({ status: 'no_account', held: true }), ctx(), 'idle'],
    ['held, unpaid, active, young → remove as usual', row({ desired: false, status: 'removing', subscriptionId: 8001, subscribedAt: new Date(NOW - 2 * DAY), keyFp: FP, held: true }), ctx(), 'remove'],
    ['held, in doubt → resend', row({ inDoubt: true, op: 'suspend', opKey: 'k', doubtSince: ago(1), opKeyFp: FP, subscriptionId: 8001, status: 'active', held: true }), ctx(), 'resend'],
  ];
  it.each(cases)('%s', (_name, r, c, kind, extra) => {
    const d = decide(r, c);
    expect(d.kind).toBe(kind);
    if (extra) expect(d).toMatchObject(extra);
  });
});

describe('answers', () => {
  const created = { subscription_id: 8123, status: 'active', account_number: '10000000001', course_id: 9001, group_id: 9501, type_of_subscription: 'fixed_duration', start_date: '2026-02-01', end_date: '2026-06-30' };
  const OVERLAP = 'This student already has an active subscription for this course that overlaps the requested period.';
  const NOT_FOUND = 'Subscription not found for this account.';

  it('create: ok, collapse, adopt (active / suspended), not ours, no account, ambiguous, invalid course', () => {
    expect(createResult(row({ attempts: 1 }), ok(created), false, NEW).patch).toMatchObject({ status: 'active', subscriptionId: 8123, subscriptionType: 'fixed_duration', startDate: '2026-02-01', subscribedAt: 'now', stampKey: true, inDoubt: false, nextSec: null });
    expect(createResult(row(), ok(created, true), true, NEW).patch).toMatchObject({ status: 'pending', bumpSeq: true, nextSec: LMS_TIMING.spacingSec });
    // a replay of our own key (after a timeout) is simply the answer — and it settles the doubt
    expect(createResult(row({ inDoubt: true }), ok(created, true), false, RESEND).patch).toMatchObject({ status: 'active', inDoubt: false });
    const conflict = (sub: number | null, suspended: boolean) => err(409, OVERLAP, { conflict: { subscription_id: sub, course_id: 9001, group_id: 9501, start_date: '2026-02-01', end_date: '2026-06-30', suspended } });
    expect(createResult(row(), conflict(8001, false), false, NEW).patch).toMatchObject({ status: 'active', adopted: true, stampKey: true, subscriptionId: 8001, statusReason: 'adopted', nextSec: null });
    expect(createResult(row(), conflict(8001, true), false, NEW).patch).toMatchObject({ status: 'suspended', adopted: true, nextSec: 0 });
    expect(createResult(row(), conflict(null, false), false, NEW).patch).toMatchObject({ status: 'conflict', statusReason: 'not_ours' });
    const none = createResult(row(), err(404, 'No student account matches this account number.'), false, RESEND);
    expect(none.patch).toMatchObject({ status: 'no_account', inDoubt: false });
    expect(none.effects).toMatchObject({ clearAuto: true, notify: { kind: 'no_account' } });
    expect(createResult(row(), err(409, 'More than one account matches this account number. Contact support.'), false, NEW).patch.status).toBe('ambiguous');
    const bad = createResult(row(), err(404, 'Course not found for this instance.'), false, RESEND);
    expect(bad.patch).toMatchObject({ status: 'failed', inDoubt: false });
    expect(bad.effects.notify).toEqual({ kind: 'sync_failed', code: 'lms_invalid_course' });
    expect(createResult(row(), err(400, 'group_id is required for this course.'), false, NEW).effects.notify).toEqual({ kind: 'sync_failed', code: 'lms_group_required' });
  });

  it('answers given before the LMS ledger never clear an earlier doubt (401 / 403 / 400 / JSON-RPC error / transport)', () => {
    const doubt = row({ inDoubt: true, op: 'create', attempts: 2 });
    for (const a of [err(401, 'Invalid API credentials.'), err(403, 'Subscription creation is not enabled for this account.'), err(400, 'Invalid request.'), transport(false, 'rpc'), transport(false, 'network')]) {
      expect(createResult(doubt, a, false, RESEND).patch.inDoubt, JSON.stringify(a)).toBe(true);
      expect(createResult(doubt, a, false, RESEND).patch.bumpSeq).toBeFalsy();
    }
    // a first attempt refused before the ledger did not run: not in doubt
    expect(createResult(row({ attempts: 1 }), err(401, 'Invalid API credentials.'), false, NEW).patch.inDoubt).toBe(false);
    expect(createResult(row({ attempts: 1 }), transport(false, 'rpc'), false, NEW).patch.inDoubt).toBe(false);
    // a 400 on a resend: retried with the same key through the schedule, then failed — still in doubt
    expect(createResult(row({ attempts: 3, inDoubt: true }), err(400, 'Invalid request.'), false, RESEND).patch).toMatchObject({ inDoubt: true, nextSec: 300 });
    expect(createResult(row({ attempts: 10, inDoubt: true }), err(400, 'Invalid request.'), false, RESEND).patch).toMatchObject({ status: 'failed', inDoubt: true });
    // a 400 on a first attempt: failed, nothing ran
    expect(createResult(row({ attempts: 1 }), err(400, 'Invalid request.'), false, NEW).patch).toMatchObject({ status: 'failed', inDoubt: false });
    // retries exhausted after a lost answer: failed, still in doubt (never a new key automatically)
    expect(createResult(row({ attempts: 10, inDoubt: true }), transport(false, 'rpc'), false, RESEND).patch).toMatchObject({ status: 'failed', inDoubt: true });
    // a key conflict on a resend: staff must look; no new key while in doubt
    expect(createResult(row({ inDoubt: true }), err(409, 'This idempotency_key was already used with different parameters.'), false, RESEND).patch).toMatchObject({ status: 'failed', inDoubt: true });
    expect(createResult(row({ inDoubt: true }), err(409, 'This idempotency_key was already used with different parameters.'), false, RESEND).patch.bumpSeq).toBeFalsy();
  });

  it('transport, retryable, in progress, key conflict and auth answers', () => {
    expect(createResult(row({ attempts: 1 }), transport(), false, NEW).patch).toMatchObject({ inDoubt: true, nextSec: 30, lastCode: 'timeout' });
    expect(createResult(row({ attempts: 9 }), transport(), false, NEW).patch).toMatchObject({ inDoubt: true, nextSec: 28_800 });
    const last = createResult(row({ attempts: 10 }), transport(), false, NEW);
    expect(last.patch).toMatchObject({ status: 'failed', inDoubt: true, nextSec: null });
    expect(last.effects.notify).toEqual({ kind: 'sync_failed', code: 'lms_unreachable' });
    expect(createResult(row({ attempts: 2 }), err(502, 'The enrollment could not be completed. Please retry or contact support.'), false, NEW).patch).toMatchObject({ inDoubt: true, nextSec: 120 });
    expect(createResult(row(), err(409, 'An identical request is still being processed. Please retry in a few seconds.'), false, NEW).patch).toMatchObject({ inDoubt: true, nextSec: 15 });
    const kc = createResult(row(), err(409, 'This idempotency_key was already used with different parameters.'), false, NEW);
    expect(kc.patch).toMatchObject({ bumpSeq: true, inDoubt: false, nextSec: 0 });
    expect(kc.effects.bug).toBeTruthy();
    expect(createResult(row(), err(401, 'Invalid API credentials.'), false, NEW).effects.pause).toBe('lms_auth_failed');
    expect(createResult(row(), err(403, 'Subscription creation is not enabled for this account.'), false, NEW).effects.pause).toBe('lms_forbidden');
  });

  it('remove / suspend / unsuspend never stop on retryable failures; a 400 stops after the schedule; told once after a day', () => {
    const r = (o: Partial<RowState> = {}) => row({ status: 'removing', desired: false, subscriptionId: 8001, inDoubt: true, op: 'remove', doubtSince: ago(1), ...o });
    const slow = removeResult(r({ attempts: 10 }), transport(), RESEND);
    expect(slow.patch).toMatchObject({ inDoubt: true, nextSec: LMS_TIMING.lifecycleSlowRetrySec[0] });
    expect(slow.patch.status).toBeUndefined();
    expect(removeResult(r({ attempts: 30 }), err(502, 'The subscription could not be updated. Please retry or contact support.'), RESEND).patch.nextSec).toBe(LMS_TIMING.lifecycleDailyRetrySec);
    expect(removeResult(r({ attempts: 2, doubtSince: ago(25) }), transport(), RESEND).effects.notify).toEqual({ kind: 'stuck' });
    expect(removeResult(r({ attempts: 2 }), transport(), RESEND).effects.notify).toBeUndefined();
    expect(suspendResult(r({ attempts: 3, op: 'suspend' }), err(400, 'Invalid request.'), NEW).patch).toMatchObject({ inDoubt: false, nextSec: 300 });
    const stop = suspendResult(r({ attempts: 10, op: 'suspend' }), err(400, 'Invalid request.'), NEW);
    expect(stop.patch).toMatchObject({ status: 'failed', statusReason: 'lms_rejected', nextSec: null });
    expect(stop.effects.notify).toEqual({ kind: 'sync_failed', reason: 'lms_rejected' });
    expect([9, 10, 13, 14, 20].map(lifecycleRetrySec)).toEqual([28_800, 21_600, 21_600, 86_400, 86_400]);
  });

  it('remove / suspend / unsuspend results; a 404 is never taken for a removal', () => {
    const r = row({ status: 'removing', desired: false, subscriptionId: 8001 });
    expect(removeResult(r, ok(), NEW).patch.status).toBe('removed');
    expect(removeResult(r, ok(), NEW).effects.notify).toEqual({ kind: 'access_revoked', action: 'removed', billable: 0 });
    for (const res of [removeResult(r, err(404, NOT_FOUND), NEW), suspendResult(r, err(404, NOT_FOUND), NEW), unsuspendResult(row({ status: 'suspended', subscriptionId: 8001 }), err(404, NOT_FOUND), NEW)]) {
      expect(res.patch).toMatchObject({ status: 'failed', statusReason: 'not_found_on_lms', nextSec: null });
      expect(res.effects.notify).toEqual({ kind: 'sync_failed', reason: 'not_found_on_lms' });
    }
    const billed = removeResult(r, err(409, 'This subscription has already been billed and can no longer be removed.'), NEW);
    expect(billed).toMatchObject({ patch: { statusReason: 'billed' }, effects: { followUp: 'suspend' } });
    expect(removeResult(r, err(409, 'This subscription can no longer be removed. Removal is only possible within 7 days of its creation.'), NEW).patch.statusReason).toBe('window_expired');
    const s = suspendResult({ ...r, statusReason: 'billed' }, ok(), NEW);
    expect(s).toMatchObject({ patch: { status: 'suspended', statusReason: 'billed' }, effects: { notify: { kind: 'access_revoked', action: 'suspended', billable: 1 } } });
    expect(suspendResult(r, err(409, 'This subscription is already suspended.'), NEW).patch).toMatchObject({ status: 'suspended', statusReason: 'window_expired' });
    const u = row({ status: 'suspended', subscriptionId: 8001 });
    expect(unsuspendResult(u, ok(), NEW).patch.status).toBe('active');
    expect(unsuspendResult(u, err(409, 'This subscription is not suspended.'), NEW).patch.status).toBe('active');
  });

  it('a staff hold of a paid month: suspended with reason staff_hold, and no «access revoked after a void» notice', () => {
    const held = row({ status: 'active', subscriptionId: 8001, held: true, op: 'suspend' });
    for (const a of [ok(), err(409, 'This subscription is already suspended.')]) {
      const res = suspendResult(held, a, NEW);
      expect(res.patch).toMatchObject({ status: 'suspended', statusReason: 'staff_hold' });
      expect(res.effects.notify).toBeUndefined();
    }
  });
});

describe('timing and staff actions', () => {
  it('a held paid month needs no sync and offers no retry (it is suspended on purpose)', () => {
    expect(lmsNeedsSync({ status: 'suspended', desired: true, held: true })).toBe(false);
    expect(lmsCanRetry({ status: 'suspended', desired: true, held: true })).toBe(false);
    expect(lmsNeedsSync({ status: 'suspended', desired: true })).toBe(true);
    expect(lmsCanRetry({ status: 'failed', desired: true, held: true })).toBe(true);
    expect(lmsCanRetry({ status: 'pending', desired: true, held: true })).toBe(false);
  });

  it('backoff: 9 delays over about 16 h (inside the LMS 24 h key memory), then none', () => {
    const delays = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(backoffSec);
    expect(delays).toEqual([...LMS_TIMING.backoffSec]);
    expect(backoffSec(10)).toBeNull();
    const total = delays.reduce((a, b) => a! + b!, 0)!;
    expect(total / 3600).toBeGreaterThan(15);
    expect(total / 3600).toBeLessThan(LMS_TIMING.inDoubtConfirmHours);
  });

  it('no_account / ambiguous rechecks: 10 min, 1 h, 6 h, then daily until the month + 2', () => {
    const at = Date.UTC(2026, 9, 10);
    expect([1, 2, 3, 4, 10].map((n) => waitingRecheckSec(n, '2026-10-01', at))).toEqual([600, 3600, 21600, 86400, 86400]);
    expect(waitingRecheckSec(4, '2026-10-01', Date.UTC(2026, 11, 1))).toBeNull();
  });

  it('lmsCanRetry / lmsNeedsSync (shared): live rows whose LMS side differs from the month are retryable', () => {
    expect(lmsNeedsSync({ status: 'removing', desired: false })).toBe(true);
    expect(lmsNeedsSync({ status: 'active', desired: false })).toBe(true);
    expect(lmsNeedsSync({ status: 'suspended', desired: true })).toBe(true);
    expect(lmsNeedsSync({ status: 'active', desired: true })).toBe(false);
    expect(lmsNeedsSync({ status: 'suspended', desired: false })).toBe(false);
    expect(lmsCanRetry({ status: 'removing', desired: false })).toBe(true);
    expect(lmsCanRetry({ status: 'active', desired: true })).toBe(false);
    expect(lmsCanRetry({ status: 'failed', desired: true })).toBe(true);
    expect(lmsCanRetry({ status: 'disabled', statusReason: 'no_course', desired: true })).toBe(false);
    expect(lmsCanRetry({ status: 'disabled', statusReason: 'skipped', desired: true })).toBe(true);
  });
});
