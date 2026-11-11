// One-off repair, 2026-11-12, at the owner's request: center ibrahiemel-tatawy, student ST00578 (id 578).
// November 2026 was locked by the refund RF-2026-000001: it cancelled charge #2620 with note 'refunded', and a refunded
// month is never billed again for the same enrollment (apps/api/src/modules/billing/plans.ts, REFUND_NOTE). Plan #1991
// (550 − fixed 150) therefore never billed November, RC-2026-000095 (400) stayed credit, and the LMS, which subscribes
// settled monthly charges only, never subscribed her.
// This bills November on plan #1991 the way the monthly run does (billMonths: the same generator, the same columns),
// spends the credit (applyCredit) and writes an audit row, in one transaction under the student lock. The installments
// trigger then queues (578, 2026-11) for the LMS sync. Applied 2026-11-12 00:11 (AI_PROGRESS.md §6r).
//
// On the app VPS, as the API's user, with the live release's own modules (node_modules linked to the release):
//   mkdir -p /srv/ecms/oneoff && ln -sfn /srv/ecms/current/api/node_modules /srv/ecms/oneoff/node_modules
//   sudo -u ecms node --env-file=/etc/ecms/api.env /srv/ecms/oneoff/2026-11-12-rebill-st00578.mjs --dry-run
//   sudo -u ecms node --env-file=/etc/ecms/api.env /srv/ecms/oneoff/2026-11-12-rebill-st00578.mjs --apply
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';

const R = '/srv/ecms/current/api/dist';
const { baseConn, pg } = await import(`${R}/db/pg.js`);
const { guardPoolClients } = await import(`${R}/db/tenant-pools.js`);
const tenantSchema = await import(`${R}/db/tenant.schema.js`);
const { applyCredit, audit, lockStudents } = await import(`${R}/modules/billing/ledger.js`);
const { generateInstallments } = await import(`${R}/modules/billing/billing.logic.js`);

const DB = 'ecms_t_ibrahiemel_tatawy';
const STUDENT = 578, PLAN = 1991, ENROLLMENT = 788, GROUP = 3, REFUNDED_CHARGE = 2620, CREDIT_RECEIPT = 'RC-2026-000095';
const MONTH = '2026-11-01', AS_OF = '2026-11-12';
const EXPECT = { amount: 550, discountAmount: 150, dueDate: '2026-11-01', credit: 400 };

const mode = process.argv[2];
if (mode !== '--dry-run' && mode !== '--apply') {
  console.error('usage: … --dry-run | --apply');
  process.exit(2);
}
const ROLLBACK = new Error('dry run: rolled back');

const pool = new pg.Pool({ ...baseConn(), database: DB, max: 1, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000, application_name: 'ecms-oneoff' });
guardPoolClients(pool, 'oneoff', { dbName: DB });
const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
const q = async (tx, query) => (await tx.execute(query)).rows;
const fail = (msg) => { throw new Error(`refused: ${msg}`); };

