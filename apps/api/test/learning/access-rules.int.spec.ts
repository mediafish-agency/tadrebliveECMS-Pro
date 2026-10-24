/**
 * L-A1 — «إتاحة المقرر», «المتعلمون», «إحصاءات المقرر», «إتاحة يدوية» and the student tab over HTTP (the real app; the
 * world's center 1, learning on). The authorization matrix of docs/PHASE9-LMS-PLAN.md §11.6 for these routes: teacher A
 * never reads or writes teacher B's course (404 learn_item_not_found, like a missing one), a center-wide course is
 * learning:manage's, `paid_*` rules are refused to teacher-limited users (403 learn_money_rule_forbidden) and shown to
 * them MASKED, their learners' money sources read «مسموح» (`allowed`); the rules are checked like the DB (422) and
 * replaced in one audited transaction; `matching` counts today's learners (a draft as if published); grants are
 * learning:manage's; the student tab shows only what the viewer may see.
 */
import { addCourse, addRule, addStudent, enroll, installment, openLearningWorld, sql } from './access-world.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEARNING_PATHS, cairoToday, type LrnAccessRuleDto, type LrnAccessRulesResponse, type LrnCourseLearnersResponse, type LrnGrantDto, type LrnStudentTabDto } from '@ecms/shared';

const w = await openLearningWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const MONTH = `${cairoToday().slice(0, 7)}-01`;
let courseA = 0;
let courseB = 0;
let centerWide = 0;
let unitA = 0;
const st: Record<'g1a1' | 'g1a2' | 'paid' | 'g2' | 'b1', number> = { g1a1: 0, g1a2: 0, paid: 0, g2: 0, b1: 0 };

beforeAll(async () => {
  if (!w.up) return;
  const c = w.c1;
  const a = await addCourse(c, { units: 2, lessonsPerUnit: 2 });
  courseA = a.id;
  unitA = a.units[1]!;
  courseB = (await addCourse(c, { teacherId: c.seeds.teachers.b })).id;
  centerWide = (await addCourse(c, { teacherId: null })).id;
  st.g1a1 = await addStudent(c, { name: 'أحمد علي' });
  await enroll(c, st.g1a1, c.seeds.groups.a1);
  st.g1a2 = await addStudent(c, { name: 'بسمة سعيد' });
  await enroll(c, st.g1a2, c.seeds.groups.a2);
  st.paid = await addStudent(c, { name: 'جمال حسن' });
  await installment(c, st.paid, { kind: 'monthly', groupId: c.seeds.groups.a3, month: MONTH });
  st.g2 = await addStudent(c, { name: 'دينا كمال', gradeId: c.seeds.grades.g2 });
  st.b1 = await addStudent(c, { name: 'هاني فؤاد' });
  await enroll(c, st.b1, c.seeds.groups.b1);
});

const token = (u: Parameters<typeof w.staff>[0]) => w.staff(u);
const put = async (courseId: number, rules: Partial<LrnAccessRuleDto>[], user: Parameters<typeof w.staff>[0] = 'admin') =>
  w.call<LrnAccessRulesResponse & { code?: string; issues?: { path: string; code: string }[] }>('PUT', LEARNING_PATHS.courseAccess(courseId), { token: await token(user), body: { rules } });
const get = async (courseId: number, user: Parameters<typeof w.staff>[0] = 'admin') => w.call<LrnAccessRulesResponse>('GET', LEARNING_PATHS.courseAccess(courseId), { token: await token(user) });

