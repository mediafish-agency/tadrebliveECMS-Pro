/**
 * The guardians' data (A7: portal/data/**) over HTTP with the real guards and the REAL resolver, on a throw-away center
 * (world.ts): two families, one guardian with two children (and a withdrawn and an archived one), a student signing in
 * with their own mobile, a second guardian, a WhatsApp-only number.
 *   - the rule: who sees whom (guardian / student / contact, never WhatsApp), statuses, archived, blocks, the switches;
 *   - IDOR: another family's child — and an unknown id — answer the SAME 404 on every endpoint;
 *   - live: a corrected guardian phone, a block, a status or a switch takes effect on the very next call (401
 *     portal_no_access once nothing is left);
 *   - money only with showMoney (404 portal_section_off and the keys absent otherwise); sections switched off;
 *   - the closed portal (not listed / switched off / billing_only) → 404 portal_disabled, read_only stays open;
 *   - every answer passes forbiddenPortalKeys and its key set is pinned (a whitelist snapshot per endpoint); no secret
 *     of the seed (phones, notes, guardian, national ID, tokens, account numbers, teacher data) ever appears;
 *   - one access-log row per data call (ids + route key, never a phone); no phone in the logs.
 */
import { PH, openWorld, type PhoneKey } from './world.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext, vi } from 'vitest';
import {
  PORTAL_ROUTE_KEYS, forbiddenPortalKeys, type PortalAttendanceResponse, type PortalChildrenResponse, type PortalExamsResponse,
  type PortalLmsResponse, type PortalMarksResponse, type PortalOverview, type PortalReceiptsResponse, type PortalResultsResponse,
  type PortalScheduleResponse,
} from '@ecms/shared';
import { runWithContext, type ReqCtx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { PortalAccessService } from '../../../src/portal/data/access.service.js';
import type { PortalSettingsRow } from '../../../src/portal/contracts.js';
import { tenantRecord } from './world.js';

const w = await openWorld();
const need = (t: TestContext) => { if (!w.up) t.skip(); };
const S = w.up ? w.seed.students : ({} as Record<string, number>);

/** Every key path of a JSON value (array items collapse to `[]`), sorted. */
function keyPaths(v: unknown, prefix = ''): string[] {
  if (Array.isArray(v)) return [...new Set(v.flatMap((x) => keyPaths(x, `${prefix}[]`)))].sort();
  if (v && typeof v === 'object') return [...new Set(Object.entries(v).flatMap(([k, x]) => [`${prefix}.${k}`, ...keyPaths(x, `${prefix}.${k}`)]))].sort();
  return [];
}

const SECTIONS = ['attendance', 'marks', 'results', 'exams', 'schedule', 'lms', 'books'] as const;
const STUDENT_ROUTES = ['overview', 'attendance', 'marks', 'results', 'exams', 'schedule', 'lms', 'balance', 'receipts'] as const;
const get = async (phone: PhoneKey, path: string, o: { lang?: 'ar' | 'en'; access?: 'full' | 'read_only' | 'billing_only' } = {}) =>
  w.call('GET', path, { token: await w.portal(phone), ...o });
const student = (id: number, route: string) => `/api/portal/student/${id}/${route}`;
const logCount = async () => ((await w.db.execute(sql`select count(*)::int as n from portal_access_log`)).rows[0] as { n: number }).n;

/** The seed's secrets: none may appear in any portal answer. */
const secrets = () => [
  ...Object.values(PH).map((p) => p.slice(4)), '1099999991', '1099999992', '1099999993', '1099990000', '23456789',
  'ولي أمر سري', 'ملاحظات سرية', 'عنوان سري', 'ملاحظة داخلية', 'ملاحظة النتيجة', 'ملاحظة الاختبار', 'ملاحظة الحصة', 'ملاحظة القسط', 'ملاحظة الدفع',
  'ملاحظات المدرس', 'ملاحظات المجموعة', 'ملاحظة التسجيل', 'ملاحظة القاعة', 'سبب الإلغاء', 'اختبار غير منشور', 'ACC-SECRET', 'REF-SECRET', 'pk-secret',
  'خطأ داخلي', 'نطاق آخر', 'خالد', 'father', '2900101', w.seed.resultsToken,
];

const baseSettings = { allow_guardians: true, allow_students: true, allowed_statuses: ['active'], show_money: false, sections: Object.fromEntries(SECTIONS.map((s) => [s, true])) };

beforeAll(async () => {
  if (!w.up) return;
  await w.setPortal(true, true);
});
// dropping the throw-away databases can take longer than the 10 s default while the full suite loads Postgres
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

describe.skipIf(!w.up)('the access rule (PORTAL_ACCESS_RESOLVER, live)', () => {
  const resolver = new PortalAccessService();
  const settings = (patch: Partial<PortalSettingsRow> = {}): PortalSettingsRow => ({
    id: 1, enabled: true, allowGuardians: true, allowStudents: true, allowedStatuses: ['active'], sections: { attendance: true, marks: true, results: true, exams: true, schedule: true, lms: true, books: true },
    showMoney: false, smsFallback: false, dailyOtpCap: 50, processorNoticeVersion: 1, processorNoticeAcceptedAt: null, processorNoticeAcceptedBy: null,
    updatedAt: new Date(), updatedBy: null, ...patch,
  });
  const links = (phone: string, s = settings()) => resolver.linksFor(w.db, phone, s);

  it('a guardian sees every active child (not the withdrawn one, never an archived one); the student their own; a second guardian theirs', async () => {
    expect(await links(PH.guardianA)).toEqual([{ studentId: S.A1, via: 'guardian' }, { studentId: S.A2, via: 'guardian' }]);
    expect(await links(PH.studentA1)).toEqual([{ studentId: S.A1, via: 'student' }]);
    expect(await links(PH.contactA1)).toEqual([{ studentId: S.A1, via: 'contact' }]);
    expect(await links(PH.guardianB)).toEqual([{ studentId: S.B1, via: 'guardian' }]);
    expect(await resolver.studentIdsFor(w.db, PH.guardianA, settings())).toEqual([S.A1, S.A2]);
  });

  it('never students.whatsapp, never a stranger, never an empty phone', async () => {
    expect(await links(PH.whatsappC)).toEqual([]);
    expect(await links(PH.stranger)).toEqual([]);
    expect(await links('')).toEqual([]);
    // A1's WhatsApp is its own mobile: it counts as the mobile only, so with students off it is nothing
    expect(await links(PH.studentA1, settings({ allowStudents: false }))).toEqual([]);
  });

  it('the settings: allowed statuses (archived never), allow_guardians / allow_students; contacts stay', async () => {
    expect((await links(PH.guardianA, settings({ allowedStatuses: ['active', 'withdrawn'] }))).map((l) => l.studentId)).toEqual([S.A1, S.A2, S.A3]);
    expect((await links(PH.guardianA, settings({ allowedStatuses: ['withdrawn'] }))).map((l) => l.studentId)).toEqual([S.A3]);
    expect(await links(PH.guardianA, settings({ allowedStatuses: [] }))).toEqual([]);
    expect(await links(PH.guardianA, settings({ allowGuardians: false }))).toEqual([]);
    expect(await links(PH.contactA1, settings({ allowGuardians: false, allowStudents: false }))).toEqual([{ studentId: S.A1, via: 'contact' }]);
  });

  it('a block removes exactly that pair; the strongest way wins (guardian > student > contact)', async () => {
    await w.db.execute(sql`insert into portal_blocks (phone_e164, student_id) values (${PH.guardianA}, ${S.A2})`);
    try {
      expect(await links(PH.guardianA)).toEqual([{ studentId: S.A1, via: 'guardian' }]);
      expect(await links(PH.guardianB)).toEqual([{ studentId: S.B1, via: 'guardian' }]);
    } finally {
      await w.db.execute(sql`delete from portal_blocks where phone_e164 = ${PH.guardianA}`);
    }
    await w.db.execute(sql`insert into portal_contacts (student_id, phone_e164) values (${S.A1}, ${PH.guardianA}), (${S.B1}, ${PH.studentA1})`);
    try {
      expect(await links(PH.guardianA)).toEqual([{ studentId: S.A1, via: 'guardian' }, { studentId: S.A2, via: 'guardian' }]);
      expect(await links(PH.studentA1)).toEqual([{ studentId: S.A1, via: 'student' }, { studentId: S.B1, via: 'contact' }]);
      expect(await links(PH.guardianA, settings({ allowGuardians: false }))).toEqual([{ studentId: S.A1, via: 'contact' }]);
    } finally {
      await w.db.execute(sql`delete from portal_contacts where phone_e164 in (${PH.guardianA}, ${PH.studentA1})`);
    }
  });
});

describe.skipIf(!w.up)('GET /api/portal/children and the student sections: what a family sees', () => {
  beforeAll(async () => {
    if (w.up) await w.settings(baseSettings);
  });

  it('a guardian with two children sees both — and only them — with the center and the sections (money absent while off)', async (t) => {
    need(t);
    const r = await get('guardianA', '/api/portal/children');
    expect(r.status).toBe(200);
    const body = r.body as PortalChildrenResponse;
    expect(body.children).toEqual([
      { id: S.A1, code: 'A7S1', name: 'سارة أحمد', grade: 'الصف الأول الثانوي', via: 'guardian' },
      { id: S.A2, code: 'A7S2', name: 'يوسف أحمد', grade: 'الصف الأول الثانوي', via: 'guardian' },
    ]);
    expect(body.sections).toEqual({ attendance: true, marks: true, results: true, exams: true, schedule: true, lms: true, books: true });
    expect(body.center).toEqual({ nameAr: 'مركز النور', nameEn: 'Al Nour Center', logoUrl: null });
    expect(forbiddenPortalKeys(body, { money: false })).toEqual([]);
    expect(keyPaths(body)).toEqual([
      '.center', '.center.logoUrl', '.center.nameAr', '.center.nameEn',
      '.children', '.children[].code', '.children[].grade', '.children[].id', '.children[].name', '.children[].via',
      '.sections', ...SECTIONS.map((s) => `.sections.${s}`),
    ].sort());
    // in English: the names that exist in English
    const en = (await get('guardianA', '/api/portal/children', { lang: 'en' })).body as PortalChildrenResponse;
    expect(en.children.map((c) => [c.name, c.grade])).toEqual([['Sara Ahmed', 'Grade 10'], ['يوسف أحمد', 'Grade 10']]);
    // the student with their own mobile, the second guardian
    expect(((await get('studentA1', '/api/portal/children')).body as PortalChildrenResponse).children.map((c) => [c.id, c.via])).toEqual([[S.A1, 'student']]);
    expect(((await get('contactA1', '/api/portal/children')).body as PortalChildrenResponse).children.map((c) => [c.id, c.via])).toEqual([[S.A1, 'contact']]);
  });

  it('IDOR: guardian A never sees B\'s child, nor a withdrawn / archived / unrelated / unknown one — the same 404 on every endpoint', async (t) => {
    need(t);
    const token = await w.portal('guardianA');
    const before = await logCount();
    const unknown = await w.call('GET', student(999_999, 'overview'), { token });
    expect(unknown).toMatchObject({ status: 404, code: 'portal_student_not_found' });
    for (const id of [S.B1, S.A3, S.A4, S.C1, 999_999, 0, -1, 2_147_483_648]) {
      for (const route of STUDENT_ROUTES) {
        const r = await w.call('GET', student(id, route), { token });
        expect(r.status, `${id} ${route}`).toBe(404);
        expect(r.json, `${id} ${route}`).toEqual(unknown.json);
      }
    }
    // and the other way round
    for (const route of STUDENT_ROUTES) {
      expect((await get('guardianB', student(S.A1, route))).code, route).toBe('portal_student_not_found');
      expect((await get('contactA1', student(S.A2, route))).code, route).toBe('portal_student_not_found');
    }
    // a bad id is a 400 before anything (no lookup)
    expect((await w.call('GET', '/api/portal/student/abc/overview', { token })).status).toBe(400);
    // refused calls are not logged as views
    expect(await logCount()).toBe(before);
  });

  it('a corrected guardian phone: the next call no longer sees the child; nothing left → 401 portal_no_access; the new number sees it', async (t) => {
    need(t);
    const token = await w.portal('guardianA');
    await w.db.execute(sql`update students set guardian_phone = ${PH.fresh} where id = ${S.A2}`);
    try {
      expect((await w.call('GET', student(S.A2, 'overview'), { token })).code).toBe('portal_student_not_found');
      expect(((await w.call('GET', '/api/portal/children', { token })).body as PortalChildrenResponse).children.map((c) => c.id)).toEqual([S.A1]);
      expect(((await get('fresh', '/api/portal/children')).body as PortalChildrenResponse).children.map((c) => c.id)).toEqual([S.A2]);
      await w.db.execute(sql`update students set guardian_phone = ${PH.fresh} where id = ${S.A1}`);
      expect(await w.call('GET', '/api/portal/children', { token })).toMatchObject({ status: 401, code: 'portal_no_access' });
      expect(await w.call('GET', student(S.A1, 'overview'), { token })).toMatchObject({ status: 401, code: 'portal_no_access' });
    } finally {
      await w.db.execute(sql`update students set guardian_phone = ${PH.guardianA} where id in (${S.A1}, ${S.A2})`);
    }
    expect((await w.call('GET', '/api/portal/children', { token })).status).toBe(200);
  });

  it('a block removes access at once (and its removal gives it back)', async (t) => {
    need(t);
    const token = await w.portal('guardianA');
    expect((await w.call('GET', student(S.A1, 'marks'), { token })).status).toBe(200);
    await w.db.execute(sql`insert into portal_blocks (phone_e164, student_id, reason) values (${PH.guardianA}, ${S.A1}, 'طلب الأم')`);
    try {
      expect((await w.call('GET', student(S.A1, 'marks'), { token })).code).toBe('portal_student_not_found');
      expect(((await w.call('GET', '/api/portal/children', { token })).body as PortalChildrenResponse).children.map((c) => c.id)).toEqual([S.A2]);
      // the student's own number is another pair: not blocked
      expect((await get('studentA1', student(S.A1, 'marks'))).status).toBe(200);
    } finally {
      await w.db.execute(sql`delete from portal_blocks where phone_e164 = ${PH.guardianA}`);
    }
    expect((await w.call('GET', student(S.A1, 'marks'), { token })).status).toBe(200);
  });

  it('allowed_statuses: a suspended child disappears until the center opens the portal to suspended students', async (t) => {
    need(t);
    await w.db.execute(sql`update students set status = 'suspended' where id = ${S.A2}`);
    try {
      expect((await get('guardianA', student(S.A2, 'overview'))).code).toBe('portal_student_not_found');
      await w.settings({ allowed_statuses: ['active', 'suspended'] });
      expect((await get('guardianA', student(S.A2, 'overview'))).status).toBe(200);
    } finally {
      await w.db.execute(sql`update students set status = 'active' where id = ${S.A2}`);
      await w.settings({ allowed_statuses: ['active'] });
    }
  });

  it('allow_students off: the student\'s own number has nothing left (401); on again: it signs in', async (t) => {
    need(t);
    await w.settings({ allow_students: false });
    try {
      expect(await get('studentA1', '/api/portal/children')).toMatchObject({ status: 401, code: 'portal_no_access' });
      expect((await get('guardianA', '/api/portal/children')).status).toBe(200);
    } finally {
      await w.settings({ allow_students: true });
    }
    expect((await get('studentA1', '/api/portal/children')).status).toBe(200);
    await w.settings({ allow_guardians: false });
    try {
      expect(await get('guardianA', '/api/portal/children')).toMatchObject({ status: 401, code: 'portal_no_access' });
      expect((await get('contactA1', '/api/portal/children')).status).toBe(200);
    } finally {
      await w.settings({ allow_guardians: true });
    }
  });

  it('showMoney off: balance / receipts 404 portal_section_off and no money key anywhere; on: the dues and the receipt links', async (t) => {
    need(t);
    for (const route of ['balance', 'receipts']) expect(await get('guardianA', student(S.A1, route))).toMatchObject({ status: 404, code: 'portal_section_off' });
    for (const route of STUDENT_ROUTES.filter((r) => r !== 'balance' && r !== 'receipts')) {
      const r = await get('guardianA', student(S.A1, route));
      expect(r.status, route).toBe(200);
      expect(forbiddenPortalKeys(r.body, { money: false }), route).toEqual([]);
    }
    expect(Object.keys(((await get('guardianA', student(S.A1, 'overview'))).body as PortalOverview).sections)).not.toContain('balance');

    await w.settings({ show_money: true });
    try {
      const children = (await get('guardianA', '/api/portal/children')).body as PortalChildrenResponse;
      expect(children.sections).toMatchObject({ balance: true, receipts: true });
      const balance = await get('guardianA', student(S.A1, 'balance'));
      expect(balance.body).toEqual({ dueNow: 300, overdue: 300, totalOpen: 300, nextDue: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), credit: 100 });
      expect(forbiddenPortalKeys(balance.body, { money: true })).toEqual([]);
      expect(keyPaths(balance.body)).toEqual(['.credit', '.dueNow', '.nextDue', '.overdue', '.totalOpen']);
      const receipts = (await get('guardianA', student(S.A1, 'receipts'))).body as PortalReceiptsResponse;
      expect(receipts.rows.map((r) => [r.receiptNo, r.amount, r.method, r.state])).toEqual(
        expect.arrayContaining([['RC-A7-1', 100, 'vodafone_cash', 'posted'], ['RC-A7-2', 50, 'vodafone_cash', 'void']]),
      );
      expect(receipts.rows).toHaveLength(2);
      expect(receipts.rows.find((r) => r.receiptNo === 'RC-A7-1')!.receiptUrl).toBe(`http://a7c1.ecms.localhost:4300/r/${w.seed.receiptToken}`);
      for (const r of receipts.rows) expect(r.receiptUrl).toMatch(/^http:\/\/a7c1\.ecms\.localhost:4300\/r\/[A-Za-z0-9_-]{22}$/);
      expect(forbiddenPortalKeys(receipts, { money: true })).toEqual([]);
      expect(keyPaths(receipts)).toEqual(['.rows', '.rows[].amount', '.rows[].date', '.rows[].method', '.rows[].receiptNo', '.rows[].receiptUrl', '.rows[].state']);
      // B's money never: their 999 charge and 70 receipt are not A's
      expect(JSON.stringify(balance.body)).not.toContain('999');
      expect(JSON.stringify(receipts)).not.toContain('RC-A7-3');
      // with money on, the answers are still free of every other forbidden key
      for (const route of STUDENT_ROUTES) expect(forbiddenPortalKeys((await get('guardianA', student(S.A1, route))).body, { money: true }), route).toEqual([]);
    } finally {
      await w.settings({ show_money: false });
    }
  });

  it('a section the center switched off: 404 portal_section_off; the overview leaves it out', async (t) => {
    need(t);
    await w.settings({ sections: { ...baseSettings.sections, attendance: false, schedule: false } });
    try {
      expect(await get('guardianA', student(S.A1, 'attendance'))).toMatchObject({ status: 404, code: 'portal_section_off' });
      expect(await get('guardianA', student(S.A1, 'schedule'))).toMatchObject({ status: 404, code: 'portal_section_off' });
      const o = (await get('guardianA', student(S.A1, 'overview'))).body as PortalOverview;
      expect(o).toMatchObject({ attendanceRate: null, attended: 0, marked: 0, nextSession: null, sections: { attendance: false, schedule: false, marks: true } });
      expect((await get('guardianA', student(S.A1, 'marks'))).status).toBe(200);
      // a student the phone does not see is still «not found», never «section off»
      expect((await get('guardianA', student(S.B1, 'attendance'))).code).toBe('portal_student_not_found');
    } finally {
      await w.settings({ sections: baseSettings.sections });
    }
  });
});

