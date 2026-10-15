/**
 * «حذف بيانات البوابة لهذا الرقم» — POST /api/portal-admin/erase (portal/data/portal-erase.ts; docs/CONTRACTS.md «Portal
 * erase action»), over HTTP on A6's world: two REAL centers (each its own database, registered on a throw-away platform
 * database whose otp_challenges hold both centers' codes), the real guards, real sign-ins (codes through the fake Odoo,
 * staff login links), real devices and access-log rows.
 *  - it deletes exactly the number's portal rows at THIS center — the identity, its devices and access log, the number's
 *    login links, its sign-in attempts (phone HMAC), its extra-number rows — and its `portal_login` code challenges of
 *    this center on the platform; nothing of another number, of the same number at the other center, of another purpose;
 *    the student records untouched; the answer is counts only, equal to what was there;
 *  - the number's live access token is refused at its very next call (and its refresh cookie); signing in again later is
 *    a new identity whose device can never carry the old family;
 *  - `block`: «منع الوصول» on every student the record links the number to (guardian, own, extra number), audited, an
 *    existing block not counted; `contacts: false` keeps the extra numbers;
 *  - read_only centers may erase (it only takes access away); the front desk, teachers, accountants may not; the body is
 *    validated (strict);
 *  - the audit row carries the number MASKED (no audit row of the center holds it in clear);
 *  - idempotent: a second erase answers zero counts.
 */
import {
  API_REFRESH, PHONES, acceptNotice, linkSignIn, openWorld, otpSignIn, prtCookie, resetCounters, sql, wrongCodes,
  type Center, type SignedIn, type World,
} from './auth/world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PORTAL_ERASE_PATH, PORTAL_PRIVACY_NOTICE, type PortalEraseResult } from '@ecms/shared';
import { phoneHash } from '../../src/commerce/common/keys.js';
import { TenantResolver } from '../../src/core/tenancy/tenant-resolver.service.js';
import { platformDb } from '../../src/db/platform-db.js';
import { tenants } from '../../src/db/platform.schema.js';
import { eq } from 'drizzle-orm';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const REASON = 'طلب ولي الأمر بحذف بياناته من البوابة';
const COUNT_KEYS = ['identities', 'devices', 'sessions', 'accessLog', 'loginLinks', 'attempts', 'codes', 'contacts', 'blocks', 'linkedStudents'] as const;
const ZERO: PortalEraseResult = { identities: 0, devices: 0, sessions: 0, accessLog: 0, loginLinks: 0, attempts: 0, codes: 0, contacts: 0, blocks: 0, linkedStudents: 0 };

const erase = async (c: Center, body: unknown, by: Parameters<World['staffToken']>[1] = 'admin') =>
  w.call<PortalEraseResult & { code?: string }>('POST', PORTAL_ERASE_PATH, { center: c, token: await w.staffToken(c, by), body });

const n = async (c: Center, q: ReturnType<typeof sql>): Promise<number> => Number(((await c.db.execute(q)).rows[0] as { n: number }).n);

/** Every portal row a number left at a center (and its code challenges there), as the erase would count them. */
async function footprint(c: Center, phone: string) {
  const ph = phoneHash(phone);
  const ident = sql`(select id from portal_identities where phone_e164 = ${phone})`;
  return {
    identities: await n(c, sql`select count(*)::int as n from portal_identities where phone_e164 = ${phone}`),
    devices: await n(c, sql`select count(distinct family_id)::int as n from portal_sessions where identity_id in ${ident}`),
    sessions: await n(c, sql`select count(*)::int as n from portal_sessions where identity_id in ${ident}`),
    accessLog: await n(c, sql`select count(*)::int as n from portal_access_log where identity_id in ${ident}`),
    loginLinks: await n(c, sql`select count(*)::int as n from portal_login_links where phone_e164 = ${phone}`),
    attempts: await n(c, sql`select count(*)::int as n from portal_auth_attempts where phone_hash = ${ph}`),
    codes: Number(((await platformDb().execute(sql`
      select count(*)::int as n from otp_challenges where purpose = 'portal_login' and tenant_id = ${c.tenant.id} and phone_hash = ${ph}`)).rows[0] as { n: number }).n),
    contacts: await n(c, sql`select count(*)::int as n from portal_contacts where phone_e164 = ${phone}`),
    blocks: await n(c, sql`select count(*)::int as n from portal_blocks where phone_e164 = ${phone}`),
  };
}

