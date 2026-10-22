/**
 * The «ECMS Pro» app's staff sign-in (P8-A1; docs/PHASE8-APPS-PLAN.md §2.1, §2.2, §2.5): body tokens instead of the
 * web's cookie (D4 — the cookie endpoints stay untouched), each refresh family bound to ONE device row
 * (`staff_devices`), the device id's sha256 checked on every refresh.
 *
 *   login   AuthService.authenticate (the lockout, the dummy hash, an inactive account) → a kiosk-only account is 409
 *           pairing_required (kiosks pair) → in ONE transaction (the user's row locked, so two sign-ins of a user never
 *           race the cap): the same device's older live row ends (`replaced`), the least recently seen devices beyond
 *           the cap end (`cap`: 5 live per user, 20 per kiosk user), a new family (`client = 'app'`, stamped with the
 *           token_version) and its device (180 days absolute; a kiosk 365).
 *   refresh the family's device must exist (a web family never refreshes here: refresh_invalid), be live and be THIS
 *           device (another id → the family and the device end: 401 device_mismatch); its absolute cap passed →
 *           401 refresh_expired; then RefreshTokens with `{reuseGraceMs: 120 s, singleLive}` (reuse outside the grace →
 *           the family and the device end: refresh_reused); the user inactive or the family older than the user's
 *           token_version → refresh_invalid. Touches last_seen_at and the app's version facts.
 *   logout  the family and its device end (`logout`; another device id: `mismatch`); 204 whatever the token was.
 *   pair    a kiosk pairing code (auth/mobile/kiosk-pairing.ts): unused, unexpired, under 5 failures, its user still an
 *           active kiosk-only account (else a failure is counted) → the kiosk device (mode `kiosk`) like a login.
 * Every answer is MobileAuthResponse: the `m:t:` access token (claims fam + dev), the body refresh token, its expiry (the
 * sooner of the sliding 30 days and the device's absolute cap), the device's public id and mode.
 */
import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { MOBILE_ERRORS, MOBILE_LIMITS, isKioskOnly, type DeviceInfo, type DeviceMode, type DeviceRevokeReason, type MobileAuthResponse } from '@ecms/shared';
import { tableError } from '../../core/http/errors.js';
import { ctx, currentTenant, runInTx, tdb, type AuthUser } from '../../core/tenancy/tenant-context.js';
import { devicePairings, staffDevices } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { TenantAccounts } from '../accounts.js';
import { AuthService } from '../auth.service.js';
import { hashToken, isStaleFamily, type SessionMeta } from '../refresh-tokens.js';
import type { TenantSessionStore } from '../session-stores.js';
import { TokenService } from '../token.service.js';
import { invalidateUserCache } from '../user-cache.js';
import { appRefreshTokens, appSessionStore, mobileAuthResponse, startStaffDevice, type StartedDevice } from './app-session.js';
import { pairingCodeHash } from './kiosk-pairing.js';
import { deviceHashOf, deviceOfFamily, type StaffDeviceRow } from './staff-devices.js';

export { appSessionMeta } from './app-session.js';
const SESSION_ENDED = { ar: 'انتهت الجلسة. سجّل الدخول مرة أخرى.', en: 'Your session ended, please sign in again' };
const DISABLED = { ar: 'هذا الحساب موقوف. تواصل مع إدارة المركز.', en: 'This account is disabled' };

const sessionEnded = (code: 'refresh_invalid' | 'refresh_reused'): UnauthorizedException => new UnauthorizedException({ code, message: SESSION_ENDED });

@Injectable()
export class MobileAuthService {
  constructor(private readonly auth: AuthService, private readonly tokens: TokenService) {}

  /** POST MOBILE_PATHS.staff.login */
  async login(login: string, password: string, info: DeviceInfo, meta: SessionMeta): Promise<MobileAuthResponse> {
    const accounts = this.accounts();
    const account = await this.auth.authenticate(accounts, login, password);
    const user = await accounts.loadAuthUser(account.id);
    if (!user) throw new ForbiddenException({ code: 'account_disabled', message: DISABLED });
    if (isKioskOnly(user)) throw tableError(MOBILE_ERRORS, 'pairing_required');
    const started = await runInTx((tx) => this.startDevice(tx, user, info, 'staff', meta));
    return this.respond(user, started);
  }

