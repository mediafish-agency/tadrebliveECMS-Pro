/**
 * The «ECMS Pro» app's staff devices (tenant `staff_devices`, 0018; docs/PHASE8-APPS-PLAN.md §2.1, §2.4). A device is
 * bound to ONE `user_sessions` family (`family_id`, `client = 'app'`); `device_hash` is the sha256 of the slot's device
 * id (X-ECMS-Device / the body's `device.id`) — the raw id is never stored or logged. Every revocation goes through the
 * family (auth/session-stores.ts TenantSessionStore.revokeFamily / revokeSubject end the device with a reason and clear
 * its push token), so the session and the device end together.
 */
import { createHash } from 'node:crypto';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import type { DeviceMode, MobilePlatform } from '@ecms/shared';
import { staffDevices } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { rows } from '../../modules/billing/sql.js';

/** sha256 hex of a slot's device id (DEVICE_ID_RE): what `device_hash` stores. */
export const deviceHashOf = (deviceId: string): string => createHash('sha256').update(deviceId, 'utf8').digest('hex');

/** The live device of an app access token (JwtAuthGuard's check). */
export interface LiveStaffDevice {
  id: number;
  publicId: string;
  mode: DeviceMode;
  familyId: string;
}

/**
 * ONE indexed query (staff_devices.family_id unique + user_sessions_family_idx): the token's device is the family's,
 * the user's and the claimed public id, not revoked, before its absolute cap — and its family still has a live refresh
 * row. Anything else → null (the guard answers 401 token_revoked).
 */
export async function liveStaffDevice(conn: TenantConn, userId: number, familyId: string, publicId: string): Promise<LiveStaffDevice | null> {
  const [d] = await rows<LiveStaffDevice>(conn, sql`
    select d.id, d.public_id as "publicId", d.mode, d.family_id as "familyId"
    from staff_devices d
    where d.family_id = ${familyId} and d.user_id = ${userId} and d.public_id = ${publicId}::uuid
      and d.revoked_at is null and d.hard_expires_at > now()
      and exists (select 1 from user_sessions s where s.family_id = d.family_id and s.user_id = d.user_id and s.revoked_at is null and s.expires_at > now())
    limit 1`);
  return d ?? null;
}

/** A device row as the refresh / logout / pairing read it. */
export interface StaffDeviceRow {
  id: number;
  publicId: string;
  userId: number;
  familyId: string;
  deviceHash: string;
  mode: DeviceMode;
  platform: MobilePlatform;
  hardExpiresAt: Date;
  revokedAt: Date | null;
}

const deviceCols = {
  id: staffDevices.id, publicId: staffDevices.publicId, userId: staffDevices.userId, familyId: staffDevices.familyId, deviceHash: staffDevices.deviceHash,
  mode: staffDevices.mode, platform: staffDevices.platform, hardExpiresAt: staffDevices.hardExpiresAt, revokedAt: staffDevices.revokedAt,
};

/** The device bound to a refresh family (live or not); null for a web family. */
export async function deviceOfFamily(conn: TenantConn, familyId: string): Promise<StaffDeviceRow | null> {
  const [d] = await conn.select(deviceCols).from(staffDevices).where(eq(staffDevices.familyId, familyId)).limit(1);
  return d ?? null;
}

/** The user's live devices with this device hash (at most one: the partial unique index). */
export function liveDevicesWithHash(conn: TenantConn, userId: number, deviceHash: string): Promise<StaffDeviceRow[]> {
  return conn.select(deviceCols).from(staffDevices)
    .where(and(eq(staffDevices.userId, userId), eq(staffDevices.deviceHash, deviceHash), isNull(staffDevices.revokedAt)));
}

/** The user's live devices, the most recently seen first (the cap revokes from the end: least recently used). */
export function liveDevicesOf(conn: TenantConn, userId: number): Promise<StaffDeviceRow[]> {
  return conn.select(deviceCols).from(staffDevices)
    .where(and(eq(staffDevices.userId, userId), isNull(staffDevices.revokedAt)))
    .orderBy(desc(staffDevices.lastSeenAt), desc(staffDevices.id));
}

/** The user's live device by public id (the devices routes' DELETE). */
export async function liveDeviceByPublicId(conn: TenantConn, userId: number, publicId: string): Promise<StaffDeviceRow | null> {
  const [d] = await conn.select(deviceCols).from(staffDevices)
    .where(and(eq(staffDevices.userId, userId), eq(staffDevices.publicId, publicId), isNull(staffDevices.revokedAt))).limit(1);
  return d ?? null;
}

/** «الأجهزة»: the user's live app devices for the list (oldest creation last). */
export function listedDevicesOf(conn: TenantConn, userId: number) {
  return conn.select({
    id: staffDevices.id, publicId: staffDevices.publicId, familyId: staffDevices.familyId, label: staffDevices.label, platform: staffDevices.platform,
    appVersion: staffDevices.appVersion, mode: staffDevices.mode, pushToken: staffDevices.pushToken, pushEnabled: staffDevices.pushEnabled,
    createdAt: staffDevices.createdAt, lastSeenAt: staffDevices.lastSeenAt,
  }).from(staffDevices)
    .where(and(eq(staffDevices.userId, userId), isNull(staffDevices.revokedAt), sql`${staffDevices.hardExpiresAt} > now()`))
    .orderBy(desc(staffDevices.lastSeenAt), asc(staffDevices.id));
}
