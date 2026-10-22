/**
 * «الأجهزة» of a staff user (P8-A1; docs/PHASE8-APPS-PLAN.md §2.4): one row per live WEB session family («متصفح»: the
 * family's first and newest refresh rows give «created» and «last used»; `id` = `web:<the newest row's id>`) and one per
 * live APP device (label, platform, version, mode, push, created, last seen). Never a token, a device id or its hash.
 * `current` = the caller's own family: an app token's (ctx().device), a web caller's refresh cookie's.
 *
 * Every revocation goes through the family (TenantSessionStore: the device ends with it, its push token cleared) and
 * then invalidates the user's cached principal once committed — the live notification streams re-check
 * (modules/notifications/stream-auth.ts): an app stream of an ended device closes at once.
 *   one     DELETE …/:id — a device's public id or `web:<sessionId>` (reason `admin`; 404 not_found for anything else)
 *   others  DELETE ?others=1 — every family but the caller's (reason `others`)
 *   all     the admin's DELETE /api/users/:id/devices — every session and device of the user (reason `admin`)
 */
import { NotFoundException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { DeviceRevokeReason, StaffDeviceDto } from '@ecms/shared';
import { currentTenant, queueAfterCommit, runInTx } from '../../core/tenancy/tenant-context.js';
import { userSessions } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { rows } from '../../modules/billing/sql.js';
import { hashToken } from '../refresh-tokens.js';
import { invalidateUserCache } from '../user-cache.js';
import { appSessionStore } from './mobile-auth.service.js';
import { listedDevicesOf, liveDeviceByPublicId, liveDevicesOf } from './staff-devices.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WEB_ID_RE = /^web:([1-9]\d{0,17})$/;
const notFound = () => new NotFoundException({ code: 'not_found', message: { ar: 'هذا الجهاز غير موجود.', en: 'Device not found.' } });

interface WebFamily {
  id: number;
  familyId: string;
  createdAt: Date;
  lastSeenAt: Date;
}

/** The family of a web caller's refresh cookie (any state); null without one. */
export async function familyOfRefreshToken(conn: TenantConn, userId: number, token: string | null): Promise<string | null> {
  if (!token) return null;
  const [r] = await conn.select({ familyId: userSessions.familyId }).from(userSessions)
    .where(and(eq(userSessions.tokenHash, hashToken(token)), eq(userSessions.userId, userId))).limit(1);
  return r?.familyId ?? null;
}

/** The user's live web families (a live refresh row), with their first and newest rows. */
function liveWebFamilies(conn: TenantConn, userId: number): Promise<WebFamily[]> {
  return rows<WebFamily>(conn, sql`
    select max(s.id)::int as id, s.family_id as "familyId", min(s.created_at) as "createdAt", max(s.created_at) as "lastSeenAt"
    from user_sessions s
    where s.user_id = ${userId} and s.client = 'web' and s.family_id in (
      select l.family_id from user_sessions l where l.user_id = ${userId} and l.client = 'web' and l.revoked_at is null and l.expires_at > now())
    group by s.family_id`);
}

const iso = (d: Date | string): string => (d instanceof Date ? d : new Date(d)).toISOString();

/** GET DEVICE_PATHS.mine / DEVICE_PATHS.user(id): newest use first. */
export async function listStaffDevices(conn: TenantConn, userId: number, currentFamily: string | null): Promise<StaffDeviceDto[]> {
  const [web, app] = await Promise.all([liveWebFamilies(conn, userId), listedDevicesOf(conn, userId)]);
  const out: (StaffDeviceDto & { at: number })[] = [
    ...web.map((w) => ({
      id: `web:${w.id}`, kind: 'web' as const, label: null, platform: null, appVersion: null, mode: null, push: false,
      createdAt: iso(w.createdAt), lastSeenAt: iso(w.lastSeenAt), current: w.familyId === currentFamily, at: new Date(w.lastSeenAt).getTime(),
    })),
    ...app.map((d) => ({
      id: d.publicId, kind: 'app' as const, label: d.label, platform: d.platform, appVersion: d.appVersion, mode: d.mode,
      push: d.pushToken !== null && d.pushEnabled, createdAt: iso(d.createdAt), lastSeenAt: iso(d.lastSeenAt), current: d.familyId === currentFamily,
      at: d.lastSeenAt.getTime(),
    })),
  ];
  return out.sort((a, b) => b.at - a.at).map(({ at: _at, ...dto }) => dto);
}

/** invalidateUserCache once committed (the streams re-check the final state). */
function invalidateLater(userId: number): void {
  const tenantId = currentTenant().id;
  const run = () => invalidateUserCache(tenantId, userId);
  if (!queueAfterCommit(run)) run();
}

/** DELETE one of the user's devices / web sessions by its list id. */
export async function revokeStaffDevice(userId: number, id: string, reason: DeviceRevokeReason = 'admin'): Promise<void> {
  const now = new Date();
  await runInTx(async (tx) => {
    const store = appSessionStore(tx);
    const web = WEB_ID_RE.exec(id);
    if (web) {
      const [s] = await tx.select({ familyId: userSessions.familyId }).from(userSessions)
        .where(and(eq(userSessions.id, Number(web[1])), eq(userSessions.userId, userId), eq(userSessions.client, 'web'))).limit(1);
      if (!s) throw notFound();
      await store.revokeFamily(s.familyId, now, reason);
    } else if (UUID_RE.test(id)) {
      const d = await liveDeviceByPublicId(tx, userId, id);
      if (!d) throw notFound();
      await store.revokeFamily(d.familyId, now, reason);
    } else {
      throw notFound();
    }
    invalidateLater(userId);
  });
}

/** «تسجيل الخروج من الأجهزة الأخرى»: every live family of the user but `keepFamily` (web and app). */
export async function revokeOtherDevices(userId: number, keepFamily: string | null): Promise<void> {
  const now = new Date();
  await runInTx(async (tx) => {
    const store = appSessionStore(tx);
    const families = new Set<string>();
    for (const w of await liveWebFamilies(tx, userId)) families.add(w.familyId);
    for (const d of await liveDevicesOf(tx, userId)) families.add(d.familyId);
    if (keepFamily) families.delete(keepFamily);
    for (const f of families) await store.revokeFamily(f, now, 'others');
    invalidateLater(userId);
  });
}

/** The admin's «إنهاء كل الجلسات»: every session (web and app) and device of the user. */
export async function revokeAllDevices(userId: number): Promise<void> {
  await runInTx(async (tx) => {
    await appSessionStore(tx).revokeSubject(userId, new Date(), 'admin');
    invalidateLater(userId);
  });
}
