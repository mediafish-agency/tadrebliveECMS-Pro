/**
 * Login / refresh / logout / me / change-password for whichever host the request is on
 * (center users on a center host, platform admins on the platform host).
 */
import { ForbiddenException, HttpException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { AuthResponse, SessionUser } from '@ecms/shared';
import { eq } from 'drizzle-orm';
import { ctx, currentUser, runInTx, type AuthUser } from '../core/tenancy/tenant-context.js';
import { staffDevices } from '../db/tenant.schema.js';
import { accountsFor, type Account, type AccountRepo } from './accounts.js';
import { appSessionMeta, mobileAuthResponse, startStaffDevice } from './mobile/app-session.js';
import { deviceOfFamily, type StaffDeviceRow } from './mobile/staff-devices.js';
import { hashPassword, verifyPassword } from './password.js';
import { RefreshTokens, isStaleFamily, newFamilyId, type IssuedToken, type SessionMeta } from './refresh-tokens.js';
import { ACCESS_TTL_SEC, TokenService } from './token.service.js';
import { platformSignInStep } from './totp.service.js';
import { invalidatePlatformAdminCache, invalidateUserCache } from './user-cache.js';

export interface AuthResult {
  response: AuthResponse;
  refresh: IssuedToken;
}

const MSG = {
  badCredentials: { ar: 'رقم المحمول أو اسم المستخدم أو كلمة المرور غير صحيح', en: 'Wrong login or password' },
  locked: { ar: 'تم إيقاف الحساب مؤقتًا بسبب تكرار المحاولات الخاطئة. حاول مرة أخرى بعد ربع ساعة.', en: 'Too many failed attempts, try again in 15 minutes' },
  disabled: { ar: 'هذا الحساب موقوف. تواصل مع إدارة المركز.', en: 'This account is disabled' },
  sessionEnded: { ar: 'انتهت الجلسة. سجّل الدخول مرة أخرى.', en: 'Your session ended, please sign in again' },
  wrongCurrent: { ar: 'كلمة المرور الحالية غير صحيحة', en: 'Current password is wrong' },
};

let dummyHash: Promise<string> | null = null;

@Injectable()
export class AuthService {
  constructor(private readonly tokens: TokenService) {}

  /**
   * `totp`: platform staff with two-step verification (A4) send the code (or a recovery code) with the password; without
   * it they get 401 totp_required once the password is right (no session, nothing counted). Center users never.
   */
  async login(login: string, password: string, meta: SessionMeta, totp?: string | null): Promise<AuthResult> {
    const accounts = accountsFor(ctx());
    const account = await this.authenticate(accounts, login, password, totp);
    return this.startSession(accounts, account, meta);
  }

  /**
   * The password check of every sign-in (the web's login, the «ECMS Pro» app's — Phase 8, auth/mobile): the dummy hash
   * for an unknown login, the lockout, the failure count, an inactive account, the platform's second step; the
   * account's failures reset on success. No session is started here.
   */
  async authenticate(accounts: AccountRepo, login: string, password: string, totp?: string | null): Promise<Account> {
    const account = await accounts.findForLogin(login);
    if (!account) {
      // same work as a real check so response time does not reveal which logins exist
      await verifyPassword(password, await (dummyHash ??= hashPassword('not-a-real-password')));
      throw this.badCredentials();
    }
    if (account.lockedUntil && account.lockedUntil.getTime() > Date.now()) throw this.locked(account.lockedUntil);
    if (!(await verifyPassword(password, account.passwordHash))) {
      const { lockedUntil } = await accounts.recordFailure(account.id);
      if (lockedUntil && lockedUntil.getTime() > Date.now()) throw this.locked(lockedUntil);
      throw this.badCredentials();
    }
    if (!account.active) throw new ForbiddenException({ code: 'account_disabled', message: MSG.disabled });
    // the second step: failures are counted in the account's row, success only resets the counter below
    if (accounts.kind === 'platform' && account.totpEnabled) await platformSignInStep(account.id, totp);
    await accounts.recordSuccess(account.id);
    return account;
  }

  async refresh(token: string | null, meta: SessionMeta): Promise<AuthResult> {
    if (!token) throw this.sessionEnded('refresh_missing');
    const accounts = accountsFor(ctx());
    const refresh = new RefreshTokens(accounts.sessions());
    const r = await refresh.rotate(token, meta);
    if (!r.ok) throw this.sessionEnded(r.reason === 'reused' ? 'refresh_reused' : 'refresh_invalid');
    const user = await accounts.loadAuthUser(r.subjectId);
    if (!user) {
      await refresh.revokeAll(r.subjectId, 'deactivated');
      throw this.sessionEnded('refresh_invalid');
    }
    if (isStaleFamily(r.familyId, user.tokenVersion)) {
      // signed in before a password reset / credential change: that login is over
      await refresh.revokeFamily(r.familyId);
      throw this.sessionEnded('refresh_invalid');
    }
    return this.respond(accounts, user, { token: r.token, expiresAt: r.expiresAt, familyId: r.familyId });
  }

  async logout(token: string | null): Promise<void> {
    if (!token) return;
    await new RefreshTokens(accountsFor(ctx()).sessions()).revoke(token);
  }

  async me(): Promise<SessionUser> {
    return accountsFor(ctx()).sessionUser(currentUser());
  }

  /** Verifies the current password, rotates every session and returns a fresh one for this device. */
  async changePassword(current: string, next: string, meta: SessionMeta): Promise<AuthResult> {
    const c = ctx();
    const me = currentUser();
    const accounts = accountsFor(c);
    const account = await accounts.findById(me.id);
    if (!account || !(await verifyPassword(current, account.passwordHash))) {
      throw new HttpException({ statusCode: 422, code: 'validation', message: MSG.wrongCurrent, issues: [{ path: 'current', code: 'wrong_password' }] }, 422);
    }
    // Phase 8 (P8-A1): the «ECMS Pro» app's caller (an `m:t:` token) continues on its device — read before it ends
    const appDevice = c.device?.kind === 'staff' && c.tenant ? await deviceOfFamily(c.tx ?? c.db!, c.device.familyId) : null;
    await accounts.setPassword(me.id, await hashPassword(next));
    // every session ends — the app devices too (Phase 8: reason `password`); this device gets a new session below
    await new RefreshTokens(accounts.sessions()).revokeAll(me.id, 'password');
    const fresh = await accounts.findById(me.id);
    if (!fresh) throw this.sessionEnded('refresh_invalid');
    const result = appDevice ? await this.continueAppDevice(accounts, appDevice, meta) : await this.startSession(accounts, fresh, meta);
    // after this device's new session exists: listeners (the live notification streams) see the final state
    this.invalidate(accounts, me.id);
    return result;
  }

  /**
   * Phase 8 (P8-A1): a password changed FROM the app — the caller's device continues on a NEW app family and device row
   * (the same device hash, facts and absolute cap; the old row ended `password` with every other session). The answer
   * is a MobileAuthResponse: the controller hands it over in the body, never as a cookie.
   */
  private async continueAppDevice(accounts: AccountRepo, old: StaffDeviceRow, meta: SessionMeta): Promise<AuthResult> {
    const user = await accounts.loadAuthUser(old.userId);
    if (!user) throw new ForbiddenException({ code: 'account_disabled', message: MSG.disabled });
    const started = await runInTx(async (tx) => {
      const [facts] = await tx.select({ platform: staffDevices.platform, appVersion: staffDevices.appVersion, build: staffDevices.build, osVersion: staffDevices.osVersion, label: staffDevices.label })
        .from(staffDevices).where(eq(staffDevices.id, old.id)).limit(1);
      return startStaffDevice(tx, user, { deviceHash: old.deviceHash, ...facts! }, old.mode, appSessionMeta(meta.ip), old.hardExpiresAt);
    });
    return { response: await mobileAuthResponse(this.tokens, user, started), refresh: started.refresh };
  }

  private async startSession(accounts: AccountRepo, account: Account, meta: SessionMeta): Promise<AuthResult> {
    const user = await accounts.loadAuthUser(account.id);
    if (!user) throw new ForbiddenException({ code: 'account_disabled', message: MSG.disabled });
    const refresh = await new RefreshTokens(accounts.sessions()).issue(account.id, meta, newFamilyId(user.tokenVersion));
    return this.respond(accounts, user, refresh);
  }

  private async respond(accounts: AccountRepo, user: AuthUser, refresh: IssuedToken): Promise<AuthResult> {
    const accessToken = await this.tokens.signAccess(user.id, user.tokenVersion, accounts.audience);
    ctx().user = user;
    return { response: { accessToken, expiresIn: ACCESS_TTL_SEC, user: await accounts.sessionUser(user) }, refresh };
  }

  private invalidate(accounts: AccountRepo, userId: number): void {
    if (accounts.cacheScope === 'platform') invalidatePlatformAdminCache(userId);
    else invalidateUserCache(accounts.cacheScope, userId);
  }

  private badCredentials(): UnauthorizedException {
    return new UnauthorizedException({ code: 'invalid_credentials', message: MSG.badCredentials });
  }

  private locked(until: Date): HttpException {
    return new HttpException({ statusCode: 429, code: 'account_locked', message: MSG.locked, details: { until: until.toISOString() } }, 429);
  }

  private sessionEnded(code: string): UnauthorizedException {
    return new UnauthorizedException({ code, message: MSG.sessionEnded });
  }
}
