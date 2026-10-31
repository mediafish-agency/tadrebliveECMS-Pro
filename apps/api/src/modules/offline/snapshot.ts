/**
 * What an approved PC keeps so the reception can work with no connection (docs/DESKTOP-OFFLINE-PLAN.md §3): one file, replaced whole, fetched with
 * the device token by the app's Rust side, never by a page. Only what the reception screen shows or checks: no national ID, no notes, no sign-in
 * details, no past years' money. A full download, because the API has no `updatedSince` to ask with. An `attendance` PC gets what taking
 * attendance needs: names and codes, groups, sessions and today's marks; no phones, money, books, exams or accounts.
 */
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { sql } from 'drizzle-orm';
import { addDays, cairoToday, OFFLINE_ATTENDANCE_PERMS, OFFLINE_ERRORS, OFFLINE_LIMITS, OFFLINE_STAFF_PERMS, round2, type OfflineSnapshot } from '@ecms/shared';
import { tableError } from '../../core/http/errors.js';
import { currentTenant, tdb } from '../../core/tenancy/tenant-context.js';
import { shiftCash } from '../../accounting/shifts.js';
import { centerLogo, type pcDevices } from '../../db/tenant.schema.js';
import { sessionMarksSettings } from '../attendance/attendance.service.js';
import { loadCenter, one, rows, toIso } from '../billing/sql.js';
import { ensureTodayOnce } from '../groups/sessions.js';
import { currentEpoch } from './epoch.js';
import { snapshotVerifier } from './pins.js';

type PcRow = typeof pcDevices.$inferSelect;

