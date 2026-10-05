/**
 * GET /api/notifications/stream through a real Nest HTTP server on an ephemeral port (the real auth guards, the
 * notifications, billing and users modules; the request context is injected like the tenancy middleware does), read
 * with fetch like the web client:
 *  - 401 JSON without a token; `hello` first;
 *  - a payment collected by user A reaches B live (and the REST list / read-all agree);
 *  - Last-Event-ID replays what was missed (`replay: true`);
 *  - a 5th stream of a user closes the oldest (`bye limit`);
 *  - `reauth` near the token's expiry;
 *  - a password changed or reset → `reauth` (the client's refresh decides): the device that changed its own password
 *    reconnects with its new token and the bell keeps working; a deactivated account → `bye signed_out`; a settings
 *    change → nothing;
 *  - ids and cursors out of range answer 422 (never 500); the poll cursor never skips a notification;
 *  - no pool connection is checked out while the streams are idle;
 *  - app.close() with streams open AND a slow ordinary request in flight: the request completes (200), the streams
 *    get `bye shutdown`, and the close finishes within 5 s (no forceCloseConnections: requests drain, streams end).
 */
import '../core/test-env.js';
import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { Controller, Get } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { NotifStreamEvent } from '@ecms/shared';
import { configureApp } from '../../src/core/http/app-setup.js';
import { runWithContext, tdb, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { AuthModule } from '../../src/auth/auth.module.js';
import { Public } from '../../src/auth/decorators.js';
import { TokenService } from '../../src/auth/token.service.js';
import { hashPassword } from '../../src/auth/password.js';
import { invalidateUserCache } from '../../src/auth/user-cache.js';
import { pg } from '../../src/db/pg.js';
import * as platformSchema from '../../src/db/platform.schema.js';
import type { PlatformDb } from '../../src/db/types.js';
import { BillingModule } from '../../src/modules/billing/billing.module.js';
import { notificationHub } from '../../src/modules/notifications/hub.js';
import { NotificationsModule } from '../../src/modules/notifications/notifications.module.js';
import { UsersModule } from '../../src/modules/users/users.module.js';
import { SettingsModule } from '../../src/modules/settings/settings.module.js';
import { devTenantDb, withTenant } from '../helpers/tenant-ctx.js';
import { DB_NAME, TEST_TENANT, keepActive, mkStudent, mkUser, openNotifDb, type TestUser } from './fixtures.js';

const { up, end } = await openNotifDb();
const { db, pool } = devTenantDb(DB_NAME);
const platformPool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: 'ecms_platform', max: 1 });
const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
const audience = `t:${TEST_TENANT.id}`;

/** Test-only: an ordinary request that takes a while (a slow query), to prove app.close() lets it finish. */
@Controller('api/test-slow')
class SlowController {
  @Get()
  @Public()
  async slow(): Promise<{ ok: true }> {
    await tdb().execute(sql`select pg_sleep(1.2)`);
    return { ok: true };
  }
}

let app: NestExpressApplication | undefined;
let base = '';
const need = (t: TestContext) => { if (!app) t.skip(); };

/* ------------------------------------------------------------------ an SSE reader over fetch */

interface Reader {
  status: number;
  contentType: string | null;
  events: NotifStreamEvent[];
  /** resolves when the server ended the stream */
  ended: Promise<void>;
  isEnded: () => boolean;
  next: (pred?: (e: NotifStreamEvent) => boolean, timeoutMs?: number) => Promise<NotifStreamEvent>;
  close: () => void;
  json?: unknown;
}

function parseFrame(frame: string): NotifStreamEvent | null {
  const lines = frame.split('\n').filter((l) => !l.startsWith(':'));
  if (!lines.length) return null;
  const get = (k: string) => lines.find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2);
  const event = get('event');
  if (!event) return null;
  const id = get('id');
  return { event, data: JSON.parse(get('data') ?? 'null'), ...(id ? { id } : {}) } as NotifStreamEvent;
}

