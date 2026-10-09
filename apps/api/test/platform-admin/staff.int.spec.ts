/**
 * Platform staff «فريق المنصة» over HTTP (throw-away platform DB; skipped without the local Postgres):
 *  - POST /api/platform/staff: owner only, a one-time password shown once that signs in, never stored or audited in
 *    clear; email unique (case-insensitive), mobile normalized, strict body;
 *  - POST /api/platform/staff/:id/reset-password: new one-time password, access tokens and sessions revoked;
 *  - the engine model platform-admin (create off): edits need staff:manage, a role change applies at once and signs
 *    the member out, the last active owner is neither demoted nor archived, everything audited in platform_audit.
 */
import { startConsole, type ConsoleHarness, type StaffMember } from './console-harness.js';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import type { AuthResponse, PlatformStaffCreateResponse, PlatformStaffResetPasswordResponse } from '@ecms/shared';
import { verifyPassword } from '../../src/auth/password.js';
import { platformDb } from '../../src/db/platform-db.js';
import { platformAdmins, platformAudit, platformSessions } from '../../src/db/platform.schema.js';
import { STAFF_PASSWORD_LENGTH } from '../../src/platform/staff/staff.service.js';

const h: ConsoleHarness | null = await startConsole();
const tag = Date.now().toString(36);

const login = (email: string, password: string) => h!.call<AuthResponse & { code?: string }>('POST', '/api/auth/login', { body: { login: email, password } });
const lastAudit = async (action: string) =>
  (await platformDb().select().from(platformAudit).where(eq(platformAudit.action, action)).orderBy(desc(platformAudit.id)).limit(1))[0];
const adminRow = async (id: number) => (await platformDb().select().from(platformAdmins).where(eq(platformAdmins.id, id)))[0]!;
const liveSessions = (id: number) => platformDb().select().from(platformSessions).where(and(eq(platformSessions.adminId, id), isNull(platformSessions.revokedAt)));

