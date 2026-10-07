/**
 * End-to-end domain flow against the local tenant DB created by `scripts/dev-tenant-db.sh a4`:
 * subject/teacher/group (Sat/Tue 16:00-18:00) through the hooks, enroll 3 students (+ capacity/waitlist),
 * generate sessions, save attendance, collect 350 EGP (idempotent), receipt, void; per-session charges + credit.
 * Skipped automatically when the database is not reachable.
 */
import '../core/test-env.js'; // receiptData builds the receipt's public link from the env (TENANT_BASE_DOMAIN)
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import { addDays, cairoToday } from '@ecms/shared';
import { devTenantDb, withTenant } from '../helpers/tenant-ctx.js';
import { runInTx, tdb } from '../../src/core/tenancy/tenant-context.js';
import { getHooks, type Values } from '../../src/registry/hooks.js';
import { classSessions, grades, groups, installments, paymentPlans, payments, students, subjects, teachers } from '../../src/db/tenant.schema.js';
import type { TenantConn } from '../../src/db/types.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { enrollStudents } from '../../src/modules/groups/enrollment.js';
import { generateSessions } from '../../src/modules/groups/sessions.js';
import { attendanceSheet, dayCards, saveAttendance } from '../../src/modules/attendance/attendance.service.js';
import { collectPayment, voidPayment } from '../../src/modules/billing/payments.js';
import { receiptData, studentAccount } from '../../src/modules/billing/account.js';
import { studentBalance } from '../../src/modules/billing/ledger.js';
import { dashboard } from '../../src/modules/dashboard/dashboard.service.js';

const { db, pool } = devTenantDb(process.env['ECMS_DOMAIN_TEST_DB'] ?? 'a4');
const dbUp = await pool.query('select 1 from center_settings limit 1').then(() => true, () => false);
const actor = { userId: 1, ip: null };
const today = cairoToday();
const run = `${Date.now() % 100000}`;

/** Create a row the way the generic engine does: beforeCreate → insert → afterCreate, in one tx. */
async function createVia<T extends { id: number }>(model: string, tx: TenantConn, values: Values, insert: (v: Values) => Promise<T>): Promise<T> {
  const h = getHooks(model);
  const v = h.beforeCreate ? await h.beforeCreate(values, tx) : values;
  const row = await insert(v);
  await h.afterCreate?.({ ...v, ...row }, tx);
  return row;
}

