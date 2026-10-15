/**
 * Q4 · 2 — family isolation over the REAL API process (stack.ts; A7's real resolver, live): guardian A never sees
 * family B — on every data endpoint and through every form of a student id (another family's, another center's same
 * id, sequential ids, an archived or withdrawn child, ids that are not ids) — and every answer is whitelisted down to
 * its VALUES (no private field of any record, no other family's name, no phone, no token; money only with showMoney).
 * The access rule acts on the very next call: a guardian phone changed on the record, a block «منع الوصول», a second
 * guardian «رقم محمول إضافي» added or removed, students' own numbers switched on / off, the allowed statuses, the
 * money switch, a section switched off. Every change goes through the staff API, as the center makes it.
 */
import { PH, STUDENT_SECTIONS, linkSignIn, openStack, phoneForms, sql, type Center, type Res, type Stack } from './stack.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PORTAL_SECTIONS, forbiddenPortalKeys, maskPortalPhone, type PortalChildrenResponse, type PortalOverview, type PortalReceiptsResponse, type PortalStudentAccessDto } from '@ecms/shared';

const s: Stack = await openStack();

afterAll(async () => {
  if (s.up) await s.end();
}, 180_000);

type Kid = 'A1' | 'A2' | 'A3' | 'A4' | 'B1' | 'C1';
const KIDS: Kid[] = ['A1', 'A2', 'A3', 'A4', 'B1', 'C1'];

const admin = (c: Center) => s.staffToken(c, 'admin');
const settings = async (c: Center, patch: Record<string, unknown>) => {
  const r = await s.call('PUT', '/api/portal-admin/settings', { center: c, token: await admin(c), body: patch });
  expect(r.status, r.text).toBe(200);
};
const DEFAULTS = { allowGuardians: true, allowStudents: false, allowedStatuses: ['active'], showMoney: false, sections: Object.fromEntries(PORTAL_SECTIONS.map((k) => [k, true])) };

/** Every data answer of a token: the children list + every section of every visible child (and of `extra` ids). */
async function sweep(c: Center, token: string, extra: number[] = []): Promise<{ children: Res<PortalChildrenResponse>; answers: Map<string, Res> }> {
  const children = await s.call<PortalChildrenResponse>('GET', '/api/portal/children', { center: c, token });
  const answers = new Map<string, Res>();
  const ids = children.status === 200 ? [...children.body.children.map((k) => k.id), ...extra] : extra;
  for (const id of ids) {
    for (const sec of STUDENT_SECTIONS) answers.set(`${id}/${sec}`, await s.call('GET', `/api/portal/student/${id}/${sec}`, { center: c, token }));
  }
  return { children, answers };
}

/**
 * Nothing in a portal answer but what the family may see: no forbidden key (money keys only with `money`), and no
 * private VALUE of either center's records — notes, national ids, guardian names, addresses, teachers' phones, LMS
 * accounts, references, unpublished exams, results tokens, other families' names (`foreign`), any phone of the world
 * in any spelling (the user's own only masked), receipt links and tokens unless `money` (then only `ownReceipts`).
 */
function clean(r: Res<unknown>, o: { money: boolean; foreignNames: string[]; ownReceipts?: string[] }): string[] {
  const out: string[] = forbiddenPortalKeys(r.body, { money: o.money }).map((k) => `key ${k}`);
  const text = r.text;
  for (const c of [s.a, s.b]) {
    for (const v of c.seed.secrets) if (text.includes(v)) out.push(`secret «${v}»`);
    for (const t of c.seed.resultsTokens) if (text.includes(t)) out.push('a results token');
    for (const t of c.seed.receiptTokens) if (text.includes(t) && !(o.money && o.ownReceipts?.includes(t))) out.push('a receipt token');
  }
  for (const n of o.foreignNames) if (text.includes(n)) out.push(`another family's name «${n}»`);
  for (const p of Object.values(PH)) for (const f of phoneForms(p)) if (text.includes(f)) out.push(`phone ${f}`);
  if (!o.money && /\/r\/[A-Za-z0-9_-]{20,}/.test(text)) out.push('a receipt link');
  return out;
}

const names = (c: Center, ...k: Kid[]) => k.map((x) => c.seed.names[x]);
const allNames = (c: Center) => Object.values(c.seed.names);

beforeEach(async () => {
  if (!s.up) return;
  for (const c of [s.a, s.b]) await settings(c, DEFAULTS);
});

