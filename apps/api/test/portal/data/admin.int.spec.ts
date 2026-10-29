/**
 * Staff management of the portal (A7's part of /api/portal-admin) over HTTP with the real guards, on a throw-away
 * center (world.ts):
 *   - settings GET (portal:access) / PUT (portal:manage): the DTO, the strict body, switching ON only once the CURRENT
 *     processor notice is accepted (409), a change of `enabled` marks the published site for a refresh, no-op writes
 *     write nothing, every change audited; read_only refuses the writes that give access (402; review R2);
 *   - the processor notice: the center OWNER only (403 portal_owner_only), the current version only (409);
 *   - the student panel: who can sign in (guardian / own mobile / second guardians), `eligible` by the live rule,
 *     blocks and identities, `canManage`;
 *   - second guardians: create (any Egyptian format → E.164), duplicates / the guardian's number (409), the limit (422),
 *     delete by id (404 after); blocks: idempotent create, delete by id; both take effect on the guardians' next call;
 *   - never a teacher-limited user (even one holding portal:access), never a role without the permission; closed
 *     (not available) → 404 portal_disabled; audit rows carry masked phones only.
 */
import { PH, openWorld, type StaffKey } from './world.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import {
  PORTAL_PRIVACY_NOTICE, PORTAL_PROCESSOR_NOTICE, type PortalBlockDto, type PortalContactDto, type PortalSettingsDto, type PortalStudentAccessDto,
} from '@ecms/shared';
import { platformDb } from '../../../src/db/platform-db.js';
import { TENANT_DB } from './world.js';

const w = await openWorld();
const need = (t: TestContext) => { if (!w.up) t.skip(); };
const S = w.up ? w.seed.students : ({} as Record<string, number>);

const as = async (user: StaffKey, method: string, path: string, body?: unknown, access?: 'full' | 'read_only' | 'billing_only') =>
  w.call(method, path, { token: await w.staff(user), ...(body !== undefined ? { body } : {}), ...(access ? { access } : {}) });
const auditRows = async (model: string) => (await w.db.execute(sql`
  select user_id as "userId", record_id as "recordId", action, changes from audit_log where model = ${model} order by id`)).rows as { userId: number; recordId: number; action: string; changes: Record<string, [unknown, unknown]> }[];
/** Poll `fn` until it returns a non-empty array (or 5 s passed); returns the last value. */
async function until<T>(fn: () => Promise<T[]>): Promise<T[]> {
  const end = Date.now() + 5000;
  let v = await fn();
  while (!v.length && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 50));
    v = await fn();
  }
  return v;
}
const portalSees = async (phone: keyof typeof PH, studentId: number) =>
  (await w.call('GET', `/api/portal/student/${studentId}/overview`, { token: await w.portal(phone) })).status === 200;

beforeAll(async () => {
  if (!w.up) return;
  await putAvailable(true);
  // the center's published site (the refresh mark is written only for a published site)
  await platformDb().execute(sql`insert into tenants (id, slug, name_ar, db_name, status) values (1, 'a7c1', 'مركز', ${TENANT_DB}, 'active') on conflict do nothing`);
  await platformDb().execute(sql`insert into site_publications (tenant_id, version, published, payload) values (1, 1, true, '{}'::jsonb) on conflict do nothing`);
});
// dropping the throw-away databases can take longer than the 10 s default while the full suite loads Postgres
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

async function putAvailable(available: boolean): Promise<void> {
  const { putSetting } = await import('../../../src/commerce/settings/platform-settings.js');
  await putSetting('portal', { allCenters: false, tenantIds: available ? [1] : [] }, platformDb());
}

