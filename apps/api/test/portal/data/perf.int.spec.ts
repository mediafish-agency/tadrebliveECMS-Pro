/**
 * Performance sanity of A7 on a center with 5,000 students (2,500 guardians with two children each, every student with
 * a mobile and a WhatsApp, 5,000 second guardians, 500 blocks, 200 groups × 100 sessions, 60,000 attendance rows,
 * 15,000 exam results, 15,000 LMS rows, 5,000 payments and charges), ANALYZEd:
 *   - the resolver's statement (every portal request) never scans `students`, `portal_contacts` or `portal_blocks`:
 *     each branch is an index lookup (EXPLAIN), and it answers in a few milliseconds;
 *   - every data builder for one student stays fast, and no statement it sends scans a big table (each one EXPLAINed:
 *     students, attendance, exam_results, payments, enrollments, contacts, blocks, installments, sessions, LMS rows).
 * The bounds are loose on purpose (the full suite runs in parallel): they catch a scan, not a few milliseconds.
 */
import { openWorld } from './world.js';
import { sql, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { addDays, cairoToday } from '@ecms/shared';
import type { TenantConn } from '../../../src/db/types.js';
import type { PortalSettingsRow } from '../../../src/portal/contracts.js';
import { PortalAccessService, accessQuery } from '../../../src/portal/data/access.service.js';
import {
  attendanceOf, examsOf, lmsOf, marksOf, overviewOf, receiptsOf, resultsOf, scheduleOf, balanceOf, childrenOf, type PortalReadScope,
} from '../../../src/portal/data/portal-data.service.js';
import { tenantRecord } from './world.js';

const w = await openWorld({ seed: false, http: false });
const need = (t: TestContext) => { if (!w.up) t.skip(); };
const N = 5000;
const dialect = new PgDialect();
const guardian = (i: number) => `+2010${String(Math.ceil(i / 2)).padStart(8, '0')}`;
const settings: PortalSettingsRow = {
  id: 1, enabled: true, allowGuardians: true, allowStudents: true, allowedStatuses: ['active'],
  sections: { attendance: true, marks: true, results: true, exams: true, schedule: true, lms: true, books: true }, showMoney: true, smsFallback: false, dailyOtpCap: 50,
  processorNoticeVersion: 1, processorNoticeAcceptedAt: null, processorNoticeAcceptedBy: null, updatedAt: new Date(), updatedBy: null,
};

beforeAll(async () => {
  if (!w.up) return;
  const today = cairoToday();
  const x = (q: ReturnType<typeof sql>) => w.db.execute(q);
  await x(sql`insert into center_settings (id, name_ar) values (1, 'مركز كبير') on conflict do nothing`);
  await x(sql`insert into grades (stage, name_ar) values ('secondary', 'الصف الأول')`);
  await x(sql`insert into subjects (code, name_ar) values ('S', 'مادة')`);
  await x(sql`insert into teachers (code, name_ar) select 'T' || g, 'مدرس ' || g from generate_series(1, 20) g`);
  await x(sql`insert into payment_plans (name_ar, type, amount) values ('شهري', 'monthly', 300)`);
  await x(sql`insert into groups (code, name, subject_id, teacher_id, grade_id, start_date, default_plan_id, schedule)
    select 'G' || g, 'مجموعة ' || g, 1, 1 + g % 20, 1, ${addDays(today, -200)}::date, 1, '[{"day":0,"start":"16:00","end":"18:00"}]'::jsonb from generate_series(1, 200) g`);
  await x(sql`insert into students (code, name_ar, grade_id, phone, whatsapp, guardian_phone, status)
    select 'P' || g, 'طالب ' || g, 1, '+2011' || lpad(g::text, 8, '0'), '+2015' || lpad(g::text, 8, '0'),
      '+2010' || lpad(ceil(g / 2.0)::int::text, 8, '0'), case when g % 10 = 0 then 'withdrawn' else 'active' end
    from generate_series(1, ${N}) g`);
  await x(sql`insert into portal_contacts (student_id, phone_e164) select g, '+2012' || lpad(g::text, 8, '0') from generate_series(1, ${N}) g`);
  await x(sql`insert into portal_blocks (phone_e164, student_id) select '+2010' || lpad(ceil(g / 2.0)::int::text, 8, '0'), g from generate_series(1, ${N}, 10) g`);
  await x(sql`insert into enrollments (student_id, group_id, state, start_date) select g, 1 + g % 200, 'active', ${addDays(today, -200)}::date from generate_series(1, ${N}) g`);
  await x(sql`insert into class_sessions (group_id, date, start_time, end_time, state, lesson_no)
    select gr, ${today}::date + d, '16:00', '18:00', case when d < 0 then 'done' else 'scheduled' end, case when d < 0 then 91 + d else null end
    from generate_series(1, 200) gr, generate_series(-90, 9) d`);
  await x(sql`insert into attendance (session_id, student_id, enrollment_id, group_id, session_date, status, recitation_score, recitation_max)
    select s.id, e.student_id, e.id, s.group_id, s.date, case when (e.student_id + s.id) % 7 = 0 then 'absent' else 'present' end,
      case when (e.student_id + s.id) % 7 = 0 then null else 8 end, case when (e.student_id + s.id) % 7 = 0 then null else 10 end
    from class_sessions s join enrollments e on e.group_id = s.group_id
    where s.date >= ${today}::date - 12 and s.date < ${today}::date`);
  await x(sql`insert into exams (group_id, title, exam_date, max_score, published_at) select gr, 'اختبار ' || k, ${today}::date - k * 7, 20, now() from generate_series(1, 200) gr, generate_series(1, 3) k`);
  await x(sql`insert into exam_results (exam_id, student_id, score) select x.id, e.student_id, 15 from exams x join enrollments e on e.group_id = x.group_id`);
  await x(sql`insert into lms_settings (id, enabled, environment, instance_id) values (1, true, 'test', 7) on conflict (id) do nothing`);
  await x(sql`insert into lms_subscriptions (student_id, period_month, environment, instance_id, slot_key, course_name, status)
    select g, date_trunc('month', ${today}::date - m * 31)::date, 'test', 7, 'k1', 'دورة', 'active' from generate_series(1, ${N}) g, generate_series(0, 2) m`);
  await x(sql`insert into payments (receipt_no, student_id, amount, unallocated_amount) select 'R' || g, g, 100, 100 from generate_series(1, ${N}) g`);
  await x(sql`insert into installments (student_id, kind, due_date, amount) select g, 'monthly', ${today}::date - 3, 300 from generate_series(1, ${N}) g`);
  await x(sql`analyze`);
}, 120_000);
// dropping the throw-away databases can take longer than the 10 s default while the full suite loads Postgres
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

interface PlanNode { 'Node Type': string; 'Relation Name'?: string; 'Index Name'?: string; Plans?: PlanNode[] }
const nodes = (p: PlanNode): PlanNode[] => [p, ...(p.Plans ?? []).flatMap(nodes)];

describe.skipIf(!w.up)('A7 on a 5,000-student center', () => {
  it('the resolver: index lookups only (no scan of students, contacts or blocks), a few milliseconds', async (t) => {
    need(t);
    for (const s of [settings, { ...settings, allowStudents: false }, { ...settings, allowGuardians: false }]) {
      const plan = ((await w.db.execute(sql`explain (format json) ${accessQuery(guardian(1234), s)}`)).rows[0] as { 'QUERY PLAN': { Plan: PlanNode }[] })['QUERY PLAN'][0]!.Plan;
      const all = nodes(plan);
      const scanned = all.filter((n) => n['Node Type'] === 'Seq Scan').map((n) => n['Relation Name']);
      expect(scanned, JSON.stringify(all.map((n) => [n['Node Type'], n['Relation Name'], n['Index Name']]))).toEqual([]);
      const indexes = new Set(all.map((n) => n['Index Name']).filter(Boolean));
      if (s.allowGuardians) expect(indexes).toContain('students_guardian_phone_idx');
      if (s.allowStudents) expect(indexes).toContain('students_phone_idx');
      expect(indexes).toContain('portal_contacts_phone_idx');
      expect(indexes).toContain('students_pkey');
    }
    const resolver = new PortalAccessService();
    // right answers at scale: guardian 7 has students 13 and 14; student 20 is withdrawn; a block on (guardian 1, student 1)
    expect(await resolver.linksFor(w.db, guardian(13), settings)).toEqual([{ studentId: 13, via: 'guardian' }, { studentId: 14, via: 'guardian' }]);
    expect(await resolver.studentIdsFor(w.db, guardian(19), settings)).toEqual([19]);
    expect(await resolver.studentIdsFor(w.db, guardian(1), settings)).toEqual([2]);
    expect(await resolver.studentIdsFor(w.db, '+201500000003', settings)).toEqual([]);
    const times: number[] = [];
    for (let i = 0; i < 300; i++) {
      const phone = i % 3 === 0 ? guardian(1 + ((i * 37) % N)) : i % 3 === 1 ? `+2011${String(1 + ((i * 53) % N)).padStart(8, '0')}` : `+2012${String(1 + ((i * 71) % N)).padStart(8, '0')}`;
      const t0 = performance.now();
      const ids = await resolver.studentIdsFor(w.db, phone, settings);
      times.push(performance.now() - t0);
      expect(ids.length).toBeLessThanOrEqual(2);
    }
    times.sort((a, b) => a - b);
    const p50 = times[150]!;
    const p95 = times[285]!;
    console.log('RESOLVER', p50, p95, times[299]);
    console.log('PLAN', JSON.stringify(((await w.db.execute(sql`explain (analyze, format text) ${accessQuery(guardian(1234), settings)}`)).rows as { 'QUERY PLAN': string }[]).map((r) => r['QUERY PLAN'])));
    expect(p50, `p50 ${p50.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms`).toBeLessThan(15);
    expect(p95).toBeLessThan(60);
  });

  it('every data builder for one student: fast, and no statement of theirs scans a big table (EXPLAIN of each)', async (t) => {
    need(t);
    const big = ['students', 'attendance', 'exam_results', 'payments', 'enrollments', 'portal_contacts', 'portal_blocks', 'installments', 'class_sessions', 'lms_subscriptions'];
    // every statement the builders send (conn.execute), to EXPLAIN them afterwards
    const sent: SQL[] = [];
    const conn = new Proxy(w.db, {
      get(target, prop, receiver) {
        if (prop === 'execute') return (q: SQL) => { sent.push(q); return target.execute(q); };
        return Reflect.get(target, prop, receiver) as unknown;
      },
    }) as TenantConn;
    const scope: PortalReadScope = { conn, lang: 'ar', settings, tenant: tenantRecord() };
    await overviewOf({ ...scope, conn: w.db }, { studentId: 1234, via: 'guardian' }); // warm the cache
    const timings: Record<string, number> = {};
    const time = async (name: string, fn: () => Promise<unknown>) => {
      const t0 = performance.now();
      await fn();
      timings[name] = performance.now() - t0;
    };
    await time('children', () => childrenOf(scope, [{ studentId: 1233, via: 'guardian' }, { studentId: 1234, via: 'guardian' }]));
    await time('overview', () => overviewOf(scope, { studentId: 1234, via: 'guardian' }));
    await time('attendance', () => attendanceOf(scope, 1234, 1));
    await time('marks', () => marksOf(scope, 1234));
    await time('results', () => resultsOf(scope, 1234));
    await time('exams', () => examsOf(scope, 1234));
    await time('schedule', () => scheduleOf(scope, 1234));
    await time('lms', () => lmsOf(scope, 1234));
    await time('balance', () => balanceOf(scope, 1234));
    await time('receipts', () => receiptsOf(scope, 1234));
    for (const [name, ms] of Object.entries(timings)) expect(ms, `${name}: ${ms.toFixed(1)} ms (${JSON.stringify(timings)})`).toBeLessThan(400);
    expect(sent.length).toBeGreaterThanOrEqual(14);
    const scanned: { sql: string; tables: (string | undefined)[] }[] = [];
    for (const q of sent) {
      const plan = ((await w.db.execute(sql`explain (format json) ${q}`)).rows[0] as { 'QUERY PLAN': { Plan: PlanNode }[] })['QUERY PLAN'][0]!.Plan;
      const tables = nodes(plan).filter((n) => n['Node Type'] === 'Seq Scan' && big.includes(n['Relation Name'] ?? '')).map((n) => n['Relation Name']);
      if (tables.length) scanned.push({ sql: dialect.sqlToQuery(q).sql.replace(/\s+/g, ' ').slice(0, 400), tables });
    }
    expect(scanned).toEqual([]);
    expect((await attendanceOf(scope, 1234, 1)).total).toBe(12);
  });
});
