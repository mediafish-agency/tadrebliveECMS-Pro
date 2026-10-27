/**
 * «الصورة الشخصية» and the staff's own name (@ecms/shared people.ts; docs/CONTRACTS.md «الصورة الشخصية»):
 *  - setAvatar: both parts checked (checkMediaImage: WebP by its bytes, metadata stripped, not animated; exactly 256² and
 *    64², each ≤ AVATAR_LIMITS.maxBytes) → both files put under a fresh random name → ONE transaction: the row locked
 *    (FOR UPDATE), the path set, the audit row (`{avatar: [had, true]}` — never the path). A failed transaction deletes
 *    the new files; after the commit the user's cache is invalidated and the old files deleted. The consent: a photo the
 *    user picks keeps it (they consented to showing their photo); a photo an admin uploads clears it (the website rule:
 *    cms/center/profiles.service.ts — a new picture needs the teacher's consent again);
 *  - removeAvatar: the path and the consent cleared in one UPDATE, then the files deleted;
 *  - setConsent: 409 without a teacher link or a photo; stamped (who, when) and audited; when a photo becomes visible in
 *    the portal the `users:manage` holders are told (`user.portal_photo`);
 *  - renameSelf: normalizeStaffName (422 name_invalid), audited, the cache invalidated (AuthUser.name).
 * Owner accounts are out of reach of non-owner admins (403 owner_only, the rule of users.hooks.ts assertMayChangeOwner).
 */
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AVATAR_LIMITS, PEOPLE_ERRORS, normalizeStaffName, type AvatarSize, type MyProfile, type PeopleErrorCode } from '@ecms/shared';
import { invalidateUserCache } from '../../auth/user-cache.js';
import { checkMediaImage } from '../../core/media/image.js';
import { apiError, tableError } from '../../core/http/errors.js';
import { ctx, currentTenant, currentUser, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { auditLog } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { portalState } from '../../portal/portal-state.js';
import { one } from '../billing/sql.js';
import { notify } from '../notifications/bus.js';
import { userPortalPhoto } from '../notifications/events.js';
import { avatarPublicPath, avatarRel, avatarRelsOf, newAvatarName, removeAvatarFiles, writeAvatarFile } from './avatar-storage.js';
import { ownerIdsAmong, ownerOnlyError } from './owners.js';

const err = (code: PeopleErrorCode) => tableError(PEOPLE_ERRORS, code);
const userNotFound = () => apiError(404, 'user_not_found', { ar: 'هذا المستخدم غير موجود', en: 'User not found' });

/** The two uploaded parts as multer hands them (memory storage). */
export interface AvatarParts {
  v256?: { buffer: Buffer; size: number }[];
  v64?: { buffer: Buffer; size: number }[];
}

/** Who acts: the user on their own profile («إعداداتي»), or an admin with user:update on another's («الملف الشخصي»). */
export type AvatarActor = 'self' | 'admin';

interface Locked {
  id: number;
  name: string;
  teacherId: number | null;
  avatarPath: string | null;
  consentAt: Date | null;
}

/** One part, checked from its bytes: a still WebP of exactly px × px, ≤ maxBytes. Returns the stripped bytes. */
function checkPart(part: { buffer: Buffer; size: number }[] | undefined, px: AvatarSize): Buffer {
  const buf = part?.length === 1 ? part[0]!.buffer : null;
  if (!buf?.length) throw err('avatar_invalid');
  if (buf.length > AVATAR_LIMITS.maxBytes) throw err('avatar_too_large');
  const checked = checkMediaImage(buf);
  if (!checked.ok || checked.image.mime !== 'image/webp' || checked.image.width !== px || checked.image.height !== px) throw err('avatar_invalid');
  return checked.bytes;
}

/** The target row, locked for the rest of the transaction; owners only by owners (or themselves). */
async function lockTarget(tx: TenantConn, userId: number, by: AvatarActor): Promise<Locked> {
  const row = await one<Locked>(tx, sql`
    select id, name, teacher_id as "teacherId", avatar_path as "avatarPath", avatar_portal_consent_at as "consentAt"
    from users where id = ${userId} for update`);
  if (!row) throw userNotFound();
  const actor = currentUser();
  if (by === 'admin' && !actor.isOwner && actor.id !== userId && (await ownerIdsAmong(tx, [userId])).length) throw ownerOnlyError();
  return row;
}

async function audit(tx: TenantConn, userId: number, changes: Record<string, [unknown, unknown]>): Promise<void> {
  await tx.insert(auditLog).values({ userId: currentUser().id, model: 'user', recordId: userId, action: 'update', ip: ctx().ip ?? null, changes });
}

@Injectable()
export class AvatarService {
  /** The profile of a user as «إعداداتي» / «الملف الشخصي» show it. */
  async profile(userId: number): Promise<MyProfile> {
    const conn = tdb();
    const row = await one<{
      id: number; name: string; login: string; avatar: string | null; teacherId: number | null; at: Date | string | null; by: number | null; byName: string | null;
    }>(conn, sql`
      select u.id, u.name, u.login, u.avatar_path as avatar, u.teacher_id as "teacherId", u.avatar_portal_consent_at as at,
        u.avatar_portal_consent_by as by, b.name as "byName"
      from users u left join users b on b.id = u.avatar_portal_consent_by
      where u.id = ${userId}`);
    if (!row) throw userNotFound();
    const portal = await portalState(conn, currentTenant());
    return {
      id: row.id, name: row.name, login: row.login, avatar: row.avatar ?? null, teacherLinked: row.teacherId !== null, portalOn: portal.enabled,
      portalPhoto: row.at ? { at: new Date(row.at).toISOString(), byName: row.byName ?? null, self: row.by === row.id } : null,
    };
  }

  /** PUT a photo (both sizes). See the module comment for the order of the steps. */
  async setAvatar(userId: number, parts: AvatarParts, by: AvatarActor): Promise<MyProfile> {
    const bytes256 = checkPart(parts.v256, 256);
    const bytes64 = checkPart(parts.v64, 64);
    const tenantId = currentTenant().id;
    // a refused target writes no file (checked again under the row lock below)
    await runInTx((tx) => lockTarget(tx, userId, by));
    const name = newAvatarName();
    const rels = [avatarRel(tenantId, name, 256), avatarRel(tenantId, name, 64)];
    let old: string | null;
    try {
      await writeAvatarFile(tenantId, rels[0]!, bytes256);
      await writeAvatarFile(tenantId, rels[1]!, bytes64);
      old = await runInTx(async (tx) => {
        const row = await lockTarget(tx, userId, by);
        const keep = by === 'self' && row.consentAt !== null;
        await tx.execute(sql`
          update users set avatar_path = ${avatarPublicPath(tenantId, name)}, updated_by = ${currentUser().id}, updated_at = now()
            ${keep ? sql`` : sql`, avatar_portal_consent_at = null, avatar_portal_consent_by = null`}
          where id = ${userId}`);
        const changes: Record<string, [unknown, unknown]> = { avatar: [row.avatarPath !== null, true] };
        if (row.consentAt && !keep) changes['avatarPortalConsent'] = [true, false];
        await audit(tx, userId, changes);
        // the portal now shows a NEW photo of a teacher who consented: the admins are told
        if (keep && row.teacherId !== null) await notify(userPortalPhoto(row));
        return row.avatarPath;
      });
    } catch (e) {
      await removeAvatarFiles(tenantId, rels);
      throw e;
    }
    invalidateUserCache(tenantId, userId);
    await removeAvatarFiles(tenantId, avatarRelsOf(tenantId, old));
    return this.profile(userId);
  }

  /** DELETE the photo (and so its portal consent): open in read_only — taking a photo down is always possible. */
  async removeAvatar(userId: number, by: AvatarActor): Promise<MyProfile> {
    const tenantId = currentTenant().id;
    const old = await runInTx(async (tx) => {
      const row = await lockTarget(tx, userId, by);
      if (row.avatarPath === null) return null;
      await tx.execute(sql`
        update users set avatar_path = null, avatar_portal_consent_at = null, avatar_portal_consent_by = null, updated_by = ${currentUser().id}, updated_at = now()
        where id = ${userId}`);
      await audit(tx, userId, row.consentAt ? { avatar: [true, false], avatarPortalConsent: [true, false] } : { avatar: [true, false] });
      return row.avatarPath;
    });
    if (old !== null) {
      invalidateUserCache(tenantId, userId);
      await removeAvatarFiles(tenantId, avatarRelsOf(tenantId, old));
    }
    return this.profile(userId);
  }

  /** The portal consent: given by the user, or attested by an admin «بموافقة المدرس»; withdrawn by either at any time. */
  async setConsent(userId: number, consent: boolean, by: AvatarActor): Promise<MyProfile> {
    await runInTx(async (tx) => {
      const row = await lockTarget(tx, userId, by);
      if (!consent) {
        if (row.consentAt === null) return;
        await tx.execute(sql`update users set avatar_portal_consent_at = null, avatar_portal_consent_by = null where id = ${userId}`);
        await audit(tx, userId, { avatarPortalConsent: [true, false] });
        return;
      }
      if (row.teacherId === null) throw err('avatar_consent_no_teacher');
      if (row.avatarPath === null) throw err('avatar_consent_no_photo');
      if (row.consentAt !== null) return;
      await tx.execute(sql`update users set avatar_portal_consent_at = now(), avatar_portal_consent_by = ${currentUser().id} where id = ${userId}`);
      await audit(tx, userId, { avatarPortalConsent: [false, true] });
      await notify(userPortalPhoto(row));
    });
    return this.profile(userId);
  }

  /** «إعداداتي»: the user's own name (normalizeStaffName), audited; the cached principal carries the name. */
  async renameSelf(raw: string): Promise<void> {
    const name = normalizeStaffName(raw);
    if (!name) throw err('name_invalid');
    const me = currentUser();
    const changed = await runInTx(async (tx) => {
      const row = await lockTarget(tx, me.id, 'self');
      if (row.name === name) return false;
      await tx.execute(sql`update users set name = ${name}, updated_by = ${me.id}, updated_at = now() where id = ${me.id}`);
      await audit(tx, me.id, { name: [row.name, name] });
      return true;
    });
    if (changed) invalidateUserCache(currentTenant().id, me.id);
  }
}