describe.skipIf(!s.up)('guardian A sees exactly family A, on every endpoint, down to the values', () => {
  it('center A: the two active children, every section 200 and clean; money 404; another center\'s data never', async () => {
    const token = await s.portalToken(s.a, PH.guardianA);
    const { children, answers } = await sweep(s.a, token);
    expect(children.status).toBe(200);
    expect(children.body.children.map((k) => [k.id, k.via])).toEqual([[s.a.seed.students.A1, 'guardian'], [s.a.seed.students.A2, 'guardian']]);
    expect(children.body.sections).toEqual(Object.fromEntries(PORTAL_SECTIONS.map((k) => [k, true]))); // no money keys at all
    const foreign = [...names(s.a, 'A3', 'A4', 'B1', 'C1'), ...allNames(s.b)];
    expect(clean(children, { money: false, foreignNames: foreign })).toEqual([]);
    for (const [key, r] of answers) {
      const money = key.endsWith('/balance') || key.endsWith('/receipts');
      expect(r.status, key).toBe(money ? 404 : 200);
      if (money) expect(r.body, key).toMatchObject({ code: 'portal_section_off' });
      expect(clean(r, { money: false, foreignNames: foreign }), key).toEqual([]);
    }
    // the content is center A's (the same ids exist on B)
    expect(answers.get(`${s.a.seed.students.A1}/overview`)!.text).toContain(s.a.seed.names.A1);
  });

  it('center B: the same phone sees B\'s own children — the same ids, B\'s data, never A\'s; A\'s token is refused there', async () => {
    const tokenB = await s.portalToken(s.b, PH.guardianA);
    const { children, answers } = await sweep(s.b, tokenB);
    expect(children.body.children.map((k) => k.id)).toEqual([s.b.seed.students.A1, s.b.seed.students.A2]);
    expect(s.b.seed.students.A1).toBe(s.a.seed.students.A1); // the same id on both centers, by construction
    expect(children.text).toContain(s.b.seed.names.A1);
    const foreign = [...names(s.b, 'A3', 'A4', 'B1', 'C1'), ...allNames(s.a)];
    for (const [key, r] of answers) expect(clean(r, { money: false, foreignNames: foreign }), key).toEqual([]);
    const tokenA = await s.portalToken(s.a, PH.guardianA);
    for (const sec of STUDENT_SECTIONS) {
      expect((await s.call('GET', `/api/portal/student/${s.b.seed.students.A1}/${sec}`, { center: s.b, token: tokenA })).body).toMatchObject({ code: 'token_invalid' });
    }
  });

  it('every id that is not the family\'s answers exactly like an id that does not exist (sequential ids, B1, C1, withdrawn, archived, huge, negative)', async () => {
    const token = await s.portalToken(s.a, PH.guardianA);
    const own = new Set([s.a.seed.students.A1, s.a.seed.students.A2]);
    const max = Math.max(...Object.values(s.a.seed.students));
    const ids = [...Array.from({ length: max + 5 }, (_, i) => i), -1, -2147483648, 2147483647, 2147483648, 9007199254740993, 99999999999];
    const bad: string[] = [];
    for (const sec of STUDENT_SECTIONS) {
      const unknown = await s.call('GET', `/api/portal/student/999999/${sec}`, { center: s.a, token });
      expect(unknown.status).toBe(404);
      expect(unknown.body).toMatchObject({ code: 'portal_student_not_found' });
      for (const id of ids) {
        const r = await s.call('GET', `/api/portal/student/${id}/${sec}`, { center: s.a, token });
        if (own.has(id)) {
          if (r.status !== (sec === 'balance' || sec === 'receipts' ? 404 : 200)) bad.push(`own ${id}/${sec} → ${r.status}`);
          continue;
        }
        if (r.status !== 404 || r.text !== unknown.text) bad.push(`${id}/${sec} → ${r.status} ${r.text.slice(0, 100)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('ids that are not integers never open another student (400 / 404, never a 200 of someone else)', async () => {
    const token = await s.portalToken(s.a, PH.guardianA);
    const b1 = s.a.seed.students.B1;
    const forms = [`${b1}abc`, `${b1}.0`, `${b1}e0`, `0x${b1.toString(16)}`, `%20${b1}`, `${b1}%00`, `+${b1}`, `0${b1}`, `${b1}/`, `${b1};`, '1,5', `${b1}%2F..%2F1`, 'NaN', 'Infinity', 'null'];
    for (const f of forms) {
      for (const sec of ['overview', 'attendance', 'results'] as const) {
        const r = await s.call('GET', `/api/portal/student/${f}/${sec}`, { center: s.a, token });
        // an id that parses to B1 is still B1 (404); nothing shows B1's name
        expect(r.status === 200 && !r.text.includes(s.a.seed.names.B1), `${f}/${sec} → ${r.status}`).toBe(r.status === 200);
        expect(r.text.includes(s.a.seed.names.B1), `${f}/${sec}`).toBe(false);
        expect([200, 400, 404, 422], `${f}/${sec} → ${r.status} ${r.text.slice(0, 80)}`).toContain(r.status);
      }
    }
    // the attendance pages: never another student, a bad page is a validation error
    expect((await s.call('GET', `/api/portal/student/${s.a.seed.students.A1}/attendance?page=0`, { center: s.a, token })).status).toBe(422);
    expect((await s.call('GET', `/api/portal/student/${b1}/attendance?page=1`, { center: s.a, token })).status).toBe(404);
    expect((await s.call('GET', `/api/portal/student/${s.a.seed.students.A1}/attendance?page=1&studentId=${b1}`, { center: s.a, token })).text).not.toContain(s.a.seed.names.B1);
  });

  it('guardian B sees B1 only; the WhatsApp-only number and a stranger see nothing (401 portal_no_access)', async () => {
    const tb = await s.portalToken(s.a, PH.guardianB);
    const { children, answers } = await sweep(s.a, tb, [s.a.seed.students.A1]);
    expect(children.body.children.map((k) => k.id)).toEqual([s.a.seed.students.B1]);
    expect(answers.get(`${s.a.seed.students.A1}/overview`)!.body).toMatchObject({ code: 'portal_student_not_found' });
    for (const [key, r] of answers) expect(clean(r, { money: false, foreignNames: [...names(s.a, 'A1', 'A2', 'A3', 'A4', 'C1'), ...allNames(s.b)] }), key).toEqual([]);
    for (const phone of [PH.whatsappC, PH.stranger]) {
      expect((await s.call('GET', '/api/portal/children', { center: s.a, token: await s.portalToken(s.a, phone) })).body).toMatchObject({ code: 'portal_no_access' });
    }
  });
});

describe.skipIf(!s.up)('the rule acts on the next call', () => {
  it('a guardian phone corrected on the record: that child goes at once, the last one → 401 portal_no_access; the new number gets them', async () => {
    const g = await linkSignIn(s, s.a, s.a.seed.students.A1, PH.guardianA);
    expect(g.status).toBe(200);
    const token = g.access;
    const patch = async (kid: 'A1' | 'A2', phone: string) => {
      const r = await s.call('PATCH', `/api/m/student/${s.a.seed.students[kid]}`, { center: s.a, token: await admin(s.a), body: { guardianPhone: phone } });
      expect(r.status, r.text).toBe(200);
    };
    try {
      await patch('A2', '01000000006');
      expect((await s.call('GET', `/api/portal/student/${s.a.seed.students.A2}/overview`, { center: s.a, token })).body).toMatchObject({ code: 'portal_student_not_found' });
      expect((await s.call<PortalChildrenResponse>('GET', '/api/portal/children', { center: s.a, token })).body.children.map((k) => k.id)).toEqual([s.a.seed.students.A1]);
      await patch('A1', '01000000006');
      expect((await s.call('GET', '/api/portal/children', { center: s.a, token })).body).toMatchObject({ code: 'portal_no_access' });
      expect((await s.call('GET', '/api/portal/me', { center: s.a, token })).body).toMatchObject({ code: 'portal_no_access' });
      // the refresh ends the device for good
      const r = await s.call('POST', '/api/portal/auth/refresh', { center: s.a, cookie: `${s.cookieName}=${encodeURIComponent(g.refresh!)}` });
      expect(r.body).toMatchObject({ code: 'portal_no_access' });
      // the corrected number sees both at once
      const fresh = await s.portalToken(s.a, PH.fresh);
      expect((await s.call<PortalChildrenResponse>('GET', '/api/portal/children', { center: s.a, token: fresh })).body.children.map((k) => k.id))
        .toEqual([s.a.seed.students.A1, s.a.seed.students.A2]);
    } finally {
      await patch('A1', '01000000001');
      await patch('A2', '01000000001');
    }
  });

  it('«منع الوصول»: a blocked pair goes on the next call, both → 401; unblocked, the same token works again; a block is per pair', async () => {
    const token = await s.portalToken(s.a, PH.guardianA);
    const staff = await s.staffToken(s.a, 'secretary');
    const block = async (kid: 'A1' | 'A2', phone: string = PH.guardianA) => {
      const r = await s.call<{ id: number }>('POST', '/api/portal-admin/blocks', { center: s.a, token: staff, body: { studentId: s.a.seed.students[kid], phone, reason: 'حكم محكمة' } });
      expect(r.status, r.text).toBe(200);
      return r.body.id;
    };
    const b1 = await block('A1');
    expect((await s.call('GET', `/api/portal/student/${s.a.seed.students.A1}/marks`, { center: s.a, token })).body).toMatchObject({ code: 'portal_student_not_found' });
    expect((await s.call('GET', `/api/portal/student/${s.a.seed.students.A2}/marks`, { center: s.a, token })).status).toBe(200);
    // the second guardian of A1 is not blocked by the first one's block
    expect((await s.call<PortalChildrenResponse>('GET', '/api/portal/children', { center: s.a, token: await s.portalToken(s.a, PH.contactA1) })).body.children.map((k) => k.id)).toEqual([s.a.seed.students.A1]);
    const b2 = await block('A2');
    expect((await s.call('GET', '/api/portal/children', { center: s.a, token })).body).toMatchObject({ code: 'portal_no_access' });
    for (const id of [b1, b2]) expect((await s.call('DELETE', `/api/portal-admin/blocks/${id}`, { center: s.a, token: staff })).status).toBe(204);
    expect((await s.call<PortalChildrenResponse>('GET', '/api/portal/children', { center: s.a, token })).body.children).toHaveLength(2);
  });

  it('a second guardian «رقم محمول إضافي»: sees that student only; removed → 401 at once; allowGuardians off leaves contacts on', async () => {
    const staff = await s.staffToken(s.a, 'secretary');
    const contact = await s.portalToken(s.a, PH.contactA1);
    const ch = await s.call<PortalChildrenResponse>('GET', '/api/portal/children', { center: s.a, token: contact });
    expect(ch.body.children.map((k) => [k.id, k.via])).toEqual([[s.a.seed.students.A1, 'contact']]);
    expect((await s.call('GET', `/api/portal/student/${s.a.seed.students.A2}/overview`, { center: s.a, token: contact })).body).toMatchObject({ code: 'portal_student_not_found' });
    // the guardians switched off: the record's guardian goes, the contact stays
    await settings(s.a, { allowGuardians: false });
    expect((await s.call('GET', '/api/portal/children', { center: s.a, token: await s.portalToken(s.a, PH.guardianA) })).body).toMatchObject({ code: 'portal_no_access' });
    expect((await s.call('GET', '/api/portal/children', { center: s.a, token: contact })).status).toBe(200);
    await settings(s.a, { allowGuardians: true });
    // removed by the staff: the next call
    const panel = await s.call<PortalStudentAccessDto>('GET', `/api/portal-admin/students/${s.a.seed.students.A1}`, { center: s.a, token: staff });
    const row = panel.body.phones.find((c) => c.phone === PH.contactA1 && c.via === 'contact')!;
    expect((await s.call('DELETE', `/api/portal-admin/contacts/${row.contactId}`, { center: s.a, token: staff })).status).toBe(204);
    expect((await s.call('GET', '/api/portal/children', { center: s.a, token: contact })).body).toMatchObject({ code: 'portal_no_access' });
    // added back (another student's contact is that student only)
    const added = await s.call('POST', '/api/portal-admin/contacts', { center: s.a, token: staff, body: { studentId: s.a.seed.students.A1, phone: PH.contactA1, relation: 'الأم' } });
    expect(added.status, added.text).toBe(200);
    expect((await s.call('GET', '/api/portal/children', { center: s.a, token: contact })).status).toBe(200);
    // a contact is per center: the same number on B sees B's own contact row only (B's data), and a number that is a
    // contact on A only sees nothing on B
    const onB = await s.call<PortalChildrenResponse>('GET', '/api/portal/children', { center: s.b, token: await s.portalToken(s.b, PH.contactA1) });
    expect(onB.body.children.map((k) => k.id)).toEqual([s.b.seed.students.A1]);
    expect(onB.text).toContain(s.b.seed.names.A1);
    expect(onB.text).not.toContain(s.a.seed.names.A1);
    const only = await s.call<{ id: number }>('POST', '/api/portal-admin/contacts', { center: s.a, token: staff, body: { studentId: s.a.seed.students.A2, phone: PH.stranger, relation: 'الخال' } });
    expect(only.status, only.text).toBe(200);
    expect((await s.call<PortalChildrenResponse>('GET', '/api/portal/children', { center: s.a, token: await s.portalToken(s.a, PH.stranger) })).body.children.map((k) => k.id)).toEqual([s.a.seed.students.A2]);
    expect((await s.call('GET', '/api/portal/children', { center: s.b, token: await s.portalToken(s.b, PH.stranger) })).body).toMatchObject({ code: 'portal_no_access' });
    expect((await s.call('DELETE', `/api/portal-admin/contacts/${only.body.id}`, { center: s.a, token: staff })).status).toBe(204);
  });

  it('students\' own numbers: off by default (401), on → the student only, off again → 401 on the next call', async () => {
    const own = await s.portalToken(s.a, PH.studentA1);
    expect((await s.call('GET', '/api/portal/children', { center: s.a, token: own })).body).toMatchObject({ code: 'portal_no_access' });
    await settings(s.a, { allowStudents: true });
    const ch = await s.call<PortalChildrenResponse>('GET', '/api/portal/children', { center: s.a, token: own });
    expect(ch.body.children.map((k) => [k.id, k.via])).toEqual([[s.a.seed.students.A1, 'student']]);
    for (const [key, r] of (await sweep(s.a, own, [s.a.seed.students.A2])).answers) {
      if (key.startsWith(`${s.a.seed.students.A2}/`)) expect(r.status, key).toBe(404);
      expect(clean(r, { money: false, foreignNames: [...names(s.a, 'A2', 'A3', 'A4', 'B1', 'C1'), ...allNames(s.b)] }), key).toEqual([]);
    }
    await settings(s.a, { allowStudents: false });
    expect((await s.call('GET', `/api/portal/student/${s.a.seed.students.A1}/overview`, { center: s.a, token: own })).body).toMatchObject({ code: 'portal_no_access' });
  });

  it('the allowed statuses: the withdrawn child appears once allowed and goes when taken out; the archived one never', async () => {
    const token = await s.portalToken(s.a, PH.guardianA);
    await settings(s.a, { allowedStatuses: ['active', 'withdrawn'] });
    const ch = await s.call<PortalChildrenResponse>('GET', '/api/portal/children', { center: s.a, token });
    expect(ch.body.children.map((k) => k.id)).toEqual([s.a.seed.students.A1, s.a.seed.students.A2, s.a.seed.students.A3]);
    expect(ch.text).not.toContain(s.a.seed.names.A4);
    expect((await s.call('GET', `/api/portal/student/${s.a.seed.students.A4}/overview`, { center: s.a, token })).body).toMatchObject({ code: 'portal_student_not_found' });
    await settings(s.a, { allowedStatuses: ['withdrawn'] });
    expect((await s.call<PortalChildrenResponse>('GET', '/api/portal/children', { center: s.a, token })).body.children.map((k) => k.id)).toEqual([s.a.seed.students.A3]);
    expect((await s.call('GET', `/api/portal/student/${s.a.seed.students.A1}/overview`, { center: s.a, token })).body).toMatchObject({ code: 'portal_student_not_found' });
    await settings(s.a, { allowedStatuses: ['active'] });
    expect((await s.call('GET', `/api/portal/student/${s.a.seed.students.A3}/overview`, { center: s.a, token })).body).toMatchObject({ code: 'portal_student_not_found' });
  });
});

describe.skipIf(!s.up)('money only with showMoney; a section switched off is gone everywhere', () => {
  it('showMoney off: no money key, no receipt link or token in ANY answer; on: A1\'s own receipts only; off again: gone', async () => {
    const token = await s.portalToken(s.a, PH.guardianA);
    const foreign = [...names(s.a, 'A3', 'A4', 'B1', 'C1'), ...allNames(s.b)];
    const off = await sweep(s.a, token);
    for (const [key, r] of [['children', off.children] as const, ...off.answers]) {
      expect(clean(r as Res<unknown>, { money: false, foreignNames: foreign }), key).toEqual([]);
      expect(JSON.stringify((r as Res<unknown>).body).match(/"(balance|receipts)"\s*:/), key).toBeNull();
    }
    await settings(s.a, { showMoney: true });
    const on = await sweep(s.a, token);
    expect(on.children.body.sections).toMatchObject({ balance: true, receipts: true });
    const receipts = on.answers.get(`${s.a.seed.students.A1}/receipts`)!;
    expect(receipts.status).toBe(200);
    const urls = (receipts.body as unknown as PortalReceiptsResponse).rows.map((x) => x.receiptUrl);
    expect(urls.sort()).toEqual(s.a.seed.receiptTokensA1.map((t) => `http://${s.a.host}:4347/r/${t}`).sort());
    for (const [key, r] of on.answers) expect(clean(r, { money: true, foreignNames: foreign, ownReceipts: s.a.seed.receiptTokensA1 }), key).toEqual([]);
    expect((on.answers.get(`${s.a.seed.students.A2}/receipts`)!.body as unknown as PortalReceiptsResponse).rows).toEqual([]);
    expect(on.answers.get(`${s.a.seed.students.A1}/balance`)!.status).toBe(200);
    await settings(s.a, { showMoney: false });
    const again = await sweep(s.a, token);
    expect(Object.keys(again.children.body.sections)).not.toContain('balance');
    expect(again.answers.get(`${s.a.seed.students.A1}/receipts`)!.body).toMatchObject({ code: 'portal_section_off' });
    for (const [key, r] of again.answers) expect(clean(r, { money: false, foreignNames: foreign }), key).toEqual([]);
  });

  it('each section switched off: 404 portal_section_off, out of the sections view and of the overview', async () => {
    const token = await s.portalToken(s.a, PH.guardianA);
    const a1 = s.a.seed.students.A1;
    for (const sec of PORTAL_SECTIONS) {
      await settings(s.a, { sections: { ...DEFAULTS.sections, [sec]: false } });
      expect((await s.call('GET', `/api/portal/student/${a1}/${sec}`, { center: s.a, token })).body, sec).toMatchObject({ code: 'portal_section_off' });
      const ov = await s.call<PortalOverview>('GET', `/api/portal/student/${a1}/overview`, { center: s.a, token });
      expect(ov.body.sections[sec], sec).toBe(false);
      if (sec === 'attendance') expect(ov.body.attendanceRate).toBeNull();
      if (sec === 'schedule') expect(ov.body.nextSession).toBeNull();
      expect((await s.call<PortalChildrenResponse>('GET', '/api/portal/children', { center: s.a, token })).body.sections[sec], sec).toBe(false);
    }
  });
});

describe.skipIf(!s.up)('the access log «سجل الاطلاع»', () => {
  it('a row per data answer (identity, student, page), none for a refused one, never a phone', async () => {
    const token = await s.portalToken(s.a, PH.guardianB);
    const identity = (await s.identityId(s.a, PH.guardianB))!;
    await s.a.db.execute(sql`delete from portal_access_log where identity_id = ${identity}`);
    await s.call('GET', '/api/portal/children', { center: s.a, token });
    await s.call('GET', `/api/portal/student/${s.a.seed.students.B1}/marks`, { center: s.a, token });
    await s.call('GET', `/api/portal/student/${s.a.seed.students.A1}/marks`, { center: s.a, token }); // 404
    await s.call('GET', `/api/portal/student/${s.a.seed.students.B1}/balance`, { center: s.a, token }); // 404 (money off)
    const rows = (await s.a.db.execute(sql`select * from portal_access_log where identity_id = ${identity} order by id`)).rows as Record<string, unknown>[];
    expect(rows.map((r) => [r['student_id'], r['route_key']])).toEqual([[null, 'children'], [s.a.seed.students.B1, 'marks']]);
    expect(Object.keys(rows[0]!).sort()).toEqual(['at', 'id', 'identity_id', 'route_key', 'student_id']);
    const all = JSON.stringify((await s.a.db.execute(sql`select * from portal_access_log`)).rows);
    for (const p of Object.values(PH)) for (const f of phoneForms(p)) expect(all.includes(f)).toBe(false);
    // the user's own number, masked, in its own answer only
    expect((await s.call('GET', '/api/portal/me', { center: s.a, token })).body).toMatchObject({ phoneMasked: maskPortalPhone(PH.guardianB) });
  });
});

beforeAll(() => {
  void KIDS;
});