describe.skipIf(!w.up)('the sections\' contents (A1: the seed\'s richest student) and their whitelists', () => {
  const tomorrow = () => {
    const [y, m, d] = w.seed.today.split('-').map(Number) as [number, number, number];
    return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  };

  it('overview: own-group attendance of the period (present + late + covered over every own mark) and the next session', async (t) => {
    need(t);
    const o = (await get('guardianA', student(S.A1, 'overview'))).body as PortalOverview;
    expect(o.student).toEqual({ id: S.A1, code: 'A7S1', name: 'سارة أحمد', grade: 'الصف الأول الثانوي', via: 'guardian' });
    expect(o).toMatchObject({ attendanceRate: 60, attended: 3, marked: 5 });
    expect(o.nextSession).toEqual({ date: tomorrow(), startTime: '16:00', endTime: '18:00', group: 'فيزياء أ', subject: 'الفيزياء', teacher: 'أ. أحمد سمير', teacherAvatar: null, lessonNo: 9, room: 'قاعة ١' });
    expect(keyPaths(o)).toEqual([
      '.attendanceRate', '.attended', '.marked',
      '.nextSession', '.nextSession.date', '.nextSession.endTime', '.nextSession.group', '.nextSession.lessonNo', '.nextSession.room', '.nextSession.startTime',
      '.nextSession.subject', '.nextSession.teacher', '.nextSession.teacherAvatar',
      '.sections', ...SECTIONS.map((s) => `.sections.${s}`),
      '.student', '.student.code', '.student.grade', '.student.id', '.student.name', '.student.via',
    ].sort());
    const en = (await get('guardianA', student(S.A1, 'overview'), { lang: 'en' })).body as PortalOverview;
    expect(en.nextSession).toMatchObject({ subject: 'Physics', teacher: 'Mr. Ahmed Samir' });
    // the sibling has no own marks yet in g2 besides one present
    expect((await get('guardianA', student(S.A2, 'overview'))).body).toMatchObject({ attendanceRate: 100, attended: 1, marked: 1 });
  });

  it('attendance: the effective status (covered), visits to other groups, newest first, no cancelled session; paged', async (t) => {
    need(t);
    const a = (await get('guardianA', student(S.A1, 'attendance'))).body as PortalAttendanceResponse;
    expect(a.page).toBe(1);
    expect(a.total).toBe(6);
    expect(a.rows.map((r) => [r.group, r.status, r.otherGroup, r.lessonNo])).toEqual([
      ['فيزياء ب', 'present', true, 7],
      ['فيزياء أ', 'covered', false, 7],
      ['كيمياء أ', 'excused', false, null],
      ['فيزياء أ', 'absent', false, 3],
      ['فيزياء أ', 'late', false, 2],
      ['فيزياء أ', 'present', false, 1],
    ]);
    expect(a.rows[0]).toMatchObject({ subject: 'الفيزياء', teacher: 'أ. أحمد سمير', startTime: '16:00' });
    expect(keyPaths(a)).toEqual(['.page', '.rows', '.rows[].date', '.rows[].group', '.rows[].lessonNo', '.rows[].otherGroup', '.rows[].startTime', '.rows[].status', '.rows[].subject', '.rows[].teacher', '.total']);
    expect((await get('guardianA', `${student(S.A1, 'attendance')}?page=2`)).body).toEqual({ rows: [], page: 2, total: 6 });
    for (const bad of ['0', '-1', 'x', '1.5']) expect((await get('guardianA', `${student(S.A1, 'attendance')}?page=${bad}`)).status, bad).toBe(422);
  });

  it('marks: «التسميع» / «الواجب» of the period, newest first (the visit\'s too; never a cancelled session\'s)', async (t) => {
    need(t);
    const m = (await get('guardianA', student(S.A1, 'marks'))).body as PortalMarksResponse;
    expect(m.rows.map((r) => [r.lessonNo, r.recitation, r.homework])).toEqual([
      [7, { score: 5, max: 20 }, null],
      [2, { score: 10, max: 10 }, null],
      [1, { score: 8, max: 10 }, { score: 9, max: 10 }],
    ]);
    expect(keyPaths(m)).toEqual([
      '.rows', '.rows[].date', '.rows[].homework', '.rows[].homework.max', '.rows[].homework.score', '.rows[].lessonNo',
      '.rows[].recitation', '.rows[].recitation.max', '.rows[].recitation.score', '.rows[].subject', '.rows[].teacher',
    ]);
  });

  it('exams: published only, newest first; an absence has no score', async (t) => {
    need(t);
    const x = (await get('guardianA', student(S.A1, 'exams'))).body as PortalExamsResponse;
    expect(x.rows.map((r) => [r.title, r.score, r.absent, r.percent, r.rating, r.max])).toEqual([
      ['اختبار الكيمياء', null, true, null, null, 50],
      ['اختبار الشهر', 18, false, 90, 'excellent', 20],
    ]);
    expect(x.rows[1]).toMatchObject({ subject: 'الفيزياء', teacher: 'أ. أحمد سمير' });
    expect(keyPaths(x)).toEqual(['.rows', '.rows[].absent', '.rows[].date', '.rows[].max', '.rows[].percent', '.rows[].rating', '.rows[].score', '.rows[].subject', '.rows[].teacher', '.rows[].title']);
  });

  it('results: exactly the /s/<token> page\'s PublicResultsData (buildResults, teacherId null)', async (t) => {
    need(t);
    const r = (await get('guardianA', student(S.A1, 'results'))).body as PortalResultsResponse;
    expect(r.student).toEqual({ code: 'A7S1', name: 'سارة أحمد', grade: 'الصف الأول الثانوي' });
    expect(r.center).toEqual({ nameAr: 'مركز النور', nameEn: 'Al Nour Center', logoUrl: null });
    expect(r.subjects.map((s) => [s.subject, s.teacher, s.attendanceRate])).toEqual([['الفيزياء', 'أ. أحمد سمير', 75], ['الكيمياء', 'أ. منى علي', 0]]);
    expect(r.subjects[0]!.examResults.map((e) => e.title)).toEqual(['اختبار الشهر']);
    expect(keyPaths(r).filter((k) => !k.startsWith('.subjects[].'))).toEqual(['.center', '.center.logoUrl', '.center.nameAr', '.center.nameEn', '.period', '.period.academicYear', '.period.from', '.period.to', '.student', '.student.code', '.student.grade', '.student.name', '.subjects']);
    // the same builder as the public page
    const { publicResultsData } = await import('../../../src/modules/marks/results.js');
    const c: ReqCtx = { kind: 'tenant', tenant: tenantRecord(), db: w.db, platformDb: platformDb(), lang: 'ar', host: 'a7c1.ecms.localhost' };
    expect(await runWithContext(c, () => publicResultsData(w.db, w.seed.resultsToken, 'ar'))).toEqual(r);
  });

  it('schedule: the active enrollments\' groups with their weekly slots, and the next sessions (no cancelled one)', async (t) => {
    need(t);
    const s = (await get('guardianA', student(S.A1, 'schedule'))).body as PortalScheduleResponse;
    expect(s.groups.map((g) => [g.group, g.subject, g.teacher])).toEqual([['فيزياء أ', 'الفيزياء', 'أ. أحمد سمير'], ['كيمياء أ', 'الكيمياء', 'أ. منى علي']]);
    expect(s.groups[0]!.slots).toEqual([{ day: 0, start: '16:00', end: '18:00', room: 'قاعة ١' }, { day: 3, start: '16:00', end: '18:00', room: 'قاعة ١' }]);
    expect(s.groups[1]!.slots).toEqual([{ day: 0, start: '16:00', end: '18:00', room: 'قاعة ١' }, { day: 3, start: '16:00', end: '18:00', room: null }]);
    expect(s.upcoming.map((u) => [u.group, u.lessonNo])).toEqual([['فيزياء أ', 9], ['كيمياء أ', null]]);
    expect(keyPaths(s)).toEqual([
      '.groups', '.groups[].group', '.groups[].slots', '.groups[].slots[].day', '.groups[].slots[].end', '.groups[].slots[].room', '.groups[].slots[].start',
      '.groups[].startDate', '.groups[].subject', '.groups[].teacher', '.groups[].teacherAvatar',
      '.upcoming', '.upcoming[].date', '.upcoming[].endTime', '.upcoming[].group', '.upcoming[].lessonNo', '.upcoming[].room', '.upcoming[].startTime',
      '.upcoming[].subject', '.upcoming[].teacher', '.upcoming[].teacherAvatar',
    ]);
  });

  it('«الصورة الشخصية»: the teacher\'s photo only with the consent of an ACTIVE linked account (the latest consent wins); never on /s/<token>', async (t) => {
    need(t);
    const photo = (aa: string) => `/files/t1/u/${aa}/${aa.repeat(32)}-256.webp`;
    const staff = async (name: string, path: string) => ((await w.db.execute(sql`insert into users (name, login, password_hash, teacher_id, avatar_path)
      values (${name}, ${`${name}-${Date.now()}`}, 'x', ${w.seed.teachers.t1}, ${path}) returning id`)).rows[0] as { id: number }).id;
    const consent = (id: number, ago: string | null) => w.db.execute(ago === null
      ? sql`update users set avatar_portal_consent_at = null, avatar_portal_consent_by = null where id = ${id}`
      : sql`update users set avatar_portal_consent_at = now() - ${ago}::interval, avatar_portal_consent_by = ${id} where id = ${id}`);
    const seen = async () => {
      const o = (await get('guardianA', student(S.A1, 'overview'))).body as PortalOverview;
      const s = (await get('guardianA', student(S.A1, 'schedule'))).body as PortalScheduleResponse;
      expect(forbiddenPortalKeys(o)).toEqual([]);
      expect(forbiddenPortalKeys(s)).toEqual([]);
      // the chemistry group's teacher (t2) has no account: always initials
      expect(s.groups.find((g) => g.group === 'كيمياء أ')!.teacherAvatar).toBeNull();
      const physics = [o.nextSession!.teacherAvatar, s.groups.find((g) => g.group === 'فيزياء أ')!.teacherAvatar, s.upcoming.find((u) => u.group === 'فيزياء أ')!.teacherAvatar];
      expect(new Set(physics).size).toBe(1);
      return physics[0];
    };
    const a = await staff('مدرس الفيزياء', photo('ab'));
    const b = await staff('حساب ثان للمدرس', photo('cd'));
    try {
      expect(await seen()).toBeNull();
      await consent(a, '1 hour');
      expect(await seen()).toBe(photo('ab'));
      await w.db.execute(sql`update users set active = false where id = ${a}`);
      expect(await seen()).toBeNull();
      await w.db.execute(sql`update users set active = true where id = ${a}`);
      await consent(b, '1 minute');
      expect(await seen()).toBe(photo('cd'));
      await consent(a, '1 second');
      expect(await seen()).toBe(photo('ab'));
      await consent(a, null);
      await consent(b, null);
      expect(await seen()).toBeNull();
      // the results tab is the /s/<token> page's whitelist: no photo, ever
      await consent(a, '1 second');
      const r = await get('guardianA', student(S.A1, 'results'));
      expect(JSON.stringify(r.body)).not.toMatch(/teacherAvatar|\/u\/[0-9a-f]{2}\//);
    } finally {
      await w.db.execute(sql`delete from users where id in (${a}, ${b})`);
    }
  });

  it('LMS: the current scope\'s subscriptions as month / course / status only (never an account number, an error, another scope)', async (t) => {
    need(t);
    const l = (await get('guardianA', student(S.A1, 'lms'))).body as PortalLmsResponse;
    expect(l.rows).toEqual([{ month: w.seed.today.slice(0, 7), course: 'دورة الفيزياء', status: 'active' }]);
    expect(keyPaths(l)).toEqual(['.rows', '.rows[].course', '.rows[].month', '.rows[].status']);
    expect((await get('guardianA', student(S.A2, 'lms'))).body).toEqual({ rows: [] });
  });

  it('no secret of the seed in ANY answer of any route (every phone, note, guardian, national ID, token, account, teacher detail)', async (t) => {
    need(t);
    await w.settings({ show_money: true });
    try {
      const bodies: string[] = [(await get('guardianA', '/api/portal/children')).text, (await get('studentA1', '/api/portal/children')).text];
      for (const lang of ['ar', 'en'] as const) {
        for (const route of STUDENT_ROUTES) {
          const r = await get('guardianA', student(S.A1, route), { lang });
          expect(r.status, route).toBe(200);
          bodies.push(r.text);
        }
      }
      const all = bodies.join('\n');
      for (const s of secrets()) expect(all.includes(s), s).toBe(false);
      // and only the receipt link's token, never the results link's
      expect(all).toContain(`/r/${w.seed.receiptToken}`);
    } finally {
      await w.settings({ show_money: false });
    }
  });
});

describe.skipIf(!w.up)('the closed portal and the access modes', () => {
  afterAll(async () => {
    if (w.up) await w.setPortal(true, true);
  });

  it('read_only keeps the portal open (guardians only read); billing_only closes it: 404 portal_disabled', async (t) => {
    need(t);
    expect((await get('guardianA', student(S.A1, 'overview'), { access: 'read_only' })).status).toBe(200);
    for (const path of ['/api/portal/children', ...STUDENT_ROUTES.map((r) => student(S.A1, r))]) {
      expect(await get('guardianA', path, { access: 'billing_only' }), path).toMatchObject({ status: 404, code: 'portal_disabled' });
    }
  });

  it('switched off, or not listed by the platform: every data call 404 portal_disabled', async (t) => {
    need(t);
    await w.setPortal(true, false);
    for (const path of ['/api/portal/children', ...STUDENT_ROUTES.map((r) => student(S.A1, r))]) {
      expect(await get('guardianA', path), path).toMatchObject({ status: 404, code: 'portal_disabled' });
    }
    await w.setPortal(false, true);
    for (const path of ['/api/portal/children', ...STUDENT_ROUTES.map((r) => student(S.A1, r))]) {
      expect(await get('guardianA', path), path).toMatchObject({ status: 404, code: 'portal_disabled' });
    }
  });
});

describe.skipIf(!w.up)('the access log, and no phone in the logs', () => {
  it('one row per data call: the identity, the student (null for the list), the route key — never a phone', async (t) => {
    need(t);
    await w.db.execute(sql`delete from portal_access_log`);
    await w.settings({ show_money: true });
    try {
      await get('guardianA', '/api/portal/children');
      for (const route of STUDENT_ROUTES) await get('guardianA', student(S.A2, route));
    } finally {
      await w.settings({ show_money: false });
    }
    const rows = (await w.db.execute(sql`select identity_id as "identityId", student_id as "studentId", route_key as "routeKey" from portal_access_log order by id`)).rows;
    expect(rows).toEqual([
      { identityId: w.seed.identities.guardianA, studentId: null, routeKey: 'children' },
      ...STUDENT_ROUTES.map((r) => ({ identityId: w.seed.identities.guardianA, studentId: S.A2, routeKey: r })),
    ]);
    for (const r of rows) expect(PORTAL_ROUTE_KEYS).toContain((r as { routeKey: string }).routeKey);
    const cols = (await w.db.execute(sql`select column_name as c from information_schema.columns where table_name = 'portal_access_log' order by 1`)).rows.map((r) => (r as { c: string }).c);
    expect(cols).toEqual(['at', 'id', 'identity_id', 'route_key', 'student_id']);
    const dump = JSON.stringify((await w.db.execute(sql`select * from portal_access_log`)).rows);
    for (const p of Object.values(PH)) expect(dump).not.toContain(p.slice(4));
  });

  it('a run of portal calls (answers and refusals) writes no phone to the console or the request log', async (t) => {
    need(t);
    const out: string[] = [];
    const capture = (...a: unknown[]) => { out.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); };
    const spies = [
      vi.spyOn(console, 'log').mockImplementation(capture), vi.spyOn(console, 'warn').mockImplementation(capture),
      vi.spyOn(console, 'error').mockImplementation(capture), vi.spyOn(console, 'info').mockImplementation(capture),
      vi.spyOn(process.stdout, 'write').mockImplementation(((s: unknown) => { capture(String(s)); return true; }) as never),
      vi.spyOn(process.stderr, 'write').mockImplementation(((s: unknown) => { capture(String(s)); return true; }) as never),
    ];
    try {
      for (const phone of Object.keys(PH) as PhoneKey[]) {
        await get(phone, '/api/portal/children');
        for (const route of STUDENT_ROUTES) await get(phone, student(S.A1, route));
      }
      await w.db.execute(sql`update students set guardian_phone = ${PH.fresh} where id in (${S.A1}, ${S.A2})`);
      await get('guardianA', '/api/portal/children');
    } finally {
      await w.db.execute(sql`update students set guardian_phone = ${PH.guardianA} where id in (${S.A1}, ${S.A2})`);
      for (const s of spies) s.mockRestore();
    }
    const text = out.join('\n');
    for (const p of Object.values(PH)) {
      expect(text.includes(p.slice(4)), p).toBe(false);
      expect(text.includes(`0${p.slice(3)}`), p).toBe(false);
    }
  });
});