async function openStream(token: string | null, lastEventId?: number): Promise<Reader> {
  const ac = new AbortController();
  const headers: Record<string, string> = {};
  if (token) headers['authorization'] = `Bearer ${token}`;
  if (lastEventId) headers['last-event-id'] = String(lastEventId);
  const res = await fetch(`${base}/api/notifications/stream`, { headers, signal: ac.signal });
  const events: NotifStreamEvent[] = [];
  let done = false;
  const waker: { fn: (() => void) | null } = { fn: null };
  const reader: Reader = {
    status: res.status, contentType: res.headers.get('content-type'), events, ended: Promise.resolve(), isEnded: () => done,
    close: () => ac.abort(),
    async next(pred = () => true, timeoutMs = 3000) {
      const deadline = Date.now() + timeoutMs;
      let seen = 0;
      for (;;) {
        for (; seen < events.length; seen++) {
          const e = events[seen]!;
          if (pred(e)) {
            events.splice(seen, 1);
            return e;
          }
        }
        if (done) throw new Error(`stream ended without the event (got ${JSON.stringify(events)})`);
        const left = deadline - Date.now();
        if (left <= 0) throw new Error(`timeout waiting for an event (got ${JSON.stringify(events)})`);
        await new Promise<void>((r) => {
          waker.fn = r;
          setTimeout(r, left);
        });
      }
    },
  };
  if (!res.ok || !res.body) {
    reader.json = await res.json().catch(() => null);
    done = true;
    return reader;
  }
  const body = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  reader.ended = (async () => {
    try {
      for (;;) {
        const { value, done: d } = await body.read();
        if (d) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const ev = parseFrame(buf.slice(0, i));
          buf = buf.slice(i + 2);
          if (ev) events.push(ev);
          waker.fn?.();
        }
      }
    } catch {
      // aborted
    } finally {
      done = true;
      waker.fn?.();
    }
  })();
  return reader;
}

const sign = (u: TestUser, expiresInSec?: number) => expiresInSec
  ? new JwtService({ secret: process.env['JWT_SECRET'] }).signAsync({ ver: u.actor.tokenVersion }, { subject: String(u.id), audience, expiresIn: expiresInSec, algorithm: 'HS256' })
  : tokens.signAccess(u.id, u.actor.tokenVersion, audience);