/** A device of `phone` at `c`, signed in with a code or a staff link, the notice accepted, that viewed the children and one student. */
async function device(c: Center, studentId: number, phone: string, how: 'otp' | 'link'): Promise<SignedIn> {
  const s = how === 'otp' ? await otpSignIn(w, c, phone) : await linkSignIn(w, c, studentId, phone);
  expect(s.status, `${how} sign-in`).toBe(200);
  await acceptNotice(c, phone);
  expect((await w.call('GET', '/api/portal/children', { center: c, token: s.access })).status).toBe(200);
  expect((await w.call('GET', `/api/portal/student/${studentId}/overview`, { center: c, token: s.access })).status).toBe(200);
  return s;
}

/** The device's next data call: 200, or the refusal's status and code. */
const next = async (c: Center, s: SignedIn): Promise<number | string> => {
  const r = await w.call('GET', '/api/portal/children', { center: c, token: s.access });
  return r.status === 200 ? 200 : `${r.status} ${String(r.body['code'])}`;
};

async function setAccess(c: Center, access: 'full' | 'read_only'): Promise<void> {
  await platformDb().update(tenants).set({ access }).where(eq(tenants.id, c.tenant.id));
  w.app.get(TenantResolver, { strict: false }).invalidateTenant(c.tenant.id);
}

const auditText = async (c: Center): Promise<string> => JSON.stringify((await c.db.execute(sql`select model, record_id, action, changes from audit_log order by id`)).rows);

