import { randomBytes } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import { normalizeEgMobile } from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { hashPassword } from '../../auth/password.js';
import { invalidateUserCache } from '../../auth/user-cache.js';
import { roles } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { registerHooks, type Values } from '../../registry/hooks.js';
import { OWNER_ROLE_KEY, assertOwnersRemain } from './owners.js';
import { normalizeLogin } from './users.service.js';

const systemRoleError = () =>
  apiError(409, 'system_role', { ar: 'ده دور أساسي في السيستم ومينفعش يتمسح أو يتغيّر مفتاحه', en: 'System roles cannot be deleted or re-keyed' });
const ownerRoleLockedError = () =>
  apiError(409, 'owner_role_locked', { ar: 'صلاحيات مدير السنتر ثابتة ومينفعش تتعدل', en: 'The owner role permissions cannot be changed' });

const tenantId = (): number | null => maybeCtx()?.tenant?.id ?? null;

function invalidate(userId?: number): void {
  const t = tenantId();
  if (t != null) invalidateUserCache(t, userId);
}

/** Normalize login / phone the same way POST /api/users does. */
function normalizeUserValues(values: Values): Values {
  const out = { ...values };
  if (typeof out['login'] === 'string') out['login'] = normalizeLogin(out['login']);
  if (typeof out['phone'] === 'string' && out['phone']) out['phone'] = normalizeEgMobile(out['phone']) ?? out['phone'];
  if (typeof out['email'] === 'string') out['email'] = out['email'].trim().toLowerCase() || null;
  return out;
}

async function systemRoles(tx: TenantConn, ids: number[]) {
  if (ids.length === 0) return [];
  const rows = await tx.select({ id: roles.id, key: roles.key, isSystem: roles.isSystem }).from(roles).where(inArray(roles.id, ids));
  return rows.filter((r) => r.isSystem);
}

/**
 * Business hooks for users and roles, used by the generic engine (CRUD/bulk) and import:
 *  - user: a random (unusable) password hash when created without one, login/phone normalization,
 *    last-owner protection on archive/delete, auth-cache invalidation on change;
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
      async beforeUpdate(id, values, tx) {
        if (values['active'] === false) await assertOwnersRemain(tx, [id]);
        const out = normalizeUserValues(values);
        delete out['passwordHash'];
        delete out['tokenVersion'];
        delete out['isOwner'];
        return out;
      },
      afterUpdate(row) {
        invalidate(row.id);
      },
      async beforeDelete(ids, tx) {
        await assertOwnersRemain(tx, ids);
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
      afterUpdate() {
        invalidate();
      },
      async beforeDelete(ids, tx) {
        if ((await systemRoles(tx, ids)).length) throw systemRoleError();
      },
    });
  }
}
