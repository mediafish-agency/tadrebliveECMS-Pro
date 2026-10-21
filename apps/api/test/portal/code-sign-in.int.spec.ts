/**
 * L-A2 — «الدخول بكود الطالب» and «بيانات الدخول إلى التعلّم» end to end on the learning world (real app, real resolver):
 *   - credentials: who issues / resets / disables (learning:manage or portal:access — never a teacher, never the
 *     accountant), the PIN shown once (only its scrypt hash stored, never in the audit), a reset ends the code
 *     identity's sessions, a disable stops it at its next call (401 portal_revoked); the student tab's state;
 *   - the sign-in: X-ECMS + Origin; the code as typed or upper-cased; ONE answer (401 learn_code_invalid) for an unknown
 *     code, a wrong PIN, a stopped credential; 404 learn_code_off while the center's sign-in mode lacks `code` or
 *     learning is closed; the session works like a phone's (refresh, me) and follows nobody;
 *   - the locks (portal_auth_attempts `code_verify`): 10 failures of a code in an hour → 429 learn_code_locked for 60
 *     minutes, even with the right PIN, from any address; a staff reset unlocks; 30 failed checks of an address → 429;
 *   - the timing floor: every outcome leaves after the same floor;
 *   - me/pin: a code identity changes its PIN (weak 422 learn_pin_weak, a wrong current one 422 learn_pin_invalid),
 *     the other devices signed out; a phone identity 404;
 *   - PortalAuthConfig.learning: ABSENT (byte for byte) while learning is closed, {studentPhone, code} while open;
 *   - O2 (p9-fix): an IPv6 address counts by its /64 (the sign-in's address lock, the PIN change's failures).
 */
import { addStudent, cookieValue, freshIp, listLearning, openLearningWorld, phoneIdentity, prtCookie, setLearningEnabled, setPortalRequestFloorForTests, sql } from '../learning/access-world.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEARNING_PATHS, LEARN_SIGN_IN_PATHS, LEARNING_PRIVACY_NOTICE, PORTAL_PRIVACY_NOTICE, forbiddenLearnKeys, forbiddenPortalKeys, type LrnCredentialIssued, type LrnStudentTabDto } from '@ecms/shared';
import { ipHash, limitIpHash } from '../../src/commerce/common/keys.js';
import { pinWeak } from '../../src/portal/auth/code-sign-in.js';

const w = await openLearningWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

let sid = 0;
let code = '';
beforeAll(async () => {
  if (!w.up) return;
  sid = await addStudent(w.c1, { name: 'سلمى ياسر' });
  code = ((await w.c1.db.execute(sql`select code from students where id = ${sid}`)).rows[0] as { code: string }).code;
});

const issue = async (user: Parameters<typeof w.staff>[0] = 'admin', studentId = sid) =>
  w.call<LrnCredentialIssued & { code: string }>('POST', LEARNING_PATHS.studentCredential(studentId), { token: await w.staff(user) });
const signIn = (body: Record<string, unknown>, o: { ip?: string; cookie?: string | null; ecms?: boolean } = {}) =>
  w.call<{ accessToken: string; expiresIn: number; me: Record<string, unknown>; code?: string }>('POST', LEARN_SIGN_IN_PATHS.code, { body, ...o });
const clearAttempts = () => w.c1.db.execute(sql`delete from portal_auth_attempts`);
const acceptNotices = (identityId: number) => w.c1.db.execute(sql`update portal_identities set accepted_notice_version = ${PORTAL_PRIVACY_NOTICE.version}, learning_notice_version = ${LEARNING_PRIVACY_NOTICE.version} where id = ${identityId}`);
const identityOf = async (studentId = sid) => ((await w.c1.db.execute(sql`select id, status, token_version as "tokenVersion" from portal_identities where kind = 'code' and student_id = ${studentId}`)).rows[0] as { id: number; status: string; tokenVersion: number } | undefined);

