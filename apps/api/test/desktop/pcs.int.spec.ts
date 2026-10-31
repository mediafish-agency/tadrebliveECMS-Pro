/**
 * «أجهزة الكمبيوتر» (D1, @ecms/shared desktop.ts, modules/pcs) over HTTP (mobile/staff-world.ts: throw-away databases, the real
 * guards): who may approve, the one-time code (only its hash stored, shown once, 30 minutes, cancellable, one center's
 * only), the device token (only its hash stored, the app's report, a revoke ends it), a device number never reused, the
 * limits, and that none of it gates anything else. Migration 0027 run again changes nothing.
 */
import { listing, openWorld, sql, freshIp, type Center, type World } from '../mobile/staff-world.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DESKTOP_PATHS as P, PC_CODE_RE, PC_LIMITS, PC_TOKEN_RE, formatPcCode, type PcApprovalCreateResponse, type PcDeviceDto, type PcHeartbeatResponse, type PcListResponse,
  type PcRedeemResponse,
} from '@ecms/shared';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

const VERSION = '0.3.0';
const admin = (c: Center = w.c1) => w.webToken(c, 'admin');
const make = async (name = 'Reception 1', profile = 'reception', c: Center = w.c1, token?: string) =>
  w.call<PcApprovalCreateResponse & { code?: string }>('POST', P.pcApprovals, { center: c, token: token ?? (await admin(c)), body: { name, profile } });
const redeem = (code: string, c: Center = w.c1, ip = freshIp(), appVersion = VERSION) =>
  w.call<PcRedeemResponse & { code?: string }>('POST', P.redeem, { center: c, ip, body: { code, appVersion } });
const beat = (token: string | null, c: Center = w.c1, appVersion = VERSION) =>
  w.call<PcHeartbeatResponse & { code?: string }>('POST', P.heartbeat, { center: c, ip: freshIp(), body: { appVersion }, headers: token ? { authorization: `Bearer ${token}` } : {} });
const list = async (c: Center = w.c1) => (await w.call<PcListResponse>('GET', P.pcs, { center: c, token: await admin(c) })).body;
/** A code, redeemed. */
const approved = async (name = 'Reception 1') => {
  const made = await make(name);
  const r = await redeem(made.body.code);
  expect(r.status).toBe(200);
  return r.body;
};

