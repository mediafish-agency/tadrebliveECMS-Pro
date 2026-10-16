/**
 * The M2 specs' world: M1's world (../core/wa-world.ts — a throw-away platform database, TWO real centers migrated with the
 * real migrations, the fake Meta Graph over real HTTP, the real WhatsAppModule + AuthModule on a random port; import
 * THIS module FIRST in a spec) plus what sending needs: in each center a grade, a subject, two teachers (the `teacher`
 * user is teacher 1), a monthly plan, three groups (G1 and its sibling G2 — same teacher, subject and grade: a lesson
 * attended in G2 covers G1's — and G3 of teacher 2), students with guardian / own numbers enrolled in G1, sessions,
 * marks and exams built with SQL; the center's code run in a request context (inCenter); the Meta template set
 * submitted and approved by the fake (approveTemplates); drains with the automatic sends' re-check (drain).
 */
import { connect, openWaWorld, resetWa, rowsOf, until, type Center, type WaWorld, type Who } from '../core/wa-world.js';
import { sql } from 'drizzle-orm';
import { SEEDED_ROLES, cairoToday } from '@ecms/shared';
import { platformDb } from '../../../src/db/platform-db.js';
import { runWithContext, type AuthUser, type ReqCtx } from '../../../src/core/tenancy/tenant-context.js';
import type { TenantRecord } from '../../../src/db/types.js';
import { resetPairSpacingForTests } from '../../../src/whatsapp/core/wa-outbox.js';
import { drainWaCenter } from '../../../src/whatsapp/core/index.js';

export { connect, resetWa, rowsOf, sql, until, type Center, type WaWorld, type Who };

export interface Seed {
  gradeId: number;
  subjectId: number;
  teacher1: number;
  teacher2: number;
  planId: number;
  g1: number;
  g2: number;
  g3: number;
}

export interface M2World extends WaWorld {
  seedA: Seed;
  seedB: Seed;
}

let seq = 0;
const one = async <T = any>(c: Center, q: ReturnType<typeof sql>): Promise<T> => (await rowsOf<T>(c, q))[0]!;

async function seedCenter(c: Center): Promise<Seed> {
  const gradeId = (await one(c, sql`insert into grades (stage, level, name_ar, short_ar, name_en, sequence)
    values ('secondary', 3, 'الصف الثالث الثانوي', 'الثالث الثانوي', 'Secondary 3', 33) returning id`)).id;
  const subjectId = (await one(c, sql`insert into subjects (name_ar, code) values ('الرياضيات', 'MATH') returning id`)).id;
  const teacher1 = (await one(c, sql`insert into teachers (name_ar, code) values ('أ. محمد علي', 'T1') returning id`)).id;
  const teacher2 = (await one(c, sql`insert into teachers (name_ar, code) values ('أ. سامي حسن', 'T2') returning id`)).id;
  await c.db.execute(sql`update users set teacher_id = ${teacher1} where id = ${c.users.teacher}`);
  const planId = (await one(c, sql`insert into payment_plans (name_ar, type, amount) values ('اشتراك شهري', 'monthly', 300) returning id`)).id;
  const group = async (code: string, name: string, teacherId: number) => (await one(c, sql`insert into groups (code, name, subject_id, teacher_id, grade_id,
      start_date, default_plan_id) values (${code}, ${name}, ${subjectId}, ${teacherId}, ${gradeId}, current_date - 60, ${planId}) returning id`)).id as number;
  const g1 = await group('G1', 'رياضيات الثالث - السبت', teacher1);
  const g2 = await group('G2', 'رياضيات الثالث - الأحد', teacher1);
  const g3 = await group('G3', 'رياضيات الثالث - الاثنين', teacher2);
  await c.db.execute(sql`update center_settings set name_ar = ${`مركز النور ${c.tenant.id}`}`);
  return { gradeId, subjectId, teacher1, teacher2, planId, g1, g2, g3 };
}

export async function openM2World(): Promise<M2World> {
  const w = (await openWaWorld()) as M2World;
  if (!w.up) return w;
  w.seedA = await seedCenter(w.a);
  w.seedB = await seedCenter(w.b);
  return w;
}

/** A student (Arabic name; numbers as given), enrolled in `groupId` when given. */
export async function addStudent(
  c: Center, o: { name?: string; guardian?: string | null; phone?: string | null; whatsapp?: string | null; groupId?: number } = {},
): Promise<number> {
  const n = ++seq;
  const id = (await one(c, sql`insert into students (code, name_ar, guardian_name, guardian_phone, phone, whatsapp)
    values (${`S${String(n).padStart(5, '0')}`}, ${o.name ?? `طالب رقم ${n}`}, 'أحمد محمود', ${o.guardian === undefined ? `+2010${String(20000000 + n)}` : o.guardian},
      ${o.phone ?? null}, ${o.whatsapp ?? null}) returning id`)).id as number;
  if (o.groupId) await c.db.execute(sql`insert into enrollments (student_id, group_id, state, start_date) values (${id}, ${o.groupId}, 'active', current_date - 30)`);
  return id;
}

/** A session of a group (today 16:00 by default). */
export async function addSession(c: Center, groupId: number, o: { date?: string; start?: string; lessonNo?: number; state?: string; teacherId?: number } = {}): Promise<number> {
  const start = o.start ?? `${String(8 + (++seq % 12)).padStart(2, '0')}:${String(seq % 60).padStart(2, '0')}`;
  return (await one(c, sql`insert into class_sessions (group_id, date, start_time, end_time, lesson_no, state, teacher_id)
    values (${groupId}, ${o.date ?? cairoToday()}::date, ${start}::time, (${start}::time + interval '2 hours'), ${o.lessonNo ?? null}, ${o.state ?? 'scheduled'},
      ${o.teacherId ?? null}) returning id`)).id as number;
}

