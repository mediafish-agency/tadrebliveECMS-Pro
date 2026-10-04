import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { apiError } from '../../core/http/errors.js';
import { roles, userRoles, users } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';

export const OWNER_ROLE_KEY = 'owner';

export const lastOwnerError = () =>
  apiError(409, 'last_owner', {
    ar: 'مينفعش تشيل صلاحية مدير السنتر من آخر مدير — لازم يفضل مدير واحد على الأقل',
    en: 'You cannot remove the last owner — the center needs at least one owner',
  });

export const ownerOnlyError = () =>
  apiError(403, 'owner_only', {
    ar: 'مدير السنتر بس هو اللي يقدر يعمل كده',
    en: 'Only the center owner can do this',
  });

/** Active users holding the owner role. Takes a transaction-scoped lock so concurrent changes serialize. */
export async function activeOwnerIds(db: TenantConn): Promise<number[]> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext('ecms:owners'))`);
  const rows = await db
    .selectDistinct({ id: users.id })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(roles.key, OWNER_ROLE_KEY), eq(users.active, true)));
  return rows.map((r) => r.id);
}

/** Throws 409 `last_owner` when removing/deactivating `userIds` would leave the center without an owner. */
export async function assertOwnersRemain(db: TenantConn, userIds: number[]): Promise<void> {
  const owners = await activeOwnerIds(db);
  const leaving = owners.filter((id) => userIds.includes(id));
  if (leaving.length && leaving.length === owners.length) throw lastOwnerError();
}

export async function isOwnerUser(db: TenantConn, userId: number): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(users.id, userId), eq(roles.key, OWNER_ROLE_KEY)))
    .limit(1);
  return !!row;
}

/**
 * Which of `userIds` are owners (owner role or the is_owner flag, active or not).
 * Used to keep owner accounts out of reach of non-owner admins on every write path.
 */
export async function ownerIdsAmong(db: TenantConn, userIds: number[]): Promise<number[]> {
  if (!userIds.length) return [];
  const hasOwnerRole = sql`exists (select 1 from ${userRoles} inner join ${roles} on ${roles.id} = ${userRoles.roleId}
    where ${userRoles.userId} = ${users.id} and ${roles.key} = ${OWNER_ROLE_KEY})`;
  const rows = await db.select({ id: users.id }).from(users).where(and(inArray(users.id, userIds), or(eq(users.isOwner, true), hasOwnerRole)));
  return rows.map((r) => r.id);
}