describe.skipIf(!w.up)('access rules: the scope and the money rules', () => {
  it('teacher A edits their own course; teacher B\'s course and a center-wide one are not theirs', async () => {
    const r = await put(courseA, [{ kind: 'group', groupId: w.c1.seeds.groups.a1 }], 'teacherA');
    expect(r.status).toBe(200);
    expect(r.body.rules).toEqual([expect.objectContaining({ kind: 'group', groupId: w.c1.seeds.groups.a1, unitId: null, scope: null, masked: false, active: true })]);
    expect(r.body.matching).toBe(1);
    // another teacher's course answers like a missing one; a center-wide course is learning:manage's
    expect(await get(courseB, 'teacherA')).toMatchObject({ status: 404, body: { code: 'learn_item_not_found' } });
    expect((await put(courseB, [], 'teacherA')).body).toMatchObject({ code: 'learn_item_not_found' });
    expect((await get(999_999, 'teacherA')).body).toMatchObject({ code: 'learn_item_not_found' });
    expect((await get(centerWide, 'teacherA')).body).toMatchObject({ code: 'learn_item_not_found' });
    expect((await put(centerWide, [{ kind: 'all_students' }], 'admin')).status).toBe(200);
    expect((await get(courseB, 'teacherB')).status).toBe(200);
    // not a learning user at all
    expect((await get(courseA, 'secretary')).status).toBe(403);
    expect((await get(courseA, 'accountant')).status).toBe(403);
  });

  it('a teacher opens their course to their own groups / family only', async () => {
    expect((await put(courseA, [{ kind: 'group', groupId: w.c1.seeds.groups.b1 }], 'teacherA')).body).toMatchObject({ code: 'validation', issues: [{ path: 'rules.0.groupId', code: 'not_own_group' }] });
    expect((await put(courseA, [{ kind: 'group_family', teacherId: w.c1.seeds.teachers.b, subjectId: w.c1.seeds.subjects.physics, gradeId: w.c1.seeds.grades.g1 }], 'teacherA')).body)
      .toMatchObject({ code: 'validation', issues: [{ path: 'rules.0.teacherId' }] });
    expect((await put(courseA, [{ kind: 'group_family', teacherId: w.c1.seeds.teachers.a, subjectId: w.c1.seeds.subjects.math, gradeId: w.c1.seeds.grades.g1 }], 'teacherA')).body.matching).toBe(2);
  });

  it('every rule is checked like the DB checks it (422 with the path); the kind\'s columns only are kept', async () => {
    const bad: [Partial<LrnAccessRuleDto> & Record<string, unknown>, string, string][] = [
      [{ kind: 'group' }, 'rules.0.groupId', 'required'],
      [{ kind: 'group_family', teacherId: w.c1.seeds.teachers.a }, 'rules.0.subjectId', 'required'],
      [{ kind: 'grade' }, 'rules.0.gradeId', 'required'],
      [{ kind: 'paid_month', scope: 'group', groupId: w.c1.seeds.groups.a1 }, 'rules.0.periodMonth', 'required'],
      [{ kind: 'paid_month', scope: 'group', groupId: w.c1.seeds.groups.a1, periodMonth: '2026-10-05' }, 'rules.0.periodMonth', 'first_of_month'],
      [{ kind: 'paid_full', groupId: w.c1.seeds.groups.a1 }, 'rules.0.scope', 'required'],
      [{ kind: 'all_students', scope: 'group' }, 'rules.0.scope', 'not_allowed'],
      [{ kind: 'all_students', startsOn: '2026-10-10', endsOn: '2026-10-09' }, 'rules.0.endsOn', 'before_start'],
      [{ kind: 'group', groupId: 999_999 }, 'rules.0.groupId', 'not_found'],
      [{ kind: 'grade', gradeId: 999_999 }, 'rules.0.gradeId', 'not_found'],
      [{ kind: 'all_students', unitId: 999_999 }, 'rules.0.unitId', 'not_found'],
      [{ kind: 'all_students', id: 999_999 }, 'rules.0.id', 'not_found'],
    ];
    for (const [rule, path, code] of bad) {
      const r = await put(courseA, [rule]);
      expect(r.status, JSON.stringify(rule)).toBe(422);
      expect(r.body.issues, JSON.stringify(rule)).toEqual([{ path, code }]);
    }
    expect((await put(courseA, [{ kind: 'all_students', periodMonth: 'x' }])).body).toMatchObject({ code: 'validation' });
    expect((await put(courseA, [{ kind: 'nope' as never }])).body).toMatchObject({ code: 'validation' });
    expect((await w.call('PUT', LEARNING_PATHS.courseAccess(courseA), { token: await token('admin'), body: { rules: [], extra: 1 } })).body).toMatchObject({ code: 'validation' });
    // stray columns are cleared, a unit of the course is fine
    const ok = await put(courseA, [{ kind: 'grade', gradeId: w.c1.seeds.grades.g1, groupId: w.c1.seeds.groups.a1, teacherId: w.c1.seeds.teachers.a, unitId: unitA }]);
    expect(ok.body.rules).toEqual([expect.objectContaining({ kind: 'grade', gradeId: w.c1.seeds.grades.g1, groupId: null, teacherId: null, unitId: unitA })]);
  });

  it('money rules: learning:manage + canSeeBalances only; masked for a teacher, kept when the teacher saves; refused to them', async () => {
    const admin = await put(courseA, [
      { kind: 'group', groupId: w.c1.seeds.groups.a1 },
      { kind: 'paid_month', scope: 'grade', gradeId: w.c1.seeds.grades.g2, periodMonth: MONTH },
    ]);
    expect(admin.status).toBe(200);
    const money = admin.body.rules.find((r) => r.kind === 'paid_month')!;
    expect(money).toMatchObject({ scope: 'grade', gradeId: w.c1.seeds.grades.g2, periodMonth: MONTH, masked: false });
    expect(admin.body.matching).toBe(2);
    // the teacher sees it masked: kind, unit, dates and active only
    const seen = await get(courseA, 'teacherA');
    const masked = seen.body.rules.find((r) => r.id === money.id)!;
    expect(masked).toEqual({ id: money.id, unitId: null, kind: 'paid_month', scope: null, groupId: null, teacherId: null, subjectId: null, gradeId: null, periodMonth: null, startsOn: null, endsOn: null, active: true, masked: true });
    // the teacher saves their list back (the masked rule echoed, or left out): the money rule is KEPT as it is
    const group = seen.body.rules.find((r) => r.kind === 'group')!;
    const echoed = await put(courseA, [{ ...group, startsOn: '2026-01-01' }, masked], 'teacherA');
    expect(echoed.status).toBe(200);
    const leftOut = await put(courseA, [{ ...group, startsOn: '2026-01-01' }], 'teacherA');
    expect(leftOut.status).toBe(200);
    expect((await get(courseA)).body.rules.find((r) => r.id === money.id)).toEqual({ ...money });
    // a teacher never creates one, nor turns a rule into one
    expect(await put(courseA, [group, { kind: 'paid_full', scope: 'group', groupId: w.c1.seeds.groups.a1 }], 'teacherA')).toMatchObject({ status: 403, body: { code: 'learn_money_rule_forbidden' } });
    expect((await put(courseA, [{ ...group, kind: 'paid_full', scope: 'group' }], 'teacherA')).body).toMatchObject({ code: 'learn_money_rule_forbidden' });
    // the admin removes it (a missing id is deleted)
    const removed = await put(courseA, [group]);
    expect(removed.body.rules.map((r) => r.kind)).toEqual(['group']);
    const audits = (await w.c1.db.execute(sql`select changes from audit_log where model = 'lrn-access' and record_id = ${courseA} order by id`)).rows as { changes: Record<string, unknown> }[];
    expect(audits.length).toBeGreaterThan(3);
    expect(JSON.stringify(audits)).not.toMatch(/amount|phone/);
  });

  it('matching: a draft course counts as if published; an archived one opens nobody', async () => {
    const draft = await addCourse(w.c1, { status: 'draft' });
    const r = await put(draft.id, [{ kind: 'group', groupId: w.c1.seeds.groups.a1 }]);
    expect(r.body.matching).toBe(1);
    expect((await w.c1.db.execute(sql`select status from lrn_courses where id = ${draft.id}`)).rows[0]).toEqual({ status: 'draft' });
    expect((await get(draft.id)).body.matching).toBe(1);
    await w.c1.db.execute(sql`update lrn_courses set status = 'archived' where id = ${draft.id}`);
    expect((await get(draft.id)).body.matching).toBe(0);
  });
});

