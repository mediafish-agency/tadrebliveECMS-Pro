/**
 * Q4 · 7 — no personal data in the logs, on the REAL API process in PRODUCTION mode (stack.ts: NODE_ENV=production,
 * JSON lines, every log level — Nest's default without NEST_LOG_LEVEL —, codes through the fake Odoo behind TLS), over
 * the whole portal surface and its failure paths: codes asked and checked (right, wrong, foreign), the lock, the
 * budget (a 5xx: the error log), an Odoo failure (the background delivery's warning), codes off (a restart with
 * OTP_DELIVERY=off: 503), links issued / redeemed / replayed, the notice, every data section with money on and off,
 * another family's ids, devices, refresh / reuse / logout, the staff's panel, blocks, contacts, settings and
 * revocations, CSRF and validation refusals. Everything the process wrote on stdout + stderr, from its start, holds
 * NO phone in any spelling (masked ones included), no code, no token (access, refresh, link, receipt, results), no
 * student name and no private field of any record. The access log table holds ids and route keys only.
 */
import {
  API_LINK, API_LOGOUT, API_REFRESH, API_REQUEST, API_VERIFY, PH, STUDENT_SECTIONS, artefact, cookieValue, freshIp, issueLink, openStack, phoneForms, platformDb, sql,
  type Center, type Stack,
} from './stack.js';
import { afterAll, describe, expect, it } from 'vitest';
import { PORTAL_LIMITS, PORTAL_PRIVACY_NOTICE, type PortalReceiptsResponse, type PortalStudentAccessDto } from '@ecms/shared';

const s: Stack = await openStack({ mode: 'production' });

afterAll(async () => {
  if (s.up) await s.end();
}, 180_000);

const NAME = '__Host-ecms_prt';
const jar = (v: string | null | undefined) => (v ? `${NAME}=${encodeURIComponent(v)}` : null);

