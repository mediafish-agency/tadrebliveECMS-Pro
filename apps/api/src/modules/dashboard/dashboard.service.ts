/**
 * GET /api/dashboard — a few independent queries run in parallel (one round trip of latency each, not
 * sequential). Dates are Cairo dates. Teachers only see their own groups; money figures need a finance/
 * payment permission and are zero otherwise.
 */
import { sql, type SQL } from 'drizzle-orm';
import { addDays, cairoToday, type DashboardData, type Lang } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { addMonths, monthStart } from '../billing/dates.js';
import { one, rows } from '../billing/sql.js';
import { sessionCards, teacherFilter, toCard } from '../attendance/session-cards.js';
import { ensureSessionsForDate } from '../groups/sessions.js';

export interface DashboardScope {
  /** limit to one teacher's groups (null = whole center) */
  teacherId: number | null;
  /** may see money figures */
  finance: boolean;
}

const MONTHS_BACK = 6;
const TOP_OVERDUE = 10;

interface Kpis {
  activeStudents: number;
  newStudentsThisMonth: number;
  present7d: number;
  marked7d: number;
}

interface MoneyKpis {
  collectedToday: number;
  collectedThisMonth: number;
  refundedToday: number;
  refundedThisMonth: number;
  overdueAmount: number;
  overdueStudents: number;
}

function kpis(conn: TenantConn, today: string, teacherId: number | null): Promise<Kpis | undefined> {
  const from7 = addDays(today, -6);
  const month = monthStart(today);
  const inTeacherGroups: SQL = teacherId === null ? sql`true`
    : sql`exists (select 1 from enrollments e join groups g on g.id = e.group_id
                  where e.student_id = st.id and e.state = 'active' and g.teacher_id = ${teacherId})`;
  const attendanceScope: SQL = teacherId === null ? sql`true`
    : sql`a.group_id in (select g.id from groups g where g.teacher_id = ${teacherId})`;
  return one<Kpis>(conn, sql`
    select
      (select count(*)::int from students st where st.active and st.status = 'active' and ${inTeacherGroups}) as "activeStudents",
      (select count(*)::int from students st where st.active and st.join_date >= ${month}::date and ${inTeacherGroups}) as "newStudentsThisMonth",
      -- attended: present / late, or absent but covered (the same lesson attended in another group: ecms_covered_by)
      count(*) filter (where a.status in ('present', 'late')
        or (a.status = 'absent' and ecms_covered_by(a.student_id, a.session_id) is not null))::int as "present7d",
      count(*)::int as "marked7d"
    from attendance a
    -- own-group marks only: a visit to another group is not counted twice (its effect is the covered home session)
    where a.session_date between ${from7}::date and ${today}::date and a.enrollment_id is not null and ${attendanceScope}`);
}

function moneyKpis(conn: TenantConn, today: string): Promise<MoneyKpis | undefined> {
  return one<MoneyKpis>(conn, sql`
    select
      (select coalesce(sum(amount), 0)::float8 from payments where state = 'posted' and payment_date = ${today}::date) as "collectedToday",
      (select coalesce(sum(amount), 0)::float8 from payments where state = 'posted' and payment_date >= ${monthStart(today)}::date
         and payment_date <= ${today}::date) as "collectedThisMonth",
      (select coalesce(sum(amount), 0)::float8 from refunds where state = 'posted' and refund_date = ${today}::date) as "refundedToday",
      (select coalesce(sum(amount), 0)::float8 from refunds where state = 'posted' and refund_date >= ${monthStart(today)}::date
         and refund_date <= ${today}::date) as "refundedThisMonth",
      (select coalesce(sum(overdue), 0)::float8 from student_balances where overdue > 0) as "overdueAmount",
      (select count(*)::int from student_balances where overdue > 0) as "overdueStudents"`);
}

function topOverdue(conn: TenantConn, lang: Lang): Promise<DashboardData['topOverdue']> {
  return rows(conn, sql`
    select st.id as "studentId", ${lang === 'en' ? sql`coalesce(st.name_en, st.name_ar)` : sql`st.name_ar`} as name, st.code,
      coalesce(st.phone, st.guardian_phone) as phone, b.overdue::float8 as overdue
    from student_balances b join students st on st.id = b.student_id
    where b.overdue > 0
    order by b.overdue desc, st.id
    limit ${TOP_OVERDUE}`);
}

/** Gross collections (posted payments) and posted refunds per month, the last MONTHS_BACK months. */
async function collectionsByMonth(conn: TenantConn, today: string): Promise<DashboardData['collectionsByMonth']> {
  const first = addMonths(monthStart(today), -(MONTHS_BACK - 1));
  const [paid, refunded] = await Promise.all([
    rows<{ month: string; amount: number }>(conn, sql`
      select to_char(date_trunc('month', payment_date), 'YYYY-MM') as month, sum(amount)::float8 as amount
      from payments where state = 'posted' and payment_date >= ${first}::date and payment_date <= ${today}::date
      group by 1`),
    rows<{ month: string; amount: number }>(conn, sql`
      select to_char(date_trunc('month', refund_date), 'YYYY-MM') as month, sum(amount)::float8 as amount
      from refunds where state = 'posted' and refund_date >= ${first}::date and refund_date <= ${today}::date
      group by 1`),
  ]);
  const by = new Map(paid.map((x) => [x.month, x.amount]));
  const back = new Map(refunded.map((x) => [x.month, x.amount]));
  return Array.from({ length: MONTHS_BACK }, (_, i) => {
    const month = addMonths(first, i).slice(0, 7);
    return { month, amount: by.get(month) ?? 0, refunded: back.get(month) ?? 0 };
  });
}

export async function dashboard(conn: TenantConn, scope: DashboardScope, lang: Lang): Promise<DashboardData> {
  const today = cairoToday();
  await ensureSessionsForDate(conn, today, scope.teacherId);
  const noMoney = Promise.resolve(undefined);
  const [k, sessions, money, overdue, months] = await Promise.all([
    kpis(conn, today, scope.teacherId),
    sessionCards(conn, sql`s.date = ${today}::date and ${teacherFilter(scope.teacherId)}`, lang),
    scope.finance ? moneyKpis(conn, today) : noMoney,
    scope.finance ? topOverdue(conn, lang) : Promise.resolve([]),
    scope.finance ? collectionsByMonth(conn, today) : Promise.resolve([]),
  ]);
  const marked = k?.marked7d ?? 0;
  return {
    activeStudents: k?.activeStudents ?? 0,
    newStudentsThisMonth: k?.newStudentsThisMonth ?? 0,
    todaySessions: sessions.map(toCard),
    /** ratio 0..1 of attended (present, late, covered) over the own-group marks of the last 7 days; null when none */
    attendanceRate7d: marked ? Math.round(((k?.present7d ?? 0) / marked) * 1000) / 1000 : null,
    collectedToday: money?.collectedToday ?? 0,
    collectedThisMonth: money?.collectedThisMonth ?? 0,
    refundedToday: money?.refundedToday ?? 0,
    refundedThisMonth: money?.refundedThisMonth ?? 0,
    overdueAmount: money?.overdueAmount ?? 0,
    overdueStudents: money?.overdueStudents ?? 0,
    topOverdue: overdue,
    collectionsByMonth: months,
  };
}
