/**
 * GET API.pos.lookup (PosController.lookup) against the local tenant DB (ECMS_DOMAIN_TEST_DB):
 * - the exact code, in lower case, as scanned through the Arabic layout, with Arabic-Indic digits → one candidate and the
 *   card inline;
 * - the national ID; a phone shared by siblings (several candidates, no card; the student's own number first);
 * - the name (every word; more than 8 → `more`); archived and inactive students are found, with their state;
 * - phones only with student:read; 403 without any of POS_PERMS (a kiosk device, a student reader).
 */
import '../core/test-env.js';
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { POS_LIMITS } from '@ecms/shared';
import { withTenant } from '../helpers/tenant-ctx.js';
import type { AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { pgArray } from '../../src/modules/billing/sql.js';
import { PosController } from '../../src/modules/pos/pos.controller.js';
import { RUN, basics, createGroup, createStudents, createTeacher, enroll, failure, openDomainDb, roleUser, type Basics } from '../domain/sessions/fixtures.js';
import { arabicLayout } from './fixtures.js';

const { db, end, up } = await openDomainDb();
const ctl = new PosController();
const custom = (perms: string[], roles = ['custom']): AuthUser =>
  ({ id: 9400, name: 'x', kind: 'tenant', isOwner: false, roles, perms: new Set(perms), teacherId: null, tokenVersion: 0 });
const secretary = roleUser('secretary', 9401);

/** A number no other run has: 010 + 8 digits from the clock and RUN. */
const mobile = (n: number) => `+2010${String((Date.now() + n * 7919) % 100_000_000).padStart(8, '0')}`;

describe.skipIf(!up)('POS lookup', () => {
  let b: Basics;
  let st: number[];
  const code = new Map<number, string>();

  beforeAll(async () => {
    b = await basics(db);
    const teacherId = await createTeacher(db, 'مدرس البحث');
    const g = await createGroup(db, b, { teacherId });
    st = await createStudents(db, b, 6);
    await enroll(db, g, st.slice(0, 2));
    for (const r of (await db.execute(sql`select id, code from students where id = any(${pgArray(st)}::int[])`)).rows as { id: number; code: string }[]) {
      code.set(r.id, r.code);
    }
  });
  afterAll(() => end());

  const lookup = (q: string, user: AuthUser = secretary) => withTenant(db, () => ctl.lookup({ q }), user);

  it('the exact code: one candidate and its card inline', async () => {
    const s = st[0]!;
    const r = await lookup(code.get(s)!);
    expect(r).toMatchObject({ query: code.get(s), matchedBy: 'code', more: false });
    expect(r.candidates.map((c) => c.id)).toEqual([s]);
    expect(r.candidates[0]).toMatchObject({ code: code.get(s), status: 'active', active: true });
    expect(r.card?.student.id).toBe(s);
    expect(r.card?.groups).toHaveLength(1);
    expect(r.card?.money).toMatchObject({ balance: expect.any(Object), installments: expect.any(Array) });
  });

  it('in lower case, through the Arabic layout, with Arabic-Indic digits', async () => {
    const s = st[1]!;
    const c = code.get(s)!;
    for (const q of [c.toLowerCase(), arabicLayout(c), c.replace(/\d/g, (d) => String.fromCharCode(0x0660 + Number(d)))]) {
      const r = await lookup(q);
      expect(r.matchedBy, q).toBe('code');
      expect(r.candidates.map((x) => x.id), q).toEqual([s]);
    }
  });

  it('the national ID', async () => {
    const s = st[2]!;
    const nid = `305010112${String(Date.now() % 100_000).padStart(5, '0')}`;
    await db.execute(sql`update students set national_id = ${nid} where id = ${s}`);
    const r = await lookup(nid.replace(/\d/g, (d) => String.fromCharCode(0x0660 + Number(d))));
    expect(r).toMatchObject({ matchedBy: 'nationalId' });
    expect(r.candidates.map((x) => x.id)).toEqual([s]);
  });

  it('a phone siblings share: every sibling, no card; the student\'s own number first', async () => {
    const [a, c] = [st[3]!, st[4]!];
    const guardian = mobile(1);
    await db.execute(sql`update students set guardian_phone = ${guardian} where id = any(${pgArray([a, c])}::int[])`);
    await db.execute(sql`update students set phone = ${guardian} where id = ${c}`);
    const r = await lookup(`0${guardian.slice(3)}`);
    expect(r).toMatchObject({ matchedBy: 'phone', card: null, more: false });
    expect(r.candidates.map((x) => x.id)).toEqual([c, a]);
  });

  it('the name (every word); more than 8 → more; archived and inactive are found with their state', async () => {
    const word = `استقبال${RUN.replace(/\d/g, '')}`;
    const many = await createStudents(db, b, POS_LIMITS.candidatesMax + 1);
    await db.execute(sql`update students set name_ar = 'سلمى ' || ${word} || ' ' || id where id = any(${pgArray(many)}::int[])`);
    const r = await lookup(`سلمى ${word}`);
    expect(r).toMatchObject({ matchedBy: 'name', more: true, card: null });
    expect(r.candidates).toHaveLength(POS_LIMITS.candidatesMax);

    const [archived, suspended] = [many[0]!, many[1]!];
    await db.execute(sql`update students set active = false where id = ${archived}`);
    await db.execute(sql`update students set status = 'suspended' where id = ${suspended}`);
    const one = await lookup(`سلمى ${word} ${archived}`);
    expect(one.candidates.map((x) => [x.id, x.active])).toEqual([[archived, false]]);
    expect(one.card?.student).toMatchObject({ id: archived, active: false });
    const byCode = await lookup((await db.execute(sql`select code from students where id = ${suspended}`)).rows[0]!['code'] as string);
    expect(byCode.candidates[0]).toMatchObject({ id: suspended, status: 'suspended', active: true });
  });

  it('nobody: no candidates, no card', async () => {
    expect(await lookup(`لا يوجد ${RUN}`)).toMatchObject({ matchedBy: null, candidates: [], card: null, more: false });
  });

  it('phones only with student:read; 403 without attendance:mark / payment:collect / exam:mark', async () => {
    const s = st[3]!;
    const withPhones = await lookup(code.get(s)!);
    expect(withPhones.candidates[0]!.guardianPhone).not.toBeNull();
    const cashier = await lookup(code.get(s)!, custom(['payment:collect']));
    expect(cashier.candidates[0]).toMatchObject({ phone: null, guardianPhone: null, guardianName: null });
    expect(await failure(lookup(code.get(s)!, custom(['student:read'])))).toMatchObject({ status: 403 });
    expect(await failure(lookup(code.get(s)!, custom(['kiosk:checkin'], ['kiosk'])))).toMatchObject({ status: 403 });
    expect(await failure(withTenant(db, () => ctl.student(s), custom(['kiosk:checkin'], ['kiosk'])))).toMatchObject({ status: 403 });
  });
});