describe.skipIf(!w.up)('portal-admin: who may call what', () => {
  it('not available to the center: every route 404 portal_disabled (before any permission)', async (t) => {
    need(t);
    await putAvailable(false);
    try {
      for (const [m, p] of [['GET', '/api/portal-admin/settings'], ['PUT', '/api/portal-admin/settings'], ['POST', '/api/portal-admin/settings/accept-notice'],
        ['GET', `/api/portal-admin/students/${S.A1}`], ['POST', '/api/portal-admin/contacts'], ['DELETE', '/api/portal-admin/contacts/1'],
        ['POST', '/api/portal-admin/blocks'], ['DELETE', '/api/portal-admin/blocks/1']] as const) {
        expect(await as('owner', m, p, m === 'GET' || m === 'DELETE' ? undefined : {}), `${m} ${p}`).toMatchObject({ status: 404, code: 'portal_disabled' });
      }
    } finally {
      await putAvailable(true);
    }
  });

  it('the permissions: manage = admin / owner; access = + secretary; never a teacher (even one at the front desk), never an accountant', async (t) => {
    need(t);
    for (const u of ['owner', 'admin', 'secretary'] as const) expect((await as(u, 'GET', '/api/portal-admin/settings')).status, u).toBe(200);
    for (const u of ['teacher', 'accountant', 'deskTeacher'] as const) expect(await as(u, 'GET', '/api/portal-admin/settings'), u).toMatchObject({ status: 403, code: 'forbidden' });
    expect(await as('secretary', 'PUT', '/api/portal-admin/settings', { smsFallback: true })).toMatchObject({ status: 403, code: 'forbidden' });
    expect(await as('secretary', 'POST', '/api/portal-admin/settings/accept-notice', { version: 1 })).toMatchObject({ status: 403, code: 'forbidden' });
    for (const [m, p, body] of [
      ['GET', `/api/portal-admin/students/${S.A1}`, undefined], ['POST', '/api/portal-admin/contacts', { studentId: S.A2, phone: '01012340000' }],
      ['DELETE', '/api/portal-admin/contacts/1', undefined], ['POST', '/api/portal-admin/blocks', { studentId: S.A2, phone: '01012340000' }],
      ['DELETE', '/api/portal-admin/blocks/1', undefined],
    ] as const) {
      expect(await as('deskTeacher', m, p, body), `${m} ${p}`).toMatchObject({ status: 403, code: 'forbidden' });
      expect(await as('teacher', m, p, body), `${m} ${p}`).toMatchObject({ status: 403, code: 'forbidden' });
      expect(await as('accountant', m, p, body), `${m} ${p}`).toMatchObject({ status: 403, code: 'forbidden' });
    }
    expect((await w.call('GET', '/api/portal-admin/settings')).status).toBe(401);
    // a portal token never opens a staff route
    expect(await w.call('GET', '/api/portal-admin/settings', { token: await w.portal('guardianA') })).toMatchObject({ status: 401, code: 'token_invalid' });
    expect(await auditRows('portal-contact')).toEqual([]);
  });
});

