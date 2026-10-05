/** lms-state.ts: the decide() table, the answers of every op, backoff and rechecks (docs/LMS.md «State machine»). */
import { describe, expect, it } from 'vitest';
import { LMS_TIMING } from '@ecms/shared';
import { classify } from '../../src/modules/lms/lms-errors.js';
import {
  backoffSec, createResult, decide, removeResult, suspendResult, unsuspendResult, waitingRecheckSec,
  type DecideContext, type OpAnswer, type RowState,
} from '../../src/modules/lms/lms-state.js';

const NOW = Date.UTC(2026, 9, 15, 10);
const DAY = 86_400_000;
const row = (o: Partial<RowState> = {}): RowState => ({
  id: 1, status: 'pending', statusReason: null, desired: true, slotKey: 'g5', periodMonth: '2026-10-01', inDoubt: false, op: null, opKey: null,
  opSeq: 0, attempts: 0, subscriptionId: null, subscribedAt: null, doubtSince: null, ...o,
});
const MAP = { mappingId: 3, courseId: 9001, groupId: 9501, courseName: 'Physics 101', groupName: 'Group A' };
const ctx = (o: Partial<DecideContext> = {}): DecideContext => ({ nowMs: NOW, mapping: MAP, shared: false, lifecycleWaitSec: 0, ...o });

const ok = (data: Record<string, unknown> = {}, replayed = false): OpAnswer => ({ kind: 'outcome', outcome: classify({ code: 200, status: 'success' }), data, raw: data, replayed });
const err = (code: number, message: string, raw: unknown = {}): OpAnswer => ({ kind: 'outcome', outcome: classify({ code, status: 'error', message, data: raw }), data: null, raw, replayed: false });
const transport = (inDoubt = true): OpAnswer => ({ kind: 'transport', inDoubt, detail: 'timeout' });

