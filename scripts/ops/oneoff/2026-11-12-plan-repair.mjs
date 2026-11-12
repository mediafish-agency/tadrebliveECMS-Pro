// One-off repair, 2026-11-12, at the owner's request: center ibrahiemel-tatawy, after the «plan-edit» release.
//  1. Three students billed November twice by a plan change after a group move (and ST00821 a third time, by a general
//     plan): the extra charges are cancelled (note 'plan changed'), the stray general plan closed. All unpaid: no money
//     moves. The charge kept is the latest plan's (the discount staff meant to give).
//  2. ~955 enrollments moved to another group on 2026-11-06..08 keep their November charges on the old group: they move to
//     the enrollment's group (moveEnrollmentCharges, as every group move now does), one short transaction each.
// The live release's own functions; accounting and the LMS follow through their triggers and sweeps.
//
// On the app VPS, as the API's user:
//   mkdir -p /srv/ecms/oneoff && ln -sfn /srv/ecms/current/api/node_modules /srv/ecms/oneoff/node_modules
//   sudo -u ecms node --env-file=/etc/ecms/api.env /srv/ecms/oneoff/2026-11-12-plan-repair.mjs --dry-run
//   sudo -u ecms node --env-file=/etc/ecms/api.env /srv/ecms/oneoff/2026-11-12-plan-repair.mjs --apply
// `--doubles-only` (with either mode) does part 1 alone: it needs nothing of the new release. `--moves-only` does part 2
// alone (part 1 was applied on 2026-11-12 13:46 with --doubles-only, before the release).
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';

const R = '/srv/ecms/current/api/dist';
const { baseConn, pg } = await import(`${R}/db/pg.js`);
const { guardPoolClients } = await import(`${R}/db/tenant-pools.js`);
const tenantSchema = await import(`${R}/db/tenant.schema.js`);
const { applyCredit, audit, cancelCharges, lockStudents } = await import(`${R}/modules/billing/ledger.js`);
const doublesOnly = process.argv.includes('--doubles-only');
const movesOnly = process.argv.includes('--moves-only');
const { moveEnrollmentCharges } = await import(`${R}/modules/billing/plans.js`);
if (!doublesOnly && typeof moveEnrollmentCharges !== 'function') {
  console.error('this release has no moveEnrollmentCharges: deploy the plan-edit release first, or run --doubles-only');
  process.exit(2);
}

const DB = 'ecms_t_ibrahiemel_tatawy';
const MONTH = '2026-11-01';
/** code → the charges to cancel (all unpaid, November), the general plan to close, the charge that stays */
const DOUBLES = [
  { code: 'ST01117', cancel: [3283], closePlan: null, keep: 4149 },
  { code: 'ST01106', cancel: [2303], closePlan: null, keep: 4150 },
  { code: 'ST00821', cancel: [2688, 4124], closePlan: 2367, keep: 4125 },
];

const mode = process.argv[2];
if (mode !== '--dry-run' && mode !== '--apply') {
  console.error('usage: … --dry-run | --apply');
  process.exit(2);
}
const dry = mode === '--dry-run';
const ROLLBACK = new Error('dry run: rolled back');

const pool = new pg.Pool({ ...baseConn(), database: DB, max: 1, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000, application_name: 'ecms-oneoff' });
guardPoolClients(pool, 'oneoff', { dbName: DB });
const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
const q = async (c, query) => (await c.execute(query)).rows;
const fail = (msg) => { throw new Error(`refused: ${msg}`); };
/** one transaction; rolled back in a dry run */
async function tx(fn) {
  let out;
  try {
    await db.transaction(async (t) => {
      out = await fn(t);
      if (dry) throw ROLLBACK;
    });
  } catch (e) {
    if (e !== ROLLBACK) throw e;
  }
  return out;
}

