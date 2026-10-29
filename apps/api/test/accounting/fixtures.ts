/**
 * Fixtures of the accounting specs («الحسابات», docs/ACCOUNTING.md). Two databases:
 *   - the domain test DB (ECMS_DOMAIN_TEST_DB, shared with the billing / pos / inventory specs): posting through the real
 *     money services; these specs never change a center-wide setting there (another suite may be collecting cash);
 *   - ECMS_ACC_ISOLATED_DB (default `acc_iso`, `scripts/dev-tenant-db.sh acc_iso`): the backfill, the lock date, the
 *     «تتطلب وردية» switch and `live` — the specs that change the center's settings.
 * Every write goes through runInTx (inTx), so the before-commit flusher posts as in production. Checks are per student /
 * document / shift, plus the ledger-wide balance.
 */
import { expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { ACC_KEYS, addDays, cairoToday, round2, type AccKey } from '@ecms/shared';
import { ctx, runInTx, tdb, type AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { groups, paymentPlans, students, subjects, teachers } from '../../src/db/tenant.schema.js';
import type { TenantConn, TenantDb } from '../../src/db/types.js';
import { one, pgArray, rows } from '../../src/modules/billing/sql.js';
import { drainQueue } from '../../src/accounting/queue.js';
import { devTenantDb, testOwner, withTenant } from '../helpers/tenant-ctx.js';

export const today = cairoToday();
/** a user id no real row has (a fresh DB's first user is 1: a shift of theirs would take this actor's cash) */
export const actor = { userId: 990_001, ip: null };
const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
let seq = 0;
export const tag = (): string => `${run}${++seq}`;

export interface AccWorld {
  db: TenantDb;
  up: boolean;
  inTenant: <T>(fn: () => Promise<T>, user?: AuthUser) => Promise<T>;
  inTx: <T>(fn: (tx: TenantConn) => Promise<T>, user?: AuthUser) => Promise<T>;
  /** a transaction of a request from the reception screen (station `pos`: the shift and require-shift apply) */
  atPos: <T>(fn: (tx: TenantConn) => Promise<T>, user?: AuthUser) => Promise<T>;
  end: () => Promise<void>;
}

export async function openWorld(name: string): Promise<AccWorld> {
  const { db, pool } = devTenantDb(name);
  const up = await pool.query('select 1 from acc_settings limit 1').then(() => true, () => false);
  return {
    db, up,
    inTenant: (fn, user = testOwner) => withTenant(db, fn, user),
    inTx: (fn, user = testOwner) => withTenant(db, () => runInTx(fn), user),
    atPos: (fn, user = testOwner) => withTenant(db, () => {
      ctx().station = 'pos';
      return runInTx(fn);
    }, user),
    end: () => pool.end(),
  };
}

export const shared = await openWorld(process.env['ECMS_DOMAIN_TEST_DB'] ?? 'a4');

/** A group (teacher, subject) and a grade. */
export async function makeGroup(w: AccWorld): Promise<{ gradeId: number; groupId: number; teacherId: number; subjectId: number }> {
  return w.inTx(async (tx) => {
    const t = tag();
    const g = await one<{ id: number }>(tx, sql`select id from grades order by id limit 1`);
    const [s] = await tx.insert(subjects).values({ nameAr: `مادة ${t}`, code: `ACS${t}` }).returning({ id: subjects.id });
    const [te] = await tx.insert(teachers).values({ nameAr: `مدرس ${t}`, code: `ACT${t}` }).returning({ id: teachers.id });
    const [p] = await tx.insert(paymentPlans).values({ nameAr: `خطة ${t}`, type: 'monthly', amount: 300 }).returning({ id: paymentPlans.id });
    const [gr] = await tx.insert(groups).values({
      code: `ACG${t}`, name: `مجموعة ${t}`, subjectId: s!.id, teacherId: te!.id, gradeId: g!.id, capacity: 30, schedule: [],
      startDate: addDays(today, -90), endDate: addDays(today, 180), defaultPlanId: p!.id, state: 'active',
    }).returning({ id: groups.id });
    return { gradeId: g!.id, groupId: gr!.id, teacherId: te!.id, subjectId: s!.id };
  });
}

export async function makeStudent(w: AccWorld, gradeId: number): Promise<number> {
  return w.inTx(async (tx) => {
    const t = tag();
    const [s] = await tx.insert(students).values({ code: `ACS${t}`, nameAr: `طالب ${t}`, gradeId }).returning({ id: students.id });
    return s!.id;
  });
}

/** A user row (shifts are per user). */
export async function makeUser(w: AccWorld, name: string): Promise<number> {
  const r = await w.inTx((tx) => one<{ id: number }>(tx, sql`
    insert into users (login, name, password_hash, active) values (${`acc-${tag()}`}, ${name}, 'x', true) returning id`));
  return r!.id;
}

/** The system accounts' ids. */
export async function keys(w: AccWorld): Promise<Record<AccKey, number>> {
  const r = await w.inTenant(() => rows<{ key: AccKey; id: number }>(tdb(), sql`select system_key as key, id from acc_accounts where system_key is not null`));
  const out = Object.fromEntries(r.map((x) => [x.key, x.id])) as Record<AccKey, number>;
  for (const k of ACC_KEYS) expect(out[k], k).toBeTruthy();
  return out;
}

/** debit − credit of an account (system key or id), optionally for one party / session / item. */
export async function balance(w: AccWorld, account: AccKey | number, f: { student?: number; session?: number; item?: number; user?: number } = {}): Promise<number> {
  const r = await w.inTenant(() => one<{ v: number }>(tdb(), sql`
    select coalesce(sum(l.debit - l.credit), 0)::float8 as v from acc_lines l join acc_accounts a on a.id = l.account_id
    where ${typeof account === 'number' ? sql`a.id = ${account}` : sql`a.system_key = ${account}`}
      ${f.student ? sql`and l.party_type = 'student' and l.party_id = ${f.student}` : sql``}
      ${f.user ? sql`and l.party_type = 'user' and l.party_id = ${f.user}` : sql``}
      ${f.session ? sql`and l.session_id = ${f.session}` : sql``}
      ${f.item ? sql`and l.item_id = ${f.item}` : sql``}`));
  return round2(r?.v ?? 0);
}

export interface EntryRow {
  id: number;
  date: string;
  kind: string;
  purpose: string;
  ref: string | null;
  reversalOf: number | null;
  lines: { account: string; debit: number; credit: number; party: number | null }[];
}

/** The entries of a source (document or student), oldest first, with their lines by account system key (or code). */
export async function entriesOf(w: AccWorld, type: string, id: number): Promise<EntryRow[]> {
  return w.inTenant(() => rows<EntryRow>(tdb(), sql`
    select e.id, e.entry_date as date, e.kind, e.purpose, e.source_ref as ref, e.reversal_of as "reversalOf",
      (select jsonb_agg(jsonb_build_object('account', coalesce(a.system_key, a.code), 'debit', l.debit, 'credit', l.credit, 'party', l.party_id) order by l.id)
       from acc_lines l join acc_accounts a on a.id = l.account_id where l.entry_id = e.id) as lines
    from acc_entries e where e.source_type = ${type} and e.source_id = ${id} order by e.id`));
}

/** Σ per account of an entry list: { key: debit − credit } (zeros left out). */
export function net(entries: readonly EntryRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of entries) for (const l of e.lines) out[l.account] = round2((out[l.account] ?? 0) + Number(l.debit) - Number(l.credit));
  for (const k of Object.keys(out)) if (out[k] === 0) delete out[k];
  return out;
}

export const lines = (e: EntryRow) => e.lines.map((l) => ({ account: l.account, debit: Number(l.debit), credit: Number(l.credit) }));

/** Every entry balanced (Σ debit = Σ credit = total, ≥ 2 lines). */
export async function expectLedgerBalanced(w: AccWorld): Promise<void> {
  const bad = await w.inTenant(() => rows<{ id: number }>(tdb(), sql`
    select e.id from acc_entries e left join acc_lines l on l.entry_id = e.id
    group by e.id having coalesce(sum(l.debit), 0) <> coalesce(sum(l.credit), 0) or coalesce(sum(l.debit), 0) <> max(e.total) or count(l.id) < 2`));
  expect(bad).toEqual([]);
}

/** The student's AR and credit in the ledger = their subledgers (docs/ACCOUNTING.md §4, §9). */
export async function expectStudentReconciled(w: AccWorld, studentId: number, asOf = today): Promise<{ ar: number; credit: number }> {
  const sub = await w.inTenant(() => one<{ ar: number; credit: number }>(tdb(), sql`
    select coalesce((select sum(i.amount - i.discount_amount - coalesce((select sum(pa.amount) from payment_allocations pa where pa.installment_id = i.id), 0))
        from installments i where i.student_id = ${studentId} and i.state in ('open', 'paid') and i.due_date <= ${asOf}::date and i.amount - i.discount_amount > 0), 0)::float8 as ar,
      (coalesce((select sum(unallocated_amount) from payments where student_id = ${studentId} and state = 'posted'), 0)
        + coalesce((select sum(pa.amount) from payment_allocations pa join installments i on i.id = pa.installment_id
          where i.student_id = ${studentId} and i.state in ('open', 'paid') and i.due_date > ${asOf}::date), 0))::float8 as credit`));
  const ar = await balance(w, 'students_ar', { student: studentId });
  const credit = round2(-(await balance(w, 'student_credit', { student: studentId })));
  expect({ ar, credit }).toEqual({ ar: round2(sub!.ar), credit: round2(sub!.credit) });
  return { ar, credit };
}

/** How many of these are still queued. */
export async function queued(w: AccWorld, kind: string, ids: readonly number[]): Promise<number> {
  const r = await w.inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from acc_queue where kind = ${kind} and ref_id = any(${pgArray(ids)}::bigint[])`));
  return r?.n ?? 0;
}

export const drain = (w: AccWorld): Promise<unknown> => w.inTenant(() => drainQueue(tdb() as TenantConn, { maxRounds: 100 }));

export async function entryCount(w: AccWorld): Promise<number> {
  return (await w.inTenant(() => one<{ n: number }>(tdb(), sql`select count(*)::int as n from acc_entries`)))!.n;
}

/** Center-wide settings: ONLY in the isolated DB (never the shared one: another suite may be collecting cash). */
export async function setSettings(w: AccWorld, s: { live?: boolean; lockDate?: string | null; requireShift?: boolean; expenseLimit?: number }): Promise<void> {
  if (w === shared) throw new Error('accounting specs: never change a center-wide setting in the shared domain DB');
  await w.inTx(async (tx) => {
    if (s.live !== undefined) await tx.execute(sql`update acc_settings set live = ${s.live} where id = 1`);
    if (s.lockDate !== undefined) await tx.execute(sql`update acc_settings set lock_date = ${s.lockDate} where id = 1`);
    if (s.requireShift !== undefined) await tx.execute(sql`update acc_settings set require_shift = ${s.requireShift} where id = 1`);
    if (s.expenseLimit !== undefined) await tx.execute(sql`update acc_settings set expense_limit = ${s.expenseLimit} where id = 1`);
  });
}

/** A user of a seeded role (+ extra permissions). */
export function roleUser(role: string, id: number, perms: readonly string[], roles: string[] = [role]): AuthUser {
  return { id, name: role, kind: 'tenant', isOwner: false, roles, perms: new Set(perms), teacherId: null, tokenVersion: 0 };
}
