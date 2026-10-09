/**
 * Engine hooks of `platform-admin` «فريق المنصة» (the list / form at /admin/m/platform-admin; create is off — only
 * StaffService.create makes a member, because it answers the one-time password):
 *  - every edit and archive needs staff:manage (the owner), whatever the engine's own model check;
 *  - email lowercased, mobile normalized (422 invalid_mobile), credentials and TOTP columns never written here;
 *  - the last active owner can be neither demoted nor archived (409 last_owner; serialized by an advisory lock);
 *  - a role change or an archive revokes the member's sessions (they sign in again with the new role) and drops the
 *    cached principal, so the new permissions apply at once; an archive also moves the token version (a restored
 *    member's old access tokens stay dead);
 *  - audited in platform_audit (`staff.updated` with `{field: [old, new]}`, `staff.archived`, `staff.restored`).
 */
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, eq, ne, sql } from 'drizzle-orm';
import { normalizeEgMobile } from '@ecms/shared';
import { assertCan } from '../../core/tenancy/tenant-context.js';
import { platformAdmins } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { registerHooks, type Values } from '../../registry/hooks.js';
import { diffChanges } from '../../registry/write/audit.js';
import { consoleAudit } from '../admin-actions/console-audit.js';
import { STAFF_MANAGE, invalidateStaffAfterCommit, revokeStaffSessions, staffErrors } from './staff.service.js';

/** Columns the generic write must never touch on a platform admin (the model does not expose them; belt and braces). */
const PROTECTED = ['passwordHash', 'tokenVersion', 'failedLogins', 'lockedUntil', 'totpSealed', 'totpEnabled', 'recoveryHashes', 'lastLoginAt', 'settings'] as const;

/** Active owners other than `exceptId`, after taking the owners lock (concurrent demotions serialize on it). */
async function otherActiveOwners(tx: PlatformConn, exceptId: number): Promise<number> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('ecms:platform-owners'))`);
  const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(platformAdmins)
    .where(and(eq(platformAdmins.role, 'owner'), eq(platformAdmins.active, true), ne(platformAdmins.id, exceptId)));
  return r?.n ?? 0;
}

function normalize(values: Values): Values {
  const out = { ...values };
  for (const k of PROTECTED) delete out[k];
  if (typeof out['email'] === 'string') out['email'] = out['email'].trim().toLowerCase();
  if (typeof out['phone'] === 'string') {
    const raw = out['phone'].trim();
    if (!raw) out['phone'] = null;
    else {
      const phone = normalizeEgMobile(raw);
      if (!phone) throw staffErrors.invalidMobile();
      out['phone'] = phone;
    }
  }
  return out;
}

export async function staffBeforeUpdate(id: number, values: Values, tx: PlatformConn): Promise<Values> {
  assertCan(STAFF_MANAGE);
  const out = normalize(values);
  const [cur] = await tx.select({ name: platformAdmins.name, email: platformAdmins.email, role: platformAdmins.role, phone: platformAdmins.phone, active: platformAdmins.active })
    .from(platformAdmins).where(eq(platformAdmins.id, id));
  if (!cur) throw staffErrors.notFound();
  const demoted = 'role' in out && out['role'] !== 'owner';
  const archived = out['active'] === false;
  if (cur.role === 'owner' && cur.active && (demoted || archived) && (await otherActiveOwners(tx, id)) === 0) throw staffErrors.lastOwner();
  if (typeof out['email'] === 'string' && out['email'] !== cur.email.toLowerCase()) {
    const [taken] = await tx.select({ id: platformAdmins.id }).from(platformAdmins)
      .where(and(sql`lower(${platformAdmins.email}) = ${out['email']}`, ne(platformAdmins.id, id))).limit(1);
    if (taken) throw staffErrors.emailTaken();
  }
  const changes = diffChanges(cur, out);
  if (Object.keys(changes).length) {
    const action = 'active' in changes ? (out['active'] ? 'staff.restored' : 'staff.archived') : 'staff.updated';
    await consoleAudit(tx, action, { adminId: id, changes });
  }
  return out;
}

export async function staffAfterUpdate(row: Values & { id: number }, changed: Values, tx: PlatformConn): Promise<void> {
  // a privilege change ends every signed-in device of the member (they sign in again with the new role); a deactivated
  // account keeps no session and no access token: its token version moves, so restoring it later revives neither
  if (changed['active'] === false) {
    await tx.update(platformAdmins).set({ tokenVersion: sql`${platformAdmins.tokenVersion} + 1` }).where(eq(platformAdmins.id, row.id));
  }
  if ('role' in changed || changed['active'] === false) await revokeStaffSessions(tx, row.id);
  invalidateStaffAfterCommit(row.id);
}

@Injectable()
export class StaffHooks implements OnModuleInit {
  onModuleInit(): void {
    registerHooks<PlatformConn>('platform-admin', { beforeUpdate: staffBeforeUpdate, afterUpdate: staffAfterUpdate });
  }
}
