/**
 * Account repositories: one shape for center users (center DB) and platform admins (control plane),
 * so login / refresh / guards are written once. Pick one with accountsFor(ctx()).
 */
import { UnauthorizedException } from '@nestjs/common';
import { e164ToLocal, isPlatformRole, normalizeEgMobile, normalizeUserSettings, platformPermsFor, type SessionUser, type UserSettings } from '@ecms/shared';
import { eq, or, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { platformAdmins } from '../db/platform.schema.js';
import { roles, userRoles, userSettings, users } from '../db/tenant.schema.js';
import type { PlatformConn, TenantConn, TenantRecord } from '../db/types.js';
import type { AuthUser, ReqCtx } from '../core/tenancy/tenant-context.js';
import { PlatformSessionStore, TenantSessionStore } from './session-stores.js';
import type { RefreshStore } from './refresh-tokens.js';
import type { CacheScope } from './user-cache.js';

export const MAX_FAILED_LOGINS = 10;
export const LOCK_MINUTES = 15;

export interface Account {
  id: number;
  passwordHash: string;
  active: boolean;
  lockedUntil: Date | null;
  tokenVersion: number;
  /** platform staff: two-step verification is on (Phase 2, A4: auth/totp.service.ts); center users never have it */
  totpEnabled?: boolean;
}

export interface AccountRepo {
  readonly kind: 'tenant' | 'platform';
  /** JWT audience for this host: 'platform' | 't:<tenantId>' */
  readonly audience: string;
  readonly cacheScope: CacheScope;
  findForLogin(login: string): Promise<Account | null>;
  findById(id: number): Promise<Account | null>;
  /** Count a failed password; locks the account for LOCK_MINUTES at MAX_FAILED_LOGINS. */
  recordFailure(id: number): Promise<{ lockedUntil: Date | null }>;
  recordSuccess(id: number): Promise<void>;
  /** Store a new hash and bump token_version (invalidates every access token). */
  setPassword(id: number, hash: string): Promise<void>;
  /** Uncached principal for guards; null when missing or inactive. */
  loadAuthUser(id: number): Promise<AuthUser | null>;
  sessionUser(user: AuthUser): Promise<SessionUser>;
  sessions(): RefreshStore;
}

const failureSet = (failed: { failedLogins: PgColumn }) => ({
  failedLogins: sql`case when ${failed.failedLogins} + 1 >= ${MAX_FAILED_LOGINS} then 0 else ${failed.failedLogins} + 1 end`,
  lockedUntil: sql`case when ${failed.failedLogins} + 1 >= ${MAX_FAILED_LOGINS} then now() + make_interval(mins => ${LOCK_MINUTES}) else null end`,
});

/* ------------------------------------------------------------------ center users */
export class TenantAccounts implements AccountRepo {
  readonly kind = 'tenant' as const;
  readonly audience: string;
  readonly cacheScope: CacheScope;

  constructor(private readonly db: TenantConn, tenant: Pick<TenantRecord, 'id'>) {
    this.audience = `t:${tenant.id}`;
    this.cacheScope = tenant.id;
  }

  /** Egyptian mobile (any format → users.phone E.164 or login = local 01…) or a username (case-insensitive). */
  async findForLogin(login: string): Promise<Account | null> {
    const phone = normalizeEgMobile(login);
    const where = phone
      ? or(eq(users.phone, phone), eq(users.login, e164ToLocal(phone)))
      : sql`lower(${users.login}) = ${login.trim().toLowerCase()}`;
    const [u] = await this.db.select().from(users).where(where).limit(1);
    return u ?? null;
  }

  async findById(id: number): Promise<Account | null> {
    const [u] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return u ?? null;
  }

  async recordFailure(id: number): Promise<{ lockedUntil: Date | null }> {
    const [r] = await this.db.update(users).set(failureSet(users)).where(eq(users.id, id)).returning({ lockedUntil: users.lockedUntil });
    return { lockedUntil: r?.lockedUntil ?? null };
  }

  async recordSuccess(id: number): Promise<void> {
    await this.db.update(users).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(users.id, id));
  }

  async setPassword(id: number, hash: string): Promise<void> {
    await this.db.update(users)
      .set({ passwordHash: hash, tokenVersion: sql`${users.tokenVersion} + 1`, failedLogins: 0, lockedUntil: null, updatedAt: new Date(), updatedBy: id })
      .where(eq(users.id, id));
  }

  async loadAuthUser(id: number): Promise<AuthUser | null> {
    const [u] = await this.db.select({ id: users.id, name: users.name, isOwner: users.isOwner, teacherId: users.teacherId, tokenVersion: users.tokenVersion, active: users.active })
      .from(users).where(eq(users.id, id)).limit(1);
    if (!u || !u.active) return null;
    const rs = await this.db.select({ key: roles.key, permissions: roles.permissions })
      .from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(eq(userRoles.userId, id));
    const perms = new Set(rs.flatMap((r) => r.permissions));
    if (u.isOwner) perms.add('*');
    return { id: u.id, name: u.name, kind: 'tenant', isOwner: u.isOwner, roles: rs.map((r) => r.key), perms, teacherId: u.teacherId, tokenVersion: u.tokenVersion };
  }

  async sessionUser(user: AuthUser): Promise<SessionUser> {
    const [[u], [s]] = await Promise.all([
      this.db.select({ login: users.login, avatar: users.avatarPath }).from(users).where(eq(users.id, user.id)).limit(1),
      this.db.select().from(userSettings).where(eq(userSettings.userId, user.id)).limit(1),
    ]);
    return {
      id: user.id, name: user.name, login: u?.login ?? '', kind: 'tenant', isOwner: user.isOwner,
      roles: user.roles, perms: [...user.perms], teacherId: user.teacherId, avatar: u?.avatar ?? null, settings: normalizeUserSettings(s),
    };
  }

  sessions(): RefreshStore {
    return new TenantSessionStore(this.db);
  }
}

