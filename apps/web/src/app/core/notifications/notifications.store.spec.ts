import '@angular/compiler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API, type NotificationItem, type NotificationPoll } from '@ecms/shared';
import { NOTIF_TIMING, NotifEngine, SessionOverError, jwtExpMs, type NotifEngineDeps, type NotifReadChange } from './notifications.store';

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
let issued = 0;
const jwt = (expMs: number) => `${b64url({ alg: 'HS256' })}.${b64url({ sub: 7, exp: Math.floor(expMs / 1000), n: ++issued })}.sig`;

/** A server-sent event stream the test writes to. */
class FakeStream {
  private ctrl!: ReadableStreamDefaultController<Uint8Array>;
  readonly body = new ReadableStream<Uint8Array>({ start: (c) => void (this.ctrl = c) });
  done = false;
  send(text: string) {
    if (!this.done) this.ctrl.enqueue(new TextEncoder().encode(text));
  }
  event(name: string, data: unknown, id?: number) {
    this.send(`${id ? `id: ${id}\n` : ''}event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  }
  close() {
    if (this.done) return;
    this.done = true;
    this.ctrl.close();
  }
  fail(e: unknown) {
    if (this.done) return;
    this.done = true;
    this.ctrl.error(e);
  }
}

type Plan = 'stream' | 'reject' | number | { status: number; body: unknown };

const item = (id: number, extra: Partial<NotificationItem> = {}): NotificationItem => ({
  id, kind: 'payment.collected', category: 'money', severity: 'success', params: { student: 'S', amount: 100 }, link: `/m/payment/${id}`,
  createdAt: new Date().toISOString(), readAt: null, ...extra,
});

function harness(o: { tokenExpInMs?: number } = {}) {
  let token = jwt(Date.now() + (o.tokenExpInMs ?? 15 * 60_000));
  const plans: Plan[] = [];
  const streams: FakeStream[] = [];
  const fetches: { url: string; headers: Record<string, string> }[] = [];
  const polls: NotificationPoll[] = [];
  const order: string[] = [];
  const deps = {
    fetch: vi.fn(async (url: string, init: RequestInit) => {
      order.push('fetch');
      fetches.push({ url, headers: { ...(init.headers as Record<string, string>) } });
      const plan = plans.shift() ?? 'stream';
      if (plan === 'reject') throw new TypeError('Failed to fetch');
      if (typeof plan === 'number') return new Response(null, { status: plan });
      if (typeof plan === 'object') return new Response(JSON.stringify(plan.body), { status: plan.status, headers: { 'content-type': 'application/json' } });
      const s = new FakeStream();
      streams.push(s);
      init.signal?.addEventListener('abort', () => s.fail(new DOMException('The operation was aborted.', 'AbortError')));
      return new Response(s.body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }),
    token: () => token,
    refresh: vi.fn(async () => {
      order.push('refresh');
      token = jwt(Date.now() + 15 * 60_000);
    }),
    getJson: vi.fn(async (url: string): Promise<never> => {
      if (url.startsWith(API.notifications.poll)) return (polls.shift() ?? { items: [], unread: 0, lastId: 0 }) as never;
      if (url === API.notifications.badges) return { overdueStudents: 4, attendancePending: 1 } as never;
      if (url.startsWith(API.notifications.list)) return { items: [item(30, { readAt: null }), item(29)], nextBefore: null, unread: 9 } as never;
      throw new Error(`unexpected GET ${url}`);
    }),
    postJson: vi.fn(async (): Promise<never> => ({ unread: 3 }) as never),
    delete: vi.fn(async () => undefined),
    onLive: vi.fn(),
    onSessionOver: vi.fn(),
    random: () => 0.5, // no jitter
  } satisfies NotifEngineDeps;
  const engine = new NotifEngine(deps);
  const reads: NotifReadChange[] = [];
  engine.reads$.subscribe((r) => reads.push(r));
  const last = () => streams[streams.length - 1]!;
  return { engine, deps, plans, streams, fetches, polls, order, reads, last, token: () => token, setToken: (t: string) => (token = t) };
}

/** let fetch / stream promise chains settle (no timers move) */
async function flush() {
  for (let i = 0; i < 25; i++) await Promise.resolve();
}
async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-05T10:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('NotifEngine: connect', () => {
  it('refreshes a token that expires within a minute before connecting, then sends it', async () => {
    const h = harness({ tokenExpInMs: 30_000 });
    h.engine.start();
    await flush();
    expect(h.order.indexOf('refresh')).toBeGreaterThanOrEqual(0);
    expect(h.order.indexOf('refresh')).toBeLessThan(h.order.indexOf('fetch'));
    expect(h.fetches[0]).toEqual({
      url: API.notifications.stream,
      headers: { Accept: 'text/event-stream', Authorization: `Bearer ${h.token()}` },
    });
    expect(h.engine.connection()).toBe('connecting');
  });

  it('a token valid for longer is not refreshed; an unreadable one is used as is', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    expect(h.deps.refresh).not.toHaveBeenCalled();
    expect(jwtExpMs(h.token())).toBe(Math.floor((Date.now() + 15 * 60_000) / 1000) * 1000);
    expect(jwtExpMs('not.a-jwt')).toBeNull();
    expect(jwtExpMs(null)).toBeNull();
  });

  it('loads the menu badges on start', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    expect(h.engine.badges()).toEqual({ overdueStudents: 4, attendancePending: 1 });
  });

  it('hello: unread total, live; a notification counts and is presented once; a replay or a duplicate is not', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    h.last().event('hello', { unread: 2, lastId: 40 });
    await flush();
    expect(h.engine.connection()).toBe('live');
    expect(h.engine.unread()).toBe(2);

    h.last().event('notification', { item: item(41) }, 41);
    await flush();
    expect(h.engine.unread()).toBe(3);
    expect(h.deps.onLive).toHaveBeenCalledTimes(1);
    expect(h.engine.recent().map((i) => i.id)).toEqual([41]);

    h.last().event('notification', { item: item(41) }, 41); // the same id again
    h.last().event('notification', { item: item(39), replay: true }, 39); // missed while away: hello counted it
    await flush();
    expect(h.engine.unread()).toBe(3);
    expect(h.deps.onLive).toHaveBeenCalledTimes(1);
    expect(h.engine.recent().map((i) => i.id)).toEqual([41, 39]);
  });

  it('reconnects with Last-Event-ID = the newest id seen', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    h.last().event('hello', { unread: 0, lastId: 40 });
    h.last().event('notification', { item: item(44) }, 44);
    await flush();
    h.last().close(); // the server went away without a bye
    await flush();
    expect(h.engine.connection()).toBe('retrying');
    await advance(NOTIF_TIMING.backoffMs[0]);
    expect(h.fetches).toHaveLength(2);
    expect(h.fetches[1]!.headers['Last-Event-ID']).toBe('44');
  });
});

describe('NotifEngine: failures', () => {
  it('backs off 2 → 4 s, then polls after 3 failed attempts and retries the stream every 10 minutes', async () => {
    const h = harness();
    h.plans.push('reject', 'reject', 'reject', 'reject');
    h.engine.start();
    await flush();
    expect(h.fetches).toHaveLength(1);
    expect(h.engine.connection()).toBe('retrying');
    await advance(1_999);
    expect(h.fetches).toHaveLength(1);
    await advance(1);
    expect(h.fetches).toHaveLength(2);
    await advance(3_999);
    expect(h.fetches).toHaveLength(2);
    await advance(1);
    expect(h.fetches).toHaveLength(3);
    // third failure: polling at once, then every minute
    expect(h.engine.connection()).toBe('polling');
    const pollCalls = () => h.deps.getJson.mock.calls.filter(([u]) => String(u).startsWith(API.notifications.poll)).length;
    expect(pollCalls()).toBe(1);
    await advance(NOTIF_TIMING.pollMs);
    expect(pollCalls()).toBe(2);
    // the stream is tried again after 10 minutes (and fails: still polling)
    await advance(NOTIF_TIMING.streamRetryMs - NOTIF_TIMING.pollMs - 1);
    expect(h.fetches).toHaveLength(3);
    await advance(1);
    expect(h.fetches).toHaveLength(4);
    expect(h.engine.connection()).toBe('polling');
    expect(pollCalls()).toBe(11);
  });

  it('jitters the backoff by ±20%', async () => {
    const h = harness();
    h.deps.random = () => 0; // the shortest
    h.plans.push('reject');
    h.engine.start();
    await flush();
    await advance(1_599);
    expect(h.fetches).toHaveLength(1);
    await advance(1);
    expect(h.fetches).toHaveLength(2);
  });

  it('back on the stream: a hello ends polling', async () => {
    const h = harness();
    h.plans.push('reject', 'reject', 'reject');
    h.engine.start();
    await advance(6_000);
    expect(h.engine.connection()).toBe('polling');
    await advance(NOTIF_TIMING.streamRetryMs);
    h.last().event('hello', { unread: 1, lastId: 3 });
    await flush();
    expect(h.engine.connection()).toBe('live');
    const before = h.deps.getJson.mock.calls.length;
    for (let i = 0; i < 5; i++) {
      await advance(25_000);
      h.last().send(': ping\n\n');
    }
    expect(h.deps.getJson.mock.calls.length).toBe(before);
  });

  it('no hello within 10 s (a buffering proxy): polls at once', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    h.last().send(': ping\n\n');
    await advance(NOTIF_TIMING.helloMs);
    expect(h.engine.connection()).toBe('polling');
    expect(h.last().done).toBe(true); // aborted
    expect(h.deps.getJson).toHaveBeenCalledWith(`${API.notifications.poll}?after=0`);
  });

  it('503 stream_busy: polls meanwhile and tries the stream again after details.retryMs', async () => {
    const h = harness();
    h.plans.push({ status: 503, body: { code: 'stream_busy', details: { retryMs: 30_000, scope: 'tenant' } } });
    h.engine.start();
    await flush();
    expect(h.engine.connection()).toBe('polling');
    expect(h.deps.getJson).toHaveBeenCalledWith(`${API.notifications.poll}?after=0`);
    await advance(29_999);
    expect(h.fetches).toHaveLength(1);
    await advance(1);
    expect(h.fetches).toHaveLength(2);
    h.last().event('hello', { unread: 0, lastId: 0 });
    await flush();
    expect(h.engine.connection()).toBe('live');
  });

  it('a 423 (or a 503 without details) waits a minute', async () => {
    const h = harness();
    h.plans.push(423);
    h.engine.start();
    await flush();
    expect(h.engine.connection()).toBe('polling');
    await advance(NOTIF_TIMING.busyMs - 1);
    expect(h.fetches).toHaveLength(1);
    await advance(1);
    expect(h.fetches).toHaveLength(2);
  });

  it('a 401 forces a token refresh before the next attempt', async () => {
    const h = harness();
    h.plans.push(401);
    h.engine.start();
    await flush();
    expect(h.deps.refresh).not.toHaveBeenCalled();
    await advance(2_000);
    expect(h.deps.refresh).toHaveBeenCalledTimes(1);
    expect(h.fetches).toHaveLength(2);
  });

  it('the watchdog drops a stream silent for 60 s; heartbeats keep it alive', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    h.last().event('hello', { unread: 0, lastId: 0 });
    await flush();
    for (let i = 0; i < 4; i++) {
      await advance(25_000);
      h.last().send(': ping\n\n');
      await flush();
    }
    expect(h.fetches).toHaveLength(1);
    await advance(NOTIF_TIMING.watchdogMs);
    expect(h.streams[0]!.done).toBe(true);
    expect(h.engine.connection()).toBe('retrying');
    await advance(2_000);
    expect(h.fetches).toHaveLength(2);
  });

  it('the browser coming back online reconnects at once', async () => {
    const h = harness();
    h.plans.push('reject', 'reject');
    h.engine.start();
    await flush();
    await advance(2_000);
    expect(h.fetches).toHaveLength(2);
    h.engine.online();
    await flush();
    expect(h.fetches).toHaveLength(3);
  });

  it('the session ended (refresh refused): stops and reports it', async () => {
    const h = harness({ tokenExpInMs: 10_000 });
    h.deps.refresh.mockRejectedValueOnce(new SessionOverError());
    h.engine.start();
    await flush();
    expect(h.deps.onSessionOver).toHaveBeenCalledTimes(1);
    expect(h.deps.fetch).not.toHaveBeenCalled();
    expect(h.engine.connection()).toBe('off');
    expect(h.engine.isRunning).toBe(false);
  });

  it('concurrent requests share one refresh', async () => {
    const h = harness({ tokenExpInMs: 10_000 });
    h.engine.start(); // badges + stream at once
    await flush();
    expect(h.deps.refresh).toHaveBeenCalledTimes(1);
    expect(h.fetches).toHaveLength(1);
  });

  it('a refresh failing offline is retried with backoff, not a sign-out', async () => {
    const h = harness({ tokenExpInMs: 10_000 });
    h.deps.refresh.mockRejectedValueOnce(new TypeError('offline'));
    h.engine.start();
    await flush();
    expect(h.deps.onSessionOver).not.toHaveBeenCalled();
    expect(h.engine.connection()).toBe('retrying');
    await advance(2_000);
    expect(h.fetches).toHaveLength(1);
  });
});

describe('NotifEngine: server events', () => {
  it('reauth: refreshes the token, then reconnects with Last-Event-ID', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    h.last().event('hello', { unread: 0, lastId: 12 });
    await flush();
    const before = h.token();
    h.last().event('reauth', {});
    await flush();
    expect(h.deps.refresh).toHaveBeenCalledTimes(1);
    expect(h.streams[0]!.done).toBe(true);
    expect(h.fetches).toHaveLength(2);
    expect(h.fetches[1]!.headers).toMatchObject({ Authorization: `Bearer ${h.token()}`, 'Last-Event-ID': '12' });
    expect(h.token()).not.toBe(before);
  });

  it('reauth keeps what the store has (a password change on this device sends reauth, not signed_out)', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    h.last().event('hello', { unread: 2, lastId: 12 });
    h.last().event('notification', { item: item(13) }, 13);
    await flush();
    h.last().event('reauth', {});
    await flush();
    expect(h.engine.unread()).toBe(3);
    expect(h.engine.recent().map((i) => i.id)).toEqual([13]);
    expect(h.engine.badges()).toEqual({ overdueStudents: 4, attendancePending: 1 });
    expect(h.deps.onSessionOver).not.toHaveBeenCalled();
    h.last().event('hello', { unread: 3, lastId: 13 });
    await flush();
    expect(h.engine.connection()).toBe('live');
  });

  it('bye signed_out: stops, clears and ends the session (the next sign-in starts again)', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    h.last().event('hello', { unread: 4, lastId: 9 });
    h.last().event('bye', { reason: 'signed_out', retryMs: 0 });
    h.last().close();
    await flush();
    expect(h.deps.onSessionOver).toHaveBeenCalledTimes(1);
    expect(h.engine.connection()).toBe('off');
    expect(h.engine.unread()).toBe(0);
    await advance(10 * 60_000);
    expect(h.fetches).toHaveLength(1);
    h.engine.start();
    await flush();
    expect(h.fetches).toHaveLength(2);
    expect(h.fetches[1]!.headers['Last-Event-ID']).toBeUndefined();
  });

  it('bye suspended: stops connecting but keeps what the user saw; start() resumes from it', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    h.last().event('hello', { unread: 4, lastId: 9 });
    h.last().event('bye', { reason: 'suspended', retryMs: 0 });
    h.last().close();
    await advance(10 * 60_000);
    expect(h.fetches).toHaveLength(1);
    expect(h.engine.connection()).toBe('off');
    expect(h.engine.unread()).toBe(4);
    expect(h.deps.onSessionOver).not.toHaveBeenCalled();
    h.engine.start();
    await flush();
    expect(h.fetches[1]!.headers['Last-Event-ID']).toBe('9');
  });

  it('bye shutdown: reconnects after retryMs (+ up to 1 s)', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    h.last().event('hello', { unread: 0, lastId: 0 });
    h.last().event('bye', { reason: 'shutdown', retryMs: 3_000 });
    h.last().close();
    await flush();
    expect(h.engine.connection()).toBe('retrying');
    await advance(3_499);
    expect(h.fetches).toHaveLength(1);
    await advance(1);
    expect(h.fetches).toHaveLength(2);
  });

  it('bye limit: waits at least a minute and polls meanwhile', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    h.last().event('hello', { unread: 0, lastId: 5 });
    h.last().event('bye', { reason: 'limit', retryMs: 2_000 });
    h.last().close();
    await flush();
    expect(h.engine.connection()).toBe('polling');
    expect(h.deps.getJson).toHaveBeenCalledWith(`${API.notifications.poll}?after=5`);
    await advance(59_000);
    expect(h.fetches).toHaveLength(1);
    await advance(1_000);
    expect(h.fetches).toHaveLength(2);
  });

  it('a badges hint refetches the counts once, after 1 s + a random 0–5 s', async () => {
    const h = harness(); // random() = 0.5 → 2.5 s of jitter
    h.engine.start();
    await flush();
    const badgeCalls = () => h.deps.getJson.mock.calls.filter(([u]) => u === API.notifications.badges).length;
    expect(badgeCalls()).toBe(1);
    h.last().event('badges', {});
    h.last().event('badges', {});
    await flush();
    await advance(NOTIF_TIMING.badgesDebounceMs + 2_499);
    expect(badgeCalls()).toBe(1);
    await advance(1);
    expect(badgeCalls()).toBe(2);
  });

  it('a live «طلب التحاق جديد» (inquiry.new) refetches the badges (inquiriesNew) like a hint; other kinds do not', async () => {
    const h = harness(); // random() = 0.5 → 2.5 s of jitter
    h.engine.start();
    await flush();
    h.last().event('hello', { unread: 0, lastId: 40 });
    await flush();
    const badgeCalls = () => h.deps.getJson.mock.calls.filter(([u]) => u === API.notifications.badges).length;
    expect(badgeCalls()).toBe(1);
    h.last().event('notification', { item: item(41) }, 41);
    await flush();
    await advance(NOTIF_TIMING.badgesDebounceMs + 2_500);
    expect(badgeCalls()).toBe(1);
    const inquiry = item(42, { kind: 'inquiry.new', category: 'system', severity: 'info', params: { inquiryId: 7, name: 'يوسف', kind: 'registration' }, link: '/m/site-inquiry/7' });
    h.last().event('notification', { item: inquiry }, 42);
    await flush();
    await advance(NOTIF_TIMING.badgesDebounceMs + 2_500);
    expect(badgeCalls()).toBe(2);
    // a replay (counted by hello) is not live: no refetch
    h.last().event('notification', { item: { ...inquiry, id: 39 }, replay: true }, 39);
    await flush();
    await advance(NOTIF_TIMING.badgesDebounceMs + 2_500);
    expect(badgeCalls()).toBe(2);
  });

  it('never more than one badges request in flight: a hint meanwhile asks for one more after it', async () => {
    const h = harness();
    let release!: () => void;
    const pending = new Promise<void>((r) => (release = r));
    const real = h.deps.getJson.getMockImplementation()!;
    let open = 0;
    let most = 0;
    h.deps.getJson.mockImplementation(async (url: string) => {
      if (url !== API.notifications.badges) return real(url);
      most = Math.max(most, ++open);
      await pending;
      open--;
      return { overdueStudents: 1 } as never;
    });
    h.engine.start(); // the first request hangs
    await flush();
    h.last().event('badges', {});
    await advance(NOTIF_TIMING.badgesDebounceMs + NOTIF_TIMING.badgesJitterMs);
    expect(most).toBe(1);
    release();
    await flush();
    const badgeCalls = h.deps.getJson.mock.calls.filter(([u]) => u === API.notifications.badges).length;
    expect(badgeCalls).toBe(2);
    expect(most).toBe(1);
  });

  it('replay-marked frames (held while the stream opened, counted by hello) never change unread', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    h.last().event('hello', { unread: 3, lastId: 50 });
    h.last().event('notification', { item: item(49), replay: true }, 49);
    h.last().event('notification', { item: item(50), replay: true }, 50);
    await flush();
    expect(h.engine.unread()).toBe(3);
    expect(h.deps.onLive).not.toHaveBeenCalled();
    h.last().event('notification', { item: item(51) }, 51);
    await flush();
    expect(h.engine.unread()).toBe(4);
  });

  it('ignores an event that is not JSON and keeps the stream', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    h.last().send('event: hello\ndata: {oops\n\n');
    h.last().event('hello', { unread: 4, lastId: 1 });
    await flush();
    expect(h.engine.unread()).toBe(4);
  });
});

describe('NotifEngine: read state', () => {
  async function live() {
    const h = harness();
    h.engine.start();
    await flush();
    h.last().event('hello', { unread: 5, lastId: 0 });
    h.last().event('notification', { item: item(1) }, 1);
    h.last().event('notification', { item: item(2, { category: 'groups', kind: 'group.full' }) }, 2);
    await flush();
    return h;
  }

  it('a read event from another tab: known ids are counted locally, unknown ones refetch the true total', async () => {
    const h = await live();
    expect(h.engine.unread()).toBe(7);
    h.last().event('read', { ids: [1] });
    await flush();
    expect(h.engine.unread()).toBe(6);
    expect(h.engine.recent().find((i) => i.id === 1)!.readAt).not.toBeNull();
    expect(h.reads).toEqual([{ ids: [1] }]);
    h.last().event('read', { ids: [1, 999] });
    await flush();
    expect(h.engine.unread()).toBe(6);
    await advance(NOTIF_TIMING.syncDebounceMs);
    expect(h.deps.getJson).toHaveBeenCalledWith(`${API.notifications.list}?limit=${NOTIF_TIMING.recentPage}`);
    expect(h.engine.unread()).toBe(9);
  });

  it('read all: everything read, zero unread', async () => {
    const h = await live();
    h.last().event('read', { all: true });
    await flush();
    expect(h.engine.unread()).toBe(0);
    expect(h.engine.recent().every((i) => i.readAt)).toBe(true);
  });

  it('markRead is optimistic, posts, and takes the server total; the echo from the stream changes nothing', async () => {
    const h = await live();
    const p = h.engine.markRead(h.engine.recent().find((i) => i.id === 1)!);
    expect(h.engine.unread()).toBe(6);
    await p;
    expect(h.deps.postJson).toHaveBeenCalledWith(API.notifications.read(1), {});
    expect(h.engine.unread()).toBe(3);
    h.last().event('read', { ids: [1] });
    await flush();
    expect(h.engine.unread()).toBe(3);
  });

  it('markAllRead zeroes at once and posts; a category only reads that category', async () => {
    const h = await live();
    const p = h.engine.markAllRead();
    expect(h.engine.unread()).toBe(0);
    await p;
    expect(h.deps.postJson).toHaveBeenCalledWith(API.notifications.readAll, {});
    const h2 = await live();
    await h2.engine.markAllRead('groups');
    expect(h2.deps.postJson).toHaveBeenCalledWith(API.notifications.readAll, { category: 'groups' });
    expect(h2.engine.recent().find((i) => i.id === 1)!.readAt).toBeNull();
    expect(h2.engine.recent().find((i) => i.id === 2)!.readAt).not.toBeNull();
  });

  it('remove: deletes, drops it from the list and the unread total', async () => {
    const h = await live();
    await h.engine.remove(h.engine.recent().find((i) => i.id === 2)!);
    expect(h.deps.delete).toHaveBeenCalledWith(API.notifications.remove(2));
    expect(h.engine.recent().map((i) => i.id)).toEqual([1]);
    expect(h.engine.unread()).toBe(6);
  });

  it('loadRecent merges the server page (deduplicated) and takes its unread total', async () => {
    const h = await live();
    await h.engine.loadRecent();
    expect(h.engine.recent().map((i) => i.id)).toEqual([30, 29, 2, 1]);
    expect(h.engine.unread()).toBe(9);
    expect(h.engine.recentLoaded()).toBe(true);
  });
});

describe('NotifEngine: polling', () => {
  it('the first poll catches up silently; later polls present new items once, also against the stream', async () => {
    const h = harness();
    h.plans.push('reject', 'reject', 'reject');
    h.polls.push(
      { items: [item(1), item(2)], unread: 2, lastId: 2 },
      { items: [item(3)], unread: 3, lastId: 3 },
    );
    h.engine.start();
    await advance(6_000);
    expect(h.engine.connection()).toBe('polling');
    expect(h.deps.getJson).toHaveBeenCalledWith(`${API.notifications.poll}?after=0`);
    expect(h.deps.onLive).not.toHaveBeenCalled();
    expect(h.engine.unread()).toBe(2);
    await advance(NOTIF_TIMING.pollMs);
    expect(h.deps.getJson).toHaveBeenCalledWith(`${API.notifications.poll}?after=2`);
    expect(h.deps.onLive).toHaveBeenCalledTimes(1);
    expect(h.deps.onLive.mock.calls[0]![0].id).toBe(3);
    expect(h.engine.unread()).toBe(3);
    // the stream comes back and replays 3 again: not presented twice
    await advance(NOTIF_TIMING.streamRetryMs);
    expect(h.fetches.at(-1)!.headers['Last-Event-ID']).toBe('3');
    h.last().event('hello', { unread: 3, lastId: 3 });
    h.last().event('notification', { item: item(3) }, 3);
    await flush();
    expect(h.deps.onLive).toHaveBeenCalledTimes(1);
  });
});

describe('NotifEngine: stop', () => {
  it('aborts the stream, clears the user\'s data and ignores a stale stream', async () => {
    const h = harness();
    h.engine.start();
    await flush();
    const s = h.last();
    s.event('hello', { unread: 3, lastId: 9 });
    await flush();
    h.engine.stop();
    expect(s.done).toBe(true);
    expect(h.engine.connection()).toBe('off');
    expect(h.engine.unread()).toBe(0);
    expect(h.engine.badges()).toEqual({});
    await advance(30 * 60_000);
    expect(h.fetches).toHaveLength(1);
    // a new sign-in starts fresh: no Last-Event-ID of the previous user
    h.engine.start();
    await flush();
    expect(h.fetches[1]!.headers['Last-Event-ID']).toBeUndefined();
  });
});

describe('NotifEngine: the Phase 5 events (chat, wa_status)', () => {
  it('passes the inbox\'s chat hints and the send chips\' statuses on, touching nothing else; a malformed one is dropped', async () => {
    const h = harness();
    const chats: unknown[] = [];
    const statuses: unknown[] = [];
    h.engine.chat$.subscribe((e) => chats.push(e));
    h.engine.waStatus$.subscribe((e) => statuses.push(e));
    h.engine.start();
    await flush();
    h.last().event('hello', { unread: 2, lastId: 12 });
    await flush();
    h.last().event('chat', { c: 4, k: 'message', extra: 'ignored' });
    h.last().event('chat', { c: 'x' });
    h.last().event('wa_status', { messageId: 7, logId: 3, status: 'delivered' });
    h.last().event('wa_status', { messageId: 8, status: 'read' });
    h.last().event('wa_status', { status: 'read' });
    await flush();
    expect(chats).toEqual([{ c: 4, k: 'message' }]);
    expect(statuses).toEqual([{ messageId: 7, logId: 3, status: 'delivered' }, { messageId: 8, logId: null, status: 'read' }]);
    expect(h.engine.unread()).toBe(2);
    expect(h.engine.connection()).toBe('live');
    expect(h.deps.onLive).not.toHaveBeenCalled();
    h.engine.stop();
  });
});