describe('decide()', () => {
  const cases: [string, RowState, DecideContext, string, Record<string, unknown>?][] = [
    ['in doubt → resend', row({ inDoubt: true, op: 'create', opKey: 'k' }), ctx(), 'resend'],
    ['pending + mapped → create', row(), ctx(), 'create', { target: { ...MAP, courseId: 9001 } }],
    ['no_account (recheck) → create', row({ status: 'no_account' }), ctx(), 'create'],
    ['pending, slot unmapped now → no_mapping (+ reconcile)', row(), ctx({ mapping: null }), 'local', { status: 'no_mapping', requeue: true }],
    ['pending, slot mapped to «بدون دورة» → disabled', row(), ctx({ mapping: { ...MAP, courseId: null, groupId: null } }), 'local', { status: 'disabled', reason: 'no_course' }],
    ['nomap row, a mapping now exists → reconcile', row({ slotKey: 'nomap:g5s2', status: 'no_mapping' }), ctx(), 'requeue'],
    ['nomap row, still no mapping → idle', row({ slotKey: 'nomap:g5s2', status: 'no_mapping' }), ctx({ mapping: null }), 'idle'],
    ['removing, paid again before the call → active', row({ status: 'removing', subscriptionId: 8001 }), ctx(), 'local', { status: 'active' }],
    ['suspended, paid again → unsuspend', row({ status: 'suspended', subscriptionId: 8001 }), ctx(), 'unsuspend'],
    ['suspended, paid again, a lifecycle op 60 s ago → defer', row({ status: 'suspended', subscriptionId: 8001 }), ctx({ lifecycleWaitSec: 70 }), 'defer', { seconds: 70 }],
    ['removed, paid again → recreate', row({ status: 'removed', subscriptionId: 8001 }), ctx(), 'recreate'],
    ['active and wanted → idle', row({ status: 'active', subscriptionId: 8001 }), ctx(), 'idle'],
    ['unpaid untouched row → reconcile deletes it', row({ desired: false, status: 'no_account' }), ctx(), 'requeue'],
    ['unpaid active, young → remove', row({ desired: false, status: 'removing', subscriptionId: 8001, subscribedAt: new Date(NOW - 2 * DAY) }), ctx(), 'remove'],
    ['unpaid active, older than 8 days → suspend', row({ desired: false, status: 'active', subscriptionId: 8001, subscribedAt: new Date(NOW - 9 * DAY) }), ctx(), 'suspend'],
    ['unpaid, remove already refused (billed) → suspend', row({ desired: false, status: 'removing', statusReason: 'billed', subscriptionId: 8001, subscribedAt: new Date(NOW) }), ctx(), 'suspend'],
    ['unpaid, shared subscription → released locally', row({ desired: false, status: 'removing', subscriptionId: 8001, subscribedAt: new Date(NOW) }), ctx({ shared: true }), 'local', { status: 'removed', reason: 'shared' }],
    ['unpaid conflict (not ours) → released locally', row({ desired: false, status: 'conflict' }), ctx(), 'local', { status: 'removed', reason: 'not_ours' }],
    ['unpaid, suspended → idle', row({ desired: false, status: 'suspended', subscriptionId: 8001 }), ctx(), 'idle'],
    ['unpaid, removed → idle', row({ desired: false, status: 'removed', subscriptionId: 8001 }), ctx(), 'idle'],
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

  it('create: ok, collapse, adopt (active / suspended), not ours, no account, ambiguous, invalid course', () => {
    expect(createResult(row({ attempts: 1 }), ok(created), false).patch).toMatchObject({ status: 'active', subscriptionId: 8123, subscriptionType: 'fixed_duration', startDate: '2026-02-01', subscribedAt: 'now', inDoubt: false, nextSec: null });
    expect(createResult(row(), ok(created, true), true).patch).toMatchObject({ status: 'pending', bumpSeq: true, nextSec: LMS_TIMING.spacingSec });
    // a replay of our own key (after a timeout) is simply the answer
    expect(createResult(row(), ok(created, true), false).patch.status).toBe('active');
    const conflict = (sub: number | null, suspended: boolean) => err(409, OVERLAP, { conflict: { subscription_id: sub, course_id: 9001, group_id: 9501, start_date: '2026-02-01', end_date: '2026-06-30', suspended } });
    expect(createResult(row(), conflict(8001, false), false).patch).toMatchObject({ status: 'active', adopted: true, subscriptionId: 8001, statusReason: 'adopted', nextSec: null });
    expect(createResult(row(), conflict(8001, true), false).patch).toMatchObject({ status: 'suspended', adopted: true, nextSec: 0 });
    expect(createResult(row(), conflict(null, false), false).patch).toMatchObject({ status: 'conflict', statusReason: 'not_ours' });
    const none = createResult(row(), err(404, 'No student account matches this account number.'), false);
    expect(none.patch.status).toBe('no_account');
    expect(none.effects).toMatchObject({ clearAuto: true, notify: { kind: 'no_account' } });
    expect(createResult(row(), err(409, 'More than one account matches this account number. Contact support.'), false).patch.status).toBe('ambiguous');
    const bad = createResult(row(), err(404, 'Course not found for this instance.'), false);
    expect(bad.patch).toMatchObject({ status: 'failed', inDoubt: false });
    expect(bad.effects.notify).toEqual({ kind: 'sync_failed', code: 'lms_invalid_course' });
    expect(createResult(row(), err(400, 'group_id is required for this course.'), false).effects.notify).toEqual({ kind: 'sync_failed', code: 'lms_group_required' });
  });

  it('transport, retryable, in progress, key conflict and auth answers', () => {
    expect(createResult(row({ attempts: 1 }), transport(), false).patch).toMatchObject({ inDoubt: true, nextSec: 30, lastCode: 'timeout' });
    expect(createResult(row({ attempts: 9 }), transport(), false).patch).toMatchObject({ inDoubt: true, nextSec: 28_800 });
    const last = createResult(row({ attempts: 10 }), transport(), false);
    expect(last.patch).toMatchObject({ status: 'failed', inDoubt: true, nextSec: null });
    expect(last.effects.notify).toEqual({ kind: 'sync_failed', code: 'lms_unreachable' });
    expect(createResult(row({ attempts: 2 }), err(502, 'The enrollment could not be completed. Please retry or contact support.'), false).patch).toMatchObject({ inDoubt: true, nextSec: 120 });
    expect(createResult(row(), err(409, 'An identical request is still being processed. Please retry in a few seconds.'), false).patch).toMatchObject({ inDoubt: true, nextSec: 15 });
    const kc = createResult(row(), err(409, 'This idempotency_key was already used with different parameters.'), false);
    expect(kc.patch).toMatchObject({ bumpSeq: true, inDoubt: false, nextSec: 0 });
    expect(kc.effects.bug).toBeTruthy();
    expect(createResult(row(), err(401, 'Invalid API credentials.'), false).effects.pause).toBe('lms_auth_failed');
    expect(createResult(row(), err(403, 'Subscription creation is not enabled for this account.'), false).effects.pause).toBe('lms_forbidden');
    // a lifecycle op that keeps failing leaves the subscription's status alone
    expect(removeResult(row({ status: 'removing', attempts: 10, subscriptionId: 1 }), transport(), ).patch.status).toBeUndefined();
  });

  it('remove / suspend / unsuspend', () => {
    const r = row({ status: 'removing', desired: false, subscriptionId: 8001 });
    expect(removeResult(r, ok()).patch.status).toBe('removed');
    expect(removeResult(r, ok()).effects.notify).toEqual({ kind: 'access_revoked', action: 'removed', billable: 0 });
    expect(removeResult(r, err(404, 'Subscription not found for this account.')).patch.status).toBe('removed');
    const billed = removeResult(r, err(409, 'This subscription has already been billed and can no longer be removed.'));
    expect(billed).toMatchObject({ patch: { statusReason: 'billed' }, effects: { followUp: 'suspend' } });
    expect(removeResult(r, err(409, 'This subscription can no longer be removed. Removal is only possible within 7 days of its creation.')).patch.statusReason).toBe('window_expired');
    const s = suspendResult({ ...r, statusReason: 'billed' }, ok());
    expect(s).toMatchObject({ patch: { status: 'suspended', statusReason: 'billed' }, effects: { notify: { kind: 'access_revoked', action: 'suspended', billable: 1 } } });
    expect(suspendResult(r, err(409, 'This subscription is already suspended.')).patch).toMatchObject({ status: 'suspended', statusReason: 'window_expired' });
    const u = row({ status: 'suspended', subscriptionId: 8001 });
    expect(unsuspendResult(u, ok()).patch.status).toBe('active');
    expect(unsuspendResult(u, err(409, 'This subscription is not suspended.')).patch.status).toBe('active');
    expect(unsuspendResult(u, err(404, 'Subscription not found for this account.')).patch).toMatchObject({ status: 'removed', nextSec: 0 });
  });
});

describe('timing', () => {
  it('backoff: 9 delays over about 16 h (inside the LMS 24 h key memory), then none', () => {
    const delays = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(backoffSec);
    expect(delays).toEqual([...LMS_TIMING.backoffSec]);
    expect(backoffSec(10)).toBeNull();
    const total = delays.reduce((a, b) => a! + b!, 0)!;
    expect(total / 3600).toBeGreaterThan(15);
    expect(total / 3600).toBeLessThan(24 - LMS_TIMING.inDoubtConfirmHours / 10);
  });

  it('no_account / ambiguous rechecks: 10 min, 1 h, 6 h, then daily until the month + 2', () => {
    const at = Date.UTC(2026, 9, 10);
    expect([1, 2, 3, 4, 10].map((n) => waitingRecheckSec(n, '2026-10-01', at))).toEqual([600, 3600, 21600, 86400, 86400]);
    expect(waitingRecheckSec(4, '2026-10-01', Date.UTC(2026, 11, 1))).toBeNull();
  });
});
