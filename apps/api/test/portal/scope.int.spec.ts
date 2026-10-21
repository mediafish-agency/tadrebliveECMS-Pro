/**
 * L-A2 — the two scopes of a portal identity (docs/PHASE9-LMS-PLAN.md §3.3, D4, D5; portal/data/access.service.ts
 * scopesFor / identityReach), with the REAL resolver on the learning world (../learning/access-world.ts):
 *   - the §3.3 table, row by row: guardian / contact follow, study only with guardians_can_study; a student's own
 *     phone follows only with allow_students and studies with allow_students OR student_sign_in ∈ {phone, phone_code};
 *     a code identity never follows and studies with student_sign_in ∈ {code, phone_code}; the portal's statuses for
 *     the follow scope, learning's for the study scope; archived students and portal_blocks for every phone via;
 *   - while «التعلّم» is NOT open (unlisted, switched off) the follow scope is EXACTLY the pre-Phase-9 rule (the same
 *     answer as studentIdsFor for every phone) and nothing studies;
 *   - the guard: a learning-only identity passes (401 portal_no_access only when BOTH scopes are empty) and follows
 *     nobody (the children list is empty, a follow route 404); learning switched off → 401 on the next call;
 *   - the sign-in: a student's own number while allow_students is off gets its code delivered and signs in (a
 *     learning-scoped link), its refresh keeps working while it studies and ends when learning closes;
 *   - the scopes' statement uses the indexes (no scan of students), like the resolver's (data/perf).
 */
import { addStudent, codeIdentity, lastLoggedOtp, listLearning, openLearningWorld, phoneIdentity, prtCookie, cookieValue, setLearningEnabled, sql } from '../learning/access-world.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEARNING_PRIVACY_NOTICE, PORTAL_PRIVACY_NOTICE, forbiddenPortalKeys, type PortalLink } from '@ecms/shared';
import type { PortalSettingsRow, PortalStudySettings } from '../../src/portal/contracts.js';
import { portalSettings } from '../../src/db/tenant.schema.js';
import { resolveLinks, resolveScopes, scopeQuery, studySettingsFor } from '../../src/portal/data/access.service.js';

const w = await openLearningWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const P = { guardian: '+201000000501', student: '+201100000502', contact: '+201500000503', both: '+201200000504', nobody: '+201299999990' };
const S: Record<'g' | 'own' | 'c' | 'archived' | 'suspended' | 'blocked', number> = { g: 0, own: 0, c: 0, archived: 0, suspended: 0, blocked: 0 };

const ps = async (o: Partial<Pick<PortalSettingsRow, 'allowGuardians' | 'allowStudents' | 'allowedStatuses'>> = {}): Promise<PortalSettingsRow> =>
  ({ ...(await w.c1.db.select().from(portalSettings).limit(1))[0]!, ...o });
const ls = (o: Partial<PortalStudySettings> = {}): PortalStudySettings => ({ studentSignIn: 'phone_code', guardiansCanStudy: false, allowedStatuses: ['active'], ...o });
const scopes = (links: PortalLink[]) => links.map((l) => `${l.studentId}:${l.via}:${l.follow ? 'F' : '-'}${l.study ? 'S' : '-'}`);

beforeAll(async () => {
  if (!w.up) return;
  const c = w.c1;
  S.g = await addStudent(c, { name: 'ابن الولي', guardianPhone: P.guardian });
  S.own = await addStudent(c, { name: 'صاحب الرقم', phone: P.student, guardianPhone: P.both });
  S.c = await addStudent(c, { name: 'طالب برقم إضافي' });
  await c.db.execute(sql`insert into portal_contacts (student_id, phone_e164) values (${S.c}, ${P.contact})`);
  S.archived = await addStudent(c, { guardianPhone: P.guardian, active: false });
  S.suspended = await addStudent(c, { guardianPhone: P.guardian, status: 'suspended', phone: P.both });
  S.blocked = await addStudent(c, { guardianPhone: P.guardian });
  await c.db.execute(sql`insert into portal_blocks (phone_e164, student_id) values (${P.guardian}, ${S.blocked})`);
});