describe.skipIf(!w.up)('learners and analytics', () => {
  beforeAll(async () => {
    if (!w.up) return;
    await put(courseA, [
      { kind: 'group_family', teacherId: w.c1.seeds.teachers.a, subjectId: w.c1.seeds.subjects.math, gradeId: w.c1.seeds.grades.g1 },
      { kind: 'paid_month', scope: 'grade', gradeId: w.c1.seeds.grades.g2, periodMonth: MONTH },
    ]);
    const lessons = (await w.c1.db.execute(sql`select id from lrn_lessons where course_id = ${courseA} order by id`)).rows as { id: number }[];
    await w.c1.db.execute(sql`insert into lrn_progress (student_id, lesson_id, course_id, status, watched_sec, completed_at)
      values (${st.g1a1}, ${lessons[0]!.id}, ${courseA}, 'completed', 30, now()), (${st.g1a1}, ${lessons[1]!.id}, ${courseA}, 'started', 10, null)`);
  });

  it('the list: sources by name for the admin, «مسموح» (allowed) for the teacher; progress and the current group; search and paging', async () => {
    const admin = await w.call<LrnCourseLearnersResponse>('GET', LEARNING_PATHS.courseLearners(courseA), { token: await token('admin') });
    expect(admin.status).toBe(200);
    expect(admin.body.total).toBe(3);
    const byId = new Map(admin.body.rows.map((r) => [r.studentId, r]));
    expect(byId.get(st.g1a1)).toMatchObject({ name: 'أحمد علي', group: 'رياضيات أولى ثانوي (أ)', sources: ['group_family'], progressPct: 25 });
    expect(byId.get(st.paid)).toMatchObject({ sources: ['paid_month'], progressPct: 0, group: null, lastActivityAt: null });
    expect(typeof byId.get(st.g1a1)!.lastActivityAt).toBe('string');
    const teacher = await w.call<LrnCourseLearnersResponse>('GET', LEARNING_PATHS.courseLearners(courseA), { token: await token('teacherA') });
    expect(teacher.body.rows.find((r) => r.studentId === st.paid)!.sources).toEqual(['allowed']);
    expect(JSON.stringify(teacher.body)).not.toContain('paid_');
    // filters
    const allowed = await w.call<LrnCourseLearnersResponse>('GET', `${LEARNING_PATHS.courseLearners(courseA)}?source=allowed`, { token: await token('teacherA') });
    expect(allowed.body.rows.map((r) => r.studentId)).toEqual([st.paid]);
    expect((await w.call('GET', `${LEARNING_PATHS.courseLearners(courseA)}?source=paid_month`, { token: await token('teacherA') })).body).toMatchObject({ code: 'learn_money_rule_forbidden' });
    const paid = await w.call<LrnCourseLearnersResponse>('GET', `${LEARNING_PATHS.courseLearners(courseA)}?source=paid_month`, { token: await token('admin') });
    expect(paid.body.rows.map((r) => r.studentId)).toEqual([st.paid]);
    const q = await w.call<LrnCourseLearnersResponse>('GET', `${LEARNING_PATHS.courseLearners(courseA)}?q=${encodeURIComponent('بسمة')}`, { token: await token('admin') });
    expect(q.body.rows.map((r) => r.studentId)).toEqual([st.g1a2]);
    const page2 = await w.call<LrnCourseLearnersResponse>('GET', `${LEARNING_PATHS.courseLearners(courseA)}?page=2`, { token: await token('admin') });
    expect(page2.body).toEqual({ rows: [], total: 3, page: 2 });
    expect((await w.call('GET', `${LEARNING_PATHS.courseLearners(courseA)}?page=0`, { token: await token('admin') })).body).toMatchObject({ code: 'validation' });
    expect((await w.call('GET', LEARNING_PATHS.courseLearners(courseB), { token: await token('teacherA') })).body).toMatchObject({ code: 'learn_item_not_found' });
  });

  it('analytics: learners today, per published lesson started / completed, per quiz the final attempts', async () => {
    const r = await w.call<{ learners: number; lessons: { started: number; completed: number }[]; quizzes: unknown[] }>('GET', LEARNING_PATHS.courseAnalytics(courseA), { token: await token('teacherA') });
    expect(r.status).toBe(200);
    expect(r.body.learners).toBe(3);
    expect(r.body.lessons.map((l) => [l.started, l.completed])).toEqual([[1, 1], [1, 0], [0, 0], [0, 0]]);
    expect(r.body.quizzes).toEqual([]);
    expect((await w.call('GET', LEARNING_PATHS.courseAnalytics(courseB), { token: await token('teacherA') })).status).toBe(404);
  });
});

