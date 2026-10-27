import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { PEOPLE_ERRORS, e164ToLocal, normalizeEgMobile, normalizeStaffName, type DeviceRevokeReason } from '@ecms/shared';
import { apiError, tableError } from '../../core/http/errors.js';
import { ctx, currentTenant, currentUser, runInTx } from '../../core/tenancy/tenant-context.js';
import { generatePassword, hashPassword } from '../../auth/password.js';
import { TenantSessionStore } from '../../auth/session-stores.js';
import { invalidateUserCache } from '../../auth/user-cache.js';
import { auditLog, roles, teachers, userRoles, userSettings, users } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { notify } from '../notifications/bus.js';
import { passwordReset, rolesChanged, userCreated } from '../notifications/events.js';
import { dropHiddenReceipts } from '../notifications/notifications.service.js';
import { OWNER_ROLE_KEY, assertOwnersRemain, isOwnerUser, ownerOnlyError } from './owners.js';
import type { CreateUserBody, CreateUserResponse, SetPasswordResponse, UserRolesResponse } from './users.schemas.js';

type RoleRow = { id: number; key: string; nameAr: string; nameEn: string | null };

const err = {
  loginRequired: () => apiError(422, 'login_required', { ar: 'يجب إدخال اسم مستخدم أو رقم محمول', en: 'A login or a mobile number is required' }),
  invalidMobile: () =>
    apiError(422, 'invalid_mobile', { ar: 'رقم المحمول غير صحيح — يجب أن يتكون من 11 رقمًا ويبدأ بـ 010/011/012/015', en: 'Invalid mobile number' }),
  invalidLogin: () =>
    apiError(422, 'invalid_login', { ar: 'يجب أن يتكون اسم المستخدم من حروف إنجليزية وأرقام فقط (بدون مسافات)', en: 'Login may only contain latin letters, digits and . _ - @' }),
  loginTaken: () => apiError(409, 'login_taken', { ar: 'اسم المستخدم هذا مستخدم بالفعل', en: 'This login is already taken' }),
  phoneTaken: () => apiError(409, 'phone_taken', { ar: 'رقم المحمول هذا مسجل لمستخدم آخر', en: 'This mobile number belongs to another user' }),
  teacherLinked: () => apiError(409, 'teacher_linked', { ar: 'هذا المدرس مرتبط بمستخدم آخر', en: 'This teacher is already linked to another user' }),
  teacherNotFound: () => apiError(422, 'invalid_teacher', { ar: 'هذا المدرس غير موجود', en: 'Teacher not found' }),
  invalidRoles: () => apiError(422, 'invalid_roles', { ar: 'أحد الأدوار المختارة غير موجود', en: 'Unknown role' }),
  userNotFound: () => apiError(404, 'user_not_found', { ar: 'هذا المستخدم غير موجود', en: 'User not found' }),
};

const LOGIN_RE = /^[a-z0-9._@+-]{3,64}$/;

/** A concurrent insert can still hit the unique indexes after our pre-checks: answer 409, not 500. */
function uniqueToHttp(e: unknown): never {
  const pgErr = (e && typeof e === 'object' && 'cause' in e ? (e as { cause: unknown }).cause : e) as { code?: string; constraint?: string } | null;
  if (pgErr?.code === '23505') throw pgErr.constraint?.includes('phone') ? err.phoneTaken() : err.loginTaken();
  throw e;
}

/**
 * Revoke every refresh session (all devices) of a user, inside the caller's transaction. Phase 8 (P8-A1): the user's
 * «ECMS Pro» app devices end with them (their push tokens cleared) with `reason` — a password reset or change
 * `password` (the default: the owner's reset by code calls it too), a deactivation `deactivated`, a roles change
 * `token_version`; the callers invalidate the user's cache after the commit (the streams re-check).
 */
export async function revokeSessions(tx: TenantConn, userId: number, reason: DeviceRevokeReason = 'password'): Promise<void> {
  await new TenantSessionStore(tx).revokeSubject(userId, new Date(), reason);
}