describe.skipIf(!w.up)('portal-admin: settings and the processor notice', () => {
  it('GET: the DTO (available, off, defaults, the notices, the absolute portal URL, the OTP budgets)', async (t) => {
    need(t);
    const r = await as('admin', 'GET', '/api/portal-admin/settings');
    expect(r.body).toEqual({
      available: true, enabled: false, allowGuardians: true, allowStudents: false, allowedStatuses: ['active'],
      // a row written before «كتبي» has no `books`: the DTO names every section, the missing one on
      sections: { attendance: true, marks: true, results: true, exams: true, schedule: true, lms: true, books: true }, showMoney: false, smsFallback: false,
      dailyOtpCap: 50, platformOtpCap: 50, otpAvailable: expect.any(Boolean),
      processorNotice: { current: PORTAL_PROCESSOR_NOTICE.version, acceptedVersion: null, acceptedAt: null, acceptedBy: null },
      privacyNoticeVersion: PORTAL_PRIVACY_NOTICE.version, portalUrl: 'http://a7c1.ecms.localhost:4300/portal', updatedAt: expect.any(String),
    } satisfies Record<keyof PortalSettingsDto, unknown>);
  });

  it('PUT enabled: true before the notice → 409 portal_processor_notice_required, nothing written', async (t) => {
    need(t);
    expect(await as('admin', 'PUT', '/api/portal-admin/settings', { enabled: true, showMoney: true })).toMatchObject({
      status: 409, code: 'portal_processor_notice_required', json: { details: { current: PORTAL_PROCESSOR_NOTICE.version } },
    });
    expect((await as('admin', 'GET', '/api/portal-admin/settings')).json).toMatchObject({ enabled: false, showMoney: false });
    expect(await auditRows('portal-settings')).toEqual([]);
  });

  it('the notice: the OWNER only (403 portal_owner_only for an admin), the current version only (409); then recorded once', async (t) => {
    need(t);
    expect(await as('admin', 'POST', '/api/portal-admin/settings/accept-notice', { version: PORTAL_PROCESSOR_NOTICE.version })).toMatchObject({ status: 403, code: 'portal_owner_only' });
    expect(await as('owner', 'POST', '/api/portal-admin/settings/accept-notice', { version: PORTAL_PROCESSOR_NOTICE.version + 1 })).toMatchObject({ status: 409, code: 'portal_processor_notice_required' });
    expect((await as('owner', 'POST', '/api/portal-admin/settings/accept-notice', { version: 'x' })).status).toBe(422);
    const r = await as('owner', 'POST', '/api/portal-admin/settings/accept-notice', { version: PORTAL_PROCESSOR_NOTICE.version });
    expect(r.status).toBe(200);
    const notice = (r.body as PortalSettingsDto).processorNotice;
    expect(notice).toMatchObject({ current: PORTAL_PROCESSOR_NOTICE.version, acceptedVersion: PORTAL_PROCESSOR_NOTICE.version, acceptedBy: 'staff owner' });
    expect(notice.acceptedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // again: nothing changes (the first acceptance stays)
    const again = (await as('owner', 'POST', '/api/portal-admin/settings/accept-notice', { version: PORTAL_PROCESSOR_NOTICE.version })).body as PortalSettingsDto;
    expect(again.processorNotice).toEqual(notice);
    expect(await auditRows('portal-settings')).toEqual([
      { userId: w.users.owner, recordId: 1, action: 'update', changes: { processorNoticeVersion: [null, PORTAL_PROCESSOR_NOTICE.version] } },
    ]);
  });

  it('PUT: switching on marks the published site for a refresh; a strict body; a no-op writes nothing; read_only refuses', async (t) => {
    need(t);
    await platformDb().execute(sql`delete from site_refresh_queue`);
    const r = await as('admin', 'PUT', '/api/portal-admin/settings', { enabled: true, allowedStatuses: ['active', 'suspended'], sections: { attendance: true, marks: false, results: true, exams: true, schedule: true, lms: false } });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enabled: true, allowedStatuses: ['active', 'suspended'], sections: { marks: false, lms: false, attendance: true } });
    // the mark is written after the commit, without holding the answer: wait for it
    expect(await until(async () => (await platformDb().execute(sql`select reason from site_refresh_queue where tenant_id = 1`)).rows)).toEqual([{ reason: 'portal' }]);
    const audits = await auditRows('portal-settings');
    expect(audits.at(-1)).toMatchObject({ userId: w.users.admin, action: 'update', changes: {
      enabled: [false, true], allowedStatuses: [['active'], ['active', 'suspended']],
      sections: [{ attendance: true, marks: true, results: true, exams: true, schedule: true, lms: true }, { attendance: true, marks: false, results: true, exams: true, schedule: true, lms: false }],
    } });
    // the same values again: no write, no audit, no refresh
    await platformDb().execute(sql`delete from site_refresh_queue`);
    const n = (await auditRows('portal-settings')).length;
    expect((await as('admin', 'PUT', '/api/portal-admin/settings', { enabled: true, allowedStatuses: ['active', 'suspended'] })).status).toBe(200);
    // a body without `books` (written before «كتبي» existed) saves it on
    expect((r.body as PortalSettingsDto).sections.books).toBe(true);
    // the sections in another key order are the same sections
    expect((await as('admin', 'PUT', '/api/portal-admin/settings', { sections: { lms: false, schedule: true, exams: true, results: true, marks: false, attendance: true } })).status).toBe(200);
    expect((await auditRows('portal-settings')).length).toBe(n);
    // a change that is not `enabled` does not touch the site
    expect((await as('admin', 'PUT', '/api/portal-admin/settings', { smsFallback: true, dailyOtpCap: 20 })).json).toMatchObject({ smsFallback: true, dailyOtpCap: 20 });
    await new Promise((res) => setTimeout(res, 300));
    expect((await platformDb().execute(sql`select 1 from site_refresh_queue`)).rows).toEqual([]);
    // the strict body
    for (const bad of [{ nope: 1 }, { allowedStatuses: [] }, { allowedStatuses: ['active', 'active'] }, { allowedStatuses: ['archived'] }, { dailyOtpCap: 5001 },
      { sections: { attendance: true } }, { enabled: 'yes' }, { processorNoticeVersion: 1 }]) {
      expect((await as('admin', 'PUT', '/api/portal-admin/settings', bad)).status, JSON.stringify(bad)).toBe(422);
    }
    // read_only: a change that opens anything is refused (402), one that narrows is saved (review R2); reads fine
    expect((await as('admin', 'PUT', '/api/portal-admin/settings', { dailyOtpCap: 21 }, 'read_only')).status).toBe(402);
    expect((await as('admin', 'PUT', '/api/portal-admin/settings', { smsFallback: false }, 'read_only')).status).toBe(200);
    expect((await as('admin', 'GET', '/api/portal-admin/settings', undefined, 'read_only')).status).toBe(200);
    // back to the world's defaults, ON
    await as('admin', 'PUT', '/api/portal-admin/settings', { allowedStatuses: ['active'], smsFallback: false, dailyOtpCap: 50, sections: { attendance: true, marks: true, results: true, exams: true, schedule: true, lms: true } });
  });

  it('switching off: guardians are closed out at their next call — and signed out (Q3); the DB check holds even past the API', async (t) => {
    need(t);
    expect(await portalSees('guardianA', S.A1)).toBe(true);
    const before = await w.portal('guardianA');
    expect((await as('admin', 'PUT', '/api/portal-admin/settings', { enabled: false })).json).toMatchObject({ enabled: false });
    expect((await w.call('GET', '/api/portal/children', { token: before })).code).toBe('portal_disabled');
    await expect(w.db.execute(sql`update portal_settings set enabled = true, processor_notice_version = null`)).rejects.toThrow();
    // every device ended with the switch: no live session, every identity one version on, audited
    expect((await w.db.execute(sql`select count(*)::int as n from portal_sessions where revoked_at is null`)).rows[0]).toEqual({ n: 0 });
    expect((await auditRows('portal-identity')).at(-1)).toMatchObject({ userId: w.users.admin, action: 'update', changes: { allSessions: ['live', 'ended'], reason: [null, 'portal_off'] } });
    expect((await as('admin', 'PUT', '/api/portal-admin/settings', { enabled: true })).status).toBe(200);
    // on again: the old token is refused; a new sign-in sees as before
    expect((await w.call('GET', '/api/portal/children', { token: before })).code).toBe('token_revoked');
    expect(await portalSees('guardianA', S.A1)).toBe(true);
  });
});