describe.skipIf(!dbUp)('domain flow (tenant DB ecms_t_a4)', () => {
  let gradeId: number;
  let subjectId: number;
  let teacherId: number;
  let monthlyPlanId: number;
  let perSessionPlanId: number;
  let groupId: number;
  let studentIds: number[] = [];

  beforeAll(async () => {
    registerDomainHooks();
    await withTenant(db, () => runInTx(async (tx) => {
      const [g] = await tx.select({ id: grades.id }).from(grades).where(inArray(grades.shortAr, ['الثالث الثانوي', 'تالتة ثانوي'])).limit(1); // «تالتة ثانوي» before migration 0003
      gradeId = g!.id;
      [{ id: subjectId }] = await tx.insert(subjects).values({ nameAr: `رياضيات ${run}`, code: `MATH${run}` }).returning({ id: subjects.id }) as [{ id: number }];
      [{ id: monthlyPlanId }] = await tx.insert(paymentPlans).values({ nameAr: `شهري ${run}`, type: 'monthly', amount: 300, dueDay: 1 }).returning({ id: paymentPlans.id }) as [{ id: number }];
      [{ id: perSessionPlanId }] = await tx.insert(paymentPlans).values({ nameAr: `حصة ${run}`, type: 'per_session', amount: 80 }).returning({ id: paymentPlans.id }) as [{ id: number }];
    }));
  });

  afterAll(async () => {
    await pool.end();
  });

  it('creates a teacher and a Sat/Tue group through the hooks (codes + sessions)', async () => {
    await withTenant(db, () => runInTx(async (tx) => {
      const teacher = await createVia('teacher', tx, { nameAr: 'أحمد سمير', title: 'mr' }, async (v) =>
        (await tx.insert(teachers).values(v as typeof teachers.$inferInsert).returning())[0]!);
      teacherId = teacher.id;
      expect(teacher.code).toMatch(/^T\d{3,}$/);

      await expect(getHooks('group').beforeCreate!({ name: 'x', schedule: [{ day: 6, start: '18:00', end: '16:00' }] }, tx))
        .rejects.toMatchObject({ response: { code: 'invalid_schedule' } });

      const group = await createVia('group', tx, {
        name: `رياضيات الثالث الثانوي ${run}`, subjectId, teacherId, gradeId, capacity: 3,
        schedule: [{ day: 6, start: '16:00', end: '18:00' }, { day: 2, start: '16:00', end: '18:00' }],
        startDate: today, endDate: addDays(today, 60), defaultPlanId: monthlyPlanId, state: 'active',
      }, async (v) => (await tx.insert(groups).values(v as typeof groups.$inferInsert).returning())[0]!);
      groupId = group.id;
      expect(group.code).toMatch(/^G\d{4,}$/);
      const sessions = await tx.select().from(classSessions).where(eq(classSessions.groupId, groupId));
      expect(sessions.length).toBeGreaterThanOrEqual(7);
      expect(sessions.every((s) => s.startTime === '16:00:00' && [6, 2].includes(new Date(`${s.date}T00:00:00Z`).getUTCDay()))).toBe(true);
    }));
  });

  it('creates students with codes and national-ID auto-fill', async () => {
    await withTenant(db, () => runInTx(async (tx) => {
      const names = ['محمد أحمد علي', 'منة الله محمود حسن', 'يوسف إبراهيم سعيد', 'سارة خالد عمر'];
      // born 2008-01-01 in Cairo (01), male (odd 13th digit); free the NID if a previous run used it
      const nid = `308010101${run.slice(-3).padStart(3, '0')}57`;
      await tx.update(students).set({ nationalId: null }).where(eq(students.nationalId, nid));
      studentIds = [];
      for (const [i, nameAr] of names.entries()) {
        const s = await createVia('student', tx, {
          nameAr, gradeId, guardianPhone: `+2010${run.padStart(5, '0')}${i}${i}${i}`.slice(0, 13),
          ...(i === 0 ? { nationalId: nid } : {}),
        }, async (v) => (await tx.insert(students).values(v as typeof students.$inferInsert).returning())[0]!);
        expect(s.code).toMatch(/^ST\d{5,}$/);
        if (i === 0) expect([s.birthdate, s.gender, s.governorate]).toEqual(['2008-01-01', 'male', 'cairo']);
        studentIds.push(s.id);
      }
    }));
  });

  it('enrolls 3 students (plans + installments), then reports duplicates, full group and waitlist', async () => {
    await withTenant(db, async () => {
      const r = await runInTx((tx) => enrollStudents(tx, groupId, { studentIds: studentIds.slice(0, 3) }, 1));
      expect(r.enrolled.sort()).toEqual(studentIds.slice(0, 3).sort());
      expect(r.errors).toEqual([]);

      const again = await runInTx((tx) => enrollStudents(tx, groupId, { studentIds: [studentIds[0]!, studentIds[3]!] }, 1));
      expect(again.errors.map((e) => e.code).sort()).toEqual(['already_enrolled', 'group_full']);
      const wait = await runInTx((tx) => enrollStudents(tx, groupId, { studentIds: [studentIds[3]!], waitlist: true }, 1));
      expect(wait.waitlisted).toEqual([studentIds[3]]);

      // monthly plans bill up to the current month: the group runs two more months, they are added when they start
      const inst = await tdb().select().from(installments).where(eq(installments.studentId, studentIds[0]!));
      expect(inst).toHaveLength(1);
      expect(inst[0]).toMatchObject({ kind: 'monthly', amount: 300, groupId, periodMonth: `${today.slice(0, 7)}-01`, dueDate: today });
      const none = await tdb().select().from(installments).where(eq(installments.studentId, studentIds[3]!));
      expect(none).toEqual([]);
    });
  });

  it('generates sessions on demand idempotently', async () => {
    await withTenant(db, async () => {
      const first = await runInTx((tx) => generateSessions(tx, groupId, { from: today, to: addDays(today, 60) }));
      expect(first).toBeGreaterThan(0);
      const second = await runInTx((tx) => generateSessions(tx, groupId, { from: today, to: addDays(today, 60) }));
      expect(second).toBe(0);
    });
  });

  it('saves attendance in one batch and shows it on the sheet and day cards', async () => {
    await withTenant(db, async () => {
      const [session] = await tdb().select().from(classSessions).where(eq(classSessions.groupId, groupId)).orderBy(classSessions.date).limit(1);
      const sheet = await attendanceSheet(tdb(), session!.id, null, 'ar');
      expect(sheet.rows.map((r) => r.studentId).sort()).toEqual(studentIds.slice(0, 3).sort());
      expect(sheet.rows.every((r) => r.status === null && !r.guest)).toBe(true);

      const [a, b, c] = studentIds as [number, number, number];
      const saved = await runInTx((tx) => saveAttendance(tx, session!.id, [
        { studentId: a, status: 'present' }, { studentId: b, status: 'absent', note: 'عيان' }, { studentId: c, status: 'late' },
      ], null, 1));
      expect(saved).toMatchObject({ saved: 3, charged: 0, rejected: [], marksRejected: [] });
      await runInTx((tx) => saveAttendance(tx, session!.id, [{ studentId: b, status: 'excused' }], null, 1));

      const after = await attendanceSheet(tdb(), session!.id, null, 'ar');
      expect(after.session.state).toBe('done');
      expect(Object.fromEntries(after.rows.map((r) => [r.studentId, r.status]))).toEqual({ [a]: 'present', [b]: 'excused', [c]: 'late' });
      expect(after.rows.find((r) => r.studentId === a)!.checkInAt).toBeTruthy();

      const cards = await dayCards(tdb(), session!.date, null, 'ar');
      const card = cards.find((x) => x.id === session!.id)!;
      expect(card).toMatchObject({ enrolled: 3, present: 2, absent: 0, startTime: '16:00', endTime: '18:00', teacher: 'أ. أحمد سمير' });
      const theirs = await dayCards(tdb(), session!.date, -1, 'ar');
      expect(theirs.find((x) => x.id === session!.id)).toBeUndefined();
    });
  });

  it('collects 350 EGP (FIFO, idempotent; what is not due yet stays credit), prints the receipt, then voids it', async () => {
    await withTenant(db, async () => {
      const sid = studentIds[0]!;
      const key = `test-${run}-collect`;
      const req = { studentId: sid, amount: 350, method: 'cash' };
      const paid = await runInTx((tx) => collectPayment(tx, req, key, actor));
      expect(paid.receiptNo).toMatch(/^RC-\d{4}-\d{6}$/);
      expect(paid.allocations.map((x) => x.amount)).toEqual([300]);
      expect(paid.unallocated).toBe(50);
      expect(paid.balance).toMatchObject({ dueNow: 0, totalOpen: 0, credit: 50 });

      const replay = await runInTx((tx) => collectPayment(tx, req, key, actor));
      expect(replay.paymentId).toBe(paid.paymentId);
      const count = await tdb().select({ id: payments.id }).from(payments).where(eq(payments.idempotencyKey, key));
      expect(count).toHaveLength(1);

      const receipt = await receiptData(tdb(), paid.paymentId, 'ar');
      expect(receipt.lines).toHaveLength(2);
      expect(receipt.lines[0]!.description).toMatch(/^رسوم شهر .+ \d{4} — رياضيات الثالث الثانوي/);
      expect(receipt.lines[1]).toMatchObject({ amount: 50, periodMonth: null });
      expect(receipt.balanceAfter).toMatchObject({ dueNow: 0, credit: 50 });
      expect(receipt.student.code).toMatch(/^ST/);

      const account = await studentAccount(tdb(), sid, 'ar');
      expect(account.installments).toHaveLength(1);
      expect(account.installments[0]!.payStatus).toBe('paid');
      expect(account.balance.credit).toBe(50);
      expect(account.payments[0]!.receiptNo).toBe(paid.receiptNo);

      const voided = await runInTx((tx) => voidPayment(tx, paid.paymentId, 'سُجّلت بالخطأ', actor));
      expect(voided).toMatchObject({ state: 'void', receiptNo: paid.receiptNo });
      const reopened = await tdb().select().from(installments).where(eq(installments.studentId, sid)).orderBy(installments.dueDate);
      expect(reopened.every((i) => i.paidAmount === 0 && i.state === 'open')).toBe(true);
      expect(await studentBalance(tdb(), sid)).toMatchObject({ dueNow: 300, credit: 0 });
      await expect(runInTx((tx) => voidPayment(tx, paid.paymentId, 'مرة أخرى', actor))).rejects.toMatchObject({ response: { code: 'already_void' } });
    });
  });

  it('per-session plan: charges from attendance, spends credit, and cancels on absence', async () => {
    await withTenant(db, async () => {
      const g2 = await runInTx(async (tx) => createVia('group', tx, {
        name: `فيزياء بالحصة ${run}`, subjectId, teacherId, gradeId, capacity: 10,
        schedule: [{ day: 6, start: '10:00', end: '12:00' }, { day: 2, start: '10:00', end: '12:00' }],
        startDate: today, endDate: addDays(today, 30), defaultPlanId: perSessionPlanId, state: 'active',
      }, async (v) => (await tx.insert(groups).values(v as typeof groups.$inferInsert).returning())[0]!));
      const sid = studentIds[3]!;
      const enr = await runInTx((tx) => enrollStudents(tx, g2.id, { studentIds: [sid] }, 1));
      expect(enr.enrolled).toEqual([sid]);

      // 100 EGP with nothing due → all credit
      const pre = await runInTx((tx) => collectPayment(tx, { studentId: sid, amount: 100, method: 'vodafone_cash' }, null, actor));
      expect(pre).toMatchObject({ allocations: [], unallocated: 100 });

      const [session] = await tdb().select().from(classSessions).where(eq(classSessions.groupId, g2.id)).orderBy(classSessions.date).limit(1);
      const present = await runInTx((tx) => saveAttendance(tx, session!.id, [{ studentId: sid, status: 'present' }], null, 1));
      expect(present).toMatchObject({ saved: 1, charged: 1, rejected: [], marksRejected: [] });
      let bal = await studentBalance(tdb(), sid);
      expect(bal.credit).toBe(20);
      const [charge] = await tdb().select().from(installments).where(sql`${installments.sessionId} = ${session!.id} and ${installments.studentId} = ${sid}`);
      expect(charge).toMatchObject({ kind: 'session', amount: 80, paidAmount: 80, state: 'paid' });

      const absent = await runInTx((tx) => saveAttendance(tx, session!.id, [{ studentId: sid, status: 'absent' }], null, 1));
      expect(absent.charged).toBe(0);
      bal = await studentBalance(tdb(), sid);
      expect(bal.credit).toBe(100);
      const [cancelled] = await tdb().select().from(installments).where(eq(installments.id, charge!.id));
      expect(cancelled).toMatchObject({ state: 'cancelled', paidAmount: 0 });

      const again = await runInTx((tx) => saveAttendance(tx, session!.id, [{ studentId: sid, status: 'late' }], null, 1));
      expect(again.charged).toBe(1);
      expect((await studentBalance(tdb(), sid)).credit).toBe(20);
    });
  });

  it('import hook: enrollGroup (waitlist when full) and an idempotent opening balance', async () => {
    await withTenant(db, () => runInTx(async (tx) => {
      const g3 = await createVia('group', tx, {
        name: `كيمياء ${run}`, subjectId, teacherId, gradeId, capacity: 1, schedule: [{ day: 0, start: '12:00', end: '13:30' }],
        startDate: today, defaultPlanId: monthlyPlanId, state: 'active',
      }, async (v) => (await tx.insert(groups).values(v as typeof groups.$inferInsert).returning())[0]!);
      const importRow = getHooks('student').afterImportRow!;
      const [a, b] = [studentIds[1]!, studentIds[2]!];
      await importRow({ id: a }, { enrollGroup: { id: g3.id, display: g3.name }, openingBalance: 150 }, tx);
      await importRow({ id: b }, { enrollGroup: String(g3.id) }, tx);
      await importRow({ id: a }, { enrollGroup: g3.id, openingBalance: 150 }, tx); // re-import: no duplicates
      const states = await tx.execute(sql`select student_id, state from enrollments where group_id = ${g3.id} order by student_id`);
      expect(states.rows).toEqual([{ student_id: a, state: 'active' }, { student_id: b, state: 'waitlist' }].sort((x, y) => x.student_id - y.student_id));
      const opening = await tx.select().from(installments).where(sql`${installments.studentId} = ${a} and ${installments.kind} = 'opening'`);
      expect(opening).toHaveLength(1);
      expect(opening[0]).toMatchObject({ amount: 150, dueDate: today, state: 'open' });
    }));
  });

  it('builds the dashboard', async () => {
    await withTenant(db, async () => {
      const d = await dashboard(tdb(), { teacherId: null, finance: true }, 'ar');
      expect(d.activeStudents).toBeGreaterThanOrEqual(4);
      expect(d.collectionsByMonth).toHaveLength(6);
      expect(d.collectionsByMonth.at(-1)!.month).toBe(today.slice(0, 7));
      expect(d.collectionsByMonth.at(-1)!.amount).toBeGreaterThanOrEqual(100);
      const t = await dashboard(tdb(), { teacherId, finance: false }, 'ar');
      expect(t.collectedThisMonth).toBe(0);
      expect(t.topOverdue).toEqual([]);
    });
  });
});