describe.skipIf(!w.up)('credentials «بيانات الدخول إلى التعلّم»', () => {
  it('issue: learning:manage or portal:access; never a teacher or the accountant; the PIN once, its hash only', async () => {
    for (const u of ['teacherA', 'accountant', 'assistant'] as const) expect((await issue(u)).status, u).toBe(403);
    expect((await w.call('POST', LEARNING_PATHS.studentCredential(sid))).status).toBe(401);
    const r = await issue('secretary');
    expect(r.status).toBe(200);
    expect(r.body.code).toBe(code);
    expect(r.body.pin).toMatch(/^\d{6}$/);
    expect(pinWeak(r.body.pin, code)).toBe(false);
    expect(r.body.loginUrl).toBe(`http://${w.c1.host}:4410/portal/login?code=${code}`);
    expect(r.body.loginUrl).not.toContain(r.body.pin);
    const row = (await w.c1.db.execute(sql`select pin_hash as h, status, issued_by as by from lrn_student_pins where student_id = ${sid}`)).rows[0] as { h: string; status: string; by: number };
    expect(row.h).toMatch(/^scrypt\$/);
    expect(row.h).not.toContain(r.body.pin);
    expect(row).toMatchObject({ status: 'active', by: w.c1.users.secretary });
    expect(await identityOf()).toMatchObject({ status: 'active' });
    const audit = JSON.stringify((await w.c1.db.execute(sql`select changes from audit_log where model = 'lrn-credential'`)).rows);
    expect(audit).not.toContain(r.body.pin);
    expect(audit).not.toContain('scrypt');
    expect((await issue('admin', 999_999)).body).toMatchObject({ code: 'learn_item_not_found' });
    // the student tab shows the state (to managers and the desk... the tab itself is learning:teach)
    const tab = await w.call<LrnStudentTabDto>('GET', LEARNING_PATHS.student(sid), { token: await w.staff('admin') });
    expect(tab.body.credential).toMatchObject({ state: 'active' });
    expect(JSON.stringify(tab.body)).not.toMatch(/pin_?hash|scrypt/i);
  });

  it('sign-in: the right code + PIN → a session (cookie, token, refresh) that studies and follows nobody', async () => {
    const { pin } = (await issue()).body;
    await clearAttempts();
    expect((await signIn({ code, pin }, { ecms: false })).status).toBe(403);
    const r = await signIn({ code: ` ${code.toLowerCase()} `, pin, lang: 'en' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ expiresIn: 900, me: { phoneMasked: '', lang: 'en', studentCount: 0, notice: { required: PORTAL_PRIVACY_NOTICE.version, accepted: null } } });
    expect(forbiddenPortalKeys(r.body)).toEqual([]);
    expect(forbiddenLearnKeys(r.body, 'learn')).toEqual([]);
    const refresh = cookieValue(r.setCookie);
    expect(refresh).toBeTruthy();
    // before the privacy notice: me works, data does not
    expect((await w.call('GET', '/api/portal/me', { token: r.body.accessToken })).status).toBe(200);
    expect((await w.call('GET', '/api/portal/children', { token: r.body.accessToken })).body).toMatchObject({ code: 'portal_notice_required' });
    const identity = (await identityOf())!;
    await acceptNotices(identity.id);
    expect((await w.call<{ children: unknown[] }>('GET', '/api/portal/children', { token: r.body.accessToken })).body.children).toEqual([]);
    const rotated = await w.call<{ accessToken: string }>('POST', '/api/portal/auth/refresh', { cookie: prtCookie(refresh) });
    expect(rotated.status).toBe(200);
    expect((await w.call('GET', '/api/portal/me', { token: rotated.body.accessToken })).status).toBe(200);
    const pins = (await w.c1.db.execute(sql`select last_used_at as "lastUsed", failed_count as f from lrn_student_pins where student_id = ${sid}`)).rows[0] as { lastUsed: string | null; f: number };
    expect(pins.lastUsed).not.toBeNull();
    expect(pins.f).toBe(0);
  });

  it('ONE answer for an unknown code, a wrong PIN, a stopped credential: 401 learn_code_invalid', async () => {
    await clearAttempts();
    const { pin } = (await issue()).body;
    const unknown = await signIn({ code: 'NOPE00001', pin: '482915' });
    const wrong = await signIn({ code, pin: pin === '482915' ? '482916' : '482915' });
    const malformed = await signIn({ code, pin: 'abc' });
    const other = await addStudent(w.c1);
    const noPin = await signIn({ code: ((await w.c1.db.execute(sql`select code from students where id = ${other}`)).rows[0] as { code: string }).code, pin: '482915' });
    for (const r of [unknown, wrong, malformed, noPin]) {
      expect(r.status).toBe(401);
      expect(r.body).toEqual(unknown.body);
      expect(r.setCookie).toEqual([]);
    }
    expect(unknown.body).toMatchObject({ code: 'learn_code_invalid' });
    // the failures are counted under the code's HMAC, never the code itself
    const rows = (await w.c1.db.execute(sql`select kind, phone_hash as h, success from portal_auth_attempts`)).rows as { kind: string; h: string; success: boolean }[];
    expect(rows.every((x) => x.kind === 'code_verify' && !x.success && /^[0-9a-f]{64}$/.test(x.h))).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(code);
    // a disabled credential: the right PIN is refused alike
    expect((await w.call('DELETE', LEARNING_PATHS.studentCredential(sid), { token: await w.staff('admin') })).status).toBe(204);
    expect((await signIn({ code, pin })).body).toEqual(unknown.body);
    expect((await w.call<LrnStudentTabDto>('GET', LEARNING_PATHS.student(sid), { token: await w.staff('admin') })).body.credential).toMatchObject({ state: 'disabled' });
  });

  it('404 learn_code_off while the center\'s sign-in mode lacks `code` or learning is closed', async () => {
    const { pin } = (await issue()).body;
    await w.c1.db.execute(sql`update lrn_settings set student_sign_in = 'phone' where id = 1`);
    expect(await signIn({ code, pin })).toMatchObject({ status: 404, body: { code: 'learn_code_off' } });
    await w.c1.db.execute(sql`update lrn_settings set student_sign_in = 'code' where id = 1`);
    expect((await signIn({ code, pin })).status).toBe(200);
    await setLearningEnabled(w.c1, false);
    expect((await signIn({ code, pin })).body).toMatchObject({ code: 'learn_code_off' });
    await setLearningEnabled(w.c1, true);
    await listLearning([]);
    expect((await signIn({ code, pin })).body).toMatchObject({ code: 'learn_code_off' });
    await listLearning([w.c1.tenant.id]);
    // the portal closed: the portal's gate answers first
    await w.c1.db.execute(sql`update portal_settings set enabled = false where id = 1`);
    expect((await signIn({ code, pin })).body).toMatchObject({ code: 'portal_disabled' });
    await w.c1.db.execute(sql`update portal_settings set enabled = true where id = 1`);
    await w.c1.db.execute(sql`update lrn_settings set student_sign_in = 'phone_code' where id = 1`);
    // a student outside learning's statuses: the right PIN, but nobody to study → 401 portal_no_access
    await w.c1.db.execute(sql`update students set status = 'suspended' where id = ${sid}`);
    expect((await signIn({ code, pin })).body).toMatchObject({ code: 'portal_no_access' });
    await w.c1.db.execute(sql`update students set status = 'active' where id = ${sid}`);
  });

  it('locks: 10 failures of a code in an hour → 429 for 60 min from any address (even the right PIN); a staff reset unlocks; 30 failures of an address', async () => {
    await clearAttempts();
    const { pin } = (await issue()).body;
    for (let i = 0; i < 10; i++) expect((await signIn({ code, pin: '000000' })).status).toBe(401);
    const locked = await signIn({ code, pin }, { ip: freshIp() });
    expect(locked).toMatchObject({ status: 429, body: { code: 'learn_code_locked' } });
    expect((await w.call<LrnStudentTabDto>('GET', LEARNING_PATHS.student(sid), { token: await w.staff('admin') })).body.credential).toMatchObject({ state: 'locked' });
    // an unknown code locks the same way (nothing about the code is looked up)
    for (let i = 0; i < 10; i++) await signIn({ code: 'GHOST0001', pin: '000000' });
    expect((await signIn({ code: 'GHOST0001', pin: '000000' })).body).toMatchObject({ code: 'learn_code_locked' });
    // the lock window ends: the failures aged past an hour + the lock
    await w.c1.db.execute(sql`update portal_auth_attempts set at = at - interval '2 hours 1 minute'`);
    expect((await signIn({ code, pin })).status).toBe(200);
    // again, then a staff reset unlocks at once
    for (let i = 0; i < 10; i++) await signIn({ code, pin: '000000' });
    expect((await signIn({ code, pin })).status).toBe(429);
    const fresh = (await issue()).body.pin;
    expect((await signIn({ code, pin: fresh })).status).toBe(200);
    // an address: 30 failed checks in an hour (any codes, over the hour: the in-memory throttle stops a burst first) →
    // 429 for that address only
    await clearAttempts();
    const ip = freshIp();
    await w.c1.db.execute(sql`insert into portal_auth_attempts (kind, phone_hash, ip_hash, success, at)
      select 'code_verify', md5(g::text) || md5(g::text), ${ipHash(ip)}, false, now() - (g || ' minutes')::interval from generate_series(1, 29) g`);
    expect((await signIn({ code, pin: '000000' }, { ip })).status).toBe(401);
    expect((await signIn({ code, pin: fresh }, { ip })).body).toMatchObject({ code: 'learn_code_locked' });
    // the in-memory throttle: 20 a minute per address
    const burst = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await signIn({ code: 'BURST', pin: '000000' }, { ip: burst })).status);
    expect(statuses.at(-1)).toBe(429);
    expect((await signIn({ code, pin: fresh })).status).toBe(200);
  }, 60_000);

  it('a reset ends the code identity\'s sessions at once; a disable answers 401 portal_revoked at the next call', async () => {
    await clearAttempts();
    const { pin } = (await issue()).body;
    const s = await signIn({ code, pin });
    const identity = (await identityOf())!;
    await acceptNotices(identity.id);
    expect((await w.call('GET', '/api/portal/children', { token: s.body.accessToken })).status).toBe(200);
    const reset = (await issue()).body.pin;
    expect((await w.call('GET', '/api/portal/children', { token: s.body.accessToken })).body).toMatchObject({ code: 'token_revoked' });
    expect((await w.call('POST', '/api/portal/auth/refresh', { cookie: prtCookie(cookieValue(s.setCookie)) })).status).toBe(401);
    expect((await signIn({ code, pin })).status).toBe(401);
    const again = await signIn({ code, pin: reset });
    expect(again.status).toBe(200);
    expect((await w.call('DELETE', LEARNING_PATHS.studentCredential(sid), { token: await w.staff('teacherA') })).status).toBe(403);
    expect((await w.call('DELETE', LEARNING_PATHS.studentCredential(sid), { token: await w.staff('secretary') })).status).toBe(204);
    expect((await w.call('DELETE', LEARNING_PATHS.studentCredential(sid), { token: await w.staff('secretary') })).status).toBe(204);
    expect((await w.call('GET', '/api/portal/me', { token: again.body.accessToken })).status).toBe(401);
    expect(await identityOf()).toMatchObject({ status: 'disabled' });
    // issued again: the identity is back (a new sign-in needed)
    const back = (await issue()).body.pin;
    expect((await signIn({ code, pin: back })).status).toBe(200);
  });

  it('the timing floor: every outcome leaves after the same floor', async () => {
    await clearAttempts();
    const { pin } = (await issue()).body;
    setPortalRequestFloorForTests(250);
    try {
      const time = async (body: Record<string, unknown>) => {
        const t0 = performance.now();
        const r = await signIn(body);
        return { status: r.status, ms: performance.now() - t0 };
      };
      const outcomes = [await time({ code, pin }), await time({ code, pin: '000000' }), await time({ code: 'NOPE00002', pin: '000000' }), await time({ code: 'NOPE00002', pin })];
      expect(outcomes.map((o) => o.status)).toEqual([200, 401, 401, 401]);
      for (const o of outcomes) expect(o.ms).toBeGreaterThanOrEqual(245);
    } finally {
      setPortalRequestFloorForTests(0);
    }
  });
});

