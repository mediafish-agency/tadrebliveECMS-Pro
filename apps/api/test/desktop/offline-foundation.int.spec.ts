/**
 * The foundation of the desktop's offline work (docs/DESKTOP-OFFLINE-PLAN.md, O1), over HTTP (mobile/staff-world.ts): a database has one epoch of
 * its own, a new database another; migration 0028 run again changes nothing; the PIN (only a verifier stored, the staff member with their
 * password, a manager without it, never a secretary for another); an audit row names the PC only inside an offline operation.
 */
import { listing, openWorld, passwordOf, sql, type World } from '../mobile/staff-world.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { OFFLINE_PATHS as P, type OfflineStaffRow } from '@ecms/shared';
import { checkPin, pinVerifier } from '../../src/modules/offline/pins.js';

const w: World = await openWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

const epochOf = async (db: World['c1']['db']) => (await db.execute(sql`select epoch from offline_state`)).rows as { epoch: string }[];

describe.skipIf(!w.up)('offline: the foundation', () => {
  beforeEach(async () => {
    await w.setApps(listing([]));
    await w.c1.db.execute(sql`delete from staff_pins`);
  });

  it('every database has one epoch, its own: a rebuilt center has another without anyone changing it', async () => {
    const [a] = await epochOf(w.c1.db);
    const [b] = await epochOf(w.c2.db);
    expect(a!.epoch).toMatch(/^[0-9a-f-]{36}$/);
    expect(b!.epoch).not.toBe(a!.epoch);
    expect(await epochOf(w.c1.db)).toHaveLength(1);
  });

  it('migration 0028 run again changes nothing, and a shift is only ever open or closed', async () => {
    const [before] = await epochOf(w.c1.db);
    const file = fileURLToPath(new URL('../../drizzle/tenant/0028_offline.sql', import.meta.url));
    for (const stmt of readFileSync(file, 'utf8').split('--> statement-breakpoint')) await w.c1.db.execute(sql.raw(stmt));
    const [after] = await epochOf(w.c1.db);
    expect(after!.epoch).toBe(before!.epoch);
    const { rows } = await w.c1.db.execute(sql`select pg_get_constraintdef(oid) as d from pg_constraint where conname = 'cash_sessions_state_chk'`);
    expect((rows[0] as { d: string }).d).not.toContain('offline');
  });

  it('the verifier: scrypt, salted, its parameters with it; the right PIN only', async () => {
    const a = await pinVerifier('1234');
    const b = await pinVerifier('1234');
    expect(a).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(a).not.toBe(b);
    expect(await checkPin('1234', a)).toBe(true);
    expect(await checkPin('1235', a)).toBe(false);
    expect(await checkPin('1234', 'nonsense')).toBe(false);
  });

  it('the staff member sets their own PIN with their password; only a verifier is stored and the audit holds neither', async () => {
    const token = await w.webToken(w.c1, 'secretary');
    const id = w.c1.users.secretary;
    expect((await w.call('PUT', P.myPin, { center: w.c1, token, body: { pin: '4821', currentPassword: 'wrong' } })).status).toBe(403);
    expect((await w.call('PUT', P.myPin, { center: w.c1, body: { pin: '4821', currentPassword: 'x' } })).status).toBe(401);
    expect((await w.call('PUT', P.myPin, { center: w.c1, token, body: { pin: '12', currentPassword: passwordOf('secretary', 1) } })).status).toBeGreaterThanOrEqual(400);
    expect((await w.call('PUT', P.myPin, { center: w.c1, token, body: { pin: '4821', currentPassword: passwordOf('secretary', 1) } })).status).toBe(204);
    const { rows } = await w.c1.db.execute(sql`select verifier, set_by from staff_pins where user_id = ${id}`);
    const row = rows[0] as { verifier: string; set_by: number };
    expect(row.set_by).toBe(id);
    expect(row.verifier).not.toContain('4821');
    expect(await checkPin('4821', row.verifier)).toBe(true);
    const audit = await w.c1.db.execute(sql`select changes::text as c from audit_log where model = 'staff-pin' and record_id = ${id}`);
    expect(audit.rows.length).toBeGreaterThan(0);
    for (const a of audit.rows as { c: string }[]) {
      expect(a.c).not.toContain('4821');
      expect(a.c).not.toContain('scrypt');
    }
  });

  it("a manager sets and clears anyone's PIN; a secretary, an accountant and a teacher never another's", async () => {
    const admin = await w.webToken(w.c1, 'admin');
    const target = w.c1.users.secretary;
    expect((await w.call('PUT', P.staffPin(target), { center: w.c1, token: admin, body: { pin: '1111' } })).status).toBe(204);
    const list = (await w.call<OfflineStaffRow[]>('GET', P.staff, { center: w.c1, token: admin })).body;
    expect(list.find((s) => s.id === target)?.hasPin).toBe(true);
    expect(list.find((s) => s.id === w.c1.users.teacher)?.hasPin).toBe(false);
    expect(JSON.stringify(list)).not.toContain('scrypt');
    for (const user of ['secretary', 'accountant', 'teacher'] as const) {
      const token = await w.webToken(w.c1, user);
      expect((await w.call('GET', P.staff, { center: w.c1, token })).status, user).toBe(403);
      expect((await w.call('PUT', P.staffPin(target), { center: w.c1, token, body: { pin: '2222' } })).status, user).toBe(403);
      expect((await w.call('DELETE', P.staffPin(target), { center: w.c1, token })).status, user).toBe(403);
    }
    expect((await w.call('PUT', P.staffPin(999_999), { center: w.c1, token: admin, body: { pin: '1111' } })).status).toBe(404);
    expect((await w.call('DELETE', P.staffPin(target), { center: w.c1, token: admin })).status).toBe(204);
    expect((await w.c1.db.execute(sql`select 1 from staff_pins where user_id = ${target}`)).rows).toHaveLength(0);
    expect((await w.call('DELETE', P.staffPin(target), { center: w.c1, token: admin })).status).toBe(204);
  });

  it("an audit row names the PC only inside an operation's transaction", async () => {
    const [d] = (await w.c1.db.execute(sql`insert into pc_devices (name, profile, token_hash) values ('t', 'reception', ${`h-${Date.now()}`}) returning id`)).rows as { id: number }[];
    const plain = await w.c1.db.execute(sql`insert into audit_log (model, action) values ('t', 'plain') returning device_id`);
    expect((plain.rows[0] as { device_id: number | null }).device_id).toBeNull();
    const inside = await w.c1.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('ecms.device_id', ${String(d!.id)}, true)`);
      return tx.execute(sql`insert into audit_log (model, action) values ('t', 'inside') returning device_id`);
    });
    expect((inside.rows[0] as { device_id: number }).device_id).toBe(d!.id);
    const after = await w.c1.db.execute(sql`insert into audit_log (model, action) values ('t', 'after') returning device_id`);
    expect((after.rows[0] as { device_id: number | null }).device_id).toBeNull();
  });
});