export async function buildSnapshot(device: PcRow, now: Date = new Date()): Promise<OfflineSnapshot> {
  const conn = tdb();
  const today = cairoToday(now);
  const reception = device.profile !== 'attendance';
  const counted = await one<{ n: number }>(conn, sql`select count(*)::int as n from students`);
  if ((counted?.n ?? 0) > OFFLINE_LIMITS.snapshotStudentsMax) throw tableError(OFFLINE_ERRORS, 'offline_snapshot_too_large');
  await ensureTodayOnce(conn, currentTenant().id, today);
  const until = addDays(today, OFFLINE_LIMITS.snapshotSessionDays);
  const examsFrom = addDays(today, -OFFLINE_LIMITS.snapshotExamDays);

  const [epoch, center] = await Promise.all([currentEpoch(conn), loadCenter(conn)]);
  const [logo] = await conn.select({ mime: centerLogo.mime, data: centerLogo.data }).from(centerLogo).limit(1);

  const grades = await rows<OfflineSnapshot['grades'][number]>(conn, sql`select id, coalesce(short_ar, name_ar) as name, name_en as "nameEn" from grades order by sequence, id`);
  const students = await rows<OfflineSnapshot['students'][number]>(conn, sql`
    select id, code, name_ar as "nameAr", name_en as "nameEn", grade_id as "gradeId", phone, guardian_phone as "guardianPhone", guardian_name as "guardianName", status, active
    from students order by id`);
  const groups = await rows<OfflineSnapshot['groups'][number]>(conn, sql`
    select g.id, g.name, sub.name_ar as subject, g.teacher_id as "teacherId", t.name_ar as teacher, g.state, g.active, g.start_date as "startDate", g.end_date as "endDate", g.schedule
    from groups g left join subjects sub on sub.id = g.subject_id left join teachers t on t.id = g.teacher_id
    where g.active order by g.id`);
  const enrollments = await rows<OfflineSnapshot['enrollments'][number]>(conn, sql`
    select id, student_id as "studentId", group_id as "groupId", state, start_date as "startDate", end_date as "endDate"
    from enrollments where state in ('active', 'waitlist', 'suspended') order by id`);
  const sessions = await rows<OfflineSnapshot['sessions'][number]>(conn, sql`
    select id, group_id as "groupId", date, to_char(start_time, 'HH24:MI') as "startTime", to_char(end_time, 'HH24:MI') as "endTime", state, lesson_no as "lessonNo", teacher_id as "teacherId"
    from class_sessions where date >= ${today}::date and date <= ${until}::date order by date, start_time, id`);
  const attendance = await rows<OfflineSnapshot['attendance'][number] & { checkInAt: Date | string | null }>(conn, sql`
    select a.session_id as "sessionId", a.student_id as "studentId", a.status, a.check_in_at as "checkInAt",
      a.recitation_score::float8 as "recitationScore", a.recitation_max::float8 as "recitationMax", a.homework_score::float8 as "homeworkScore", a.homework_max::float8 as "homeworkMax"
    from attendance a where a.session_date = ${today}::date`);
  const balances = await rows<OfflineSnapshot['balances'][number]>(conn, sql`
    with credit as (select student_id, sum(unallocated_amount) as v from payments where state = 'posted' and unallocated_amount > 0 group by student_id)
    select coalesce(b.student_id, c.student_id) as "studentId", coalesce(b.due_now, 0)::float8 as "dueNow", coalesce(b.overdue, 0)::float8 as overdue,
      coalesce(b.total_open, 0)::float8 as "totalOpen", b.next_due as "nextDue", coalesce(c.v, 0)::float8 as credit
    from student_balances b full join credit c on c.student_id = b.student_id`);
  const installments = await rows<OfflineSnapshot['installments'][number]>(conn, sql`
    select id, student_id as "studentId", enrollment_id as "enrollmentId", group_id as "groupId", kind, due_date as "dueDate", residual::float8 as residual
    from installments where state = 'open' and residual > 0 order by due_date, id`);
  const lastPayments = await rows<OfflineSnapshot['lastPayments'][number]>(conn, sql`
    select distinct on (student_id) student_id as "studentId", receipt_no as "receiptNo", payment_date as date, amount::float8 as amount
    from payments where state = 'posted' order by student_id, payment_date desc, id desc`);
  const exams = await rows<OfflineSnapshot['exams'][number]>(conn, sql`
    select id, group_id as "groupId", title as name, exam_date as date, max_score::float8 as "maxScore" from exams
    where exam_date >= ${examsFrom}::date and exam_date <= ${until}::date order by exam_date, id`);
  const examResults = await rows<OfflineSnapshot['examResults'][number]>(conn, sql`
    select r.exam_id as "examId", r.student_id as "studentId", r.score::float8 as score, r.absent from exam_results r join exams x on x.id = r.exam_id
    where x.exam_date >= ${examsFrom}::date and x.exam_date <= ${until}::date`);
  const items = await rows<OfflineSnapshot['items'][number]>(conn, sql`
    select i.id, i.code, i.name_ar as "nameAr", i.name_en as "nameEn", i.barcode, i.price::float8 as price,
      coalesce(sum(s.on_hand), 0)::int as "onHand", coalesce(sum(s.reserved), 0)::int as reserved, i.allow_negative as "allowNegative",
      i.free_for_enrolled as "freeForEnrolled", i.group_id as "groupId", i.subject_id as "subjectId", i.grade_id as "gradeId"
    from inv_items i left join inv_stock s on s.item_id = i.id where i.active group by i.id order by i.id`);
  const freeGiven = await rows<OfflineSnapshot['freeGiven'][number]>(conn, sql`select item_id as "itemId", student_id as "studentId" from inv_free_grants where state = 'given'`);
  const readyOrders = await rows<OfflineSnapshot['readyOrders'][number]>(conn, sql`
    select o.id, o.order_no as "orderNo", o.student_id as "studentId", o.total::float8 as total,
      coalesce((select jsonb_agg(jsonb_build_object('itemId', l.item_id, 'qty', l.qty, 'free', l.free, 'unitPrice', l.unit_price::float8) order by l.id)
        from inv_order_lines l where l.order_id = o.id), '[]'::jsonb) as lines
    from inv_orders o where o.status = 'ready' and o.student_id is not null order by o.id`);

  const acc = await one<{ live: boolean; requireShift: boolean; expenseLimit: number }>(conn, sql`
    select live, require_shift as "requireShift", expense_limit::float8 as "expenseLimit" from acc_settings where id = 1`);
  const accounts = await rows<{ id: number; code: string; nameAr: string; nameEn: string | null; kind: string | null; category: string | null; balance: number }>(conn, sql`
    select a.id, a.code, a.name_ar as "nameAr", a.name_en as "nameEn", a.treasury_kind as kind, a.category,
      case when a.treasury_kind = 'drawer' then coalesce((select sum(l.debit - l.credit) from acc_lines l where l.account_id = a.id), 0)::float8 else 0 end as balance
    from acc_accounts a where a.active and not a.is_group and (a.treasury_kind is not null or a.category in ('expense', 'income')) order by a.code`);
  const pick = ({ id, code, nameAr, nameEn }: (typeof accounts)[number]) => ({ id, code, nameAr, nameEn });
  // a shift that is open goes on when the cable is pulled: the PC tells its cashier, and their work names it
  const opened = reception ? await rows<Omit<OfflineSnapshot['openShifts'][number], 'expected' | 'openedAt'> & { openedAt: Date | string }>(conn, sql`
    select id, shift_no as "shiftNo", drawer_id as "drawerId", user_id as "userId", opened_at as "openedAt", opening_float::float8 as "openingFloat"
    from cash_sessions where state = 'open' order by id`) : [];
  const openShifts = await Promise.all(opened.map(async (s) => ({ ...s, openedAt: toIso(s.openedAt)!, expected: (await shiftCash(conn, s.id)).expected })));

  const staff = await rows<{ id: number; name: string; isOwner: boolean; teacherId: number | null; perms: string[] | null; pinVerifier: string }>(conn, sql`
    select u.id, u.name, u.is_owner as "isOwner", u.teacher_id as "teacherId", p.verifier as "pinVerifier",
      (select array_agg(distinct x) from user_roles ur join roles r on r.id = ur.role_id, unnest(r.permissions) as x where ur.user_id = u.id) as perms
    from staff_pins p join users u on u.id = p.user_id where u.active order by u.id`);
  const wanted = new Set<string>(reception ? OFFLINE_STAFF_PERMS : OFFLINE_ATTENDANCE_PERMS);
  const signsIn = (s: (typeof staff)[number]) => reception || s.isOwner || (s.perms ?? []).includes('attendance:mark');

  return {
    epoch,
    generatedAt: now.toISOString(),
    today,
    device: { deviceNo: device.deviceNo, name: device.name, profile: device.profile },
    center: {
      nameAr: center.nameAr, nameEn: center.nameEn ?? null,
      // the page has no connection to fetch it with
      logo: logo ? `data:${logo.mime};base64,${Buffer.from(logo.data).toString('base64')}` : null,
      lateAfterMin: center.lateAfterMin, receiptPaper: center.receiptPaper, receiptFooter: center.receiptFooter ?? null, paymentMethods: center.paymentMethods,
      showPiasters: center.showPiasters, holidays: center.holidays, marks: sessionMarksSettings(center),
    },
    grades, groups, enrollments, sessions,
    students: reception ? students : students.map((s) => ({ ...s, phone: null, guardianPhone: null, guardianName: null })),
    attendance: attendance.map((a) => ({ ...a, checkInAt: toIso(a.checkInAt) })),
    balances: reception ? balances.map((b) => ({ ...b, dueNow: round2(b.dueNow), overdue: round2(b.overdue), totalOpen: round2(b.totalOpen), credit: round2(b.credit) })) : [],
    installments: reception ? installments : [],
    lastPayments: reception ? lastPayments : [],
    exams: reception ? exams : [],
    examResults: reception ? examResults : [],
    items: reception ? items : [],
    freeGiven: reception ? freeGiven : [],
    readyOrders: reception ? readyOrders : [],
    accounting: reception ? {
      live: acc?.live ?? false, requireShift: acc?.requireShift ?? false, expenseLimit: acc?.expenseLimit ?? 0,
      drawers: accounts.filter((a) => a.kind === 'drawer').map((a) => ({ ...pick(a), balance: round2(a.balance) })),
      treasuries: accounts.filter((a) => a.kind).map((a) => ({ ...pick(a), kind: a.kind! })),
      categories: accounts.filter((a) => a.category).map((a) => ({ ...pick(a), category: a.category! })),
    } : { live: acc?.live ?? false, requireShift: false, expenseLimit: 0, drawers: [], treasuries: [], categories: [] },
    openShifts,
    staff: staff.filter(signsIn).map((s) => ({
      id: s.id, name: s.name, isOwner: s.isOwner, teacherId: s.teacherId, pinVerifier: snapshotVerifier(s.pinVerifier),
      perms: s.isOwner ? ['*'] : (s.perms ?? []).filter((p) => wanted.has(p)),
    })),
  };
}

const gzipAsync = promisify(gzip);

/** Off the event loop: the other centers' requests keep moving while a large one compresses. */
export const gzipSnapshot = (s: OfflineSnapshot): Promise<Buffer> => gzipAsync(Buffer.from(JSON.stringify(s), 'utf8'), { level: 9 });