describe.skipIf(!w.up)('POST /api/portal-admin/erase', () => {
  beforeEach(async () => {
    await resetCounters(w);
    for (const c of [w.c1, w.c2]) {
      await setAccess(c, 'full');
      await c.db.execute(sql`delete from portal_identities`);
      await c.db.execute(sql`delete from portal_login_links`);
      await c.db.execute(sql`delete from portal_contacts`);
      await c.db.execute(sql`delete from portal_blocks`);
      await c.db.execute(sql`delete from audit_log`);
    }
  });

  it('deletes exactly the number\'s portal rows at this center and its codes on the platform — nothing of another number, center or purpose', async () => {
    const { c1, c2 } = w;
    // G1 at center 1: a device by code (+ wrong codes: failed attempts carrying its hash), a device by link, an extra number on s3
    await device(c1, c1.students.s1, PHONES.G1, 'otp');
    await device(c1, c1.students.s2, PHONES.G1, 'link');
    await wrongCodes(w, PHONES.G1, 2, { center: c1 });
    await c1.db.execute(sql`insert into portal_contacts (student_id, phone_e164, relation) values (${c1.students.s3}, ${PHONES.G1}, 'الأم')`);
    // what must stay: G3 at center 1 (a device, a contact on s1), G1 at center 2 (two devices), a signup code of G1's number
    await device(c1, c1.students.s3, PHONES.G3, 'otp');
    await device(c1, c1.students.s3, PHONES.G3, 'link');
    await c1.db.execute(sql`insert into portal_contacts (student_id, phone_e164, relation) values (${c1.students.s1}, ${PHONES.G3}, 'الأب')`);
    await device(c2, c2.students.s1, PHONES.G1, 'otp');
    await device(c2, c2.students.s2, PHONES.G1, 'link');
    await platformDb().execute(sql`insert into otp_challenges (purpose, tenant_id, phone_hash, code_hmac, expires_at)
      values ('signup', null, ${phoneHash(PHONES.G1)}, 'x', now() + interval '5 minutes')`);
    const students = async (c: Center) => (await c.db.execute(sql`select id, guardian_phone, phone from students order by id`)).rows;
    const before = {
      g1: await footprint(c1, PHONES.G1), g3: await footprint(c1, PHONES.G3), c2: await footprint(c2, PHONES.G1),
      c1Students: await students(c1), c2Students: await students(c2),
      signup: Number(((await platformDb().execute(sql`select count(*)::int as n from otp_challenges where purpose <> 'portal_login'`)).rows[0] as { n: number }).n),
    };
    expect(before.g1).toMatchObject({ identities: 1, devices: 2, loginLinks: 1, contacts: 1, blocks: 0 });
    expect(before.g1.accessLog).toBeGreaterThanOrEqual(4);
    expect(before.g1.attempts).toBeGreaterThanOrEqual(5);
    expect(before.g1.codes).toBeGreaterThanOrEqual(2);
    expect(before.g1.sessions).toBeGreaterThanOrEqual(2);

    // any Egyptian format; the default options (contacts: true, block: false)
    const r = await erase(c1, { phone: '010 0000 0101', reason: `  ${REASON}  ` });
    expect(r.status).toBe(200);
    const { blocks: _b, ...deleted } = before.g1;
    expect(r.body).toEqual({ ...deleted, blocks: 0, linkedStudents: 2 } satisfies PortalEraseResult);
    // counts only: numbers, never a phone or an id
    expect(Object.keys(r.body).sort()).toEqual([...COUNT_KEYS].sort());
    expect(Object.values(r.body).every((v) => typeof v === 'number')).toBe(true);

    expect(await footprint(c1, PHONES.G1)).toEqual({ ...ZERO_FOOTPRINT });
    expect(await footprint(c1, PHONES.G3)).toEqual(before.g3);
    expect(await footprint(c2, PHONES.G1)).toEqual(before.c2);
    expect(await students(c1)).toEqual(before.c1Students);
    expect(await students(c2)).toEqual(before.c2Students);
    expect(Number(((await platformDb().execute(sql`select count(*)::int as n from otp_challenges where purpose <> 'portal_login'`)).rows[0] as { n: number }).n)).toBe(before.signup);

    // the audit: one erase row with the number MASKED, the reason trimmed, the options and the counts; the removed extra
    // number audited too; no audit row of the center holds the number in clear
    const rows = (await c1.db.execute(sql`select user_id as "userId", model, action, changes from audit_log where model in ('portal-erase', 'portal-contact') order by id`)).rows as {
      userId: number; model: string; action: string; changes: Record<string, [unknown, unknown]>;
    }[];
    expect(rows.map((x) => [x.model, x.action, x.userId])).toEqual([['portal-contact', 'delete', c1.users.admin], ['portal-erase', 'delete', c1.users.admin]]);
    expect(rows[0]!.changes['phone']).toEqual(['010****0101', null]);
    expect(rows[1]!.changes).toMatchObject({
      phone: ['010****0101', null], reason: [null, REASON], options: [null, { block: false, contacts: true }],
      deleted: [{ identities: 1, devices: 2, loginLinks: 1, contacts: 1 }, null], blocks: [null, 0], linkedStudents: [null, 2],
    });
    const text = await auditText(c1);
    for (const clear of [PHONES.G1, '01000000101', '1000000101']) expect(text).not.toContain(clear);
  });

  it('the number\'s live access token is 401 at its next call, its refresh cookie too; a new sign-in is a new identity that never carries the old family', async () => {
    const { c1 } = w;
    const a = await device(c1, c1.students.s1, PHONES.G1, 'link');
    const g3 = await device(c1, c1.students.s3, PHONES.G3, 'link');
    expect(await next(c1, a)).toBe(200);
    const old = await w.portalTokens.verify(a.access, c1.tenant.id);

    expect((await erase(c1, { phone: PHONES.G1, reason: REASON })).status).toBe(200);
    // at once — not after the token's 15 minutes
    expect(await next(c1, a)).toBe('401 token_invalid');
    expect((await w.call('GET', '/api/portal/me', { center: c1, token: a.access })).status).toBe(401);
    expect((await w.call('GET', `/api/portal/student/${c1.students.s1}/overview`, { center: c1, token: a.access })).status).toBe(401);
    expect((await w.call('POST', API_REFRESH, { center: c1, cookie: prtCookie(a.refresh) })).body).toMatchObject({ code: 'refresh_invalid' });
    expect(await next(c1, g3)).toBe(200);

    // still the guardian of s1 / s2: it may sign in again — a NEW identity (the privacy notice asked again)
    const again = await linkSignIn(w, c1, c1.students.s1, PHONES.G1);
    expect(again.status).toBe(200);
    const fresh = await w.portalTokens.verify(again.access, c1.tenant.id);
    expect(fresh.identityId).not.toBe(old.identityId);
    expect((await w.call('GET', '/api/portal/children', { center: c1, token: again.access })).body).toMatchObject({ code: 'portal_notice_required' });
    await acceptNotice(c1, PHONES.G1);
    expect(await next(c1, again)).toBe(200);
    // the live-family check: the new identity with the erased device's family is refused (its rows are gone)
    const forged = await w.portalTokens.sign(c1.tenant.id, { identityId: fresh.identityId, tokenVersion: fresh.tokenVersion, familyId: old.familyId });
    expect((await w.call('GET', '/api/portal/children', { center: c1, token: forged })).body).toMatchObject({ code: 'token_revoked' });
    expect(await next(c1, a)).toBe('401 token_invalid');
  });

  it('`block`: «منع الوصول» on every student the record links the number to (guardian, own, extra number), audited; an existing block is not counted', async () => {
    const { c1 } = w;
    // G3: guardian of s3, an extra number on s1; s3's own number ST3 is another number
    await c1.db.execute(sql`insert into portal_contacts (student_id, phone_e164, relation) values (${c1.students.s1}, ${PHONES.G3}, 'الأب')`);
    const g3 = await device(c1, c1.students.s3, PHONES.G3, 'link');
    const st3 = await device(c1, c1.students.s3, PHONES.ST3, 'link');
    await c1.db.execute(sql`insert into portal_blocks (phone_e164, student_id, reason) values (${PHONES.G3}, ${c1.students.s2}, 'قديم')`);

    const r = await erase(c1, { phone: PHONES.G3, reason: REASON, block: true });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ identities: 1, devices: 1, contacts: 1, blocks: 2, linkedStudents: 0 });
    const blocks = (await c1.db.execute(sql`select student_id as "studentId", reason, blocked_by as "by" from portal_blocks where phone_e164 = ${PHONES.G3} order by student_id`)).rows;
    expect(blocks).toEqual([
      { studentId: c1.students.s1, reason: REASON, by: c1.users.admin },
      { studentId: c1.students.s2, reason: 'قديم', by: null },
      { studentId: c1.students.s3, reason: REASON, by: c1.users.admin },
    ]);
    const audit = (await c1.db.execute(sql`select changes from audit_log where model = 'portal-block' and action = 'create' order by id`)).rows as { changes: Record<string, [unknown, unknown]> }[];
    expect(audit.map((a) => a.changes['phone'])).toEqual([[null, '010****0103'], [null, '010****0103']]);
    expect(await auditText(c1)).not.toContain(PHONES.G3);

    // the number cannot come back: no link, no device; the student's own number is untouched
    expect(await next(c1, g3)).toBe('401 token_invalid');
    expect((await w.call('POST', '/api/portal-admin/links', { center: c1, token: await w.staffToken(c1, 'secretary'), body: { studentId: c1.students.s3, phone: PHONES.G3 } })).body)
      .toMatchObject({ code: 'portal_phone_not_linked' });
    expect(await next(c1, st3)).toBe(200);
  });

  it('`contacts: false` keeps the extra-number rows (the number can sign in again through them); a later erase removes them', async () => {
    const { c1 } = w;
    await c1.db.execute(sql`insert into portal_contacts (student_id, phone_e164, relation) values (${c1.students.s1}, ${PHONES.CONTACT}, 'الأم')`);
    await device(c1, c1.students.s1, PHONES.CONTACT, 'link');

    const kept = await erase(c1, { phone: PHONES.CONTACT, reason: REASON, contacts: false });
    expect(kept.body).toMatchObject({ identities: 1, devices: 1, loginLinks: 1, contacts: 0, blocks: 0, linkedStudents: 1 });
    expect((await footprint(c1, PHONES.CONTACT)).contacts).toBe(1);

    const removed = await erase(c1, { phone: PHONES.CONTACT, reason: REASON });
    expect(removed.body).toEqual({ ...ZERO, contacts: 1 });
    expect(await footprint(c1, PHONES.CONTACT)).toEqual(ZERO_FOOTPRINT);
  });

  it('a refresh in flight (its session lock held, its successor row being inserted) never deadlocks with the erase: the erase waits, then deletes that row too', async () => {
    const { c1 } = w;
    const a = await device(c1, c1.students.s1, PHONES.G1, 'link');
    const { identityId } = await w.portalTokens.verify(a.access, c1.tenant.id);
    const refresh = await c1.pool.connect();
    try {
      // what PortalSessionStore.find() then rotate() do in a refresh's transaction
      await refresh.query('begin');
      await refresh.query(`set local lock_timeout = '5s'`);
      await refresh.query(`select pg_advisory_xact_lock(hashtext('portal_sessions'), $1::int)`, [identityId]);
      const pending = erase(c1, { phone: PHONES.G1, reason: REASON });
      // the erase now holds the identity row and waits for the session lock
      await expect.poll(async () => n(c1, sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted`), { timeout: 5000 }).toBeGreaterThan(0);
      // the successor's foreign key takes FOR KEY SHARE on the identity: granted (a FOR UPDATE erase would deadlock here)
      await refresh.query(`insert into portal_sessions (identity_id, token_hash, family_id, expires_at) values ($1, 'race-successor', 'race-fam', now() + interval '1 day')`, [identityId]);
      await refresh.query('commit');
      const r = await pending;
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ identities: 1, devices: 2 });
      expect(await footprint(c1, PHONES.G1)).toMatchObject({ identities: 0, sessions: 0, devices: 0 });
      expect(await n(c1, sql`select count(*)::int as n from portal_sessions where token_hash = 'race-successor'`)).toBe(0);
    } finally {
      await refresh.query('rollback').catch(() => undefined);
      refresh.release();
    }
  });

  it('idempotent: a second erase answers zero counts (and is audited again)', async () => {
    const { c1 } = w;
    await device(c1, c1.students.s1, PHONES.G1, 'otp');
    const first = await erase(c1, { phone: PHONES.G1, reason: REASON, block: true });
    expect(first.body).toMatchObject({ identities: 1, blocks: 2, linkedStudents: 0 });
    const second = await erase(c1, { phone: PHONES.G1, reason: REASON, block: true });
    expect([second.status, second.body]).toEqual([200, ZERO]);
    // an unknown number: zero counts too, never 404 (the answer tells nothing more than the panel already shows)
    expect((await erase(c1, { phone: PHONES.NOBODY, reason: REASON })).body).toEqual(ZERO);
    expect(await n(c1, sql`select count(*)::int as n from audit_log where model = 'portal-erase'`)).toBe(3);
  });

  it('a read_only center may erase (it only takes access away) — what gives access stays refused there', async () => {
    const { c1 } = w;
    await device(c1, c1.students.s1, PHONES.G1, 'link');
    await setAccess(c1, 'read_only');
    try {
      const r = await erase(c1, { phone: PHONES.G1, reason: REASON, block: true });
      expect([r.status, r.body.identities, r.body.blocks]).toEqual([200, 1, 2]);
      const contact = await w.call('POST', '/api/portal-admin/contacts', { center: c1, token: await w.staffToken(c1, 'admin'), body: { studentId: c1.students.s1, phone: PHONES.CONTACT } });
      expect([contact.status, contact.body['code']]).toEqual([402, 'subscription_read_only']);
    } finally {
      await setAccess(c1, 'full');
    }
  });

  it('portal:manage only: the front desk, a teacher (even at the front desk), the accountant are refused; nothing is deleted', async () => {
    const { c1 } = w;
    const a = await device(c1, c1.students.s1, PHONES.G1, 'link');
    const before = await footprint(c1, PHONES.G1);
    for (const by of ['secretary', 'teacher', 'teacherDesk', 'accountant'] as const) {
      const r = await erase(c1, { phone: PHONES.G1, reason: REASON }, by);
      expect([r.status, r.body.code], by).toEqual([403, 'forbidden']);
    }
    expect((await w.call('POST', PORTAL_ERASE_PATH, { center: c1, body: { phone: PHONES.G1, reason: REASON } })).status).toBe(401);
    // a portal token never opens a staff route
    expect((await w.call('POST', PORTAL_ERASE_PATH, { center: c1, token: a.access, body: { phone: PHONES.G1, reason: REASON } })).body).toMatchObject({ code: 'token_invalid' });
    expect(await footprint(c1, PHONES.G1)).toEqual(before);
    expect(await next(c1, a)).toBe(200);
    // the owner may
    expect((await erase(c1, { phone: PHONES.G1, reason: REASON }, 'owner')).body).toMatchObject({ identities: 1 });
  });

  it('the body: an Egyptian mobile, a reason, nothing else (422 validation) — and a landline never matches a portal number', async () => {
    const { c1 } = w;
    for (const body of [
      { phone: '0223456789', reason: REASON }, { phone: PHONES.G1 }, { phone: PHONES.G1, reason: '  ' }, { phone: PHONES.G1, reason: 'ab' },
      { phone: PHONES.G1, reason: 'x'.repeat(201) }, { phone: PHONES.G1, reason: REASON, blocks: true }, { phone: PHONES.G1, reason: REASON, block: 'yes' },
    ]) {
      const r = await erase(c1, body);
      expect([r.status, r.body.code], JSON.stringify(body)).toEqual([422, 'validation']);
    }
    expect(await n(c1, sql`select count(*)::int as n from audit_log where model = 'portal-erase'`)).toBe(0);
  });

  it('the privacy notice the number accepted goes with its identity (signing in again shows it again)', async () => {
    const { c1 } = w;
    await device(c1, c1.students.s1, PHONES.G1, 'otp');
    expect(await n(c1, sql`select count(*)::int as n from portal_identities where accepted_notice_version = ${PORTAL_PRIVACY_NOTICE.version}`)).toBe(1);
    await erase(c1, { phone: PHONES.G1, reason: REASON });
    expect(await n(c1, sql`select count(*)::int as n from portal_identities`)).toBe(0);
    const again = await otpSignIn(w, c1, PHONES.G1);
    expect((again.body as { me?: { notice: { accepted: number | null } } }).me?.notice.accepted).toBeNull();
  });
});

const ZERO_FOOTPRINT = { identities: 0, devices: 0, sessions: 0, accessLog: 0, loginLinks: 0, attempts: 0, codes: 0, contacts: 0, blocks: 0 };