describe.skipIf(!w.up)('grants «إتاحة يدوية»', () => {
  it('learning:manage only; created, listed, revoked (idempotent), audited; checked', async () => {
    const admin = await token('admin');
    for (const u of ['teacherA', 'secretary'] as const) {
      expect((await w.call('GET', LEARNING_PATHS.grants, { token: await token(u) })).status).toBe(403);
      expect((await w.call('POST', LEARNING_PATHS.grants, { token: await token(u), body: { studentId: st.b1, courseId: courseA } })).status).toBe(403);
    }
    const created = await w.call<LrnGrantDto>('POST', LEARNING_PATHS.grants, { token: admin, body: { studentId: st.b1, courseId: courseA, unitId: unitA, reason: 'منحة' } });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ student: { id: st.b1, name: 'هاني فؤاد' }, courseId: courseA, unitId: unitA, startsOn: cairoToday(), endsOn: null, reason: 'منحة', grantedBy: 'admin', revokedAt: null });
    expect((await w.call<LrnCourseLearnersResponse>('GET', `${LEARNING_PATHS.courseLearners(courseA)}?source=grant`, { token: admin })).body.rows.map((r) => r.studentId)).toEqual([st.b1]);
    const list = await w.call<LrnGrantDto[]>('GET', `${LEARNING_PATHS.grants}?studentId=${st.b1}`, { token: admin });
    expect(list.body.map((g) => g.id)).toEqual([created.body.id]);
    expect((await w.call<LrnGrantDto[]>('GET', `${LEARNING_PATHS.grants}?studentId=${st.g2}`, { token: admin })).body).toEqual([]);
    for (const bad of [{ studentId: 999_999, courseId: courseA }, { studentId: st.b1, courseId: 999_999 }, { studentId: st.b1, courseId: courseA, unitId: 999_999 },
      { studentId: st.b1, courseId: courseA, startsOn: '2026-10-10', endsOn: '2026-10-01' }, { studentId: st.b1, courseId: courseA, reason: 'x'.repeat(201) }, { studentId: st.b1 }]) {
      expect((await w.call('POST', LEARNING_PATHS.grants, { token: admin, body: bad })).body, JSON.stringify(bad)).toMatchObject({ code: 'validation' });
    }
    expect((await w.call('DELETE', LEARNING_PATHS.grant(created.body.id), { token: await token('teacherA') })).status).toBe(403);
    expect((await w.call('DELETE', LEARNING_PATHS.grant(created.body.id), { token: admin })).status).toBe(204);
    expect((await w.call('DELETE', LEARNING_PATHS.grant(created.body.id), { token: admin })).status).toBe(204);
    expect((await w.call('DELETE', LEARNING_PATHS.grant(999_999), { token: admin })).status).toBe(404);
    expect((await w.call<LrnGrantDto[]>('GET', `${LEARNING_PATHS.grants}?courseId=${courseA}`, { token: admin })).body[0]!.revokedAt).not.toBeNull();
    expect((await w.call<LrnCourseLearnersResponse>('GET', `${LEARNING_PATHS.courseLearners(courseA)}?source=grant`, { token: admin })).body.rows).toEqual([]);
    const audits = (await w.c1.db.execute(sql`select action from audit_log where model = 'lrn-grant' and record_id = ${created.body.id} order by id`)).rows;
    expect(audits).toEqual([{ action: 'create' }, { action: 'update' }]);
  });
});