/* ------------------------------------------------------------------ platform admins */
export class PlatformAccounts implements AccountRepo {
  readonly kind = 'platform' as const;
  readonly audience = 'platform';
  readonly cacheScope: CacheScope = 'platform';

  constructor(private readonly db: PlatformConn) {}

  async findForLogin(login: string): Promise<Account | null> {
    const [a] = await this.db.select().from(platformAdmins).where(sql`lower(${platformAdmins.email}) = ${login.trim().toLowerCase()}`).limit(1);
    return a ?? null;
  }

  async findById(id: number): Promise<Account | null> {
    const [a] = await this.db.select().from(platformAdmins).where(eq(platformAdmins.id, id)).limit(1);
    return a ?? null;
  }

  async recordFailure(id: number): Promise<{ lockedUntil: Date | null }> {
    const [r] = await this.db.update(platformAdmins).set(failureSet(platformAdmins)).where(eq(platformAdmins.id, id)).returning({ lockedUntil: platformAdmins.lockedUntil });
    return { lockedUntil: r?.lockedUntil ?? null };
  }

  async recordSuccess(id: number): Promise<void> {
    await this.db.update(platformAdmins).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(platformAdmins.id, id));
  }

  async setPassword(id: number, hash: string): Promise<void> {
    await this.db.update(platformAdmins)
      .set({ passwordHash: hash, tokenVersion: sql`${platformAdmins.tokenVersion} + 1`, failedLogins: 0, lockedUntil: null })
      .where(eq(platformAdmins.id, id));
  }

  /**
   * The admin's role «فريق المنصة» (platform_admins.role) → its permissions (platform-perms.ts platformPermsFor):
   * `owner` holds `*` and is the only `isOwner`; an unknown role gets no permission at all (never `*`). `roles` is the
   * one role, so the console can show it.
   */
  async loadAuthUser(id: number): Promise<AuthUser | null> {
    const [a] = await this.db.select({ id: platformAdmins.id, name: platformAdmins.name, role: platformAdmins.role, tokenVersion: platformAdmins.tokenVersion, active: platformAdmins.active })
      .from(platformAdmins).where(eq(platformAdmins.id, id)).limit(1);
    if (!a || !a.active) return null;
    const role = isPlatformRole(a.role) ? a.role : null;
    return {
      id: a.id, name: a.name, kind: 'platform', isOwner: role === 'owner', roles: role ? [role] : [], perms: new Set(platformPermsFor(role)),
      teacherId: null, tokenVersion: a.tokenVersion,
    };
  }

  async sessionUser(user: AuthUser): Promise<SessionUser> {
    const [a] = await this.db.select({ email: platformAdmins.email, settings: platformAdmins.settings }).from(platformAdmins).where(eq(platformAdmins.id, user.id)).limit(1);
    return {
      id: user.id, name: user.name, login: a?.email ?? '', kind: 'platform', isOwner: user.isOwner, roles: user.roles,
      perms: [...user.perms], teacherId: null, avatar: null, settings: normalizeUserSettings(a?.settings as Partial<UserSettings> | undefined),
    };
  }

  sessions(): RefreshStore {
    return new PlatformSessionStore(this.db);
  }
}

/** Account repository for the current host (center users or platform admins). */
export function accountsFor(c: ReqCtx): AccountRepo {
  if (c.kind === 'platform') return new PlatformAccounts(c.platformDb);
  if (c.kind === 'tenant' && c.db && c.tenant) return new TenantAccounts(c.tx ?? c.db, c.tenant);
  throw new UnauthorizedException({ code: 'unauthenticated' });
}
