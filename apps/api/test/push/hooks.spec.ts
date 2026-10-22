/**
 * P8-A3 — the producers' seams (modules/push/hooks.ts) cost nothing while push is off: without PushModule's registration
 * every call is a no-op; with it, a null event, an event about no named student, or `apps.push` off for the center opens
 * no savepoint and reads nothing of the center; a failure inside the savepoint is logged, never thrown into the
 * producer's write. The session builder: cancelled, moved (from / to, the planned day), nothing else.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { TenantConn } from '../../src/db/types.js';
import { portalPushAbsences, portalPushEvent, portalSessionChange, pushStaffDelivered, registerPushHooks, type PushHooks } from '../../src/modules/push/hooks.js';

const tenant = { id: 7, access: 'full' } as never;
function conn() {
  const calls: string[] = [];
  const c = { transaction: async (fn: (sp: unknown) => Promise<unknown>) => { calls.push('savepoint'); return fn(c); } } as unknown as TenantConn;
  return { c, calls };
}
function hooks(on: boolean, fail = false) {
  const seen: string[] = [];
  const h: PushHooks = {
    pushOn: async () => on,
    staffDelivered: async () => { seen.push('staff'); },
    portalEvent: async () => { seen.push('portal'); if (fail) throw new Error('boom'); },
    absencesDue: async () => { seen.push('absences'); },
  };
  return { h, seen };
}
const ev = (studentIds: number[], kind: 'payment.recorded' | 'exam.results_published' = 'payment.recorded') => ({ kind, studentIds, params: {}, key: 'k', tenant });

afterEach(() => registerPushHooks(null));

describe('push seams', () => {
  it('no registration: nothing at all', async () => {
    const { c, calls } = conn();
    await portalPushEvent(c, ev([1]));
    pushStaffDelivered(7, [{ userId: 1, item: { id: 1, kind: 'announcement' } as never }]);
    await portalPushAbsences(c, tenant);
    expect(calls).toEqual([]);
  });

  it('push off, a null event, no named student: no savepoint, no write', async () => {
    const { c, calls } = conn();
    const off = hooks(false);
    registerPushHooks(off.h);
    await portalPushEvent(c, ev([1]));
    await portalPushAbsences(c, tenant);
    expect(off.seen).toEqual([]);
    const on = hooks(true);
    registerPushHooks(on.h);
    await portalPushEvent(c, null);
    await portalPushEvent(c, ev([]));
    expect(calls).toEqual([]);
    // a kind that finds its students itself (an exam's results) runs without named ones
    await portalPushEvent(c, ev([], 'exam.results_published'));
    expect(calls).toEqual(['savepoint']);
    expect(on.seen).toEqual(['portal']);
  });

  it('on: the event in a savepoint; a failure is swallowed (the producer\'s write goes on); the staff hook runs after, never throws', async () => {
    const { c, calls } = conn();
    const on = hooks(true, true);
    registerPushHooks(on.h);
    await expect(portalPushEvent(c, ev([3]))).resolves.toBeUndefined();
    expect(calls).toEqual(['savepoint']);
    pushStaffDelivered(7, []);
    pushStaffDelivered(7, [{ userId: 1, item: { id: 1, kind: 'announcement' } as never }]);
    await portalPushAbsences(c, tenant);
    await new Promise((r) => setTimeout(r, 10));
    expect(on.seen).toEqual(['portal', 'staff', 'absences']);
  });

  it('portalSessionChange: cancelled, moved (the planned day, from / to), nothing else', () => {
    const base = { id: 9, groupId: 4, groupTeacherId: 1, teacherId: null, date: '2026-10-23', startTime: '10:00', state: 'scheduled' };
    expect(portalSessionChange(base, { ...base, state: 'cancelled' })).toEqual({
      kind: 'session.cancelled', studentIds: [], params: { sessionId: 9, groupId: 4, date: '2026-10-23' }, key: 'session.cancelled:9',
    });
    expect(portalSessionChange(base, { ...base, date: '2026-10-25', startTime: '15:30' })).toEqual({
      kind: 'session.moved', studentIds: [], params: { sessionId: 9, groupId: 4, date: '2026-10-23', from: '2026-10-23T10:00', to: '2026-10-25T15:30' },
      key: 'session.moved:9:2026-10-25T15:30',
    });
    expect(portalSessionChange(base, { ...base, teacherId: 5 })).toBeNull();
    expect(portalSessionChange({ ...base, state: 'cancelled' }, { ...base, state: 'cancelled', date: '2026-10-25' })).toBeNull();
    expect(portalSessionChange({ ...base, state: 'cancelled' }, base)).toBeNull();
  });
});