const report = { mode, doubles: [], moved: { enrollments: 0, charges: 0, skipped: [] } };
let exit = 0;
try {
  // 1. the doubles
  for (const d of movesOnly ? [] : DOUBLES) {
    report.doubles.push(await tx(async (t) => {
      const [s] = await q(t, sql`select id from students where code = ${d.code}`);
      if (!s) fail(`${d.code} not found`);
      await lockStudents(t, [s.id]);
      const ids = [...d.cancel, d.keep];
      const cs = await q(t, sql`
        select i.id, i.student_id as "studentId", i.kind, i.period_month::text as "periodMonth", i.state, i.paid_amount::float8 as paid,
          (select count(*)::int from payment_allocations pa where pa.installment_id = i.id) as allocs
        from installments i where i.id = any(${`{${ids.join(',')}}`}::int[]) for update of i`);
      if (cs.length !== ids.length) fail(`${d.code}: charges ${ids} not all found`);
      for (const c of cs) {
        if (c.studentId !== s.id || c.kind !== 'monthly' || c.periodMonth !== MONTH || c.state !== 'open' || c.paid !== 0 || c.allocs !== 0) {
          fail(`${d.code}: charge ${c.id} is not an unpaid open November charge (${JSON.stringify(c)})`);
        }
      }
      if (d.closePlan) {
        const closed = await q(t, sql`
          update student_plans set state = 'closed', updated_at = now()
          where id = ${d.closePlan} and student_id = ${s.id} and enrollment_id is null and state = 'active' returning id`);
        if (closed.length !== 1) fail(`${d.code}: general plan ${d.closePlan} is not active`);
      }
      await cancelCharges(t, d.cancel, 'plan changed');
      await applyCredit(t, [s.id]);
      await audit(t, {
        userId: null, model: 'student', recordId: s.id, action: 'update',
        changes: { repair: [null, 'November billed twice by a plan change after a group move (platform support, owner request 2026-11-12)'], cancelledCharges: [null, d.cancel], ...(d.closePlan ? { closedPlan: [null, d.closePlan] } : {}) },
      });
      const live = await q(t, sql`
        select id, amount::float8 - discount_amount::float8 as net from installments
        where student_id = ${s.id} and kind = 'monthly' and period_month = ${MONTH}::date and state <> 'cancelled'`);
      if (live.length !== 1 || live[0].id !== d.keep) fail(`${d.code}: November is not left with charge ${d.keep} alone (${JSON.stringify(live)})`);
      return { code: d.code, cancelled: d.cancel, closedPlan: d.closePlan, kept: d.keep, novemberNet: live[0].net };
    }));
  }

  // 2. the enrollments whose current charges name another group
  const todo = doublesOnly ? [] : await q(db, sql`
    select distinct i.enrollment_id as "enrollmentId", e.group_id as "groupId"
    from installments i join enrollments e on e.id = i.enrollment_id
    where i.kind <> 'session' and i.state in ('open', 'paid') and i.group_id is distinct from e.group_id
      and (case when i.kind = 'monthly' then i.period_month else i.due_date end) >= ${MONTH}::date
    order by 1`);
  for (const e of todo) {
    try {
      const n = await tx((t) => moveEnrollmentCharges(t, e.enrollmentId, e.groupId, null, MONTH));
      report.moved.enrollments += 1;
      report.moved.charges += n ?? 0;
    } catch (err) {
      report.moved.skipped.push({ enrollmentId: e.enrollmentId, error: String(err?.message ?? err) });
    }
  }

  // 3. what is left
  const [left] = await q(db, sql`
    select
      (select count(*)::int from (select 1 from installments where kind = 'monthly' and state <> 'cancelled' and period_month is not null
         group by student_id, enrollment_id, period_month having count(*) > 1) x) as "doubleMonths",
      (select count(*)::int from installments i join enrollments e on e.id = i.enrollment_id
         where i.kind <> 'session' and i.state in ('open', 'paid') and i.group_id is distinct from e.group_id
           and (case when i.kind = 'monthly' then i.period_month else i.due_date end) >= ${MONTH}::date) as "chargesOnOtherGroup"`);
  report.after = dry ? { note: 'dry run: nothing was kept', ...left } : left;
  console.log(JSON.stringify(report, null, 1));
  if (report.moved.skipped.length) exit = 1;
} catch (e) {
  console.error(String(e?.message ?? e));
  exit = 1;
} finally {
  await pool.end();
}
process.exit(exit);