/** A stored attendance mark (status; marks out of 10). */
export async function mark(c: Center, sessionId: number, studentId: number, status: string, marks: { recitation?: number; homework?: number } = {}): Promise<void> {
  const s = await one(c, sql`select group_id, to_char(date, 'YYYY-MM-DD') as date from class_sessions where id = ${sessionId}`);
  await c.db.execute(sql`insert into attendance (session_id, student_id, group_id, session_date, status, recitation_score, recitation_max, homework_score, homework_max)
    values (${sessionId}, ${studentId}, ${s.group_id}, ${s.date}::date, ${status}, ${marks.recitation ?? null}, ${marks.recitation === undefined ? null : 10},
      ${marks.homework ?? null}, ${marks.homework === undefined ? null : 10})
    on conflict (session_id, student_id) do update set status = excluded.status, recitation_score = excluded.recitation_score,
      recitation_max = excluded.recitation_max, homework_score = excluded.homework_score, homework_max = excluded.homework_max`);
}

/** An exam of a group with its scores; published unless told otherwise. */
export async function addExam(c: Center, groupId: number, scores: Record<number, number | null>, o: { published?: boolean; max?: number; title?: string } = {}): Promise<number> {
  const id = (await one(c, sql`insert into exams (group_id, title, exam_date, max_score, published_at)
    values (${groupId}, ${o.title ?? 'اختبار الوحدة الأولى'}, current_date, ${o.max ?? 20}, ${o.published === false ? null : sql`now()`}) returning id`)).id as number;
  for (const [studentId, score] of Object.entries(scores)) {
    await c.db.execute(sql`insert into exam_results (exam_id, student_id, score, absent) values (${id}, ${Number(studentId)}, ${score}, ${score === null})`);
  }
  return id;
}

/** The AuthUser of a seeded role user of the center (what JwtAuthGuard would build). */
export function userOf(c: Center, who: Who, teacherId: number | null = null): AuthUser {
  const perms = SEEDED_ROLES.find((r) => r.key === who)?.permissions ?? [];
  return {
    id: c.users[who], name: who, kind: 'tenant', isOwner: who === 'owner', roles: [who], perms: new Set(who === 'owner' ? ['*'] : perms),
    teacherId: who === 'teacher' ? teacherId : null, tokenVersion: 0,
  };
}

/** Run `fn` in a request context of the center (its database, the owner unless `user`; the tenant record as given). */
export function inCenter<T>(c: Center, fn: () => Promise<T>, o: { user?: AuthUser; tenant?: TenantRecord } = {}): Promise<T> {
  const ctx: ReqCtx = {
    kind: 'tenant', tenant: o.tenant ?? c.tenant, db: c.db, platformDb: platformDb(), lang: 'ar', host: `${c.tenant.slug}.ecms.localhost`,
    user: o.user ?? userOf(c, 'owner'),
  };
  return runWithContext(ctx, fn);
}

/** Connect the center over the API (M1's connect) and get the whole template set approved by the fake. */
export async function approveTemplates(w: WaWorld, host: 'a' | 'b' = 'a'): Promise<void> {
  const c = host === 'a' ? w.a : w.b;
  // already connected and approved (a second call in one test): nothing to do
  if (Number((await one(c, sql`select count(*)::int as n from wa_templates where status = 'approved'`)).n) >= 10) return;
  await connect(w, host);
  const before = Number((await one(c, sql`select count(*)::int as n from wa_webhook_events`)).n);
  const r = await w.call('POST', '/api/whatsapp/templates/submit', { host, who: 'admin' });
  if (r.status !== 200) throw new Error(`templates submit ${r.status} ${r.text}`);
  await until(async () => Number((await one(c, sql`select count(*)::int as n from wa_webhook_events`)).n) >= before + 10, 8000, 'the approvals');
  await drain(c);
  const st = await rowsOf(c, sql`select distinct status from wa_templates`);
  if (st.length !== 1 || st[0].status !== 'approved') throw new Error(`templates not approved: ${JSON.stringify(st)}`);
}

/** One pass of the center's worker as production runs it: M1's drain, whose pre-send hook is M2's re-check (WaSendModule registers it). */
export function drain(c: Center, tenant?: TenantRecord) {
  resetPairSpacingForTests();
  return drainWaCenter(c.conn, tenant ?? c.tenant, { minGapMs: 0 });
}

/** Wait for the fake's status webhooks to be stored, then process them (a drain). */
export async function settle(w: WaWorld, c: Center, minEvents: number): Promise<void> {
  await until(async () => Number((await one(c, sql`select count(*)::int as n from wa_webhook_events where processed_at is null`)).n) >= minEvents, 5000, 'webhooks');
  await drain(c);
}

/** Between tests: M1's reset (the fake, the connection, every wa_* row) + the automatic toggles, the log, the OTP switch. */
export async function resetM2(w: WaWorld): Promise<void> {
  await resetWa(w);
  await w.control('/__env', { pairSpacingMs: 0 });
  for (const c of [w.a, w.b]) {
    await c.db.execute(sql`delete from reminder_log; delete from exam_results; delete from exams; delete from attendance; delete from class_sessions;
      update wa_settings set auto_absence = false, auto_absence_delay_min = 15, auto_results = false, auto_results_delay_min = 30, auto_exams = false,
        auto_to_students = false, otp_enabled = false;
      update center_settings set wa_absence_template = null, wa_result_template = null`);
  }
}

/** The fake's accepted messages. */
export const metaMessages = (w: WaWorld): Promise<any[]> => w.control<any[]>('/__messages');
