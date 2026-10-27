import { randomBytes } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { PEOPLE_ERRORS, normalizeEgMobile, normalizeStaffName } from '@ecms/shared';
import { apiError, tableError } from '../../core/http/errors.js';
import { maybeCtx, maybeUser } from '../../core/tenancy/tenant-context.js';
import { hashPassword } from '../../auth/password.js';
import { invalidateUserCache } from '../../auth/user-cache.js';
import { roles, users } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { registerHooks, type Values } from '../../registry/hooks.js';
import { afterCommit } from '../notifications/bus.js';
import { dropHiddenReceipts } from '../notifications/notifications.service.js';
import { avatarRelsOf, removeAvatarFiles } from './avatar-storage.js';
import { OWNER_ROLE_KEY, assertOwnersRemain, ownerIdsAmong, ownerOnlyError } from './owners.js';
import { normalizeLogin, revokeSessions } from './users.service.js';

const systemRoleError = () =>
  apiError(409, 'system_role', { ar: 'هذا دور أساسي في النظام، ولا يمكن حذفه أو تغيير مفتاحه', en: 'System roles cannot be deleted or re-keyed' });
const ownerRoleLockedError = () =>
  apiError(409, 'owner_role_locked', { ar: 'صلاحيات مالك المركز ثابتة، ولا يمكن تعديلها', en: 'The owner role permissions cannot be changed' });

const tenantId = (): number | null => maybeCtx()?.tenant?.id ?? null;

function invalidate(userId?: number): void {
  const t = tenantId();
  if (t != null) invalidateUserCache(t, userId);
}

/**
 * Normalize login / phone the same way POST /api/users does; the name by normalizeStaffName (people.ts: NFC, spaces,
 * 2–120, no control / bidi / zero-width character — 422 name_invalid), on every path: the engine, imports, POST.
 */
function normalizeUserValues(values: Values): Values {
  const out = { ...values };
  if ('name' in out) {
    const name = normalizeStaffName(typeof out['name'] === 'string' ? out['name'] : null);
    if (!name) throw tableError(PEOPLE_ERRORS, 'name_invalid');
    out['name'] = name;
  }
  if (typeof out['login'] === 'string') out['login'] = normalizeLogin(out['login']);
  if (typeof out['phone'] === 'string' && out['phone']) out['phone'] = normalizeEgMobile(out['phone']) ?? out['phone'];
  if (typeof out['email'] === 'string') out['email'] = out['email'].trim().toLowerCase() || null;
  return out;
}

/** Sign-in identity and access of an account: on an owner, only an owner (or that owner) may change them. */
const OWNER_GUARDED = ['login', 'phone', 'email', 'active'] as const;

/**
 * 403 owner_only when a non-owner actor changes an owner's login/phone/email or archives/restores an owner
 * (same rule as POST /api/users/:id/password: an admin must not be able to take over or lock out the owner).
 */
async function assertMayChangeOwner(tx: TenantConn, id: number, values: Values): Promise<void> {
  const actor = maybeUser();
  if (!actor || actor.isOwner || actor.id === id) return;
  const keys = OWNER_GUARDED.filter((k) => k in values);
  if (!keys.length) return;
  const [cur] = await tx.select({ login: users.login, phone: users.phone, email: users.email, active: users.active }).from(users).where(eq(users.id, id));
  if (!cur || keys.every((k) => (cur[k] ?? null) === (values[k] ?? null))) return;
  if ((await ownerIdsAmong(tx, [id])).length) throw ownerOnlyError();
}

/**
 * «الصورة الشخصية»: the portal consent belongs to the user AS the teacher they were linked to — another link (or none)
 * clears it (the new teacher's students see initials until it is given again).
 */
async function clearConsentOnRelink(tx: TenantConn, id: number, values: Values): Promise<Values> {
  if (!('teacherId' in values)) return values;
  const [cur] = await tx.select({ teacherId: users.teacherId, consentAt: users.avatarPortalConsentAt }).from(users).where(eq(users.id, id));
  if (!cur?.consentAt || (cur.teacherId ?? null) === (values['teacherId'] ?? null)) return values;
  return { ...values, avatarPortalConsentAt: null, avatarPortalConsentBy: null };
}

async function systemRoles(tx: TenantConn, ids: number[]) {
  if (ids.length === 0) return [];
  const rows = await tx.select({ id: roles.id, key: roles.key, isSystem: roles.isSystem }).from(roles).where(inArray(roles.id, ids));
  return rows.filter((r) => r.isSystem);
}

/**
 * Business hooks for users and roles, used by the generic engine (CRUD/bulk) and import:
 *  - user: a random (unusable) password hash when created without one, name/login/phone normalization,
 *    owner accounts editable/archivable by owners only, last-owner protection on archive/delete,
 *    sessions revoked on deactivation, auth-cache invalidation on change; another teacher link clears the photo's
 *    portal consent; a deleted user's photo files go once the delete committed;
 *  - role: system roles cannot be deleted/re-keyed, the owner role keeps `*`, cache invalidation.
 */
@Injectable()
export class UsersHooks implements OnModuleInit {
  onModuleInit(): void {
    registerHooks('user', {
      async beforeCreate(values) {
        const out = normalizeUserValues(values);
        if (!out['passwordHash']) out['passwordHash'] = await hashPassword(randomBytes(24).toString('base64url'));
        return out;
      },
      // also runs for archive/unarchive (values = {active}) — see setActive in registry/write-ops.ts
      async beforeUpdate(id, values, tx) {
        const out = normalizeUserValues(values);
        delete out['passwordHash'];
        delete out['tokenVersion'];
        delete out['isOwner'];
        await assertMayChangeOwner(tx, id, out);
        if (out['active'] === false) await assertOwnersRemain(tx, [id]);
        return clearConsentOnRelink(tx, id, out);
      },
      async afterUpdate(row, changed, tx) {
        // a deactivated account keeps no signed-in device (restoring it later must not revive old sessions)
        if (changed['active'] === false) await revokeSessions(tx, row.id, 'deactivated');
        invalidate(row.id);
      },
      async beforeDelete(ids, tx) {
        const actor = maybeUser();
        if (actor && !actor.isOwner && (await ownerIdsAmong(tx, ids)).some((id) => id !== actor.id)) throw ownerOnlyError();
        await assertOwnersRemain(tx, ids);
        for (const id of ids) invalidate(id);
        // their photos: deleted once the rows are (a rolled-back delete keeps them)
        const t = tenantId();
        if (t === null) return;
        const photos = await tx.select({ path: users.avatarPath }).from(users).where(inArray(users.id, ids));
        const rels = photos.flatMap((p) => avatarRelsOf(t, p.path));
        if (rels.length) afterCommit(() => void removeAvatarFiles(t, rels));
      },
    });

    registerHooks('role', {
      async beforeUpdate(id, values, tx) {
        const [sys] = await systemRoles(tx, [id]);
        if (!sys) return values;
        if (values['key'] !== undefined && values['key'] !== sys.key) throw systemRoleError();
        if (sys.key === OWNER_ROLE_KEY && values['permissions'] !== undefined) {
          const perms = values['permissions'];
          if (!Array.isArray(perms) || perms.length !== 1 || perms[0] !== '*') throw ownerRoleLockedError();
        }
        return values;
      },
      async afterUpdate(row, _changed, tx) {
        // its holders who are teacher-limited keep no money notification
        await dropHiddenReceipts(tx, { roleId: row.id });
        invalidate();
      },
      async beforeDelete(ids, tx) {
        if ((await systemRoles(tx, ids)).length) throw systemRoleError();
      },
    });
  }
}