describe.skipIf(!w.up)('«أجهزة الكمبيوتر»', () => {
  beforeEach(async () => {
    await w.setApps(listing([]));
    await w.c1.db.execute(sql`delete from pc_approvals`);
  });

  it('the owner and the admin approve; the secretary, the accountant and a teacher never', async () => {
    for (const user of ['owner', 'admin'] as const) {
      const token = await w.webToken(w.c1, user);
      expect((await w.call('GET', P.pcs, { center: w.c1, token })).status, user).toBe(200);
      expect((await make('x', 'attendance', w.c1, token)).status, user).toBe(201);
    }
    for (const user of ['secretary', 'accountant', 'teacher'] as const) {
      const token = await w.webToken(w.c1, user);
      expect((await w.call('GET', P.pcs, { center: w.c1, token })).status, user).toBe(403);
      expect((await make('x', 'attendance', w.c1, token)).status, user).toBe(403);
    }
    expect((await w.call('GET', P.pcs, { center: w.c1 })).status).toBe(401);
  });

  it('a teacher holding the permission through a role is still refused', async () => {
    const [before] = (await w.c1.db.execute(sql`select permissions from roles where key = 'teacher'`)).rows as { permissions: string[] }[];
    try {
      await w.c1.db.execute(sql`update roles set permissions = permissions || ARRAY['pc:manage']::text[] where key = 'teacher'`);
      // a token at the user's current version re-reads the roles
      const token = await w.webToken(w.c1, 'teacher');
      expect((await w.call('GET', P.pcs, { center: w.c1, token })).status).toBe(403);
    } finally {
      await w.c1.db.execute(sql`update roles set permissions = ${sql.raw(`ARRAY[${before!.permissions.map((p) => `'${p}'`).join(',')}]::text[]`)} where key = 'teacher'`);
    }
  });

  it('the code: 40 bits shown once, only its hash stored, 30 minutes, listed without itself', async () => {
    const r = await make('كمبيوتر الاستقبال');
    expect(r.status).toBe(201);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.code).toMatch(PC_CODE_RE);
    const ms = Date.parse(r.body.expiresAt) - Date.now();
    expect(ms).toBeGreaterThan((PC_LIMITS.codeTtlMin - 1) * 60_000);
    expect(ms).toBeLessThanOrEqual(PC_LIMITS.codeTtlMin * 60_000);
    const { rows } = await w.c1.db.execute(sql`select * from pc_approvals`);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(r.body.code);
    const l = await list();
    expect(l.approvals).toEqual([{ id: r.body.id, name: 'كمبيوتر الاستقبال', profile: 'reception', expiresAt: r.body.expiresAt }]);
    expect(JSON.stringify(l)).not.toContain(r.body.code);
  });

  it('refuses a bad name or profile', async () => {
    for (const [name, profile] of [['', 'reception'], ['  ', 'reception'], ['x'.repeat(61), 'reception'], ['ok', 'kiosk']] as const) {
      expect((await make(name, profile)).status, `${name} ${profile}`).toBe(422);
    }
  });

  it('redeem: the device token shown once, only its hash stored; the code as a person types it; one code, one PC', async () => {
    const made = await make();
    const typed = formatPcCode(made.body.code).toLowerCase().replace('-', ' - ');
    const r = await redeem(typed);
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.token).toMatch(PC_TOKEN_RE);
    expect(r.body).toMatchObject({ name: 'Reception 1', profile: 'reception' });
    expect(r.body.deviceNo).toBeGreaterThan(0);
    const { rows } = await w.c1.db.execute(sql`select * from pc_devices where device_no = ${r.body.deviceNo}`);
    expect(JSON.stringify(rows)).not.toContain(r.body.token);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ app_version: VERSION, profile: 'reception' });
    // used: refused, and the list has the PC but not the code any more
    expect(await redeem(made.body.code)).toMatchObject({ status: 422, body: { code: 'pc_code_invalid' } });
    const l = await list();
    expect(l.approvals).toEqual([]);
    expect(l.devices.find((d) => d.deviceNo === r.body.deviceNo)).toMatchObject({ name: 'Reception 1', appVersion: VERSION, revokedAt: null });
    expect(JSON.stringify(l)).not.toContain(r.body.token);
  });

  it('every refusal looks the same: wrong, expired, cancelled, used, another center\'s', async () => {
    const refused = { status: 422, body: { code: 'pc_code_invalid' } };
    const noSuch = (await make()).body.code.split('').reverse().join('');
    expect(await redeem(noSuch)).toMatchObject(refused);

    const expired = await make('old');
    await w.c1.db.execute(sql`update pc_approvals set created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' where id = ${expired.body.id}`);
    expect(await redeem(expired.body.code)).toMatchObject(refused);

    const cancelled = await make('cancelled');
    expect((await w.call('DELETE', P.pcApproval(cancelled.body.id), { center: w.c1, token: await admin() })).status).toBe(204);
    expect(await redeem(cancelled.body.code)).toMatchObject(refused);
    // cancelling again is still 204
    expect((await w.call('DELETE', P.pcApproval(cancelled.body.id), { center: w.c1, token: await admin() })).status).toBe(204);

    const c1Code = await make('c1');
    expect(await redeem(c1Code.body.code, w.c2)).toMatchObject(refused);
    // a code too short never reaches the database
    expect((await redeem('ABC')).status).toBe(422);
    // and a redeem takes no extra fields
    expect((await w.call('POST', P.redeem, { center: w.c1, ip: freshIp(), body: { code: c1Code.body.code, appVersion: VERSION, deviceNo: 1 } })).status).toBe(422);
  });

  it('a double submit makes one PC', async () => {
    const made = await make('double');
    const [a, b] = await Promise.all([redeem(made.body.code), redeem(made.body.code)]);
    expect([a.status, b.status].sort()).toEqual([200, 422]);
  });

  it('the report: last contact and version; a bad token is 401; the request needs no cookie, CSRF header or origin', async () => {
    const pc = await approved('reporting');
    await w.c1.db.execute(sql`update pc_devices set last_seen_at = now() - interval '1 day' where device_no = ${pc.deviceNo}`);
    const r = await beat(pc.token, w.c1, '0.3.1');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ deviceNo: pc.deviceNo, name: 'reporting', profile: 'reception' });
    const row = (await list()).devices.find((d) => d.deviceNo === pc.deviceNo)!;
    expect(row.appVersion).toBe('0.3.1');
    expect(Date.now() - Date.parse(row.lastSeenAt!)).toBeLessThan(60_000);
    expect(await beat(null)).toMatchObject({ status: 401, body: { code: 'pc_revoked' } });
    expect(await beat('pcd_nottherightshape')).toMatchObject({ status: 401, body: { code: 'pc_revoked' } });
    expect(await beat(`pcd_${'A'.repeat(43)}`)).toMatchObject({ status: 401, body: { code: 'pc_revoked' } });
    expect((await beat(pc.token, w.c1, 'not-a-version')).status).toBe(422);
    // a token of one center means nothing on another
    expect(await beat(pc.token, w.c2)).toMatchObject({ status: 401, body: { code: 'pc_revoked' } });
  });

  it('revoke ends the token for good, twice is the same, and a new code means a new number', async () => {
    const pc = await approved('to revoke');
    const id = (await list()).devices.find((d) => d.deviceNo === pc.deviceNo)!.id;
    const token = await admin();
    const r = await w.call<PcDeviceDto>('POST', P.pcRevoke(id), { center: w.c1, token });
    expect(r.status).toBe(200);
    expect(r.body.revokedAt).not.toBeNull();
    expect(await beat(pc.token)).toMatchObject({ status: 401, body: { code: 'pc_revoked' } });
    const again = await w.call<PcDeviceDto>('POST', P.pcRevoke(id), { center: w.c1, token });
    expect(again.body.revokedAt).toBe(r.body.revokedAt);
    expect((await w.call('POST', P.pcRevoke(999999), { center: w.c1, token })).status).toBe(404);
    expect((await w.call('POST', P.pcRevoke(id), { center: w.c1, token: await w.webToken(w.c1, 'secretary') })).status).toBe(403);
    // the row stays, as a record, after the working ones
    const l = await list();
    expect(l.devices.at(-1)!.revokedAt).not.toBeNull();
    const next = await approved('replacement');
    expect(next.deviceNo).toBeGreaterThan(pc.deviceNo);
    const all = (await list()).devices.map((d) => d.deviceNo);
    expect(new Set(all).size).toBe(all.length);
  });

  it('a device number is never reused, whatever happens to the rows; no route deletes one', async () => {
    const a = await approved('a');
    // not a route, but the worst case: even a deleted row does not free its number
    await w.c1.db.execute(sql`delete from pc_devices where device_no = ${a.deviceNo}`);
    const b = await approved('b');
    expect(b.deviceNo).toBeGreaterThan(a.deviceNo);
    await expect(w.c1.db.execute(sql`insert into pc_devices (device_no, name, profile, token_hash) values (${a.deviceNo}, 'x', 'reception', 'x')`)).rejects.toThrow();
    expect((await w.call('DELETE', `/api/pcs/1`, { center: w.c1, token: await admin() })).status).toBe(404);
  });

  it('one center cannot see or revoke another\'s PCs', async () => {
    const pc = await approved('c1 only');
    const id = (await list()).devices.find((d) => d.deviceNo === pc.deviceNo)!.id;
    const other = await list(w.c2);
    expect(other.devices.some((d) => d.name === 'c1 only')).toBe(false);
    const r = await w.call('POST', P.pcRevoke(id), { center: w.c2, token: await admin(w.c2) });
    expect(r.status).toBe(404);
    expect((await beat(pc.token)).status).toBe(200);
  });

  it('open codes are capped, and each action leaves an audit line', async () => {
    await w.c1.db.execute(sql`insert into pc_approvals (code_hash, name, profile, expires_at) select 'h' || g, 'n', 'reception', now() + interval '1 hour' from generate_series(1, ${PC_LIMITS.openCodesMax}) g`);
    expect(await make('one too many')).toMatchObject({ status: 409, body: { code: 'pc_codes_full' } });
    await w.c1.db.execute(sql`delete from pc_approvals`);
    await make('audited');
    const { rows } = await w.c1.db.execute(sql`select action from audit_log where model = 'pc-device' order by id desc limit 1`);
    expect(rows[0]).toMatchObject({ action: 'create' });
  });

  it('approval gates nothing: a staff token works the same with PCs approved, revoked or none', async () => {
    const before = await w.call('GET', '/api/auth/me', { center: w.c1, token: await admin() });
    const pc = await approved('gate');
    const id = (await list()).devices.find((d) => d.deviceNo === pc.deviceNo)!.id;
    await w.call('POST', P.pcRevoke(id), { center: w.c1, token: await admin() });
    const after = await w.call('GET', '/api/auth/me', { center: w.c1, token: await admin() });
    expect(after.status).toBe(before.status);
    expect((await w.call('GET', '/api/boot', { center: w.c1 })).status).toBe(200);
  });

  it('the redeem limit: 10 a minute per address', async () => {
    const ip = freshIp();
    for (let i = 0; i < PC_LIMITS.redeemPerMin; i++) expect((await redeem('ZZZZZZZZ', w.c1, ip)).status).toBe(422);
    expect((await redeem('ZZZZZZZZ', w.c1, ip)).status).toBe(429);
  });

  it('migration 0027 run again changes nothing, and the admin holds pc:manage once', async () => {
    const file = fileURLToPath(new URL('../../drizzle/tenant/0027_pc_devices.sql', import.meta.url));
    const statements = readFileSync(file, 'utf8').split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
    // an existing center's admin role, as it was before the migration
    await w.c1.db.execute(sql`update roles set permissions = array_remove(permissions, 'pc:manage') where key = 'admin'`);
    for (const round of [1, 2]) {
      for (const s of statements) await w.c1.db.execute(sql.raw(s));
      const { rows } = await w.c1.db.execute(sql`select permissions from roles where key = 'admin'`);
      const perms = (rows[0] as { permissions: string[] }).permissions;
      expect(perms.filter((p) => p === 'pc:manage'), `round ${round}`).toHaveLength(1);
    }
    const others = await w.c1.db.execute(sql`select key from roles where 'pc:manage' = any(permissions) and key <> 'admin'`);
    expect(others.rows).toEqual([]);

    // an admin role the owner cut down keeps its cut
    const [before] = (await w.c1.db.execute(sql`select permissions from roles where key = 'admin'`)).rows as { permissions: string[] }[];
    try {
      await w.c1.db.execute(sql`update roles set permissions = array_remove(array_remove(permissions, 'pc:manage'), 'settings:center') where key = 'admin'`);
      for (const s of statements) await w.c1.db.execute(sql.raw(s));
      const { rows } = await w.c1.db.execute(sql`select permissions from roles where key = 'admin'`);
      expect((rows[0] as { permissions: string[] }).permissions).not.toContain('pc:manage');
    } finally {
      await w.c1.db.execute(sql`update roles set permissions = ${sql.raw(`ARRAY[${before!.permissions.map((p) => `'${p}'`).join(',')}]::text[]`)} where key = 'admin'`);
    }
  });
});