describe.skipIf(!h)('platform staff (integration)', () => {
  let created: PlatformStaffCreateResponse;
  const email = `New.Sales-${tag}@Test.Local`;

  afterAll(async () => {
    await h?.close();
  }, 60_000);

  it('the owner creates a member: a one-time password, shown once, that signs in; nothing in clear is stored', async () => {
    const owner = h!.staff.owner;
    const r = await h!.call<PlatformStaffCreateResponse>('POST', '/api/platform/staff', {
      token: owner.token, body: { name: 'عضو المبيعات', email, role: 'sales', phone: '0101 234 5678' },
    });
    expect(r.status).toBe(201);
    created = r.body;
    expect(created.oneTimePassword).toHaveLength(STAFF_PASSWORD_LENGTH);
    const row = await adminRow(created.id);
    expect(row).toMatchObject({ email: email.toLowerCase(), role: 'sales', phone: '+201012345678', active: true });
    expect(row.passwordHash).not.toContain(created.oneTimePassword);
    expect(await verifyPassword(created.oneTimePassword, row.passwordHash)).toBe(true);

    const audit = await lastAudit('staff.created');
    expect(audit).toMatchObject({ adminId: owner.id, details: { adminId: created.id, email: email.toLowerCase(), role: 'sales' } });
    expect(JSON.stringify(audit)).not.toContain(created.oneTimePassword);

    const signedIn = await login(email, created.oneTimePassword);
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.user).toMatchObject({ kind: 'platform', isOwner: false, roles: ['sales'] });
  });

  it('refuses a taken email (any case), a bad mobile, an unknown role and unexpected fields', async () => {
    const t = h!.staff.owner.token;
    const taken = await h!.call<{ code: string }>('POST', '/api/platform/staff', { token: t, body: { name: 'مكرر', email: email.toUpperCase(), role: 'content' } });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('email_taken');
    const phone = await h!.call<{ code: string }>('POST', '/api/platform/staff', { token: t, body: { name: 'رقم خطأ', email: `p-${tag}@test.local`, role: 'content', phone: '12345' } });
    expect(phone.status).toBe(422);
    expect(phone.body.code).toBe('invalid_mobile');
    const role = await h!.call<{ code: string; issues: { path: string }[] }>('POST', '/api/platform/staff', { token: t, body: { name: 'دور', email: `r-${tag}@test.local`, role: 'admin' } });
    expect(role.status).toBe(422);
    expect(role.body.issues.map((i) => i.path)).toEqual(['role']);
    const extra = await h!.call('POST', '/api/platform/staff', { token: t, body: { name: 'كلمة مرور', email: `x-${tag}@test.local`, role: 'content', password: 'Chosen-pw-1' } });
    expect(extra.status).toBe(422);
    const engine = await h!.call<{ code: string }>('POST', '/api/m/platform-admin', { token: t, body: { name: 'محرك', email: `e-${tag}@test.local`, role: 'content' } });
    expect(engine.status).toBe(403);
    expect(engine.body.code).toBe('crud_disabled');
  });

  it('a password reset answers a new one-time password and ends every token and session of the member', async () => {
    const before = await login(email, created.oneTimePassword);
    expect(before.status).toBe(200);
    const memberToken = before.body.accessToken;
    expect((await liveSessions(created.id)).length).toBeGreaterThan(0);

    const r = await h!.call<PlatformStaffResetPasswordResponse>('POST', `/api/platform/staff/${created.id}/reset-password`, { token: h!.staff.owner.token });
    expect(r.status).toBe(200);
    expect(r.body.oneTimePassword).toHaveLength(STAFF_PASSWORD_LENGTH);
    expect(r.body.oneTimePassword).not.toBe(created.oneTimePassword);
    expect(await liveSessions(created.id)).toEqual([]);
    const old = await h!.call<{ code: string }>('GET', '/api/auth/me', { token: memberToken });
    expect(old.status).toBe(401);
    expect(old.body.code).toBe('token_revoked');
    expect((await login(email, created.oneTimePassword)).status).toBe(401);
    expect((await login(email, r.body.oneTimePassword)).status).toBe(200);
    const audit = await lastAudit('staff.password_reset');
    expect(audit?.details).toEqual({ adminId: created.id, email: email.toLowerCase() });
    expect(JSON.stringify(audit)).not.toContain(r.body.oneTimePassword);

    const missing = await h!.call<{ code: string }>('POST', '/api/platform/staff/999999/reset-password', { token: h!.staff.owner.token });
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('staff_not_found');
  });

  it('a role change through the engine applies at once, signs the member out and is audited', async () => {
    const member: StaffMember = await h!.addStaff('sales', 'rolechange');
    const signedIn = await login(member.email, member.password);
    const token = signedIn.body.accessToken;
    expect((await h!.call('GET', '/api/platform/tenants', { token })).status).toBe(200); // sales reads centers

    const r = await h!.call<{ role: string }>('PATCH', `/api/m/platform-admin/${member.id}`, { token: h!.staff.owner.token, body: { role: 'content' } });
    expect(r.status).toBe(200);
    expect(r.body.role).toBe('content');
    expect(await liveSessions(member.id)).toEqual([]);
    expect((await h!.call('GET', '/api/platform/tenants', { token })).status).toBe(403); // content does not, immediately
    expect((await h!.call('GET', '/api/platform/tenants', { token: member.token })).status).toBe(403);
    const audit = await lastAudit('staff.updated');
    expect(audit).toMatchObject({ adminId: h!.staff.owner.id, details: { adminId: member.id, changes: { role: ['sales', 'content'] } } });
  });

  it('an archive ends the member\'s access tokens and sessions for good: restoring the member revives neither', async () => {
    const member: StaffMember = await h!.addStaff('sales', 'archive-revive');
    const signedIn = await login(member.email, member.password);
    expect(signedIn.status).toBe(200);
    expect((await h!.call('GET', '/api/platform/tenants', { token: member.token })).status).toBe(200);
    const owner = h!.staff.owner.token;
    expect((await h!.call('POST', '/api/m/platform-admin/bulk', { token: owner, body: { action: 'archive', ids: [member.id] } })).status).toBe(200);
    expect((await h!.call('GET', '/api/platform/tenants', { token: member.token })).status).toBe(401);
    expect(await liveSessions(member.id)).toEqual([]);
    expect((await h!.call('POST', '/api/m/platform-admin/bulk', { token: owner, body: { action: 'unarchive', ids: [member.id] } })).status).toBe(200);
    for (const token of [member.token, signedIn.body.accessToken]) {
      const old = await h!.call<{ code: string }>('GET', '/api/platform/tenants', { token });
      expect(old.status).toBe(401);
      expect(old.body.code).toBe('token_revoked');
    }
    expect((await login(member.email, member.password)).status).toBe(200); // the password itself still works
  });

  it('edits need staff:manage (the owner), whatever the engine allows', async () => {
    const target = h!.staff.content.id;
    for (const role of ['sales', 'support', 'accounting', 'content'] as const) {
      const r = await h!.call<{ code: string }>('PATCH', `/api/m/platform-admin/${target}`, { token: h!.staff[role].token, body: { role: 'owner' } });
      expect(r.status, role).toBe(403);
      expect(r.body.code).toBe('forbidden');
    }
    const bulk = await h!.call('POST', '/api/m/platform-admin/bulk', { token: h!.staff.support.token, body: { action: 'archive', ids: [h!.staff.owner.id] } });
    expect(bulk.status).toBe(403);
    expect((await adminRow(target)).role).toBe('content');
  });

  it('normalizes the email and mobile on edit; refuses a taken email and a bad mobile', async () => {
    const t = h!.staff.owner.token;
    const target = h!.staff.content;
    const ok = await h!.call<{ email: string; phone: string }>('PATCH', `/api/m/platform-admin/${target.id}`, { token: t, body: { email: `  Content.${tag}@Test.LOCAL `, phone: '01112345678' } });
    expect(ok.status).toBe(200);
    expect(ok.body.email).toBe(`content.${tag}@test.local`);
    expect(ok.body.phone).toBe('+201112345678');
    const taken = await h!.call<{ code: string }>('PATCH', `/api/m/platform-admin/${target.id}`, { token: t, body: { email: h!.staff.sales.email.toUpperCase() } });
    expect(taken.status).toBe(409);
    const phone = await h!.call<{ code: string }>('PATCH', `/api/m/platform-admin/${target.id}`, { token: t, body: { phone: '999' } });
    expect(phone.status).toBe(422);
  });

  it('the last active owner can be neither demoted nor archived; with a second owner both work', async () => {
    const owner = h!.staff.owner;
    const demote = await h!.call<{ code: string }>('PATCH', `/api/m/platform-admin/${owner.id}`, { token: owner.token, body: { role: 'sales' } });
    expect(demote.status).toBe(409);
    expect(demote.body.code).toBe('last_owner');
    const archive = await h!.call<{ code: string }>('POST', '/api/m/platform-admin/bulk', { token: owner.token, body: { action: 'archive', ids: [owner.id] } });
    expect(archive.status).toBe(409);
    expect(archive.body.code).toBe('last_owner');
    const del = await h!.call<{ code: string }>('DELETE', `/api/m/platform-admin/${owner.id}`, { token: owner.token });
    expect(del.status).toBe(403);
    expect((await adminRow(owner.id))).toMatchObject({ role: 'owner', active: true });

    const second = await h!.addStaff('owner', 'second-owner');
    const archived = await h!.call<{ affected: number }>('POST', '/api/m/platform-admin/bulk', { token: owner.token, body: { action: 'archive', ids: [second.id] } });
    expect(archived.status).toBe(200);
    expect(archived.body.affected).toBe(1);
    expect((await lastAudit('staff.archived'))?.details).toMatchObject({ adminId: second.id, changes: { active: [true, false] } });
    // the second owner is archived: the first is the last ACTIVE owner again
    expect((await h!.call('PATCH', `/api/m/platform-admin/${owner.id}`, { token: owner.token, body: { role: 'support' } })).status).toBe(409);
    expect((await h!.call('POST', '/api/m/platform-admin/bulk', { token: owner.token, body: { action: 'unarchive', ids: [second.id] } })).status).toBe(200);
    expect((await lastAudit('staff.restored'))?.details).toMatchObject({ adminId: second.id });
    // two active owners: one of them may step down
    const down = await h!.call<{ role: string }>('PATCH', `/api/m/platform-admin/${second.id}`, { token: owner.token, body: { role: 'accounting' } });
    expect(down.status).toBe(200);
    expect(down.body.role).toBe('accounting');
    // archiving both owners at once is refused as a whole (each record is checked in the same transaction)
    await h!.call('PATCH', `/api/m/platform-admin/${second.id}`, { token: owner.token, body: { role: 'owner' } });
    const both = await h!.call<{ code: string }>('POST', '/api/m/platform-admin/bulk', { token: owner.token, body: { action: 'archive', ids: [owner.id, second.id] } });
    expect(both.status).toBe(409);
    expect((await adminRow(owner.id)).active).toBe(true);
    expect((await adminRow(second.id)).active).toBe(true);
  });
});
