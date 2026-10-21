/**
 * Phase 9 integration (p9-int, L-Q; docs/CONTRACTS.md «Phase 9 — integration» items 8 and 9) — the portal's sign-in with
 * L-A2's two scopes, on the learning world with the REAL resolver (PortalAccessService.scopesFor: the portal auth specs'
 * stand-in resolver has none, so they never take L-A2's path):
 *   - while «التعلّم» is NOT open for the center — never listed, listed nowhere, listed but switched off — a phone's
 *     sign-in is the rule before Phase 9 EXACTLY: identityReach = {follow: studentIdsFor, study: []}, the same answer as a
 *     resolver without scopesFor (the code before L-A2); a code is delivered only to a phone that follows a student; the
 *     verify and refresh answers carry studentCount = studentIdsFor's; a number that would only STUDY (a student's own
 *     phone while allow_students is off) gets no code, no staff link (422 portal_phone_not_linked) and counts 0 in the
 *     erase's `linkedStudents`;
 *   - while it IS open the FOLLOW scope is still exactly studentIdsFor's (every phone × portal × learning settings);
 *     the number that only studies gets its code and signs in (studentCount 0: it follows nobody), a staff login link for
 *     the pair is issued and redeemed (the redeem already accepted follow ∪ study), and the erase counts it in
 *     `linkedStudents` (it can sign in again) — the two gaps api-core left (fixed at p9-int).
 */
import { addStudent, cookieValue, lastLoggedOtp, listLearning, openLearningWorld, prtCookie, setLearningEnabled, sql, type Center } from '../learning/access-world.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { forbiddenPortalKeys } from '@ecms/shared';
import { portalSettings } from '../../src/db/tenant.schema.js';
import { PORTAL_ACCESS_RESOLVER, type PortalAccessResolver, type PortalSettingsRow, type PortalStudySettings } from '../../src/portal/contracts.js';
import { identityReach } from '../../src/portal/data/access.service.js';

const w = await openLearningWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const P = { guardian: '+201000000711', own: '+201100000712', contact: '+201500000713', nobody: '+201299999714' };
type Kid = { g: number; own: number; c: number };
const kids = new Map<number, Kid>();

beforeAll(async () => {
  if (!w.up) return;
  for (const c of [w.c1, w.c2]) {
    const g = await addStudent(c, { name: 'ابن الولي', guardianPhone: P.guardian });
    // a student's own number: the portal's allow_students is off (the default), so it follows nobody — it would study
    const own = await addStudent(c, { name: 'صاحبة الرقم', phone: P.own });
    const k = await addStudent(c, { name: 'طالب برقم إضافي' });
    await c.db.execute(sql`insert into portal_contacts (student_id, phone_e164) values (${k}, ${P.contact})`);
    kids.set(c.n, { g, own, c: k });
    // the rule's edges on the same numbers: a suspended child, a blocked pair, an archived child (none follows by default)
    await addStudent(c, { name: 'ابن موقوف', guardianPhone: P.guardian, status: 'suspended', phone: P.own });
    const blocked = await addStudent(c, { name: 'ابن محجوب', guardianPhone: P.guardian });
    await c.db.execute(sql`insert into portal_blocks (phone_e164, student_id) values (${P.guardian}, ${blocked})`);
    await addStudent(c, { name: 'ابن مؤرشف', guardianPhone: P.guardian, active: false });
  }
});

const resolver = (): PortalAccessResolver => w.app.get<PortalAccessResolver>(PORTAL_ACCESS_RESOLVER, { strict: false });
/** The resolver as it was before L-A2 (no scopesFor): identityReach then takes the pre-Phase-9 path. */
const before = (): PortalAccessResolver => ({ studentIdsFor: (...a) => resolver().studentIdsFor(...a), linksFor: (...a) => resolver().linksFor(...a) });
const settingsOf = async (c: Center): Promise<PortalSettingsRow> => (await c.db.select().from(portalSettings).limit(1))[0]!;

async function signIn(c: Center, phone: string): Promise<{ delivered: boolean; status: number; body: Record<string, unknown>; cookie: string | null }> {
  const was = lastLoggedOtp(phone);
  const req = await w.call<{ challengeId: string }>('POST', '/api/portal/auth/request', { center: c, body: { phone } });
  expect(req.status, phone).toBe(200);
  for (let i = 0; i < 40 && lastLoggedOtp(phone) === was; i++) await new Promise((r) => setTimeout(r, 25));
  const code = lastLoggedOtp(phone);
  if (code === was) return { delivered: false, status: 0, body: {}, cookie: null };
  const v = await w.call<Record<string, unknown>>('POST', '/api/portal/auth/verify', { center: c, body: { challengeId: req.body.challengeId, phone, code } });
  return { delivered: true, status: v.status, body: v.body, cookie: cookieValue(v.setCookie) };
}

const issueLink = async (c: Center, studentId: number, phone: string) =>
  w.call<{ url?: string; code?: string }>('POST', '/api/portal-admin/links', { center: c, token: await w.staff('owner', c), body: { studentId, phone } });
const erase = async (c: Center, phone: string) =>
  w.call<{ linkedStudents: number }>('POST', '/api/portal-admin/erase', { center: c, token: await w.staff('owner', c), body: { phone, reason: 'طلب ولي الأمر', contacts: false } });

const OFF: { name: string; center: () => Center; set: () => Promise<unknown>; reset: () => Promise<unknown> }[] = [
  { name: 'a center the platform never listed', center: () => w.c2, set: async () => undefined, reset: async () => undefined },
  { name: 'the platform lists no center', center: () => w.c1, set: () => listLearning([]), reset: () => listLearning([w.c1.tenant.id]) },
  { name: 'listed, «التعلّم» switched off', center: () => w.c1, set: () => setLearningEnabled(w.c1, false), reset: () => setLearningEnabled(w.c1, true) },
];