function sameIds(a: number[], b: number[]): boolean {
  const set = new Set(a);
  return a.length === b.length && b.every((id) => set.has(id));
}

/** Usernames are stored lowercase; a phone typed as login is stored in its local 01XXXXXXXXX form. */
export function normalizeLogin(login: string): string {
  const asPhone = normalizeEgMobile(login);
  return asPhone ? e164ToLocal(asPhone) : login.trim().toLowerCase();
}

@Injectable()
export class UsersService {
  async create(body: CreateUserBody): Promise<CreateUserResponse> {
    const actor = currentUser();
    const name = normalizeStaffName(body.name);
    if (!name) throw tableError(PEOPLE_ERRORS, 'name_invalid');
    const phone = body.phone ? normalizeEgMobile(body.phone) : null;
    if (body.phone && !phone) throw err.invalidMobile();
    const login = body.login ? normalizeLogin(body.login) : phone ? e164ToLocal(phone) : null;
    if (!login) throw err.loginRequired();
    if (!LOGIN_RE.test(login)) throw err.invalidLogin();
    const generated = body.password ? null : generatePassword();
    const passwordHash = await hashPassword(body.password ?? generated!);

    const id = await runInTx(async (tx) => {
      // (unique indexes back these checks up under concurrency — see uniqueToHttp)
      const roleRows = await this.loadRoles(tx, body.roleIds);
      const owner = roleRows.some((r) => r.key === OWNER_ROLE_KEY);
      if (owner && !actor.isOwner) throw ownerOnlyError();
      await this.assertUnique(tx, login, phone, null);
      if (body.teacherId != null) await this.assertTeacherFree(tx, body.teacherId, null);

      const [row] = await tx
        .insert(users)
        .values({
          name, login, phone, email: body.email?.toLowerCase() ?? null, passwordHash,
          teacherId: body.teacherId ?? null, isOwner: owner, createdBy: actor.id, updatedBy: actor.id,
        })
        .returning({ id: users.id });
      const userId = row!.id;
      if (roleRows.length) await tx.insert(userRoles).values(roleRows.map((r) => ({ userId, roleId: r.id })));
      await tx.insert(userSettings).values({ userId }).onConflictDoNothing();
      await tx.insert(auditLog).values({
        userId: actor.id, model: 'user', recordId: userId, action: 'create', ip: ctx().ip ?? null,
        changes: { name: [null, name], login: [null, login], roles: [[], roleRows.map((r) => r.key)] },
      });
      await notify(userCreated({ id: userId, name, login }));
      return userId;
    }).catch(uniqueToHttp);
    return { id, name, login, password: generated };
  }

  async getRoles(userId: number): Promise<UserRolesResponse> {
    return runInTx(async (tx) => {
      await this.assertUser(tx, userId);
      return this.rolesOf(tx, userId);
    });
  }

  async setRoles(userId: number, roleIds: number[]): Promise<UserRolesResponse> {
    const actor = currentUser();
    const result = await runInTx(async (tx) => {
      await this.assertUser(tx, userId);
      const next = await this.loadRoles(tx, roleIds);
      const before = await this.rolesOf(tx, userId);
      const hadOwner = before.roles.some((r) => r.key === OWNER_ROLE_KEY);
      const hasOwner = next.some((r) => r.key === OWNER_ROLE_KEY);
      const changed = !sameIds(before.roleIds, next.map((r) => r.id));
      // granting/removing the owner role, or changing an owner's other roles (which signs them out), is owner-only
      if (changed && (hadOwner || hasOwner) && !actor.isOwner) throw ownerOnlyError();
      if (hadOwner && !hasOwner) await assertOwnersRemain(tx, [userId]);

      await tx.delete(userRoles).where(eq(userRoles.userId, userId));
      if (next.length) await tx.insert(userRoles).values(next.map((r) => ({ userId, roleId: r.id })));
      await tx.update(users).set({ isOwner: hasOwner, updatedBy: actor.id, updatedAt: sql`now()` }).where(eq(users.id, userId));
      // a privilege change ends every signed-in device of that user (they sign in again with the new roles)
      if (changed) await revokeSessions(tx, userId, 'token_version');
      await tx.insert(auditLog).values({
        userId: actor.id, model: 'user', recordId: userId, action: 'update', ip: ctx().ip ?? null,
        changes: { roles: [before.roles.map((r) => r.key), next.map((r) => r.key)] },
      });
      if (changed) await dropHiddenReceipts(tx, { userIds: [userId] }); // now a teacher: no money notification kept
      if (changed && userId !== actor.id) await notify(rolesChanged(userId, next));
      return this.rolesOf(tx, userId);
    });
    invalidateUserCache(currentTenant().id, userId);
    return result;
  }