describe.skipIf(!w.up)('the §3.3 scope table (resolveScopes)', () => {
  it('guardian and contact: follow; study only with guardians_can_study; archived, blocked and other statuses never', async () => {
    const st = await ps();
    expect(scopes(await resolveScopes(w.c1.db, { kind: 'phone', phoneE164: P.guardian }, st, ls()))).toEqual([`${S.g}:guardian:F-`]);
    expect(scopes(await resolveScopes(w.c1.db, { kind: 'phone', phoneE164: P.guardian }, st, ls({ guardiansCanStudy: true })))).toEqual([`${S.g}:guardian:FS`]);
    expect(scopes(await resolveScopes(w.c1.db, { kind: 'phone', phoneE164: P.contact }, st, ls()))).toEqual([`${S.c}:contact:F-`]);
    expect(scopes(await resolveScopes(w.c1.db, { kind: 'phone', phoneE164: P.contact }, st, ls({ guardiansCanStudy: true })))).toEqual([`${S.c}:contact:FS`]);
    // allow_guardians off: the guardian via is gone from both scopes; a contact is not a guardian phone
    const noGuardians = await ps({ allowGuardians: false });
    expect(await resolveScopes(w.c1.db, { kind: 'phone', phoneE164: P.guardian }, noGuardians, ls({ guardiansCanStudy: true }))).toEqual([]);
    expect(scopes(await resolveScopes(w.c1.db, { kind: 'phone', phoneE164: P.contact }, noGuardians, ls({ guardiansCanStudy: true })))).toEqual([`${S.c}:contact:FS`]);
    // the portal's statuses for following, learning's for studying
    const both = scopes(await resolveScopes(w.c1.db, { kind: 'phone', phoneE164: P.guardian }, await ps({ allowedStatuses: ['active', 'suspended'] }), ls({ guardiansCanStudy: true })));
    expect(both).toEqual([`${S.g}:guardian:FS`, `${S.suspended}:guardian:F-`]);
    const studyWide = scopes(await resolveScopes(w.c1.db, { kind: 'phone', phoneE164: P.guardian }, st, ls({ guardiansCanStudy: true, allowedStatuses: ['active', 'suspended'] })));
    expect(studyWide).toEqual([`${S.g}:guardian:FS`, `${S.suspended}:guardian:-S`]);
  });

  it('a student\'s own phone: follows only with allow_students; studies with allow_students OR student_sign_in ∈ {phone, phone_code}', async () => {
    const off = await ps({ allowStudents: false });
    const on = await ps({ allowStudents: true });
    const own = (s: PortalSettingsRow, l: PortalStudySettings | null) => resolveScopes(w.c1.db, { kind: 'phone', phoneE164: P.student }, s, l).then(scopes);
    expect(await own(off, ls({ studentSignIn: 'phone_code' }))).toEqual([`${S.own}:student:-S`]);
    expect(await own(off, ls({ studentSignIn: 'phone' }))).toEqual([`${S.own}:student:-S`]);
    expect(await own(off, ls({ studentSignIn: 'code' }))).toEqual([]);
    expect(await own(off, ls({ studentSignIn: 'off' }))).toEqual([]);
    expect(await own(on, ls({ studentSignIn: 'off' }))).toEqual([`${S.own}:student:FS`]);
    expect(await own(on, ls({ studentSignIn: 'code' }))).toEqual([`${S.own}:student:FS`]);
    expect(await own(on, null)).toEqual([`${S.own}:student:F-`]);
    expect(await own(off, null)).toEqual([]);
    // one phone that is a guardian of one student and a student's own number of another
    const mixed = await resolveScopes(w.c1.db, { kind: 'phone', phoneE164: P.both }, off, ls());
    expect(scopes(mixed)).toEqual([`${S.own}:guardian:F-`]);
    expect(scopes(await resolveScopes(w.c1.db, { kind: 'phone', phoneE164: P.both }, off, ls({ allowedStatuses: ['suspended'] })))).toEqual([`${S.own}:guardian:F-`, `${S.suspended}:student:-S`]);
  });

  it('a code identity: never follows; studies its own student with student_sign_in ∈ {code, phone_code}, within learning\'s statuses', async () => {
    const st = await ps();
    const code = (studentId: number, l: PortalStudySettings | null) => resolveScopes(w.c1.db, { kind: 'code', studentId }, st, l).then(scopes);
    expect(await code(S.own, ls({ studentSignIn: 'code' }))).toEqual([`${S.own}:code:-S`]);
    expect(await code(S.own, ls({ studentSignIn: 'phone_code' }))).toEqual([`${S.own}:code:-S`]);
    expect(await code(S.own, ls({ studentSignIn: 'phone' }))).toEqual([]);
    expect(await code(S.own, ls({ studentSignIn: 'off' }))).toEqual([]);
    expect(await code(S.own, null)).toEqual([]);
    expect(await code(S.archived, ls())).toEqual([]);
    expect(await code(S.suspended, ls())).toEqual([]);
    expect(await code(S.suspended, ls({ allowedStatuses: ['active', 'suspended'] }))).toEqual([`${S.suspended}:code:-S`]);
  });

  it('learning not open: the follow scope is EXACTLY the rule before Phase 9 and nothing studies', async () => {
    for (const settings of [await ps(), await ps({ allowStudents: true }), await ps({ allowGuardians: false, allowStudents: true }), await ps({ allowedStatuses: ['active', 'suspended'] })]) {
      for (const phone of Object.values(P)) {
        const links = await resolveScopes(w.c1.db, { kind: 'phone', phoneE164: phone }, settings, null);
        expect(links.map(({ studentId, via }) => ({ studentId, via }))).toEqual(await resolveLinks(w.c1.db, phone, settings));
        expect(links.every((l) => l.follow && !l.study)).toBe(true);
      }
    }
    // the center's own switch: studySettingsFor reads the platform listing and lrn_settings.enabled
    expect(await studySettingsFor(w.c1.db, w.c1.tenant.id)).toMatchObject({ studentSignIn: 'phone_code' });
    expect(await studySettingsFor(w.c2.db, w.c2.tenant.id)).toBeNull();
    await setLearningEnabled(w.c1, false);
    expect(await studySettingsFor(w.c1.db, w.c1.tenant.id)).toBeNull();
    await setLearningEnabled(w.c1, true);
  });

  it('the statement is index lookups: no scan of students (the resolver\'s perf rule)', async () => {
    await w.c2.db.execute(sql`insert into students (code, name_ar, phone, guardian_phone) select 'SC' || g, 'طالب', '+2011' || lpad(g::text, 8, '0'), '+2010' || lpad(g::text, 8, '0') from generate_series(1, 4000) g`);
    await w.c2.db.execute(sql`analyze students`);
    const st = { allowGuardians: true, allowStudents: true, allowedStatuses: ['active'] } as PortalSettingsRow;
    const plan = JSON.stringify((await w.c2.db.execute(sql`explain (format json) ${scopeQuery('+201000001234', st, ls({ guardiansCanStudy: true }))}`)).rows[0]);
    expect(plan).not.toMatch(/"Node Type":"Seq Scan","[^}]*"Relation Name":"students"/);
    expect(plan).toContain('students_guardian_phone_idx');
    expect(plan).toContain('students_phone_idx');
  });
});

describe.skipIf(!w.up)('the guard and the sign-in with the study scope', () => {
  it('a learning-only identity passes the guard, follows nobody; closed learning → 401 portal_no_access at once', async () => {
    const code = await codeIdentity(w.c1, S.own);
    const token = await w.portal(code);
    const children = await w.call<{ children: unknown[] }>('GET', '/api/portal/children', { token });
    expect(children.status).toBe(200);
    expect(children.body.children).toEqual([]);
    expect(forbiddenPortalKeys(children.body)).toEqual([]);
    // a follow route of its own student: 404 (it studies, it does not follow)
    expect((await w.call('GET', `/api/portal/student/${S.own}/overview`, { token })).body).toMatchObject({ code: 'portal_student_not_found' });
    expect((await w.call('GET', `/api/portal/student/${S.own}/attendance`, { token })).status).toBe(404);
    expect((await w.call('GET', '/api/portal/me', { token })).body).toMatchObject({ phoneMasked: '', studentCount: 0, notice: { accepted: PORTAL_PRIVACY_NOTICE.version } });
    await setLearningEnabled(w.c1, false);
    expect((await w.call('GET', '/api/portal/children', { token })).body).toMatchObject({ code: 'portal_no_access' });
    await setLearningEnabled(w.c1, true);
    await listLearning([]);
    expect((await w.call('GET', '/api/portal/children', { token })).body).toMatchObject({ code: 'portal_no_access' });
    await listLearning([w.c1.tenant.id]);
    expect((await w.call('GET', '/api/portal/children', { token })).status).toBe(200);
    // the code sign-in mode switched to `phone`: the code studies nobody now
    await w.c1.db.execute(sql`update lrn_settings set student_sign_in = 'phone' where id = 1`);
    expect((await w.call('GET', '/api/portal/children', { token })).body).toMatchObject({ code: 'portal_no_access' });
    await w.c1.db.execute(sql`update lrn_settings set student_sign_in = 'phone_code' where id = 1`);
  });

  it('a guardian follows as before; their children list is unchanged by learning', async () => {
    const id = await phoneIdentity(w.c1, P.guardian);
    const token = await w.portal(id);
    const r = await w.call<{ children: { id: number; via: string }[] }>('GET', '/api/portal/children', { token });
    expect(r.body.children.map((ch) => [ch.id, ch.via])).toEqual([[S.g, 'guardian']]);
    await w.c1.db.execute(sql`update lrn_settings set guardians_can_study = true where id = 1`);
    expect((await w.call<typeof r.body>('GET', '/api/portal/children', { token })).body).toEqual(r.body);
    await w.c1.db.execute(sql`update lrn_settings set guardians_can_study = false where id = 1`);
  });

  it('a student\'s own number while allow_students is off: the code is delivered, the sign-in and refresh work while it studies', async () => {
    await w.c1.db.execute(sql`update portal_settings set allow_students = false where id = 1`);
    const req = await w.call<{ challengeId: string }>('POST', '/api/portal/auth/request', { body: { phone: P.student } });
    expect(req.status).toBe(200);
    const code = lastLoggedOtp(P.student);
    expect(code).toMatch(/^\d{6}$/);
    const v = await w.call<{ accessToken: string; me: { studentCount: number } }>('POST', '/api/portal/auth/verify', { body: { challengeId: req.body.challengeId, phone: P.student, code } });
    expect(v.status).toBe(200);
    expect(v.body.me.studentCount).toBe(0);
    const cookie = prtCookie(cookieValue(v.setCookie));
    await w.c1.db.execute(sql`update portal_identities set accepted_notice_version = ${PORTAL_PRIVACY_NOTICE.version}, learning_notice_version = ${LEARNING_PRIVACY_NOTICE.version} where phone_e164 = ${P.student}`);
    expect((await w.call<{ children: unknown[] }>('GET', '/api/portal/children', { token: v.body.accessToken })).body.children).toEqual([]);
    const refreshed = await w.call<{ accessToken: string }>('POST', '/api/portal/auth/refresh', { cookie });
    expect(refreshed.status).toBe(200);
    // learning switched off: the next refresh ends the device (the number sees nobody now)
    await setLearningEnabled(w.c1, false);
    const ended = await w.call('POST', '/api/portal/auth/refresh', { cookie: prtCookie(cookieValue(refreshed.setCookie)) });
    expect(ended.body).toMatchObject({ code: 'portal_no_access' });
    await setLearningEnabled(w.c1, true);
    // with learning closed, a request for that number creates the challenge but delivers nothing (the rule before Phase 9)
    await setLearningEnabled(w.c1, false);
    const before = lastLoggedOtp(P.student);
    expect((await w.call('POST', '/api/portal/auth/request', { body: { phone: P.student } })).status).toBe(200);
    expect(lastLoggedOtp(P.student)).toBe(before);
    await setLearningEnabled(w.c1, true);
  });
});