describe.skipIf(!w.up)('the student tab', () => {
  it('courses with sources (masked for a teacher) and progress; attempts; devices for managers; the credential state for managers / the desk', async () => {
    await addRule(w.c1, courseB, { kind: 'all_students' });
    await w.c1.db.execute(sql`insert into lrn_devices (student_id, kind, ref_hash, label) values (${st.paid}, 'web', 'h1', 'Chrome على Android'), (${st.paid}, 'web', 'h2', 'Safari')`);
    const admin = await w.call<LrnStudentTabDto>('GET', LEARNING_PATHS.student(st.paid), { token: await token('admin') });
    expect(admin.status).toBe(200);
    expect(admin.body.courses.map((c) => [c.courseId, c.sources])).toEqual(expect.arrayContaining([[courseA, ['paid_month']], [courseB, ['all_students']]]));
    expect(admin.body.devices.map((d) => d.label).sort()).toEqual(['Chrome على Android', 'Safari']);
    // Q1: the reader's language, whatever the label was stored in
    const english = await w.call<LrnStudentTabDto>('GET', LEARNING_PATHS.student(st.paid), { token: await token('admin'), lang: 'en' });
    expect(english.body.devices.map((d) => d.label).sort()).toEqual(['Chrome on Android', 'Safari']);
    expect(admin.body.credential).toEqual({ state: 'none', issuedAt: null, lastUsedAt: null });
    const teacher = await w.call<LrnStudentTabDto>('GET', LEARNING_PATHS.student(st.paid), { token: await token('teacherA') });
    expect(teacher.body.courses.map((c) => [c.courseId, c.sources])).toEqual([[courseA, ['allowed']]]);
    expect(teacher.body.devices).toEqual([]);
    expect(teacher.body.credential).toBeNull();
    expect(JSON.stringify(teacher.body)).not.toMatch(/paid_|ref_?hash|refHash/i);
    const progress = await w.call<LrnStudentTabDto>('GET', LEARNING_PATHS.student(st.g1a1), { token: await token('teacherA') });
    expect(progress.body.courses.find((c) => c.courseId === courseA)).toMatchObject({ progressPct: 25, sources: ['group_family'] });
    expect((await w.call('GET', LEARNING_PATHS.student(999_999), { token: await token('admin') })).body).toMatchObject({ code: 'learn_item_not_found' });
    expect((await w.call('GET', LEARNING_PATHS.student(st.paid), { token: await token('secretary') })).status).toBe(403);
  });

  it('«إعادة ضبط الأجهزة»: learning:manage; one device or all; audited', async () => {
    const devices = (await w.c1.db.execute(sql`select id from lrn_devices where student_id = ${st.paid} order by id`)).rows as { id: number }[];
    expect((await w.call('DELETE', LEARNING_PATHS.studentDevices(st.paid), { token: await token('teacherA') })).status).toBe(403);
    expect((await w.call('DELETE', LEARNING_PATHS.studentDevice(st.g1a1, devices[0]!.id), { token: await token('admin') })).status).toBe(404);
    expect((await w.call('DELETE', LEARNING_PATHS.studentDevice(st.paid, devices[0]!.id), { token: await token('admin') })).status).toBe(204);
    expect((await w.c1.db.execute(sql`select count(*)::int as n from lrn_devices where student_id = ${st.paid} and released_at is null`)).rows[0]).toEqual({ n: 1 });
    expect((await w.call('DELETE', LEARNING_PATHS.studentDevices(st.paid), { token: await token('admin') })).status).toBe(204);
    expect((await w.c1.db.execute(sql`select count(*)::int as n from lrn_devices where student_id = ${st.paid} and released_at is null`)).rows[0]).toEqual({ n: 0 });
    const tab = await w.call<LrnStudentTabDto>('GET', LEARNING_PATHS.student(st.paid), { token: await token('admin') });
    expect(tab.body.devices.every((d) => d.released)).toBe(true);
    expect((await w.c1.db.execute(sql`select count(*)::int as n from audit_log where model = 'lrn-device'`)).rows[0]).toEqual({ n: 2 });
  });
});