  async setPassword(userId: number, password: string | undefined): Promise<SetPasswordResponse> {
    const actor = currentUser();
    const generated = password ? null : generatePassword();
    const passwordHash = await hashPassword(password ?? generated!);
    await runInTx(async (tx) => {
      await this.assertUser(tx, userId);
      // an admin with users:manage must not be able to take over the owner's account
      if (userId !== actor.id && !actor.isOwner && (await isOwnerUser(tx, userId))) throw ownerOnlyError();
      await tx
        .update(users)
        .set({ passwordHash, tokenVersion: sql`${users.tokenVersion} + 1`, failedLogins: 0, lockedUntil: null, updatedBy: actor.id, updatedAt: sql`now()` })
        .where(eq(users.id, userId));
      // the reset is the kill switch for a lost phone / a dismissed employee: no old refresh token survives it
      await revokeSessions(tx, userId, 'password');
      await tx.insert(auditLog).values({ userId: actor.id, model: 'user', recordId: userId, action: 'update', ip: ctx().ip ?? null, changes: { password: ['***', '***'] } });
      await notify(passwordReset(userId));
    });
    invalidateUserCache(currentTenant().id, userId);
    return { ok: true, password: generated };
  }

  /* ---------------------------------------------------------------- helpers */

  private async loadRoles(tx: TenantConn, ids: number[]): Promise<RoleRow[]> {
    if (ids.length === 0) return [];
    const rows = await tx.select({ id: roles.id, key: roles.key, nameAr: roles.nameAr, nameEn: roles.nameEn }).from(roles).where(inArray(roles.id, ids));
    if (rows.length !== ids.length) throw err.invalidRoles();
    return rows;
  }

  private async rolesOf(tx: TenantConn, userId: number): Promise<UserRolesResponse> {
    const rows = await tx
      .select({ id: roles.id, key: roles.key, nameAr: roles.nameAr, nameEn: roles.nameEn })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(userRoles.userId, userId))
      .orderBy(asc(roles.id));
    return { userId, roleIds: rows.map((r) => r.id), roles: rows };
  }

  private async assertUser(tx: TenantConn, userId: number): Promise<void> {
    const [row] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
    if (!row) throw err.userNotFound();
  }

  private async assertUnique(tx: TenantConn, login: string, phone: string | null, exceptId: number | null): Promise<void> {
    const clash = phone ? or(eq(users.login, login), eq(users.phone, phone)) : eq(users.login, login);
    const rows = await tx
      .select({ login: users.login, phone: users.phone })
      .from(users)
      .where(exceptId == null ? clash : and(clash, ne(users.id, exceptId)));
    if (rows.some((r) => r.login === login)) throw err.loginTaken();
    if (rows.length) throw err.phoneTaken();
  }

  private async assertTeacherFree(tx: TenantConn, teacherId: number, exceptId: number | null): Promise<void> {
    const [t] = await tx.select({ id: teachers.id }).from(teachers).where(eq(teachers.id, teacherId));
    if (!t) throw err.teacherNotFound();
    const cond = exceptId == null ? eq(users.teacherId, teacherId) : and(eq(users.teacherId, teacherId), ne(users.id, exceptId));
    const [linked] = await tx.select({ id: users.id }).from(users).where(cond).limit(1);
    if (linked) throw err.teacherLinked();
  }
}
