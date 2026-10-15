/**
 * Phase 4 adversarial review (saas-p4-review) — R2: a read_only center can still STOP access.
 *
 * read_only keeps the guardians' portal open (they only read), but every /api/portal-admin write answered 402 there,
 * and so did the student record's update: while its subscription was read_only a center had NO way left to stop a number
 * from seeing a child's data — no «منع الوصول», no removing an extra number, no signing a number out, not even switching
 * the portal off — although the processor notice it accepted says it can do each of them «at any time». Now the writes
 * that only take access AWAY stay open in read_only (a block, removing an extra number, ending sessions, and a settings
 * change that narrows — the portal off, a switch off, fewer statuses / sections, a lower cap); everything that widens
 * access (a contact, an unblock, a login link, the processor notice, a settings change that opens anything) is still 402.
 */
import { PH, openWorld } from '../data/world.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, type TestContext } from 'vitest';
import { sql } from 'drizzle-orm';

const w = await openWorld();
const need = (t: TestContext) => {
  if (!w.up) t.skip();
};
const S = w.up ? w.seed.students : ({} as Record<string, number>);
const RO = { access: 'read_only' as const };

const staff = async (method: string, path: string, body?: unknown) =>
  w.call(method, path, { token: await w.staff('admin'), ...(body !== undefined ? { body } : {}), ...RO });
/** A guardian's overview of a student, in the read_only center. */
const sees = async (phone: keyof typeof PH, studentId: number) =>
  (await w.call('GET', `/api/portal/student/${studentId}/overview`, { token: await w.portal(phone), ...RO })).status;

beforeAll(async () => {
  if (w.up) await w.setPortal(true, true);
});
beforeEach(async () => {
  if (!w.up) return;
  await w.setPortal(true, true);
  await w.settings({ show_money: false, sms_fallback: false, daily_otp_cap: 50, allowed_statuses: ['active'], allow_guardians: true, allow_students: true });
  await w.db.execute(sql`delete from portal_blocks`);
});
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

describe('R2 read_only: the center can still take access away', () => {
  it('«منع الوصول»: a block is saved and the pair loses the student at once', async (t) => {
    need(t);
    expect(await sees('guardianA', S.A1!)).toBe(200);
    const r = await staff('POST', '/api/portal-admin/blocks', { studentId: S.A1, phone: PH.guardianA, reason: 'court order' });
    expect([r.status, r.code]).toEqual([200, null]);
    expect(await sees('guardianA', S.A1!)).toBe(404);
  });

  it('an extra number is removed; a number\'s sessions and every session can be ended', async (t) => {
    need(t);
    const [contact] = (await w.db.execute(sql`select id from portal_contacts where phone_e164 = ${PH.contactA1}`)).rows as { id: number }[];
    expect((await staff('DELETE', `/api/portal-admin/contacts/${contact!.id}`)).status).toBe(204);
    expect(await sees('contactA1', S.A1!)).toBe(401);
    expect((await staff('DELETE', `/api/portal-admin/sessions/${w.seed.identities.guardianB}`)).status).toBe(204);
    expect((await staff('DELETE', '/api/portal-admin/sessions')).status).toBe(204);
    // put the contact back for the other specs of this world
    await w.db.execute(sql`insert into portal_contacts (student_id, phone_e164, relation) values (${S.A1}, ${PH.contactA1}, 'mother') on conflict do nothing`);
  });

  it('the portal can be switched off, and narrowed; nothing can be opened wider', async (t) => {
    need(t);
    const narrow = await staff('PUT', '/api/portal-admin/settings', { allowStudents: false, dailyOtpCap: 10 });
    expect([narrow.status, narrow.json?.['allowStudents'], narrow.json?.['dailyOtpCap']]).toEqual([200, false, 10]);
    for (const wider of [{ showMoney: true }, { allowStudents: true }, { dailyOtpCap: 11 }, { allowedStatuses: ['active', 'suspended'] }, { smsFallback: true }]) {
      const r = await staff('PUT', '/api/portal-admin/settings', wider);
      expect([r.status, r.code], JSON.stringify(wider)).toEqual([402, 'subscription_read_only']);
    }
    const off = await staff('PUT', '/api/portal-admin/settings', { enabled: false });
    expect([off.status, off.json?.['enabled']]).toEqual([200, false]);
    expect((await w.call('GET', `/api/portal/student/${S.A2}/overview`, { token: await w.portal('guardianA'), ...RO })).code).toBe('portal_disabled');
    const on = await staff('PUT', '/api/portal-admin/settings', { enabled: true });
    expect([on.status, on.code]).toEqual([402, 'subscription_read_only']);
  });

  it('what gives access is still refused: a contact, an unblock, a login link, the processor notice', async (t) => {
    need(t);
    const block = await staff('POST', '/api/portal-admin/blocks', { studentId: S.A2, phone: PH.guardianA });
    expect(block.status).toBe(200);
    for (const [method, path, body] of [
      ['POST', '/api/portal-admin/contacts', { studentId: S.A2, phone: PH.fresh }],
      ['DELETE', `/api/portal-admin/blocks/${block.json?.['id']}`, undefined],
      ['POST', '/api/portal-admin/links', { studentId: S.A1, phone: PH.guardianA }],
      ['POST', '/api/portal-admin/settings/accept-notice', { version: 1 }],
    ] as const) {
      const r = await w.call(method, path, { token: await w.staff('owner'), ...(body ? { body } : {}), ...RO });
      expect([r.status, r.code], `${method} ${path}`).toEqual([402, 'subscription_read_only']);
    }
  });
});
