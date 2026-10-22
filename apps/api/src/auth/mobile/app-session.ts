/**
 * The «ECMS Pro» app's staff session primitives (P8-A1), shared by the app's sign-ins (mobile-auth.service.ts: login,
 * pair) and a password change made FROM the app (auth.service.ts changePassword: the caller's device continues on a new
 * family). Plain functions (no DI), so AuthService and MobileAuthService both use them without a cycle.
 *
 * startStaffDevice — inside the caller's transaction: the user's row locked (FOR NO KEY UPDATE: a concurrent session
 * insert's foreign key still passes), the same device's older live row ends (`replaced`), the least recently seen live
 * devices beyond the cap end (`cap`: 5 per user, 20 per kiosk user), a new family (`client = 'app'`, stamped with the
 * token_version, 30 days sliding) and its device row (180 days absolute, a kiosk 365 — or the given cap).
 */
import { eq } from 'drizzle-orm';
import { MOBILE_LIMITS, formatMobileClient, type DeviceMode, type MobileAuthResponse, type MobilePlatform } from '@ecms/shared';
import { ctx, currentTenant, queueAfterCommit, tdb, type AuthUser } from '../../core/tenancy/tenant-context.js';
import { staffDevices, users } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { TenantAccounts } from '../accounts.js';
import { RefreshTokens, newFamilyId, type IssuedToken, type SessionMeta } from '../refresh-tokens.js';
import { TenantSessionStore } from '../session-stores.js';
import { ACCESS_TTL_SEC, type TokenService } from '../token.service.js';
import { invalidateUserCache } from '../user-cache.js';
import { liveDevicesOf, liveDevicesWithHash } from './staff-devices.js';

export const DAY_MS = 24 * 3600_000;

/** The app's sessions: user_sessions rows marked `client = 'app'`; revoking a family ends its device. */
export const appSessionStore = (conn: TenantConn): TenantSessionStore => new TenantSessionStore(conn, { client: 'app' });
/** RefreshTokens for the app's refresh: 30 days sliding, the 120 s grace with one live row per family. */
export const appRefreshTokens = (conn: TenantConn, now: Date): RefreshTokens =>
  new RefreshTokens(appSessionStore(conn), () => now, MOBILE_LIMITS.staff.refreshTtlDays * DAY_MS, { reuseGraceMs: MOBILE_LIMITS.reuseGraceMs, singleLive: true });

/** What a device row is made of (a sign-in's DeviceInfo + the client header, or the previous row on a password change). */
export interface DeviceFacts {
  deviceHash: string;
  platform: MobilePlatform;
  appVersion: string;
  build: number | null;
  osVersion: string | null;
  label: string | null;
}

export interface StartedDevice {
  refresh: IssuedToken;
  device: { id: number; publicId: string; mode: DeviceMode; hardExpiresAt: Date };
  /** older devices this sign-in ended (the same device, the cap) */
  ended: number;
}

/** A new device and its family, inside the caller's transaction (the rules in the header). */
export async function startStaffDevice(
  tx: TenantConn, user: AuthUser, facts: DeviceFacts, mode: DeviceMode, meta: SessionMeta, hardExpiresAt?: Date,
): Promise<StartedDevice> {
  const now = new Date();
  const limits = mode === 'kiosk' ? MOBILE_LIMITS.kiosk : MOBILE_LIMITS.staff;
  const store = appSessionStore(tx);
  await tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for('no key update');
  let ended = 0;
  for (const d of await liveDevicesWithHash(tx, user.id, facts.deviceHash)) {
    await store.revokeFamily(d.familyId, now, 'replaced');
    ended++;
  }
  const live = await liveDevicesOf(tx, user.id);
  for (const d of live.slice(Math.max(0, limits.maxLiveDevices - 1))) {
    await store.revokeFamily(d.familyId, now, 'cap');
    ended++;
  }
  const refresh = await new RefreshTokens(store, () => now, limits.refreshTtlDays * DAY_MS).issue(user.id, meta, newFamilyId(user.tokenVersion));
  const hard = hardExpiresAt ?? new Date(now.getTime() + limits.hardCapDays * DAY_MS);
  const [row] = await tx.insert(staffDevices).values({
    userId: user.id, familyId: refresh.familyId, deviceHash: facts.deviceHash, mode, platform: facts.platform, appVersion: facts.appVersion,
    build: facts.build, osVersion: facts.osVersion, label: facts.label, hardExpiresAt: hard, createdAt: now, lastSeenAt: now,
  }).returning({ id: staffDevices.id, publicId: staffDevices.publicId });
  if (ended) invalidateUserAfterCommit(currentTenant().id, user.id);
  return { refresh, device: { id: row!.id, publicId: row!.publicId, mode, hardExpiresAt: hard }, ended };
}

/** MobileAuthResponse for a started (or refreshed) device; sets ctx().user and ctx().device. */
export async function mobileAuthResponse(tokens: TokenService, user: AuthUser, s: Pick<StartedDevice, 'refresh' | 'device'>): Promise<MobileAuthResponse> {
  const c = ctx();
  const tenant = currentTenant();
  const accessToken = await tokens.signMobileAccess(user.id, user.tokenVersion, tenant.id, s.refresh.familyId, s.device.publicId);
  c.user = user;
  c.device = { kind: 'staff', id: s.device.id, publicId: s.device.publicId, mode: s.device.mode, familyId: s.refresh.familyId };
  const expires = Math.min(s.refresh.expiresAt.getTime(), s.device.hardExpiresAt.getTime());
  return {
    accessToken, expiresIn: ACCESS_TTL_SEC, user: await new TenantAccounts(c.tx ?? tdb(), tenant).sessionUser(user),
    refreshToken: s.refresh.token, refreshExpiresAt: new Date(expires).toISOString(), device: { id: s.device.publicId, mode: s.device.mode },
  };
}

/** The meta of an app session row: the address and the app's client header (never the device id). */
export function appSessionMeta(ip: string | undefined | null): SessionMeta {
  const client = ctx().app?.client;
  return { ip: ip ?? null, userAgent: client ? formatMobileClient(client) : null };
}

/** invalidateUserCache once the transaction committed (now when none is open): the streams re-check sees the committed state. */
export function invalidateUserAfterCommit(tenantId: number, userId: number): void {
  const run = () => invalidateUserCache(tenantId, userId);
  if (!queueAfterCommit(run)) run();
}
