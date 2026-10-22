/**
 * The «ECMS Pro» app's portal session primitives (P8-A2; docs/PHASE8-APPS-PLAN.md §2.1, §2.3): a sign-in (verify, link,
 * code) of a phone or code identity ON A DEVICE, inside the sign-in's transaction, after lockIdentitySessions():
 *   - the same device's older live row of the identity ends with its family (`replaced`);
 *   - a new portal_sessions family (60 days sliding, stamped with the identity's token_version) labelled «تطبيق ECMS Pro
 *     على Android» (appDeviceLabel), and its device row (portal_devices: the device id's sha256, the client's facts,
 *     180 days absolute);
 *   - the identity's 5 live families — web and app together (PORTAL_LIMITS.maxSessionsPerIdentity) — the least recently
 *     used beyond them end (`cap`, their devices with them).
 * The answer is MobilePortalAuthResponse: an `m:p:` access token (fam + dev), the body refresh token, its expiry (the
 * sooner of the sliding and the absolute one), the device's public id.
 */
import {
  MOBILE_LIMITS, PORTAL_LIMITS, appDeviceLabel, formatMobileClient, type DeviceInfo, type Lang, type MobilePlatform, type MobilePortalAuthResponse,
} from '@ecms/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { RefreshTokens, newFamilyId, type IssuedToken, type SessionMeta } from '../../../auth/refresh-tokens.js';
import { ctx } from '../../../core/tenancy/tenant-context.js';
import { portalDevices } from '../../../db/tenant.schema.js';
import type { TenantConn } from '../../../db/types.js';
import { PORTAL_REFRESH_TTL_MS } from '../../contracts.js';
import type { PortalTokens } from '../../portal-token.js';
import { portalMe, type PortalIdentityRow } from '../identities.js';
import { PortalSessionStore, enforceSessionCap } from '../sessions.js';

const DAY_MS = 24 * 3600_000;

/** sha256 hex of a slot's device id (the same as the staff side's). */
export const portalDeviceHash = (deviceId: string): string => createHash('sha256').update(deviceId, 'utf8').digest('hex');

export interface PortalDeviceFacts {
  deviceHash: string;
  platform: MobilePlatform;
  appVersion: string;
  build: number | null;
  osVersion: string | null;
  label: string | null;
}

/** A sign-in's device facts: the body's DeviceInfo, the client header's first. */
export function portalDeviceFacts(info: DeviceInfo): PortalDeviceFacts {
  const client = ctx().app?.client;
  return {
    deviceHash: portalDeviceHash(info.id), platform: info.platform, appVersion: client?.version ?? info.appVersion, build: client?.build ?? info.build,
    osVersion: client?.osVersion ?? info.osVersion, label: info.label?.trim() || null,
  };
}

/** The portal's session store for the app (`lock`: find() takes the identity's session lock — `tx` a transaction). */
export const portalAppStore = (tx: TenantConn, now: Date, lock: boolean): PortalSessionStore => new PortalSessionStore(tx, ctx().lang, () => now, lock);

/** The portal app's RefreshTokens: 60 days sliding; `refresh` adds the 120 s grace with one live row per family. */
export function portalAppRefreshTokens(store: PortalSessionStore, now: Date, refresh = false): RefreshTokens {
  return new RefreshTokens(store, () => now, PORTAL_REFRESH_TTL_MS, refresh ? { reuseGraceMs: MOBILE_LIMITS.reuseGraceMs, singleLive: true } : {});
}

/** The meta of an app sign-in's session row: the address, the client header (its HMAC) and the app's label. */
export function portalAppMeta(ip: string | null | undefined, platform: MobilePlatform, lang: Lang): SessionMeta {
  const client = ctx().app?.client;
  return { ip: ip ?? null, userAgent: client ? formatMobileClient(client) : null, deviceLabel: appDeviceLabel(platform, lang) };
}

export interface StartedPortalDevice {
  refresh: IssuedToken;
  device: { id: number; publicId: string; hardExpiresAt: Date };
}

/** A new app device of `identity` (inside `tx`, the identity's session lock held). */
export async function startPortalDevice(
  tx: TenantConn, identity: PortalIdentityRow, facts: PortalDeviceFacts, meta: SessionMeta, now: Date,
): Promise<StartedPortalDevice> {
  const rt = portalAppRefreshTokens(portalAppStore(tx, now, false), now);
  // the same device signing in again: its older family ends (`replaced`)
  const same = await tx.select({ familyId: portalDevices.familyId }).from(portalDevices)
    .where(and(eq(portalDevices.identityId, identity.id), eq(portalDevices.deviceHash, facts.deviceHash), isNull(portalDevices.revokedAt)));
  for (const d of same) await rt.revokeFamily(d.familyId, 'replaced');
  const refresh = await rt.issue(identity.id, meta, newFamilyId(identity.tokenVersion));
  await enforceSessionCap(tx, identity.id, refresh.familyId, now);
  const hardExpiresAt = new Date(now.getTime() + MOBILE_LIMITS.portal.hardCapDays * DAY_MS);
  const [row] = await tx.insert(portalDevices).values({
    identityId: identity.id, familyId: refresh.familyId, deviceHash: facts.deviceHash, platform: facts.platform, appVersion: facts.appVersion,
    build: facts.build, osVersion: facts.osVersion, label: facts.label, hardExpiresAt, createdAt: now, lastSeenAt: now,
  }).returning({ id: portalDevices.id, publicId: portalDevices.publicId });
  return { refresh, device: { id: row!.id, publicId: row!.publicId, hardExpiresAt } };
}

/** MobilePortalAuthResponse; sets ctx().device. */
export async function mobilePortalResponse(
  tokens: PortalTokens, tenantId: number, identity: Pick<PortalIdentityRow, 'id' | 'tokenVersion' | 'phoneE164' | 'lang' | 'acceptedNoticeVersion'>,
  followCount: number, s: StartedPortalDevice,
): Promise<MobilePortalAuthResponse> {
  const accessToken = await tokens.sign(tenantId, { identityId: identity.id, tokenVersion: identity.tokenVersion, familyId: s.refresh.familyId, devicePublicId: s.device.publicId });
  ctx().device = { kind: 'portal', id: s.device.id, publicId: s.device.publicId, mode: null, familyId: s.refresh.familyId };
  const expires = Math.min(s.refresh.expiresAt.getTime(), s.device.hardExpiresAt.getTime());
  return {
    accessToken, expiresIn: PORTAL_LIMITS.accessTtlSec, me: portalMe(identity, followCount),
    refreshToken: s.refresh.token, refreshExpiresAt: new Date(expires).toISOString(), device: { id: s.device.publicId },
  };
}
