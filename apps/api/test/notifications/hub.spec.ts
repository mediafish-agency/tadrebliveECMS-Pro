/**
 * NotificationHub without a server or a database: per-user / center / process caps, backpressure (64 KB), held
 * frames until ready, the heartbeat / reauth ticker, closing (bye + retryMs), badge debounce; the bus's coalescing
 * and the capacity thresholds.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NotificationItem, NotifStreamEvent } from '@ecms/shared';
import type { TenantRecord } from '../../src/db/types.js';
import { NotificationHub, retryMsFor, type StreamSink } from '../../src/modules/notifications/hub.js';
import { coalesce, COALESCE_OVER } from '../../src/modules/notifications/bus.js';
import { capacityCrossings, lowSeatsThreshold } from '../../src/modules/notifications/events.js';
import type { NotifEvent } from '../../src/modules/notifications/deliver.js';

class FakeSink implements StreamSink {
  chunks: string[] = [];
  ended = false;
  destroyed = false;
  /** bytes the "client" has not read yet */
  writableLength = 0;
  stuck = false;
  get writableFinished(): boolean {
    return this.ended && this.writableLength === 0;
  }
  write(chunk: string): boolean {
    if (this.ended) throw new Error('write after end');
    this.chunks.push(chunk);
    if (this.stuck) this.writableLength += chunk.length;
    return true;
  }
  end(): void {
    this.ended = true;
  }
  destroy(): void {
    this.destroyed = true;
  }
  /** parsed events written so far */
  events(): NotifStreamEvent[] {
    return this.chunks.join('').split('\n\n').filter((f) => f.trim() && !f.startsWith(':')).map((f) => {
      const lines = f.split('\n');
      const get = (k: string) => lines.find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2);
      return { event: get('event'), data: JSON.parse(get('data') ?? 'null'), ...(get('id') ? { id: get('id') } : {}) } as NotifStreamEvent;
    });
  }
  pings(): number {
    return this.chunks.filter((c) => c === ': ping\n\n').length;
  }
}

const tenant = (id: number) => ({ id, slug: `t${id}`, dbName: `ecms_t_t${id}`, status: 'active', schemaVersion: 6 }) as TenantRecord;
const NOW = 1_800_000_000_000;
const item = (id: number): NotificationItem => ({
  id, kind: 'payment.collected', category: 'money', severity: 'success', params: {}, link: null, createdAt: new Date(NOW).toISOString(), readAt: null,
});

function hub(o: Partial<ConstructorParameters<typeof NotificationHub>[0]> = {}) {
  return new NotificationHub({ now: () => NOW, random: () => 0.5, ...o });
}

function open(h: NotificationHub, t: number, userId: number, expiresAt = NOW + 15 * 60_000) {
  const sink = new FakeSink();
  const r = h.open({ tenant: tenant(t), userId, tokenVersion: 0, expiresAt, sink });
  if (r.ok) h.ready(r.stream);
  return { r, sink };
}

afterEach(() => vi.useRealTimers());

describe('NotificationHub caps', () => {
  it('a 5th stream of a user closes the oldest with bye limit (center / process totals unchanged)', () => {
    const h = hub();
    const first = open(h, 1, 7);
    for (let i = 0; i < 3; i++) open(h, 1, 7);
    expect(h.streams(1, 7)).toHaveLength(4);
    const fifth = open(h, 1, 7);
    expect(fifth.r.ok && fifth.r.evicted).toBeTruthy();
    expect(first.sink.events()).toEqual([{ event: 'bye', data: { reason: 'limit', retryMs: retryMsFor('limit') } }]);
    expect(first.sink.ended).toBe(true);
    expect(h.streams(1, 7)).toHaveLength(4);
    expect(h.size).toBe(4);
  });

  it('a full center or process refuses (the controller answers 503 stream_busy)', () => {
    const h = hub({ perTenant: 3, perProcess: 5 });
    for (let u = 1; u <= 3; u++) open(h, 1, u);
    expect(open(h, 1, 99).r).toEqual({ ok: false, reason: 'tenant' });
    open(h, 2, 1);
    open(h, 2, 2);
    expect(open(h, 3, 1).r).toEqual({ ok: false, reason: 'process' });
    // a user at the per-user cap still swaps streams in a full center
    const one = hub({ perUser: 1, perTenant: 1 });
    open(one, 1, 5);
    expect(open(one, 1, 5).r.ok).toBe(true);
  });
});