describe.skipIf(!w.up)('POST me/pin', () => {
  it('a code identity changes its PIN; weak or wrong refused; the other devices signed out', async () => {
    await clearAttempts();
    const { pin } = (await issue()).body;
    const a = await signIn({ code, pin });
    const b = await signIn({ code, pin });
    const identity = (await identityOf())!;
    await acceptNotices(identity.id);
    const change = (token: string, body: unknown) => w.call('POST', LEARN_SIGN_IN_PATHS.pin, { token, body });
    for (const weak of ['123456', '987654', '111111', '12345', '123456789', 'abcdef', pin]) {
      expect((await change(a.body.accessToken, { current: pin, next: weak })).body, weak).toMatchObject({ code: 'learn_pin_weak' });
    }
    expect((await change(a.body.accessToken, { current: '000000', next: '583920' })).body).toMatchObject({ code: 'learn_pin_invalid' });
    expect((await change(a.body.accessToken, { current: pin, next: '583920', extra: 1 })).body).toMatchObject({ code: 'validation' });
    expect((await change(a.body.accessToken, { current: pin, next: '583920' })).status).toBe(204);
    expect((await w.call('GET', '/api/portal/me', { token: a.body.accessToken })).status).toBe(200);
    expect((await w.call('GET', '/api/portal/me', { token: b.body.accessToken })).body).toMatchObject({ code: 'token_revoked' });
    expect((await signIn({ code, pin })).status).toBe(401);
    expect((await signIn({ code, pin: '583920' })).status).toBe(200);
    // the wrong current PIN counts toward the code's lock (with the old PIN's sign-in: 2)
    expect(Number(((await w.c1.db.execute(sql`select count(*)::int as n from portal_auth_attempts where kind = 'code_verify' and not success`)).rows[0] as { n: number }).n)).toBe(2);
    // a phone identity has no PIN; before the privacy notice nothing
    const phone = await phoneIdentity(w.c1, '+201000000777');
    await w.c1.db.execute(sql`update students set guardian_phone = '+201000000777' where id = ${sid}`);
    expect((await change(await w.portal(phone), { current: '1', next: '2' })).body).toMatchObject({ code: 'not_found' });
    await w.c1.db.execute(sql`update portal_identities set accepted_notice_version = null where id = ${identity.id}`);
    expect((await change(a.body.accessToken, { current: '583920', next: '640213' })).body).toMatchObject({ code: 'portal_notice_required' });
  });
});

