/**
 * The portal's retention (P1, apps/api/src/portal/retention.ts; docs/PORTAL.md §9, docs/PRIVACY.md R18, R20–R24) on a
 * real local Postgres (docker :5433): ONE throw-away center database `ecms_t_pv1_<run>`, migrated with the real tenant
 * migrations (0014 included), dropped at the end. Every rule at its boundary (a row just past it goes, one just inside
 * stays): the access log (180 days), the auth attempts (2 days — and that 2 days covers every window A6 reads), the login
 * links (7 days after use / expiry, a superseded link included), the dead refresh families (7 days after death; a LIVE
 * family's superseded rows kept for 30 days — the final follow-up's Q4 —, and reuse detection still ends a family on a
 * token superseded within them, while an older one is an unknown token that leaves the family alone), the idle
 * identities (12 months, only once nothing refers to them; never one with a session), the center's contacts and blocks
 * untouched; the bounds (batch size, batches per run, the time budget, the next run finishing), idempotency, and a batch
 * meeting a lock giving up without stopping the other tables. Skipped when the database is not reachable.
 */
import '../core/test-env.js';
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PORTAL_LIMITS } from '@ecms/shared';
import { RefreshTokens, type RefreshSession, type RefreshStore } from '../../src/auth/refresh-tokens.js';
import { migrateDb } from '../../src/db/migrator.js';
import * as tenantSchema from '../../src/db/tenant.schema.js';
import type { TenantDb } from '../../src/db/types.js';
import { PORTAL_REFRESH_TTL_MS } from '../../src/portal/contracts.js';
import { PORTAL_RETENTION, purgePortalData } from '../../src/portal/retention.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const DB = `ecms_t_pv1_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ ...conn, database: ADMIN_DB, connectionTimeoutMillis: 2000 });
  c.on('error', () => undefined);
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end().catch(() => undefined);
  }
}

const up = await admin(async (c) => {
  await c.query(`CREATE DATABASE ${c.escapeIdentifier(DB)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`);
  return true;
}).catch(() => false);

