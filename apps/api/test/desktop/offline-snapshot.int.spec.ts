/**
 * What an approved PC downloads (docs/DESKTOP-OFFLINE-PLAN.md §3; modules/offline/snapshot.ts): gzip, the device token only, only what the reception needs, the
 * center's own data and no other's. Its size on a center of realistic size is printed and bounded here, and recorded in the plan.
 */
import { listing, openWorld, sql, freshIp, type Center, type World } from '../mobile/staff-world.js';
import { request as httpRequest } from 'node:http';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cairoToday, DESKTOP_PATHS, OFFLINE_PATHS as P, type OfflineSnapshot, type PcApprovalCreateResponse, type PcRedeemResponse } from '@ecms/shared';
import { SEED_GRADES } from '../../src/db/seed-data.js';
import { grades } from '../../src/db/tenant.schema.js';
import { pinVerifier, snapshotVerifier } from '../../src/modules/offline/pins.js';

const w: World = await openWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

async function approve(name: string, c: Center = w.c1): Promise<string> {
  const a = await w.webToken(c, 'admin');
  const made = await w.call<PcApprovalCreateResponse & { code: string }>('POST', DESKTOP_PATHS.pcApprovals, { center: c, token: a, body: { name, profile: 'reception' } });
  const r = await w.call<PcRedeemResponse>('POST', DESKTOP_PATHS.redeem, { center: c, ip: freshIp(), body: { code: made.body.code, appVersion: '0.3.0' } });
  return r.body.token;
}

/** The raw bytes: the world's own call reads text. */
function fetchRaw(token: string | null, c: Center = w.c1): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: c.host, 'x-forwarded-for': freshIp(), 'accept-encoding': 'gzip' };
    if (token) headers['authorization'] = `Bearer ${token}`;
    const req = httpRequest({ host: '127.0.0.1', port: w.port, method: 'GET', path: P.snapshot, headers }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (d: Buffer) => parts.push(d));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) }));
    });
    req.on('error', reject);
    req.end();
  });
}

const get = async (token: string, c: Center = w.c1): Promise<OfflineSnapshot> => {
  const r = await fetchRaw(token, c);
  expect(r.status, r.body.toString('utf8').slice(0, 200)).toBe(200);
  return JSON.parse(gunzipSync(r.body).toString('utf8')) as OfflineSnapshot;
};