describe('NotificationHub delivery', () => {
  it('publish reaches only the recipients\' streams; frames carry id / event / data', () => {
    const h = hub();
    const a = open(h, 1, 1);
    const b = open(h, 1, 2);
    const other = open(h, 2, 1);
    h.publish(1, [{ userId: 1, item: item(10) }]);
    expect(a.sink.chunks.join('')).toBe(`id: 10\nevent: notification\ndata: ${JSON.stringify({ item: item(10) })}\n\n`);
    expect(b.sink.chunks).toEqual([]);
    expect(other.sink.chunks).toEqual([]);
    h.read(1, 2, { all: true });
    expect(b.sink.events()).toEqual([{ event: 'read', data: { all: true } }]);
  });

  it('holds frames until ready and skips the notifications the replay already sent', () => {
    const h = hub();
    const sink = new FakeSink();
    const r = h.open({ tenant: tenant(1), userId: 1, tokenVersion: 0, expiresAt: NOW + 900_000, sink });
    if (!r.ok) throw new Error('not opened');
    h.publish(1, [{ userId: 1, item: item(5) }, { userId: 1, item: item(6) }]);
    expect(sink.chunks).toEqual([]);
    sink.write('event: hello\ndata: {"unread":1,"lastId":5}\n\n');
    h.ready(r.stream, new Set([5]));
    expect(sink.events().map((e) => [e.event, e.id])).toEqual([['hello', undefined], ['notification', '6']]);
  });

  it('backpressure: a stream with more than 64 KB unsent is dropped with bye slow (and destroyed later)', () => {
    vi.useFakeTimers();
    const h = hub();
    const s = open(h, 1, 1);
    s.sink.stuck = true;
    const big = { ...item(1), params: { blob: 'x'.repeat(20_000) } };
    for (let i = 0; i < 3; i++) h.publish(1, [{ userId: 1, item: { ...big, id: i + 1 } }]);
    expect(h.streams(1, 1)).toHaveLength(1);
    h.publish(1, [{ userId: 1, item: { ...big, id: 4 } }]);
    expect(h.streams(1, 1)).toHaveLength(0);
    expect(s.sink.events().at(-1)).toEqual({ event: 'bye', data: { reason: 'slow', retryMs: 5000 } });
    expect(s.sink.ended).toBe(true);
    vi.advanceTimersByTime(5_000);
    expect(s.sink.destroyed).toBe(true);
  });

  it('tick: ping to live streams; reauth + end within 60 s of the token expiry', () => {
    const h = hub();
    const fresh = open(h, 1, 1, NOW + 10 * 60_000);
    const soon = open(h, 1, 2, NOW + 59_000);
    h.tick(NOW);
    expect(fresh.sink.pings()).toBe(1);
    expect(fresh.sink.ended).toBe(false);
    expect(soon.sink.events()).toEqual([{ event: 'reauth', data: {} }]);
    expect(soon.sink.ended).toBe(true);
    expect(h.size).toBe(1);
  });

  it('closeAll: bye shutdown with a 3–15 s jittered retry; closeTenant: bye suspended, no retry', () => {
    const h = new NotificationHub({ now: () => NOW, random: () => 0.999 });
    const a = open(h, 1, 1);
    const b = open(h, 2, 1);
    expect(h.closeTenant(2)).toBe(1);
    expect(b.sink.events()).toEqual([{ event: 'bye', data: { reason: 'suspended', retryMs: 0 } }]);
    expect(h.closeAll()).toBe(1);
    const bye = a.sink.events()[0]!;
    expect(bye.event).toBe('bye');
    expect((bye.data as { retryMs: number }).retryMs).toBeGreaterThanOrEqual(3000);
    expect((bye.data as { retryMs: number }).retryMs).toBeLessThanOrEqual(15000);
    expect(retryMsFor('shutdown', () => 0)).toBe(3000);
    expect(h.size).toBe(0);
  });

  it('shutdown: a stream not flushed within the grace has its socket destroyed; new streams are refused until resume', () => {
    vi.useFakeTimers();
    const h = hub({ shutdownGraceMs: 200 });
    const stuck = open(h, 1, 1);
    stuck.sink.stuck = true;
    stuck.sink.writableLength = 10; // the client stopped reading
    const fine = open(h, 1, 2);
    h.closeAll();
    expect([stuck.sink.ended, fine.sink.ended]).toEqual([true, true]);
    vi.advanceTimersByTime(199);
    expect(stuck.sink.destroyed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(stuck.sink.destroyed).toBe(true);
    expect(fine.sink.destroyed).toBe(false); // flushed: its socket may already serve another request
    expect(open(h, 1, 3).r).toEqual({ ok: false, reason: 'closing' });
    h.resume();
    expect(open(h, 1, 3).r.ok).toBe(true);
  });

  it('a stream whose client left is forgotten without writing', () => {
    const h = hub();
    const s = open(h, 1, 1);
    h.drop(s.r.ok ? s.r.stream : (undefined as never));
    h.publish(1, [{ userId: 1, item: item(1) }]);
    expect(s.sink.chunks).toEqual([]);
    expect(h.size).toBe(0);
  });

  it('badges: one event per center per debounce window', () => {
    vi.useFakeTimers();
    const h = hub({ badgesDebounceMs: 10_000 });
    const s = open(h, 1, 1);
    const seen: number[] = [];
    h.onBadges((t) => seen.push(t));
    h.badges(1);
    h.badges(1);
    vi.advanceTimersByTime(9_999);
    expect(s.sink.events()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(s.sink.events()).toEqual([{ event: 'badges', data: {} }]);
    expect(seen).toEqual([1]);
    h.badges(1);
    vi.advanceTimersByTime(10_000);
    expect(s.sink.events()).toHaveLength(2);
  });
});

describe('NotificationHub: counted once, hints to whom they concern', () => {
  it('notifications hello already counted (id <= lastId) go out as replays, held or published later', () => {
    const h = hub();
    const sink = new FakeSink();
    const r = h.open({ tenant: tenant(1), userId: 1, tokenVersion: 0, expiresAt: NOW + 900_000, sink });
    if (!r.ok) throw new Error('not opened');
    h.publish(1, [{ userId: 1, item: item(5) }, { userId: 1, item: item(7) }]); // held during the opening
    h.ready(r.stream, new Set(), 6);
    h.publish(1, [{ userId: 1, item: item(6) }, { userId: 1, item: item(8) }]);
    expect(sink.events().map((e) => [e.id, (e.data as { replay?: boolean }).replay ?? false])).toEqual([
      ['5', true], ['7', false], ['6', true], ['8', false],
    ]);
  });

  it('a badge hint reaches only the streams whose user sees that badge', () => {
    vi.useFakeTimers();
    const h = hub({ badgesDebounceMs: 10 });
    const mk = (userId: number, see: { money: boolean; attendance: boolean; teacherId: number | null }) => {
      const sink = new FakeSink();
      const r = h.open({ tenant: tenant(1), userId, tokenVersion: 0, expiresAt: NOW + 900_000, sink, see });
      if (r.ok) h.ready(r.stream);
      return sink;
    };
    const accountant = mk(1, { money: true, attendance: false, teacherId: null });
    const assistant = mk(2, { money: false, attendance: true, teacherId: null });
    const teacher9 = mk(3, { money: false, attendance: true, teacherId: 9 });
    const teacher3 = mk(4, { money: false, attendance: true, teacherId: 3 });
    const got = () => [accountant, assistant, teacher9, teacher3].map((x) => x.events().length);
    h.badges(1, { money: true });
    vi.advanceTimersByTime(10);
    expect(got()).toEqual([1, 0, 0, 0]);
    h.badges(1, { attendance: [9, null] });
    vi.advanceTimersByTime(10);
    expect(got()).toEqual([1, 1, 1, 0]);
    h.badges(1, { money: true }); // merged within one window: one event each
    h.badges(1, { attendance: [3] });
    vi.advanceTimersByTime(10);
    expect(got()).toEqual([2, 2, 1, 1]);
  });

  it('badge counts: one computation per center and scope at a time; an invalidation during it is not cached over', async () => {
    const { cachedBadge, invalidateBadgeCache } = await import('../../src/modules/notifications/badge-cache.js');
    let calls = 0;
    let release!: (n: number) => void;
    const compute = () => { calls++; return new Promise<number>((r) => (release = r)); };
    const a = cachedBadge(77, 'overdue', compute);
    const b = cachedBadge(77, 'overdue', compute);
    expect(calls).toBe(1);
    release(5);
    expect([await a, await b]).toEqual([5, 5]);
    expect(await cachedBadge(77, 'overdue', compute)).toBe(5); // cached
    expect(calls).toBe(1);
    invalidateBadgeCache(77);
    const c = cachedBadge(77, 'overdue', compute);
    invalidateBadgeCache(77); // a write committed while counting
    release(6);
    expect(await c).toBe(6);
    const d = cachedBadge(77, 'overdue', compute);
    expect(calls).toBe(3); // the stale count was not cached
    release(7);
    expect(await d).toBe(7);
  });
});

describe('coalescing', () => {
  const ev = (kind: NotifEvent['kind'], audience: NotifEvent['audience'], n: number): NotifEvent => ({ kind, audience, params: { n }, dedupeKey: `k${n}` });

  it(`more than ${COALESCE_OVER} events of one kind for one audience become one summary with params.count`, () => {
    // a bulk edit of five sessions of the same teacher: one summary, scoped to that teacher
    const sameTeacher = [1, 2, 3, 4, 5].map((n) => ({ ev: ev('session.cancelled', { teacherIds: [3], scope: { sessionId: n, teacherIds: [3] } }, n), actorId: 1 }));
    expect(coalesce(sameTeacher.map((e) => ({ ...e, ev: { ...e.ev, dedupeKey: null } })))).toEqual([{
      actorId: 1,
      ev: { kind: 'session.cancelled', audience: { teacherIds: [3], scope: { teacherIds: [3] } }, params: { count: 5 }, link: '/notifications', ref: { summary: true } },
    }]);
    // scopes that do not name their teachers: different sessions stay apart
    const unnamed = [1, 2, 3, 4, 5].map((n) => ({ ev: { ...ev('session.cancelled', { perms: ['session:update'], scope: { sessionId: n } }, n), dedupeKey: null }, actorId: 1 }));
    expect(coalesce(unnamed)).toHaveLength(5);
    // once-only events (dedupe key) are never merged
    expect(coalesce(sameTeacher)).toHaveLength(5);
  });

  it('exactly the threshold stays as is; other kinds / audiences / actors are kept apart', () => {
    const three = [1, 2, 3].map((n) => ({ ev: { ...ev('payment.collected', { perms: ['report:finance'] }, n), dedupeKey: null }, actorId: 2 }));
    const other = [{ ev: { ...ev('payment.voided', { perms: ['report:finance'] }, 9), dedupeKey: null }, actorId: 2 }];
    const byOther = [{ ev: { ...ev('payment.collected', { perms: ['report:finance'] }, 10), dedupeKey: null }, actorId: 5 }];
    expect(coalesce([...three, ...other, ...byOther])).toHaveLength(5);
    const four = [...three, { ev: { ...ev('payment.collected', { perms: ['report:finance'] }, 4), dedupeKey: null }, actorId: 2 }];
    expect(coalesce(four)).toEqual([expect.objectContaining({ ev: expect.objectContaining({ kind: 'payment.collected', params: { count: 4 } }) })]);
  });
});

describe('capacity thresholds', () => {
  it('fires only when a threshold is crossed', () => {
    expect(lowSeatsThreshold(20)).toBe(2);
    expect(lowSeatsThreshold(50)).toBe(5);
    expect(capacityCrossings(20, 1, 0, 0)).toEqual(['full']);
    expect(capacityCrossings(20, 0, 0, 2)).toEqual(['waitlist']); // already full: only the waitlist
    expect(capacityCrossings(20, 3, 2, 0)).toEqual(['low']);
    expect(capacityCrossings(20, 2, 1, 0)).toEqual([]); // already low
    expect(capacityCrossings(20, 10, 5, 0)).toEqual([]);
    expect(capacityCrossings(20, 5, 0, 1)).toEqual(['full', 'waitlist']);
  });
});