let exit = 0;
try {
  await db.transaction(async (tx) => {
    await lockStudents(tx, [STUDENT]);

    const [p] = await q(tx, sql`
      select sp.id, sp.state, sp.type, sp.student_id as "studentId", sp.enrollment_id as "enrollmentId", e.group_id as "groupId", e.state as "enrollmentState",
        sp.amount::float8 as amount, sp.due_day as "dueDay", sp.start_date::text as "startDate", sp.end_date::text as "endDate",
        e.end_date::text as "enrollmentEndDate", g.end_date::text as "groupEndDate",
        (select c.academic_year_end::text from center_settings c where c.id = 1) as "academicYearEnd", g.schedule,
        sp.discount_type as "discountType", sp.discount_value::float8 as "discountValue", pp.prorate_first_month as "prorateFirstMonth"
      from student_plans sp
      left join enrollments e on e.id = sp.enrollment_id
      left join groups g on g.id = e.group_id
      left join payment_plans pp on pp.id = sp.plan_id
      where sp.id = ${PLAN}`);
    if (!p) fail(`plan #${PLAN} not found`);
    if (p.state !== 'active' || p.type !== 'monthly') fail(`plan #${PLAN} is ${p.state} / ${p.type}`);
    if (p.studentId !== STUDENT || p.enrollmentId !== ENROLLMENT || p.groupId !== GROUP) fail('plan / enrollment / group differ');
    if (p.enrollmentState !== 'active') fail(`enrollment #${ENROLLMENT} is ${p.enrollmentState}`);
    if (!p.endDate) fail('plan without an end date (not expected here)');

    const [{ live }] = await q(tx, sql`
      select count(*)::int as live from installments
      where student_id = ${STUDENT} and kind = 'monthly' and period_month = ${MONTH}::date and state <> 'cancelled'`);
    if (live !== 0) fail(`a live November charge exists already (${live})`);
    const [c] = await q(tx, sql`select state, note, enrollment_id as "enrollmentId" from installments where id = ${REFUNDED_CHARGE}`);
    if (!c || c.state !== 'cancelled' || c.note !== 'refunded' || c.enrollmentId !== ENROLLMENT) fail(`charge #${REFUNDED_CHARGE} is not the refunded November charge`);
    const [{ open }] = await q(tx, sql`select count(*)::int as open from installments where student_id = ${STUDENT} and state = 'open' and residual > 0`);
    if (open !== 0) fail(`the student has ${open} other open charge(s): the credit would not go to November alone`);
    const credits = await q(tx, sql`
      select receipt_no as "receiptNo", unallocated_amount::float8 as credit from payments
      where student_id = ${STUDENT} and state = 'posted' and unallocated_amount > 0 order by payment_date, id`);
    const credit = credits.reduce((s, x) => s + x.credit, 0);
    if (credit !== EXPECT.credit || credits.length !== 1 || credits[0].receiptNo !== CREDIT_RECEIPT) fail(`credit is ${JSON.stringify(credits)}`);

    // the monthly run's generator, called as billMonths calls it (plans.ts)
    const planned = generateInstallments(
      { type: 'monthly', amount: p.amount, installmentsCount: 1, intervalMonths: 1, dueDay: p.dueDay, registrationFee: 0, prorateFirstMonth: !!p.prorateFirstMonth },
      {
        startDate: p.startDate, endDate: p.endDate, enrollmentEndDate: p.enrollmentEndDate, groupEndDate: p.groupEndDate,
        academicYearEnd: p.academicYearEnd, discount: { type: p.discountType, value: p.discountValue },
        scheduleDays: (p.schedule ?? []).map((s) => s.day), asOf: AS_OF,
      },
    );
    const row = planned.find((r) => r.periodMonth === MONTH);
    if (!row) fail(`the generator has no ${MONTH} for plan #${PLAN}: ${JSON.stringify(planned)}`);
    if (row.amount !== EXPECT.amount || row.discountAmount !== EXPECT.discountAmount || row.dueDate !== EXPECT.dueDate) fail(`generated ${JSON.stringify(row)}`);

    const [ins] = await tx.insert(tenantSchema.installments).values({
      studentPlanId: p.id, studentId: STUDENT, enrollmentId: ENROLLMENT, groupId: GROUP, kind: 'monthly',
      seqNo: row.seqNo, periodMonth: row.periodMonth, dueDate: row.dueDate, amount: row.amount, discountAmount: row.discountAmount,
    }).returning({ id: tenantSchema.installments.id });
    const allocations = await applyCredit(tx, [STUDENT]);
    await audit(tx, {
      userId: null, model: 'student-plan', recordId: PLAN, action: 'update',
      changes: {
        repair: 'November billed again after the 2026-11-04 refund lock (platform support, owner request 2026-11-12)',
        installmentId: ins.id, periodMonth: MONTH, amount: row.amount, discountAmount: row.discountAmount, paidFrom: CREDIT_RECEIPT,
      },
    });

    const [after] = await q(tx, sql`select state, residual::float8 as residual, paid_amount::float8 as paid from installments where id = ${ins.id}`);
    const [rc] = await q(tx, sql`select unallocated_amount::float8 as credit from payments where receipt_no = ${CREDIT_RECEIPT}`);
    const broken = await q(tx, sql`
      select p.receipt_no from payments p
      where p.student_id = ${STUDENT} and p.state = 'posted'
        and p.amount <> coalesce((select sum(a.amount) from payment_allocations a where a.payment_id = p.id), 0) + p.unallocated_amount + p.refunded_amount`);
    const [queued] = await q(tx, sql`select count(*)::int as n from lms_queue where student_id = ${STUDENT} and period_month = ${MONTH}::date`);
    console.log(JSON.stringify({
      mode, inserted: { id: ins.id, ...row }, allocations, charge: after, [`${CREDIT_RECEIPT} credit after`]: rc.credit,
      ledgerInvariantBroken: broken.map((b) => b.receipt_no), lmsQueued: queued.n,
    }, null, 1));
    if (after.state !== 'paid' || after.residual !== 0 || rc.credit !== 0 || broken.length || allocations !== 1) fail('the result is not the expected one');
    if (mode === '--dry-run') throw ROLLBACK;
  });
  console.log('COMMITTED');
} catch (e) {
  if (e === ROLLBACK) console.log('ROLLED BACK (dry run)');
  else { console.error(String(e?.message ?? e)); exit = 1; }
} finally {
  await pool.end();
}
process.exit(exit);