describe.skipIf(!s.up)('production mode: nothing personal in the API\'s output', () => {
  it('the whole flow with every log level: no phone, code, token, student name or private field', async () => {
    const out: string[] = [];
    const secrets: string[] = [];
    const codes: string[] = [];
    const a: Center = s.a;
    const staff = await s.staffToken(a, 'secretary');
    const admin = await s.staffToken(a, 'admin');
    const owner = await s.staffToken(a, 'owner');

    // codes: a linked phone in every spelling it may be typed, an unknown one, a student's own (students off)
    const since = Date.now();
    for (const phone of ['010 0000 0001', '+201000000001', '00201000000001', PH.stranger, PH.studentA1]) {
      const r = await s.call<{ challengeId: string }>('POST', API_REQUEST, { center: a, body: { phone } });
      expect(r.status, r.text).toBe(200);
    }
    const r1 = await s.call<{ challengeId: string }>('POST', API_REQUEST, { center: a, body: { phone: PH.guardianB } });
    const codeB = await s.codeFor(PH.guardianB, since);
    codes.push(codeB, await s.codeFor(PH.guardianA, since));
    // wrong, foreign, then right
    await s.call('POST', API_VERIFY, { center: a, body: { challengeId: r1.body.challengeId, phone: PH.guardianB, code: codeB === '999999' ? '888888' : '999999' } });
    await s.call('POST', API_VERIFY, { center: a, body: { challengeId: r1.body.challengeId, phone: PH.guardianA, code: codeB } });
    const v = await s.call<{ accessToken: string }>('POST', API_VERIFY, { center: a, body: { challengeId: r1.body.challengeId, phone: PH.guardianB, code: codeB } });
    expect(v.status, v.text).toBe(200);
    const access = v.body.accessToken;
    const refresh = cookieValue(v.setCookie, NAME)!;
    secrets.push(access, refresh);
    // the notice, the data (money off, then on), another family's child, devices
    expect((await s.call('POST', '/api/portal/me/notice', { center: a, token: access, body: { version: PORTAL_PRIVACY_NOTICE.version } })).status).toBe(200);
    for (const show of [false, true]) {
      expect((await s.call('PUT', '/api/portal-admin/settings', { center: a, token: admin, body: { showMoney: show } })).status).toBe(200);
      await s.call('GET', '/api/portal/children', { center: a, token: access });
      for (const sec of STUDENT_SECTIONS) {
        const r = await s.call('GET', `/api/portal/student/${a.seed.students.B1}/${sec}`, { center: a, token: access });
        if (sec === 'receipts' && show) for (const row of (r.body as unknown as PortalReceiptsResponse).rows) secrets.push(row.receiptUrl.split('/r/')[1]!);
        await s.call('GET', `/api/portal/student/${a.seed.students.A1}/${sec}`, { center: a, token: access });
      }
    }
    await s.call('GET', '/api/portal/me', { center: a, token: access });
    await s.call('GET', '/api/portal/sessions', { center: a, token: access });
    // refresh, a reuse after the grace, logout
    const rot = await s.call<{ accessToken: string }>('POST', API_REFRESH, { center: a, cookie: jar(refresh) });
    const rotated = cookieValue(rot.setCookie, NAME)!;
    secrets.push(rot.body.accessToken, rotated);
    await a.db.execute(sql`update portal_sessions set revoked_at = revoked_at - interval '11 seconds' where revoked_at is not null`);
    expect((await s.call('POST', API_REFRESH, { center: a, cookie: jar(refresh) })).status).toBe(401);
    await s.call('POST', API_LOGOUT, { center: a, cookie: jar(rotated) });
    // links: issued (the panel, with phones: a staff answer), redeemed, replayed, refused for an unlinked pair
    const panel = await s.call<PortalStudentAccessDto>('GET', `/api/portal-admin/students/${a.seed.students.A1}`, { center: a, token: staff });
    expect(panel.status).toBe(200);
    const l = await issueLink(s, a, a.seed.students.A1, PH.guardianA);
    secrets.push(l.token);
    const red = await s.call<{ accessToken: string }>('POST', API_LINK, { center: a, body: { token: l.token } });
    expect(red.status).toBe(200);
    secrets.push(red.body.accessToken, cookieValue(red.setCookie, NAME)!);
    expect((await s.call('POST', '/api/portal/me/notice', { center: a, token: red.body.accessToken, body: { version: PORTAL_PRIVACY_NOTICE.version } })).status).toBe(200);
    await s.call('POST', API_LINK, { center: a, body: { token: l.token } });
    expect((await s.call('POST', '/api/portal-admin/links', { center: a, token: staff, body: { studentId: a.seed.students.B1, phone: PH.guardianA } })).status).toBe(422);
    // contacts, blocks, sessions, revocations
    const ct = await s.call<{ id: number }>('POST', '/api/portal-admin/contacts', { center: a, token: staff, body: { studentId: a.seed.students.A2, phone: '0120 000 0003', relation: 'الأم' } });
    expect(ct.status, ct.text).toBe(200);
    expect((await s.call('POST', '/api/portal-admin/contacts', { center: a, token: staff, body: { studentId: a.seed.students.A2, phone: PH.contactA1, relation: 'الأم' } })).status).toBe(409);
    await s.call('DELETE', `/api/portal-admin/contacts/${ct.body.id}`, { center: a, token: staff });
    const bl = await s.call<{ id: number }>('POST', '/api/portal-admin/blocks', { center: a, token: staff, body: { studentId: a.seed.students.A1, phone: PH.guardianA, reason: 'طلب ولي الأمر' } });
    expect(bl.status).toBe(200);
    expect((await s.call('GET', '/api/portal/children', { center: a, token: red.body.accessToken })).status).toBe(200);
    await s.call('DELETE', `/api/portal-admin/blocks/${bl.body.id}`, { center: a, token: staff });
    await s.call('GET', `/api/portal-admin/sessions?studentId=${a.seed.students.A1}`, { center: a, token: staff });
    await s.call('DELETE', `/api/portal-admin/sessions/${(await s.identityId(a, PH.guardianA))!}`, { center: a, token: staff });
    await s.call('DELETE', '/api/portal-admin/sessions', { center: a, token: owner });
    // refusals: CSRF, validation (a landline, garbage), an unknown token, a staff token on the portal
    await s.call('POST', API_REQUEST, { center: a, body: { phone: PH.guardianA }, ecms: false });
    await s.call('POST', API_REQUEST, { center: a, body: { phone: '0223456789' } });
    await s.call('POST', API_REQUEST, { center: a, body: { phone: `${PH.guardianA}${'9'.repeat(40)}` } });
    await s.call('POST', API_VERIFY, { center: a, body: { challengeId: 'x', phone: PH.guardianA, code: '12' } });
    await s.call('GET', '/api/portal/children', { center: a, token: staff });
    // the lock (10 wrong codes on real challenges of one phone), its refusal
    const lockIp = freshIp();
    for (let left = PORTAL_LIMITS.failuresPerHourLock; left > 0;) {
      const r = await s.call<{ challengeId: string }>('POST', API_REQUEST, { center: a, ip: lockIp, body: { phone: PH.contactA1 } });
      await platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '25 hours' where id = ${r.body.challengeId}`);
      for (let i = 0; i < 5 && left > 0; i++, left--) await s.call('POST', API_VERIFY, { center: a, ip: lockIp, body: { challengeId: r.body.challengeId, phone: PH.contactA1, code: '000000' } });
    }
    expect((await s.call('POST', API_REQUEST, { center: a, ip: lockIp, body: { phone: PH.contactA1 } })).status).toBe(429);
    // an Odoo failure on a delivery (the background warning)
    s.odoo.fake.faults.push({ callname: 'send_otp', kind: 'http500', times: 2 });
    await s.call('POST', API_REQUEST, { center: s.b, body: { phone: PH.guardianB } });
    await new Promise((r) => setTimeout(r, 800));
    // the budget (503: the error log)
    expect((await s.call('PUT', '/api/portal-admin/settings', { center: a, token: admin, body: { dailyOtpCap: 0 } })).status).toBe(200);
    expect((await s.call('POST', API_REQUEST, { center: a, body: { phone: PH.fresh } })).status).toBe(503);
    expect((await s.call('PUT', '/api/portal-admin/settings', { center: a, token: admin, body: { dailyOtpCap: 5000 } })).status).toBe(200);
    // codes off: a new process (503 portal_otp_unavailable for every phone)
    await new Promise((r) => setTimeout(r, 500));
    out.push(s.api.output());
    await s.restart({ OTP_DELIVERY: 'off' });
    expect((await s.call('POST', API_REQUEST, { center: a, body: { phone: PH.guardianA } })).body).toMatchObject({ code: 'portal_otp_unavailable' });
    expect((await s.call('POST', API_REQUEST, { center: a, body: { phone: PH.stranger } })).body).toMatchObject({ code: 'portal_otp_unavailable' });
    const l2 = await issueLink(s, a, a.seed.students.B1, PH.guardianB);
    secrets.push(l2.token);
    expect((await s.call('POST', API_LINK, { center: a, body: { token: l2.token }, ip: freshIp() })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 500));
    out.push(s.api.output());

    // ---------------------------------------------------------------- the scan
    const log = out.join('\n');
    codes.push(...s.odoo.fake.deliveries.map((d) => d.code));
    expect(codes.length).toBeGreaterThan(5);
    artefact('production-api.log', log);
    expect(log.length).toBeGreaterThan(1000);
    expect(log).toContain('/api/portal/auth/request'); // the verbose request log did write
    expect(log).toMatch(/"status":\s*503/); // and the error paths
    const hits: string[] = [];
    const phones = [...Object.values(PH), '+201099990000', '+201099990001'];
    for (const p of phones) for (const f of phoneForms(p)) if (log.includes(f)) hits.push(`phone ${f}`);
    // masked spellings too (`+2010****0001`, `010****0001`)
    for (const m of log.match(/(\+?20)?1[0125]\d?\*{2,}\d{2,4}|01[0125]\*{2,}\d{2,4}/g) ?? []) hits.push(`masked phone ${m}`);
    for (const c of codes) if (new RegExp(`(?<![0-9A-Za-z])${c}(?![0-9A-Za-z])`).test(log)) hits.push(`code ${c}`);
    for (const t of [...secrets, ...a.seed.receiptTokens, ...a.seed.resultsTokens, ...s.b.seed.receiptTokens]) {
      expect(t.length).toBeGreaterThan(10);
      if (log.includes(t)) hits.push(`token ${t.slice(0, 8)}…`);
    }
    for (const c of [a, s.b]) {
      for (const n of Object.values(c.seed.names)) if (log.includes(n)) hits.push(`student name ${n}`);
      for (const v of c.seed.secrets) if (log.includes(v)) hits.push(`private field ${v}`);
    }
    expect(hits).toEqual([]);

    // the access log rows: ids and route keys only
    const rows = (await a.db.execute(sql`select * from portal_access_log`)).rows as Record<string, unknown>[];
    expect(rows.length).toBeGreaterThan(10);
    expect(Object.keys(rows[0]!).sort()).toEqual(['at', 'id', 'identity_id', 'route_key', 'student_id']);
    const dump = JSON.stringify(rows);
    for (const p of phones) for (const f of phoneForms(p)) expect(dump.includes(f)).toBe(false);
    // the auth attempts: hashes only
    const attempts = JSON.stringify((await a.db.execute(sql`select * from portal_auth_attempts`)).rows);
    for (const p of phones) for (const f of phoneForms(p)) expect(attempts.includes(f)).toBe(false);
  }, 240_000);
});