describe.skipIf(!w.up)('offline: the snapshot', () => {
  let pc: string;

  beforeAll(async () => {
    await w.setApps(listing([]));
    await w.c1.db.execute(sql`update students set national_id = '29001010101234', notes = 'سري' where id = ${w.c1.students.s1}`);
    pc = await approve('Reception 1');
  });

  it('gzip, not cached, the device token only', async () => {
    const r = await fetchRaw(pc);
    expect(r.status).toBe(200);
    expect(r.headers['content-encoding']).toBe('gzip');
    expect(r.headers['cache-control']).toBe('no-store');
    expect((await fetchRaw(null)).status).toBe(401);
    expect((await fetchRaw(`pcd_${'x'.repeat(43)}`)).status).toBe(401);
    expect((await fetchRaw(await w.webToken(w.c1, 'owner'))).status).toBe(401);
  });

  it('its epoch, its day, its PC, and the center it belongs to', async () => {
    const s = await get(pc);
    const { epoch } = (await w.c1.db.execute(sql`select epoch from offline_state`)).rows[0] as { epoch: string };
    expect(s.epoch).toBe(epoch);
    expect(s.today).toBe(cairoToday());
    expect(s.device).toMatchObject({ name: 'Reception 1', profile: 'reception' });
    expect(s.center.nameAr).toBe('مركز النور 1');
    expect(s.students.map((x) => x.id).sort()).toEqual(Object.values(w.c1.students).sort());
    // a token of one center opens nothing at another
    expect((await fetchRaw(pc, w.c2)).status).toBe(401);
    const other = await get(await approve('Other', w.c2), w.c2);
    expect(other.epoch).not.toBe(s.epoch);
  });

  it('only what the reception needs: no national ID, no notes, no sign-in details', async () => {
    const text = JSON.stringify(await get(pc));
    for (const secret of ['29001010101234', 'سري', 'passwordHash', 'password_hash', 'token_hash', 'tokenHash', 'publicToken', 'public_token']) {
      expect(text.includes(secret), secret).toBe(false);
    }
  });

  it('staff: only those with a PIN, active, with only the permissions a PC checks', async () => {
    expect((await get(pc)).staff).toEqual([]);
    const verifier = await pinVerifier('1234');
    for (const key of ['secretary', 'teacher', 'owner', 'accountant'] as const) {
      await w.c1.db.execute(sql`insert into staff_pins (user_id, verifier) values (${w.c1.users[key]}, ${verifier}) on conflict do nothing`);
    }
    await w.c1.db.execute(sql`update users set active = false where id = ${w.c1.users.accountant}`);
    try {
      const { staff } = await get(pc);
      expect(staff.map((s) => s.id).sort((a, b) => a - b)).toEqual([w.c1.users.secretary, w.c1.users.teacher, w.c1.users.owner].sort((a, b) => a - b));
      const secretary = staff.find((s) => s.id === w.c1.users.secretary)!;
      expect(secretary.perms).toContain('payment:collect');
      expect(secretary.perms).not.toContain('*');
      expect(secretary.pinVerifier).toBe(snapshotVerifier(verifier));
      expect(JSON.stringify(staff)).not.toContain(verifier.split('$')[5]!);
      expect(staff.find((s) => s.id === w.c1.users.owner)!.perms).toEqual(['*']);
      expect(staff.find((s) => s.id === w.c1.users.teacher)!.perms).not.toContain('payment:collect');
    } finally {
      await w.c1.db.execute(sql`update users set active = true where id = ${w.c1.users.accountant}`);
      await w.c1.db.execute(sql`delete from staff_pins`);
    }
  });

  it('money only for those who owe or hold anything; a credit with nothing open still counts', async () => {
    const { s1, s2 } = w.c1.students;
    await w.c1.db.execute(sql`insert into sequences (code, prefix, padding, next_value, reset) values ('receipt', 'RC', 6, 1, 'yearly') on conflict do nothing`);
    await w.c1.db.execute(sql`insert into installments (student_id, kind, seq_no, due_date, amount) values (${s1}, 'extra', 1, ${cairoToday()}::date, 250)`);
    await w.c1.db.execute(sql`
      insert into payments (receipt_no, student_id, payment_date, amount, method, unallocated_amount, public_token)
      values ('RC-T-1', ${s2}, ${cairoToday()}::date, 40, 'cash', 40, 'snapshot-test-token')`);
    const s = await get(pc);
    expect(s.balances.find((x) => x.studentId === s1)).toMatchObject({ dueNow: 250, totalOpen: 250, credit: 0 });
    expect(s.balances.find((x) => x.studentId === s2)).toMatchObject({ dueNow: 0, credit: 40 });
    expect(s.balances.find((x) => x.studentId === w.c1.students.s3)).toBeUndefined();
    expect(s.installments.filter((i) => i.studentId === s1)).toHaveLength(1);
    expect(s.lastPayments.find((x) => x.studentId === s2)).toMatchObject({ receiptNo: 'RC-T-1', amount: 40 });
  });

  it('a center of realistic size: its size, printed and bounded (2,000 students, 40 groups, 2 enrollments each, 3 open charges each)', async () => {
    const c = w.c2;
    const token = await approve('Big', c);
    await c.db.insert(grades).values(SEED_GRADES).onConflictDoNothing();
    await c.db.execute(sql`insert into subjects (name_ar, code) values ('الرياضيات', 'MATH')`);
    await c.db.execute(sql`insert into payment_plans (name_ar, type, amount) values ('شهري', 'monthly', 300)`);
    await c.db.execute(sql`
      insert into teachers (name_ar, title) select 'مدرس ' || g, 'mr' from generate_series(1, 20) g`);
    await c.db.execute(sql`
      insert into groups (name, code, state, active, capacity, start_date, teacher_id, subject_id, grade_id, default_plan_id, schedule)
      select 'مجموعة الصف ' || g, 'GX' || g, 'active', true, 60, current_date, (select min(id) from teachers) + (g % 20), (select min(id) from subjects), (select min(id) from grades), (select min(id) from payment_plans),
        '[{"day":0,"start":"16:00","end":"18:00"},{"day":3,"start":"16:00","end":"18:00"}]'::jsonb
      from generate_series(1, 40) g`);
    await c.db.execute(sql`
      insert into students (code, name_ar, phone, guardian_phone, guardian_name)
      select 'SX' || lpad(s::text, 6, '0'), 'الطالب محمد أحمد عبد الرحمن ' || s, '+2010' || lpad(s::text, 8, '0'), '+2011' || lpad(s::text, 8, '0'), 'ولي أمر الطالب ' || s
      from generate_series(1, 2000) s`);
    await c.db.execute(sql`
      insert into enrollments (student_id, group_id, state, start_date)
      select st.id, g.id, 'active', current_date from students st
      cross join generate_series(1, 2) n
      join lateral (select id from groups where code like 'GX%' order by (id + st.id * n) % 40 limit 1) g on true
      where st.code like 'SX%'
      on conflict do nothing`);
    await c.db.execute(sql`
      insert into installments (student_id, kind, seq_no, due_date, amount)
      select st.id, 'extra', n, current_date + n * 30, 300 from students st cross join generate_series(1, 3) n where st.code like 'SX%'`);
    const r = await fetchRaw(token, c);
    expect(r.status).toBe(200);
    const raw = gunzipSync(r.body);
    const s = JSON.parse(raw.toString('utf8')) as OfflineSnapshot;
    expect(s.students.length).toBeGreaterThanOrEqual(2000);
    expect(s.installments.length).toBeGreaterThanOrEqual(6000);
    console.log(`SNAPSHOT SIZE: ${s.students.length} students, ${s.enrollments.length} enrollments, ${s.installments.length} charges, ${s.sessions.length} sessions: ${(raw.length / 1024 / 1024).toFixed(2)} MB raw, ${(r.body.length / 1024).toFixed(0)} KB gzip`);
    expect(r.body.length).toBeLessThan(2 * 1024 * 1024);
  }, 120_000);
});