const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = new Date('2026-10-15T10:00:00.000Z');
const ago = (days: number, plusMs = 0): Date => new Date(NOW.getTime() - days * DAY + plusMs);
const later = (days: number): Date => new Date(NOW.getTime() + days * DAY);
const monthsAgo = (months: number): Date => {
  const d = new Date(NOW.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
};
const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

let phoneSeq = 0;
const nextPhone = (): string => `+20101${String(2_000_000 + ++phoneSeq).padStart(7, '0')}`;

describe.skipIf(!up)('portal retention (integration)', () => {
  let pool: pg.Pool;
  let db: TenantDb;
  const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> => (await pool.query(text, params)).rows as T[];
  const count = async (table: string, where = 'true'): Promise<number> => Number((await q<{ n: string }>(`select count(*) as n from ${table} where ${where}`))[0]!.n);
  const ids = async (table: string): Promise<number[]> => (await q<{ id: string }>(`select id from ${table} order by id`)).map((r) => Number(r.id));

  /* ------------------------------------------------------------------ seeding */

  async function identity(o: { phone?: string; lastLoginAt?: Date | null; createdAt?: Date; status?: 'active' | 'disabled' } = {}): Promise<{ id: number; phone: string }> {
    const phone = o.phone ?? nextPhone();
    const createdAt = o.createdAt ?? o.lastLoginAt ?? ago(30);
    const [r] = await q<{ id: number }>(
      `insert into portal_identities (phone_e164, status, last_login_at, created_at, updated_at) values ($1, $2, $3, $4, $4) returning id`,
      [phone, o.status ?? 'active', iso(o.lastLoginAt === undefined ? createdAt : o.lastLoginAt), iso(createdAt)],
    );
    return { id: r!.id, phone };
  }

  /** One portal_sessions row (one rotation of a family). */
  async function session(identityId: number, familyId: string, o: { issuedAt: Date; revokedAt?: Date | null; expiresAt?: Date }): Promise<number> {
    const [r] = await q<{ id: number }>(
      `insert into portal_sessions (identity_id, token_hash, family_id, expires_at, revoked_at, created_at, last_used_at, device_label)
       values ($1, $2, $3, $4, $5, $6, $6, 'Chrome على Android') returning id`,
      [identityId, randomBytes(16).toString('hex'), familyId, iso(o.expiresAt ?? new Date(o.issuedAt.getTime() + PORTAL_REFRESH_TTL_MS)), iso(o.revokedAt), iso(o.issuedAt)],
    );
    return r!.id;
  }

  const log = (identityId: number, at: Date, studentId: number | null = null) =>
    q(`insert into portal_access_log (identity_id, student_id, route_key, at) values ($1, $2, 'overview', $3)`, [identityId, studentId, iso(at)]);
  const attempt = (at: Date, phoneHash: string | null = null, kind = 'otp_verify', success = false) =>
    q(`insert into portal_auth_attempts (kind, phone_hash, ip_hash, success, at) values ($1, $2, 'iphash', $3, $4)`, [kind, phoneHash, success, iso(at)]);
  async function link(phone: string, o: { createdAt: Date; expiresAt?: Date; usedAt?: Date | null }): Promise<number> {
    const [r] = await q<{ id: number }>(
      `insert into portal_login_links (token_hash, phone_e164, created_at, expires_at, used_at) values ($1, $2, $3, $4, $5) returning id`,
      [randomBytes(16).toString('hex'), phone, iso(o.createdAt), iso(o.expiresAt ?? new Date(o.createdAt.getTime() + PORTAL_LIMITS.loginLinkTtlHours * HOUR)), iso(o.usedAt)],
    );
    return r!.id;
  }
  let studentSeq = 0;
  async function student(): Promise<number> {
    const [r] = await q<{ id: number }>(`insert into students (code, name_ar) values ($1, 'طالب') returning id`, [`PV1-${++studentSeq}`]);
    return r!.id;
  }

  const purge = (now: Date = NOW, opts: Parameters<typeof purgePortalData>[2] = {}) => purgePortalData(db, now, opts);

  beforeAll(async () => {
    await migrateDb(DB, 'tenant');
    pool = new pg.Pool({ ...conn, database: DB, max: 4 });
    pool.on('error', () => undefined);
    db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
  });

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
    await admin((c) => c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(DB)} WITH (FORCE)`)).catch(() => undefined);
  });

  beforeEach(async () => {
    await q(`truncate portal_access_log, portal_auth_attempts, portal_login_links, portal_sessions, portal_identities, portal_contacts, portal_blocks, students restart identity cascade`);
  });

  /* ------------------------------------------------------------------ the rules */

  it('the periods: 180 / 2 / 7 days from PORTAL_LIMITS; 2 days of attempts cover every window A6 reads (the phone lock 2 h, the ip windows 1 h) with a day to spare for the daily pass', () => {
    expect(PORTAL_RETENTION).toMatchObject({
      accessLogDays: 180, authAttemptDays: 2, loginLinkDays: 7, deadSessionDays: 7, idleIdentityMonths: 12,
    });
    const longestWindowMin = PORTAL_LIMITS.lockMinutes + 60; // phoneLockedUntil looks back lockMinutes + 1 hour
    expect(PORTAL_RETENTION.authAttemptDays * 24 * 60).toBeGreaterThanOrEqual(longestWindowMin + 24 * 60);
    expect(PORTAL_RETENTION.authAttemptDays * 24 * 60).toBeGreaterThanOrEqual(60 + 24 * 60);
  });

  it('R18 the access log: a row older than 180 days goes, a younger one stays', async () => {
    const i = await identity();
    const s = await student();
    await log(i.id, ago(180, -HOUR), s);
    await log(i.id, ago(400), null);
    await log(i.id, ago(180, HOUR), s);
    await log(i.id, ago(1), s);
    const r = await purge();
    expect(r).toMatchObject({ accessLog: 2, done: true });
    expect((await q<{ at: Date }>('select at from portal_access_log order by at')).map((x) => x.at.toISOString())).toEqual([iso(ago(180, HOUR)), iso(ago(1))]);
  });

  it('R20 the auth attempts: older than 2 days go (with or without a phone hash), younger ones stay', async () => {
    await attempt(ago(2, -HOUR), 'ph1');
    await attempt(ago(30), null, 'link');
    await attempt(ago(2, HOUR), 'ph1', 'otp_verify', true);
    await attempt(ago(0, -10 * 60_000), null, 'otp_request');
    const r = await purge();
    expect(r).toMatchObject({ authAttempts: 2, done: true });
    expect(await count('portal_auth_attempts')).toBe(2);
    expect(await count('portal_auth_attempts', `at < '${iso(ago(2))}'`)).toBe(0);
  });

  it('R21 the login links: 7 days after use, or after expiry when never used (a superseded link included); live and recent ones stay', async () => {
    const phone = nextPhone();
    const usedOld = await link(phone, { createdAt: ago(8, -HOUR), usedAt: ago(8) });
    const usedRecent = await link(phone, { createdAt: ago(6, -HOUR), usedAt: ago(6) });
    const expiredOld = await link(phone, { createdAt: ago(9) }); // expired 8 days ago, never used
    const expiredRecent = await link(phone, { createdAt: ago(7) }); // expired 6 days ago
    // superseded by a newer link 8 days ago: A6 sets its expires_at to that moment
    const superseded = await link(phone, { createdAt: ago(8, -2 * HOUR), expiresAt: ago(8) });
    const live = await link(phone, { createdAt: ago(0, -HOUR) });
    const justUsed = await link(phone, { createdAt: ago(0, -2 * HOUR), usedAt: ago(0, -HOUR) });
    const r = await purge();
    expect(r).toMatchObject({ loginLinks: 3, done: true });
    expect(await ids('portal_login_links')).toEqual([usedRecent, expiredRecent, live, justUsed]);
    expect([usedOld, expiredOld, superseded].some((id) => [usedRecent, expiredRecent, live, justUsed].includes(id))).toBe(false);
  });

  it('R22 sessions: a dead family goes 7 days after its death; a live family keeps its rows superseded within 30 days (Q4: older ones go)', async () => {
    const i = await identity({ lastLoginAt: ago(100) });
    // a live family: rotated twice; its first row superseded 70 days ago goes (Q4), the second (20 days) stays —
    // reuse detection looks those up
    await session(i.id, 'live.v0', { issuedAt: ago(100), revokedAt: ago(70) }); // superseded 70 days ago
    const live = [
      await session(i.id, 'live.v0', { issuedAt: ago(70), revokedAt: ago(20) }), // superseded 20 days ago (expired 10)
      await session(i.id, 'live.v0', { issuedAt: ago(20) }), // live for 40 more days
    ];
    // signed out 8 days ago (every row revoked) → gone; 6 days ago → kept for now
    await session(i.id, 'out8.v0', { issuedAt: ago(30), revokedAt: ago(20) });
    await session(i.id, 'out8.v0', { issuedAt: ago(20), revokedAt: ago(8) });
    const out6 = [await session(i.id, 'out6.v0', { issuedAt: ago(20), revokedAt: ago(6) })];
    // expired (60 days without a refresh) 8 days ago → gone; 3 days ago → kept
    await session(i.id, 'exp8.v0', { issuedAt: ago(68) });
    const exp3 = [await session(i.id, 'exp3.v0', { issuedAt: ago(63) })];
    // a row revoked AFTER it expired (a refresh with an expired token revokes it): dead since its expiry, 10 days ago
    await session(i.id, 'late.v0', { issuedAt: ago(70), revokedAt: ago(1) });
    const r = await purge();
    expect(r).toMatchObject({ sessions: 5, identities: 0, done: true });
    expect(await ids('portal_sessions')).toEqual([...live, ...out6, ...exp3]);
    // a week later: out6 and exp3 have been dead for 7 days; the live family is still live
    expect(await purge(later(7))).toMatchObject({ sessions: 2, identities: 0 });
    expect(await ids('portal_sessions')).toEqual(live);
  });

  it('R22 reuse detection after the purge: a token of a live family superseded within 30 days still ends the family; once dead and past the grace the family goes', async () => {
    const i = await identity({ lastLoginAt: ago(40) });
    let clock = ago(40);
    const store = new SqlRefreshStore(pool);
    const rt = new RefreshTokens(store, () => clock, PORTAL_REFRESH_TTL_MS);
    const first = await rt.issue(i.id, {}, 'fam.v0');
    clock = ago(29);
    const second = await rt.rotate(first.token);
    clock = ago(1);
    const third = await rt.rotate(second.ok ? second.token : '');
    expect(third.ok).toBe(true);
    expect(await count('portal_sessions')).toBe(3);

    expect(await purge()).toMatchObject({ sessions: 0 });
    expect(await count('portal_sessions')).toBe(3);

    // the thief presents the first (rotated 29 days ago) token: the whole family ends
    clock = NOW;
    expect(await rt.rotate(first.token)).toEqual({ ok: false, reason: 'reused' });
    expect(await count('portal_sessions', 'revoked_at is null')).toBe(0);
    // dead now, kept for the grace — but the row superseded 29 days ago passes its 30 days meanwhile (Q4) — gone after it
    expect(await purge(later(6))).toMatchObject({ sessions: 1 });
    expect(await purge(later(7.01))).toMatchObject({ sessions: 2 });
    clock = later(7.02);
    expect(await rt.rotate(first.token)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('R22 (final follow-up Q4) a LIVE family\'s superseded rows go 30 days after they were rotated; presenting one then is an unknown token: refused, the family untouched', async () => {
    const i = await identity({ lastLoginAt: ago(40) });
    let clock = ago(40);
    const rt = new RefreshTokens(new SqlRefreshStore(pool), () => clock, PORTAL_REFRESH_TTL_MS);
    const first = await rt.issue(i.id, {}, 'q4.v0');
    clock = ago(31);
    const second = await rt.rotate(first.token); // the first rotated 31 days ago
    clock = ago(29);
    const third = await rt.rotate(second.ok ? second.token : ''); // the second 29 days ago
    clock = ago(1);
    const fourth = await rt.rotate(third.ok ? third.token : '');
    expect(fourth.ok).toBe(true);
    expect(PORTAL_RETENTION.supersededSessionDays).toBe(30);
    // the family is live: only the row superseded more than 30 days ago goes
    expect(await purge()).toMatchObject({ sessions: 1 });
    expect(await count('portal_sessions')).toBe(3);
    expect(await count('portal_sessions', 'revoked_at is null')).toBe(1);
    clock = NOW;
    // the purged token is unknown now: refused as invalid, and the device's family goes on
    expect(await rt.rotate(first.token)).toEqual({ ok: false, reason: 'invalid' });
    expect(await count('portal_sessions', 'revoked_at is null')).toBe(1);
    // a superseded row younger than 30 days still ends the family when presented (reuse detection)
    expect(await rt.rotate(second.ok ? second.token : '')).toEqual({ ok: false, reason: 'reused' });
    expect(await count('portal_sessions', 'revoked_at is null')).toBe(0);
  });

  it('R22 (Q4) a live family keeps its live row whatever its age, and the family\'s sign-in time and device label survive the purge', async () => {
    const i = await identity({ lastLoginAt: ago(100) });
    // signed in 100 days ago, refreshed every few weeks: only its last row is live
    const rows = [
      await session(i.id, 'old.v0', { issuedAt: ago(100), revokedAt: ago(70) }),
      await session(i.id, 'old.v0', { issuedAt: ago(70), revokedAt: ago(40) }),
      await session(i.id, 'old.v0', { issuedAt: ago(40), revokedAt: ago(10) }),
      await session(i.id, 'old.v0', { issuedAt: ago(10) }),
    ];
    await q(`update portal_sessions set created_at = $1 where family_id = 'old.v0'`, [iso(ago(100))]); // every row carries the sign-in time
    expect(await purge()).toMatchObject({ sessions: 2 });
    expect(await ids('portal_sessions')).toEqual(rows.slice(2));
    const left = await q<{ created_at: Date; device_label: string }>(`select created_at, device_label from portal_sessions order by id`);
    expect(left.map((r) => [new Date(r.created_at).toISOString(), r.device_label])).toEqual([[iso(ago(100)), 'Chrome على Android'], [iso(ago(100)), 'Chrome على Android']]);
    // idempotent
    expect(await purge()).toMatchObject({ sessions: 0 });
  });

  it('R23 identities: an active one idle for 12 months goes once no session, access-log row or login link refers to it; never one with a live session', async () => {
    const idle = monthsAgo(13);
    const plain = await identity({ lastLoginAt: idle });
    const withLive = await identity({ lastLoginAt: idle });
    await session(withLive.id, 'a.v0', { issuedAt: ago(10) }); // refreshed for a year without a new sign-in
    const inGrace = await identity({ lastLoginAt: idle });
    await session(inGrace.id, 'b.v0', { issuedAt: ago(30), revokedAt: ago(3) });
    const pastGrace = await identity({ lastLoginAt: idle });
    await session(pastGrace.id, 'c.v0', { issuedAt: ago(30), revokedAt: ago(8) });
    const withLog = await identity({ lastLoginAt: idle });
    await log(withLog.id, ago(100));
    const withLink = await identity({ lastLoginAt: idle });
    await link(withLink.phone, { createdAt: ago(3), usedAt: ago(2) });
    const recent = await identity({ lastLoginAt: monthsAgo(11) });
    const disabled = await identity({ lastLoginAt: idle, status: 'disabled' });
    const neverSignedIn = await identity({ createdAt: idle, lastLoginAt: null });

    const r = await purge();
    // pastGrace: its family is purged first, then the identity in the same run
    expect(r).toMatchObject({ identities: 3, sessions: 1, done: true });
    expect(await ids('portal_identities')).toEqual([withLive, inGrace, withLog, withLink, recent, disabled].map((x) => x.id));
    expect(await count('portal_sessions')).toBe(2);
    expect(await count('portal_access_log')).toBe(1);
    expect(await count('portal_identities', `id in (${[plain, pastGrace, neverSignedIn].map((x) => x.id).join(',')})`)).toBe(0);
  });

  it('R23 the access log keeps its 180 days: the identity outlives its last row (the FK cascade never shortens R18)', async () => {
    const i = await identity({ lastLoginAt: monthsAgo(13) });
    await log(i.id, ago(179));
    expect(await purge()).toMatchObject({ identities: 0, accessLog: 0 });
    // the row ages out first, the identity goes on the next run (same day: the access log is purged after identities)
    expect(await purge(later(2))).toMatchObject({ accessLog: 1, identities: 0 });
    expect(await purge(later(2))).toMatchObject({ accessLog: 0, identities: 1 });
    expect(await count('portal_identities')).toBe(0);
  });

  it('a sign-in racing the purge keeps its identity (the DELETE re-checks last_login_at)', async () => {
    const i = await identity({ lastLoginAt: monthsAgo(13) });
    const signIn = await pool.connect();
    try {
      await signIn.query('begin');
      // A6's identityAtSignIn: the upsert updates last_login_at and holds the row until the sign-in commits
      await signIn.query(`update portal_identities set last_login_at = $1, updated_at = $1 where id = $2`, [iso(NOW), i.id]);
      const running = purge(NOW);
      // wait until the purge's DELETE is queued behind the sign-in's row lock (well inside its 2 s lock_timeout)
      for (let k = 0; k < 75; k++) {
        const [w] = await q<{ n: string }>(`select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query ilike '%delete from portal_identities%'`);
        if (Number(w!.n) > 0) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(Number((await q<{ n: string }>(`select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`))[0]!.n)).toBe(1);
      await signIn.query(`insert into portal_sessions (identity_id, token_hash, family_id, expires_at) values ($1, 'h-race', 'race.v0', $2)`, [i.id, iso(later(60))]);
      await signIn.query('commit');
      expect(await running).toMatchObject({ identities: 0 });
    } finally {
      signIn.release();
    }
    expect(await count('portal_identities')).toBe(1);
    expect(await count('portal_sessions')).toBe(1);
  });

  it('the center\'s records are not purged by time: contacts, blocks and the settings row stay', async () => {
    const s = await student();
    const phone = nextPhone();
    await q(`insert into portal_contacts (student_id, phone_e164, relation, created_at) values ($1, $2, 'الأم', $3)`, [s, phone, iso(ago(1500))]);
    await q(`insert into portal_blocks (phone_e164, student_id, reason, blocked_at) values ($1, $2, 'طلب ولي الأمر', $3)`, [phone, s, iso(ago(1500))]);
    await purge(later(3650));
    expect(await count('portal_contacts')).toBe(1);
    expect(await count('portal_blocks')).toBe(1);
    expect(await count('portal_settings')).toBe(1);
  });

  /* ------------------------------------------------------------------ bounds, idempotency, failures */

  it('bounded: batches of N rows, at most M batches a table per run (done: false), the next run finishes', async () => {
    const i = await identity();
    for (let k = 0; k < 25; k++) await log(i.id, ago(200 + k));
    for (let k = 0; k < 5; k++) await attempt(ago(3 + k));
    const first = await purge(NOW, { batchSize: 10, maxBatches: 2 });
    expect(first).toEqual({ accessLog: 20, authAttempts: 5, loginLinks: 0, sessions: 0, identities: 0, done: false });
    // the oldest go first
    expect((await q<{ at: Date }>('select min(at) as at from portal_access_log'))[0]!.at.toISOString()).toBe(iso(ago(204)));
    const second = await purge(NOW, { batchSize: 10, maxBatches: 2 });
    expect(second).toEqual({ accessLog: 5, authAttempts: 0, loginLinks: 0, sessions: 0, identities: 0, done: true });
    expect(await count('portal_access_log')).toBe(0);
  });

  it('the time budget stops the run between batches (done: false); the rest is taken by the next run', async () => {
    const i = await identity();
    for (let k = 0; k < 3; k++) await log(i.id, ago(200 + k));
    for (let k = 0; k < 3; k++) await attempt(ago(3 + k));
    let t = 0;
    const clock = () => (t += 1000); // every read is a second later
    const r = await purge(NOW, { budgetMs: 1500, clock });
    // the deadline: 1000 + 1500; the first check (2000) lets the attempts batch run, the next (3000) is past it — the
    // links, sessions, identities and access log wait for the next run
    expect(r).toEqual({ accessLog: 0, authAttempts: 3, loginLinks: 0, sessions: 0, identities: 0, done: false });
    expect(await purge()).toMatchObject({ accessLog: 3, done: true });
  });

  it('idempotent: a second run deletes nothing and leaves every row as it was', async () => {
    const a = await identity({ lastLoginAt: monthsAgo(13) });
    const b = await identity({ lastLoginAt: ago(5) });
    await session(b.id, 'b.v0', { issuedAt: ago(90), revokedAt: ago(40) });
    await session(b.id, 'b.v0', { issuedAt: ago(40) });
    await session(b.id, 'd.v0', { issuedAt: ago(20), revokedAt: ago(9) });
    await log(b.id, ago(200));
    await log(b.id, ago(2));
    await attempt(ago(4));
    await attempt(ago(1));
    await link(b.phone, { createdAt: ago(10), usedAt: ago(9) });
    await link(a.phone, { createdAt: ago(0, -HOUR) });
    const snapshot = async () => ({
      identities: await q('select * from portal_identities order by id'),
      sessions: await q('select * from portal_sessions order by id'),
      log: await q('select * from portal_access_log order by id'),
      attempts: await q('select * from portal_auth_attempts order by id'),
      links: await q('select * from portal_login_links order by id'),
    });
    const r1 = await purge();
    // sessions: the dead family d (9 days) and b's row superseded 40 days ago (Q4)
    expect(r1).toEqual({ accessLog: 1, authAttempts: 1, loginLinks: 1, sessions: 2, identities: 0, done: true });
    const after1 = await snapshot();
    expect(await purge()).toEqual({ accessLog: 0, authAttempts: 0, loginLinks: 0, sessions: 0, identities: 0, done: true });
    expect(await snapshot()).toEqual(after1);
  });

  it('a batch that meets a lock gives up after the local lock_timeout (never queues behind a live request); the other tables go on and the run throws naming the table', async () => {
    const i = await identity();
    await log(i.id, ago(300));
    await attempt(ago(5));
    const holder = await pool.connect();
    try {
      await holder.query('begin');
      await holder.query('select id from portal_access_log for update');
      const started = Date.now();
      await expect(purge()).rejects.toThrow(/portal retention: accessLog: .*lock timeout/i);
      expect(Date.now() - started).toBeLessThan(8000);
      await holder.query('rollback');
    } finally {
      holder.release();
    }
    expect(await count('portal_auth_attempts')).toBe(0);
    expect(await count('portal_access_log')).toBe(1);
    expect(await purge()).toMatchObject({ accessLog: 1, done: true });
    // the batch's timeouts were LOCAL: the pool's connections keep the server defaults
    expect((await q<{ lock_timeout: string }>('show lock_timeout'))[0]!.lock_timeout).toBe('0');
  });
});

/** auth/refresh-tokens.ts's RefreshStore over portal_sessions, as A6's PortalSessionStore does it (the parts reuse detection needs). */
class SqlRefreshStore implements RefreshStore {
  constructor(private readonly pool: pg.Pool) {}
  async find(tokenHash: string): Promise<RefreshSession | null> {
    const r = (await this.pool.query(`select id, identity_id, family_id, expires_at, revoked_at from portal_sessions where token_hash = $1`, [tokenHash])).rows[0];
    return r ? { id: r.id, subjectId: r.identity_id, familyId: r.family_id, expiresAt: r.expires_at, revokedAt: r.revoked_at } : null;
  }
  async insert(row: { subjectId: number; familyId: string; tokenHash: string; expiresAt: Date }): Promise<void> {
    await this.pool.query(
      `insert into portal_sessions (identity_id, token_hash, family_id, expires_at, created_at)
       values ($1, $2, $3, $4, coalesce((select min(created_at) from portal_sessions where family_id = $3), $5))`,
      [row.subjectId, row.tokenHash, row.familyId, row.expiresAt.toISOString(), new Date(row.expiresAt.getTime() - PORTAL_REFRESH_TTL_MS).toISOString()],
    );
  }
  async revoke(id: number, at: Date): Promise<boolean> {
    return ((await this.pool.query(`update portal_sessions set revoked_at = $2 where id = $1 and revoked_at is null`, [id, at.toISOString()])).rowCount ?? 0) > 0;
  }
  async revokeFamily(familyId: string, at: Date): Promise<void> {
    await this.pool.query(`update portal_sessions set revoked_at = $2 where family_id = $1 and revoked_at is null`, [familyId, at.toISOString()]);
  }
  async revokeSubject(subjectId: number, at: Date): Promise<void> {
    await this.pool.query(`update portal_sessions set revoked_at = $2 where identity_id = $1 and revoked_at is null`, [subjectId, at.toISOString()]);
  }
  async familyHasLiveSession(familyId: string, now: Date): Promise<boolean> {
    return (await this.pool.query(`select 1 from portal_sessions where family_id = $1 and revoked_at is null and expires_at > $2 limit 1`, [familyId, now.toISOString()])).rows.length > 0;
  }
}