describe.skipIf(!w.up)('portal-admin: the student panel, second guardians and blocks', () => {
  beforeAll(async () => {
    if (!w.up) return;
    await w.setPortal(true, true);
    // the student's own mobile signs in only while the center allows students (default off): on for this panel
    await w.settings({ allow_students: true });
    // only the devices below: drop the world's token families (w.portal() makes them again when a test signs a token)
    await w.db.execute(sql`delete from portal_sessions where token_hash like 'world-fam-%'`);
    // A1's guardian has signed in on two devices (one ended), the student once
    const sess = (identity: number, fam: string, revoked: boolean) => w.db.execute(sql`
      insert into portal_sessions (identity_id, token_hash, family_id, expires_at, revoked_at)
      values (${identity}, ${`h-${fam}-${Math.random()}`}, ${fam}, now() + interval '30 days', ${revoked ? sql`now()` : sql`null`})`);
    await sess(w.seed.identities.guardianA, 'f1', false);
    await sess(w.seed.identities.guardianA, 'f1', true);
    await sess(w.seed.identities.guardianA, 'f2', false);
    await sess(w.seed.identities.guardianA, 'f3', true);
    await w.db.execute(sql`update portal_identities set last_login_at = now() where id = ${w.seed.identities.guardianA}`);
  });

  it('GET students/:id: the guardian\'s mobile, the student\'s own, the second guardian — each with its identity, block and eligibility', async (t) => {
    need(t);
    const r = await as('secretary', 'GET', `/api/portal-admin/students/${S.A1}`);
    expect(r.status).toBe(200);
    const dto = r.body as PortalStudentAccessDto;
    expect(dto).toMatchObject({ studentId: S.A1, enabled: true, otpAvailable: expect.any(Boolean), canManage: false });
    expect(dto.phones).toEqual([
      { phone: PH.guardianA, via: 'guardian', contactId: null, relation: 'father', block: null, eligible: true,
        identity: { id: w.seed.identities.guardianA, status: 'active', lastLoginAt: expect.any(String), sessions: 2 } },
      { phone: PH.studentA1, via: 'student', contactId: null, relation: null, block: null, eligible: true,
        identity: { id: w.seed.identities.studentA1, status: 'active', lastLoginAt: null, sessions: 0 } },
      { phone: PH.contactA1, via: 'contact', contactId: expect.any(Number), relation: 'الأم', block: null, eligible: true,
        identity: { id: w.seed.identities.contactA1, status: 'active', lastLoginAt: null, sessions: 0 } },
    ]);
    expect(((await as('admin', 'GET', `/api/portal-admin/students/${S.A1}`)).body as PortalStudentAccessDto).canManage).toBe(true);
    // a landline guardian and a WhatsApp-only number never sign in: not listed
    expect(((await as('admin', 'GET', `/api/portal-admin/students/${S.C1}`)).body as PortalStudentAccessDto).phones).toEqual([]);
    // an archived student: listed, nobody eligible; unknown: 404
    expect(((await as('admin', 'GET', `/api/portal-admin/students/${S.A4}`)).body as PortalStudentAccessDto).phones.map((p) => p.eligible)).toEqual([false]);
    expect(await as('admin', 'GET', '/api/portal-admin/students/999999')).toMatchObject({ status: 404, code: 'portal_student_not_found' });
  });

  it('eligibility follows the settings: students off → the own mobile not eligible; guardians off → the guardian not', async (t) => {
    need(t);
    await w.settings({ allow_students: false, allow_guardians: false });
    try {
      const dto = (await as('admin', 'GET', `/api/portal-admin/students/${S.A1}`)).body as PortalStudentAccessDto;
      expect(dto.phones.map((p) => [p.via, p.eligible])).toEqual([['guardian', false], ['student', false], ['contact', true]]);
    } finally {
      await w.settings({ allow_students: true, allow_guardians: true });
    }
  });

  it('second guardians: any Egyptian format → E.164; the number sees the student at once; duplicates 409; the limit 422; delete by id', async (t) => {
    need(t);
    const r = await as('secretary', 'POST', '/api/portal-admin/contacts', { studentId: S.A2, phone: '٠١٠ ١٢٣٤ ٠٠٠١', relation: ' الخال ' });
    expect(r.status).toBe(200);
    const c = r.body as PortalContactDto;
    expect(c).toEqual({ id: expect.any(Number), studentId: S.A2, phone: '+201012340001', relation: 'الخال', addedBy: 'staff secretary', createdAt: expect.any(String) });
    const resolver = new (await import('../../../src/portal/data/access.service.js')).PortalAccessService();
    const settings = (await import('../../../src/portal/portal-state.js')).loadPortalSettings;
    expect(await resolver.linksFor(w.db, '+201012340001', (await settings(w.db))!)).toEqual([{ studentId: S.A2, via: 'contact' }]);

    expect(await as('secretary', 'POST', '/api/portal-admin/contacts', { studentId: S.A2, phone: '+201012340001' })).toMatchObject({ status: 409, code: 'portal_contact_exists' });
    expect(await as('secretary', 'POST', '/api/portal-admin/contacts', { studentId: S.A2, phone: PH.guardianA })).toMatchObject({ status: 409, code: 'portal_contact_exists' });
    expect(await as('secretary', 'POST', '/api/portal-admin/contacts', { studentId: S.A1, phone: PH.studentA1 })).toMatchObject({ status: 409, code: 'portal_contact_exists' });
    for (const bad of [{ studentId: S.A2, phone: '0223456789' }, { studentId: S.A2, phone: '+44 7700 900123' }, { studentId: S.A2 }, { studentId: 0, phone: '01012340002' },
      { studentId: S.A2, phone: '01012340002', relation: 'x'.repeat(41) }, { studentId: '2', phone: '01012340002' }]) {
      const res = await as('secretary', 'POST', '/api/portal-admin/contacts', bad);
      expect(res.status, JSON.stringify(bad)).toBe(422);
    }
    expect(await as('secretary', 'POST', '/api/portal-admin/contacts', { studentId: 999_999, phone: '01012340002' })).toMatchObject({ status: 404, code: 'portal_student_not_found' });
    for (const n of [2, 3, 4]) expect((await as('secretary', 'POST', '/api/portal-admin/contacts', { studentId: S.A2, phone: `0101234000${n}` })).status).toBe(200);
    expect(await as('secretary', 'POST', '/api/portal-admin/contacts', { studentId: S.A2, phone: '01012340005' })).toMatchObject({ status: 422, code: 'portal_contacts_full' });

    expect((await as('secretary', 'DELETE', `/api/portal-admin/contacts/${c.id}`)).status).toBe(204);
    expect(await resolver.linksFor(w.db, '+201012340001', (await settings(w.db))!)).toEqual([]);
    expect(await as('secretary', 'DELETE', `/api/portal-admin/contacts/${c.id}`)).toMatchObject({ status: 404, code: 'not_found' });
    // the audit names the student and a MASKED number, never the number itself
    const audits = await auditRows('portal-contact');
    expect(audits[0]).toMatchObject({ userId: w.users.secretary, recordId: c.id, action: 'create', changes: { studentId: [null, S.A2], phone: [null, '010****0001'], relation: [null, 'الخال'] } });
    expect(audits.at(-1)).toMatchObject({ recordId: c.id, action: 'delete', changes: { phone: ['010****0001', null] } });
    expect(JSON.stringify(audits)).not.toContain('1012340001');
    await w.db.execute(sql`delete from portal_contacts where student_id = ${S.A2}`);
  });

  it('blocks: idempotent, shown on the panel, the guardian loses that child at the next call; removed by id', async (t) => {
    need(t);
    expect(await portalSees('guardianA', S.A1)).toBe(true);
    const r = await as('secretary', 'POST', '/api/portal-admin/blocks', { studentId: S.A1, phone: '01000000001', reason: 'طلب الأم' });
    expect(r.status).toBe(200);
    const b = r.body as PortalBlockDto;
    expect(b).toEqual({ id: expect.any(Number), studentId: S.A1, phone: PH.guardianA, reason: 'طلب الأم', by: 'staff secretary', at: expect.any(String) });
    expect((await as('admin', 'POST', '/api/portal-admin/blocks', { studentId: S.A1, phone: PH.guardianA, reason: 'مرة ثانية' })).body).toEqual(b);
    expect(await portalSees('guardianA', S.A1)).toBe(false);
    expect(await portalSees('guardianA', S.A2)).toBe(true);
    const panel = (await as('admin', 'GET', `/api/portal-admin/students/${S.A1}`)).body as PortalStudentAccessDto;
    expect(panel.phones[0]).toMatchObject({ phone: PH.guardianA, eligible: false, block: { id: b.id, reason: 'طلب الأم', at: b.at } });
    // a number not linked yet may be blocked ahead
    expect((await as('secretary', 'POST', '/api/portal-admin/blocks', { studentId: S.A1, phone: PH.stranger })).status).toBe(200);
    expect(await as('secretary', 'POST', '/api/portal-admin/blocks', { studentId: 999_999, phone: PH.stranger })).toMatchObject({ status: 404, code: 'portal_student_not_found' });

    expect((await as('secretary', 'DELETE', `/api/portal-admin/blocks/${b.id}`)).status).toBe(204);
    expect(await portalSees('guardianA', S.A1)).toBe(true);
    expect(await as('secretary', 'DELETE', `/api/portal-admin/blocks/${b.id}`)).toMatchObject({ status: 404, code: 'not_found' });
    const audits = await auditRows('portal-block');
    expect(audits.map((a) => [a.action, a.changes['phone']])).toEqual([['create', [null, '010****0001']], ['create', [null, '010****0007']], ['delete', ['010****0001', null]]]);
    expect(JSON.stringify(audits)).not.toContain('1000000001');
  });
});