describe.skipIf(!w.up)('PortalAuthConfig.learning', () => {
  it('ABSENT while learning is closed (the same bytes); {studentPhone, code} from the sign-in mode while open', async () => {
    const config = async () => (await w.call('GET', '/api/portal/auth/config')).text;
    await setLearningEnabled(w.c1, false);
    const closed = await config();
    await listLearning([]);
    expect(await config()).toBe(closed);
    await setLearningEnabled(w.c1, true);
    expect(await config()).toBe(closed);
    expect(closed).not.toContain('learning');
    await listLearning([w.c1.tenant.id]);
    const open = JSON.parse(await config()) as { learning?: unknown };
    expect(open.learning).toEqual({ studentPhone: true, code: true });
    expect(Object.keys(open).at(-1)).toBe('learning');
    const { learning: _l, ...rest } = open;
    expect(JSON.stringify(rest)).toBe(closed);
    for (const [mode, expected] of [['phone', { studentPhone: true, code: false }], ['code', { studentPhone: false, code: true }], ['off', { studentPhone: false, code: false }]] as const) {
      await w.c1.db.execute(sql`update lrn_settings set student_sign_in = ${mode} where id = 1`);
      expect((JSON.parse(await config()) as { learning?: unknown }).learning).toEqual(expected);
    }
    await w.c1.db.execute(sql`update lrn_settings set student_sign_in = 'phone_code' where id = 1`);
    // the other center (not listed): no key
    expect((await w.call('GET', '/api/portal/auth/config', { center: w.c2 })).text).not.toContain('learning');
  });
});