async function call(method: string, path: string, token: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  const res = await fetch(base + path, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

const checkedOut = () => pool.totalCount - pool.idleCount + pool.waitingCount;

/* ------------------------------------------------------------------ the app */

let secretary: TestUser;
let accountant: TestUser;
let admin: TestUser;
let student: number;

beforeAll(async () => {
  if (!up) return;
  secretary = await mkUser(db, ['secretary'], { session: true });
  accountant = await mkUser(db, ['accountant'], { session: true });
  admin = await mkUser(db, ['admin'], { session: true });
  student = await mkStudent(db);
  const moduleRef = await Test.createTestingModule({
    imports: [AuthModule, NotificationsModule, BillingModule, UsersModule, SettingsModule],
    controllers: [SlowController],
  }).compile();
  // as in main.ts: no forceCloseConnections (requests in flight must drain); configureApp installs the drain
  app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  // the request context, as the tenancy middleware builds it for a center host
  app.use((req: { ecms?: ReqCtx; ip?: string }, _res: unknown, next: () => void) => {
    const c: ReqCtx = {
      kind: 'tenant', tenant: TEST_TENANT, db, lang: 'ar', host: 'test.ecms.localhost', ip: req.ip,
      platformDb: drizzle({ client: platformPool, schema: platformSchema, casing: 'snake_case' }) as PlatformDb,
    };
    req.ecms = c;
    runWithContext(c, next);
  });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close().catch(() => undefined);
  await pool.end();
  await platformPool.end();
  await end();
});

describe('notification stream (SSE over fetch)', () => {
  keepActive(db, () => [secretary, accountant, admin]);
  it('401 JSON without a token; with one: event-stream headers and hello first', async (t) => {
    need(t);
    const anon = await openStream(null);
    expect(anon.status).toBe(401);
    expect(anon.json).toMatchObject({ code: 'unauthenticated' });

    const s = await openStream(await sign(accountant));
    expect(s.status).toBe(200);
    expect(s.contentType).toContain('text/event-stream');
    const hello = await s.next();
    expect(hello.event).toBe('hello');
    expect(hello.data).toEqual({ unread: expect.any(Number), lastId: expect.any(Number) });
    s.close();
  });

  it("a payment by A reaches B live; REST list / read-all agree; Last-Event-ID replays what was missed", async (t) => {
    need(t);
    // B is an accountant: other spec files' payments (running in parallel on the same DB) reach B too, so only
    // this student's payments are looked at and counts are lower bounds
    type Item = { id: number; kind: string; params: Record<string, unknown>; link: string };
    const mine = (e: NotifStreamEvent) => e.event === 'notification' && (e.data as { item: Item }).item.params['studentId'] === student;
    const tokenB = await sign(accountant);
    const b = await openStream(tokenB);
    const hello = await b.next((e) => e.event === 'hello');
    const unread0 = (hello.data as { unread: number }).unread;

    const pay = await call('POST', '/api/payments', await sign(secretary), { studentId: student, amount: 75, method: 'cash' });
    expect(pay.status).toBe(201);
    const live = await b.next(mine);
    const item = (live.data as { item: Item }).item;
    expect(live.id).toBe(String(item.id));
    expect(item).toMatchObject({ kind: 'payment.collected', link: `/m/payment/${(pay.json as { paymentId: number }).paymentId}`, params: { amount: 75 } });
    expect((live.data as { replay?: boolean }).replay).toBeUndefined();

    const list = await call('GET', `/api/notifications?limit=1&before=${item.id + 1}`, tokenB);
    expect(list.json).toMatchObject({ items: [{ id: item.id, readAt: null }] });
    expect((list.json as { unread: number }).unread).toBeGreaterThanOrEqual(unread0 + 1);
    const badges = await call('GET', '/api/notifications/badges', tokenB);
    expect(badges.json).toMatchObject({ unread: expect.any(Number), overdueStudents: expect.any(Number) });
    expect(badges.json).not.toHaveProperty('attendancePending'); // the accountant does not mark attendance

    // B goes offline; two more payments; B reconnects with the last id it saw
    b.close();
    const p2 = await call('POST', '/api/payments', await sign(secretary), { studentId: student, amount: 10, method: 'cash' });
    const p3 = await call('POST', '/api/payments', await sign(secretary), { studentId: student, amount: 20, method: 'cash' });
    expect([p2.status, p3.status]).toEqual([201, 201]);
    const again = await openStream(tokenB, item.id);
    expect((await again.next()).event).toBe('hello');
    // what was missed, oldest first, as replays (the cursor overlap may send the last one seen again: the client dedupes)
    const replays: NotifStreamEvent[] = [];
    while (!replays.some((e) => (e.data as { item: Item }).item.params['amount'] === 20)) replays.push(await again.next(mine));
    expect(replays.every((e) => (e.data as { replay?: boolean }).replay === true)).toBe(true);
    expect(replays.map((e) => (e.data as { item: Item }).item.params['amount']).filter((a) => a !== 75)).toEqual([10, 20]);

    // read-all in another tab: this stream hears it
    const readAll = await call('POST', '/api/notifications/read-all', tokenB, {});
    expect(readAll.status).toBe(200);
    expect(readAll.json).toEqual({ unread: expect.any(Number) });
    expect((await again.next((e) => e.event === 'read')).data).toEqual({ all: true });
    const page = await call('GET', `/api/notifications?limit=1&before=${item.id + 1}`, tokenB);
    expect(page.json).toMatchObject({ items: [{ id: item.id, readAt: expect.any(String) }] });
    again.close();
  });

  it('a 5th stream of the same user closes the oldest with bye limit', async (t) => {
    need(t);
    const token = await sign(admin);
    const streams: Reader[] = [];
    for (let i = 0; i < 4; i++) {
      const s = await openStream(token);
      await s.next((e) => e.event === 'hello');
      streams.push(s);
    }
    const fifth = await openStream(token);
    await fifth.next((e) => e.event === 'hello');
    const bye = await streams[0]!.next((e) => e.event === 'bye');
    expect(bye.data).toMatchObject({ reason: 'limit' });
    await streams[0]!.ended;
    expect(notificationHub().streams(TEST_TENANT.id, admin.id)).toHaveLength(4);
    for (const s of [...streams, fifth]) s.close();
  });

  it('reauth near the token expiry (at connect, and from the heartbeat)', async (t) => {
    need(t);
    const short = await openStream(await sign(accountant, 30));
    expect((await short.next()).event).toBe('hello');
    expect((await short.next()).event).toBe('reauth');
    await short.ended;

    const s = await openStream(await sign(accountant, 120));
    await s.next((e) => e.event === 'hello');
    notificationHub().tick(Date.now()); // 2 min left: a ping only
    notificationHub().tick(Date.now() + 61_000); // < 60 s left
    expect((await s.next((e) => e.event === 'reauth')).event).toBe('reauth');
    await s.ended;
  });

  it('a settings change leaves the stream alone; a reset password → reauth; a deactivated account → bye signed_out', async (t) => {
    need(t);
    const target = await mkUser(db, ['secretary'], { session: true });
    const token = await sign(target);
    const s = await openStream(token);
    await s.next((e) => e.event === 'hello');

    const settings = await call('PATCH', '/api/settings/me', token, { theme: 'dark' });
    expect(settings.status).toBe(200);
    await new Promise((r) => setTimeout(r, 200));
    expect(s.isEnded()).toBe(false);

    const reset = await call('POST', `/api/users/${target.id}/password`, await sign(admin), { password: 'Another#2026x' });
    expect(reset.status).toBe(200);
    // the reset notification arrives first; then reauth: the client's refresh decides (revoked here: it signs out)
    const n = await s.next((e) => e.event === 'notification');
    expect((n.data as { item: { kind: string } }).item.kind).toBe('account.password_reset');
    expect((await s.next((e) => e.event === 'reauth' || e.event === 'bye')).event).toBe('reauth');
    await s.ended;

    const other = await mkUser(db, ['secretary'], { session: true });
    const s2 = await openStream(await sign(other));
    await s2.next((e) => e.event === 'hello');
    await db.execute(sql`update users set active = false where id = ${other.id}`);
    await withTenant(db, async () => invalidateUserCache(TEST_TENANT.id, other.id)); // as the user hooks do after an archive
    expect((await s2.next((e) => e.event === 'bye')).data).toEqual({ reason: 'signed_out', retryMs: 0 });
    await s2.ended;
  });

  it('changing my own password: this device gets reauth, reconnects with its new token, and the bell keeps working', async (t) => {
    need(t);
    const me = await mkUser(db, ['accountant'], { session: true, passwordHash: await hashPassword('Old#2026-pass') });
    const s = await openStream(await sign(me));
    await s.next((e) => e.event === 'hello');
    const changed = await call('POST', '/api/auth/change-password', await sign(me), { current: 'Old#2026-pass', next: 'New#2026-pass' });
    expect(changed.status).toBe(200);
    expect((await s.next((e) => e.event === 'reauth' || e.event === 'bye')).event).toBe('reauth');
    await s.ended;

    const fresh = (changed.json as { accessToken: string }).accessToken;
    const again = await openStream(fresh);
    expect(again.status).toBe(200);
    await again.next((e) => e.event === 'hello');
    const pay = await call('POST', '/api/payments', await sign(secretary), { studentId: student, amount: 3, method: 'cash' });
    expect(pay.status).toBe(201);
    const live = await again.next((e) => e.event === 'notification' && (e.data as { item: { params: Record<string, unknown> } }).item.params['paymentId'] === (pay.json as { paymentId: number }).paymentId);
    expect((live.data as { replay?: boolean }).replay).toBeUndefined();
    again.close();
  });

  it('ids and cursors out of range: 422, never a 500; the poll cursor continues from what it returned', async (t) => {
    need(t);
    const token = await sign(accountant);
    for (const [method, path] of [
      ['POST', '/api/notifications/99999999999999999999/read'], ['DELETE', '/api/notifications/99999999999999999999'],
      ['POST', '/api/notifications/0/read'], ['GET', '/api/notifications?before=1e30'], ['GET', '/api/notifications/poll?after=abc'],
      ['GET', '/api/notifications/poll?after=99999999999999999999'],
    ] as const) {
      expect((await call(method, path, token)).status, `${method} ${path}`).toBe(422);
    }
    expect((await call('POST', `/api/notifications/${Number.MAX_SAFE_INTEGER}/read`, token)).status).toBe(404);

    const first = await call('GET', '/api/notifications/poll', token);
    const page = first.json as { items: { id: number }[]; lastId: number; unread: number };
    expect(page.lastId).toBe(Math.max(0, ...page.items.map((i) => i.id)));
    const pay = await call('POST', '/api/payments', await sign(secretary), { studentId: student, amount: 4, method: 'cash' });
    const next = (await call('GET', `/api/notifications/poll?after=${page.lastId}`, token)).json as { items: { id: number; params: Record<string, unknown> }[]; lastId: number };
    const mine = next.items.find((i) => i.params['paymentId'] === (pay.json as { paymentId: number }).paymentId);
    expect(mine).toBeTruthy();
    expect(next.lastId).toBe(Math.max(page.lastId, ...next.items.map((i) => i.id)));
  });

  it('poll / badges are not counted against the per-host+IP throttle (a whole office behind one address)', async (t) => {
    need(t);
    const token = await sign(accountant);
    let limited = 0;
    for (const path of ['poll', 'badges']) {
      // the global throttle counts per route: 310 > its 300 / min
      for (let i = 0; i < 31; i++) {
        const batch = await Promise.all(Array.from({ length: 10 }, () =>
          fetch(`${base}/api/notifications/${path}`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.status)));
        limited += batch.filter((x) => x === 429).length;
      }
    }
    expect(limited).toBe(0);
  });

  it('idle streams hold no database connection', async (t) => {
    need(t);
    const open = await Promise.all([accountant, secretary].map(async (u) => {
      const s = await openStream(await sign(u));
      await s.next((e) => e.event === 'hello');
      return s;
    }));
    await new Promise((r) => setTimeout(r, 100));
    expect(checkedOut()).toBe(0);
    for (const s of open) s.close();
  });

  it('app.close() with streams open and a slow request in flight: the request completes, the streams get bye shutdown, closed within 5 s', async (t) => {
    need(t);
    const open = await Promise.all([accountant, secretary, admin].map(async (u) => {
      const s = await openStream(await sign(u));
      await s.next((e) => e.event === 'hello');
      return s;
    }));
    const slow = fetch(`${base}/api/test-slow`).then(async (r) => ({ status: r.status, json: await r.json(), at: Date.now() }));
    await new Promise((r) => setTimeout(r, 250)); // in flight: its query is sleeping
    const started = Date.now();
    await app!.close();
    const took = Date.now() - started;
    app = undefined;
    const done = await slow;
    expect({ status: done.status, json: done.json }).toEqual({ status: 200, json: { ok: true } });
    expect(done.at).toBeLessThanOrEqual(Date.now());
    expect(took).toBeGreaterThan(500); // it waited for the request…
    expect(took).toBeLessThan(5000); // …and for nothing else (streams, idle keep-alive connections)
    for (const s of open) {
      const bye = await s.next((e) => e.event === 'bye');
      expect(bye.data).toMatchObject({ reason: 'shutdown' });
      const retry = (bye.data as { retryMs: number }).retryMs;
      expect(retry).toBeGreaterThanOrEqual(3000);
      expect(retry).toBeLessThanOrEqual(15000);
      await s.ended;
    }
    expect(notificationHub().size).toBe(0);
  });
});