describe.skipIf(!w.up)('learning NOT open: the portal sign-in is the rule before Phase 9, exactly', () => {
  for (const off of OFF) {
    it(`${off.name}: the scopes, the code, the answers, the staff link and the erase count`, async () => {
      await off.set();
      try {
        const c = off.center();
        const k = kids.get(c.n)!;
        const st = await settingsOf(c);
        for (const phone of Object.values(P)) {
          const ids = await resolver().studentIdsFor(c.db, phone, st);
          const reach = await identityReach(c.db, resolver(), { phoneE164: phone }, st, c.tenant.id);
          expect(reach, phone).toEqual({ follow: ids, study: [] });
          expect(reach, phone).toEqual(await identityReach(c.db, before(), { phoneE164: phone }, st, c.tenant.id));
        }
        // a code only for the phones that follow; the own number (it would only study) and an unknown one: none
        const guardian = await signIn(c, P.guardian);
        expect(guardian).toMatchObject({ delivered: true, status: 200 });
        expect(guardian.body['me']).toEqual({ phoneMasked: expect.any(String), lang: 'ar', notice: { required: expect.any(Number), accepted: null }, studentCount: 1 });
        expect(forbiddenPortalKeys(guardian.body)).toEqual([]);
        expect((await signIn(c, P.contact)).body['me']).toMatchObject({ studentCount: 1 });
        expect((await signIn(c, P.own)).delivered).toBe(false);
        expect((await signIn(c, P.nobody)).delivered).toBe(false);
        // the refresh: the same answer
        const r = await w.call<Record<string, unknown>>('POST', '/api/portal/auth/refresh', { center: c, cookie: prtCookie(guardian.cookie) });
        expect(r.status).toBe(200);
        expect(r.body['me']).toEqual(guardian.body['me']);
        // a staff link: the follow scope only
        expect((await issueLink(c, k.g, P.guardian)).status).toBe(200);
        expect((await issueLink(c, k.own, P.own)).body).toMatchObject({ code: 'portal_phone_not_linked' });
        // the erase: the own number reaches nobody here
        expect((await erase(c, P.own)).body.linkedStudents).toBe(0);
      } finally {
        await off.reset();
      }
    });
  }
});

describe.skipIf(!w.up)('learning OPEN: a number that only studies signs in, gets a staff link, counts in the erase (p9-int)', () => {
  it('the FOLLOW scope never changes with learning: for every phone × portal settings × learning settings, follow = studentIdsFor', async () => {
    const c = w.c1;
    const base = await settingsOf(c);
    const portals: PortalSettingsRow[] = [
      base, { ...base, allowStudents: true }, { ...base, allowGuardians: false }, { ...base, allowGuardians: false, allowStudents: true },
      { ...base, allowedStatuses: ['active', 'suspended'] }, { ...base, allowedStatuses: [] },
    ];
    const learnings: PortalStudySettings[] = [
      { studentSignIn: 'phone_code', guardiansCanStudy: false, allowedStatuses: ['active'] },
      { studentSignIn: 'off', guardiansCanStudy: true, allowedStatuses: ['active', 'suspended'] },
      { studentSignIn: 'phone', guardiansCanStudy: true, allowedStatuses: ['graduated'] },
      { studentSignIn: 'code', guardiansCanStudy: false, allowedStatuses: ['suspended'] },
    ];
    let checked = 0;
    for (const st of portals) {
      for (const l of learnings) {
        for (const phone of Object.values(P)) {
          const links = await resolver().scopesFor!(c.db, { kind: 'phone', phoneE164: phone }, st, l);
          expect(links.filter((x) => x.follow).map((x) => x.studentId), `${phone} ${JSON.stringify(st.allowedStatuses)} ${st.allowGuardians}/${st.allowStudents} ${JSON.stringify(l)}`)
            .toEqual(await resolver().studentIdsFor(c.db, phone, st));
          checked++;
        }
      }
    }
    expect(checked).toBe(portals.length * learnings.length * Object.keys(P).length);
  });

  it('its code is delivered, it signs in following nobody; a staff link for the pair is issued and redeemed; the erase counts it', async () => {
    const c = w.c1;
    const k = kids.get(c.n)!;
    const st = await settingsOf(c);
    expect(await identityReach(c.db, resolver(), { phoneE164: P.own }, st, c.tenant.id)).toEqual({ follow: [], study: [k.own] });
    const own = await signIn(c, P.own);
    expect(own).toMatchObject({ delivered: true, status: 200, body: { me: { studentCount: 0 } } });
    const link = await issueLink(c, k.own, P.own);
    expect(link.status).toBe(200);
    const token = decodeURIComponent(String(link.body.url ?? '').split('#t=')[1] ?? '');
    const redeemed = await w.call<{ me: { studentCount: number } }>('POST', '/api/portal/auth/link', { center: c, body: { token } });
    expect(redeemed).toMatchObject({ status: 200, body: { me: { studentCount: 0 } } });
    // a guardian's answer is the same as with learning closed (the follow scope)
    expect((await signIn(c, P.guardian)).body['me']).toMatchObject({ studentCount: 1 });
    // the erase: the number can sign in again (it studies), so it is counted
    expect((await erase(c, P.own)).body.linkedStudents).toBe(1);
    // switched off: the same number reaches nobody again
    await setLearningEnabled(c, false);
    try {
      expect((await erase(c, P.own)).body.linkedStudents).toBe(0);
      expect((await issueLink(c, k.own, P.own)).body).toMatchObject({ code: 'portal_phone_not_linked' });
    } finally {
      await setLearningEnabled(c, true);
    }
  });
});