describe.skipIf(!w.up)('the security review\'s case (p9-int)', () => {
  it('parallel guesses of one code count one by one: 15 wrong PINs at once → at most 10 learn_code_invalid, the rest locked; then even the right PIN is locked', async () => {
    await clearAttempts();
    const { pin } = (await issue()).body;
    const answers = await Promise.all(Array.from({ length: 15 }, () => signIn({ code, pin: '000000' }, { ip: freshIp() })));
    const invalid = answers.filter((r) => r.body.code === 'learn_code_invalid').length;
    const locked = answers.filter((r) => r.status === 429 && r.body.code === 'learn_code_locked').length;
    expect(invalid).toBeLessThanOrEqual(10);
    expect(invalid + locked).toBe(15);
    expect(locked).toBeGreaterThanOrEqual(5);
    expect(await signIn({ code, pin }, { ip: freshIp() })).toMatchObject({ status: 429, body: { code: 'learn_code_locked' } });
    // the staff's reset unlocks it (as before)
    const fresh = (await issue()).body.pin;
    expect((await signIn({ code, pin: fresh }, { ip: freshIp() })).status).toBe(200);
  }, 60_000);
});

describe.skipIf(!w.up)('O2 (p9-fix): an IPv6 /64 is ONE address for the code sign-in and the PIN change', () => {
  it('30 failed checks spread over a /64 lock every address of it (even the right PIN); another /64 signs in; IPv4 counts per address as before', async () => {
    await clearAttempts();
    const { pin } = (await issue()).body;
    const at = (host: string) => `2001:db8:9:1::${host}`;
    // 29 failures of the /64 within the hour (any codes: written as the sign-in writes them), then the 30th through the API
    await w.c1.db.execute(sql`insert into portal_auth_attempts (kind, phone_hash, ip_hash, success, at)
      select 'code_verify', md5(g::text) || md5(g::text), ${limitIpHash(at('1'))}, false, now() - (g || ' minutes')::interval from generate_series(1, 29) g`);
    expect((await signIn({ code, pin: '000000' }, { ip: at('aaaa:bbbb') })).status).toBe(401);
    const rows = (await w.c1.db.execute(sql`select ip_hash as h from portal_auth_attempts where kind = 'code_verify' and ip_hash is not null group by 1`)).rows as { h: string }[];
    expect(rows.map((r) => r.h)).toEqual([limitIpHash(at('ffff:1:2'))]);
    expect((await signIn({ code, pin }, { ip: at('cafe') })).body).toMatchObject({ code: 'learn_code_locked' });
    expect((await signIn({ code, pin }, { ip: '2001:db8:9:2::1' })).status).toBe(200);
    // IPv4: the same count from one address does not reach its neighbour
    await clearAttempts();
    await w.c1.db.execute(sql`insert into portal_auth_attempts (kind, phone_hash, ip_hash, success, at)
      select 'code_verify', md5(g::text) || md5(g::text), ${ipHash('198.51.100.20')}, false, now() - (g || ' minutes')::interval from generate_series(1, 30) g`);
    expect((await signIn({ code, pin }, { ip: '198.51.100.20' })).body).toMatchObject({ code: 'learn_code_locked' });
    expect((await signIn({ code, pin }, { ip: '198.51.100.21' })).status).toBe(200);
  }, 60_000);

  it('a wrong current PIN on me/pin is counted for the /64 (it feeds the same address lock)', async () => {
    await clearAttempts();
    const { pin } = (await issue()).body;
    const s = await signIn({ code, pin }, { ip: '2001:db8:9:3::1' });
    await acceptNotices((await identityOf())!.id);
    expect((await w.call('POST', LEARN_SIGN_IN_PATHS.pin, { token: s.body.accessToken, body: { current: '000000', next: '583921' }, ip: '2001:db8:9:3:1:2:3:4' })).body)
      .toMatchObject({ code: 'learn_pin_invalid' });
    const [row] = (await w.c1.db.execute(sql`select ip_hash as h from portal_auth_attempts where kind = 'code_verify' and not success`)).rows as { h: string }[];
    expect(row!.h).toBe(limitIpHash('2001:db8:9:3::ffff'));
  });
});