  /** POST MOBILE_PATHS.staff.refresh */
  async refresh(refreshToken: string, deviceId: string, meta: SessionMeta): Promise<MobileAuthResponse> {
    const db = tdb();
    const now = new Date();
    const store = appSessionStore(db);
    const session = await store.find(hashToken(refreshToken));
    if (!session) throw sessionEnded('refresh_invalid');
    const device = await deviceOfFamily(db, session.familyId);
    // a web family never refreshes through the app's endpoint; an ended device stays ended
    if (!device || device.userId !== session.subjectId || device.revokedAt) throw sessionEnded('refresh_invalid');
    if (device.deviceHash !== deviceHashOf(deviceId)) {
      await this.end(store, device, now, 'mismatch');
      throw tableError(MOBILE_ERRORS, 'device_mismatch');
    }
    if (device.hardExpiresAt.getTime() <= now.getTime()) {
      await this.end(store, device, now, 'expired');
      throw tableError(MOBILE_ERRORS, 'refresh_expired');
    }
    const r = await appRefreshTokens(db, now).rotate(refreshToken, meta);
    if (!r.ok) {
      if (r.reason === 'expired') {
        await this.end(store, device, now, 'expired');
        throw tableError(MOBILE_ERRORS, 'refresh_expired');
      }
      if (r.reason === 'reused') {
        // RefreshTokens already ended the family and its device (`reuse`); the user's streams re-check
        invalidateUserCache(currentTenant().id, device.userId);
        throw sessionEnded('refresh_reused');
      }
      throw sessionEnded('refresh_invalid');
    }
    const user = await this.accounts().loadAuthUser(r.subjectId);
    if (!user) {
      await this.end(store, device, now, 'deactivated');
      throw sessionEnded('refresh_invalid');
    }
    if (isStaleFamily(r.familyId, user.tokenVersion)) {
      // signed in before a password reset / credential change: that sign-in is over
      await this.end(store, device, now, 'token_version');
      throw sessionEnded('refresh_invalid');
    }
    if (device.mode === 'kiosk' && !isKioskOnly(user)) {
      // a kiosk tablet whose account is no longer kiosk-only (a role edit widened it; P8-Q): pair it again once it is
      await this.end(store, device, now, 'token_version');
      throw sessionEnded('refresh_invalid');
    }
    const client = ctx().app?.client;
    await db.update(staffDevices).set({
      lastSeenAt: now, ...(client ? { appVersion: client.version, build: client.build, osVersion: client.osVersion } : {}),
    }).where(and(eq(staffDevices.id, device.id), isNull(staffDevices.revokedAt)));
    return this.respond(user, { refresh: r, device: { id: device.id, publicId: device.publicId, mode: device.mode, hardExpiresAt: device.hardExpiresAt } });
  }

  /** POST MOBILE_PATHS.staff.logout — 204 whatever the token (an unknown or a web family's token changes nothing). */
  async logout(refreshToken: string, deviceId: string): Promise<void> {
    const db = tdb();
    const store = appSessionStore(db);
    const session = await store.find(hashToken(refreshToken));
    if (!session) return;
    const device = await deviceOfFamily(db, session.familyId);
    if (!device || device.userId !== session.subjectId) return;
    await this.end(store, device, new Date(), device.deviceHash === deviceHashOf(deviceId) ? 'logout' : 'mismatch');
  }

  /** POST MOBILE_PATHS.staff.pair — the kiosk tablet (§2.5). */
  async pair(code: string, info: DeviceInfo, meta: SessionMeta): Promise<MobileAuthResponse> {
    const tenant = currentTenant();
    const now = new Date();
    const out = await runInTx(async (tx): Promise<{ user: AuthUser; started: StartedDevice } | null> => {
      const [p] = await tx.select().from(devicePairings).where(eq(devicePairings.codeHash, pairingCodeHash(code))).for('update').limit(1);
      if (!p || p.usedAt || p.expiresAt.getTime() <= now.getTime() || p.failures >= MOBILE_LIMITS.pairing.failuresPerPairing) return null;
      const user = await new TenantAccounts(tx, tenant).loadAuthUser(p.userId);
      if (!user || !isKioskOnly(user)) {
        // the code is right but its account no longer an active kiosk-only one: a failure of this pairing (5 end it)
        await tx.update(devicePairings).set({ failures: sql`${devicePairings.failures} + 1` }).where(eq(devicePairings.id, p.id));
        return null;
      }
      const started = await this.startDevice(tx, user, info, 'kiosk', meta);
      await tx.update(devicePairings).set({ usedAt: now, deviceId: started.device.id }).where(eq(devicePairings.id, p.id));
      return { user, started };
    });
    if (!out) throw tableError(MOBILE_ERRORS, 'pairing_invalid');
    return this.respond(out.user, out.started);
  }

  /** A new device of this sign-in: the body's DeviceInfo, the client header's facts first. */
  private startDevice(tx: TenantConn, user: AuthUser, info: DeviceInfo, mode: DeviceMode, meta: SessionMeta): Promise<StartedDevice> {
    const client = ctx().app?.client;
    return startStaffDevice(tx, user, {
      deviceHash: deviceHashOf(info.id), platform: info.platform, appVersion: client?.version ?? info.appVersion, build: client?.build ?? info.build,
      osVersion: client?.osVersion ?? info.osVersion, label: info.label?.trim() || null,
    }, mode, meta);
  }

  /** End a device's family and the device (one reason), then the user's streams re-check. */
  private async end(store: TenantSessionStore, device: StaffDeviceRow, now: Date, reason: DeviceRevokeReason): Promise<void> {
    await store.revokeFamily(device.familyId, now, reason);
    invalidateUserCache(currentTenant().id, device.userId);
  }

  private respond(user: AuthUser, s: Pick<StartedDevice, 'refresh' | 'device'>): Promise<MobileAuthResponse> {
    return mobileAuthResponse(this.tokens, user, s);
  }

  private accounts(): TenantAccounts {
    const c = ctx();
    return new TenantAccounts(c.tx ?? tdb(), currentTenant());
  }
}
