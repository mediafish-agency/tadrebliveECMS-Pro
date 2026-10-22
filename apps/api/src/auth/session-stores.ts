/**
 * RefreshStore implementations over user_sessions (center DB) and platform_sessions (control plane).
 * Phase 8 (P8-A1): a center's store also ends the «ECMS Pro» app DEVICES bound to the families it revokes
 * (staff_devices.family_id; their push token cleared) with the revocation's reason — every path that revokes sessions
 * (logout, a password change or reset, a deactivation, a roles change, refresh reuse, a stale family) ends the app
 * device in the same statement order and transaction. `client: 'app'` marks the families the app signs in with.
 */
import { and, eq, gt, isNull, ne } from 'drizzle-orm';
import type { DeviceRevokeReason } from '@ecms/shared';
import { platformSessions } from '../db/platform.schema.js';
import { staffDevices, userSessions } from '../db/tenant.schema.js';
import type { PlatformConn, TenantConn } from '../db/types.js';
import type { RefreshSession, RefreshStore } from './refresh-tokens.js';

export interface TenantSessionStoreOptions {
  /** the families this store issues: `app` = the «ECMS Pro» app (user_sessions.client); default `web` */
  client?: 'web' | 'app';
}

export class TenantSessionStore implements RefreshStore {
  constructor(private readonly db: TenantConn, private readonly opts: TenantSessionStoreOptions = {}) {}

  async find(tokenHash: string): Promise<RefreshSession | null> {
    const [r] = await this.db.select().from(userSessions).where(eq(userSessions.tokenHash, tokenHash)).limit(1);
    return r ? { id: r.id, subjectId: r.userId, familyId: r.familyId, expiresAt: r.expiresAt, revokedAt: r.revokedAt } : null;
  }

  async insert(row: Parameters<RefreshStore['insert']>[0]): Promise<void> {
    await this.db.insert(userSessions).values({
      userId: row.subjectId, familyId: row.familyId, tokenHash: row.tokenHash, expiresAt: row.expiresAt,
      ip: row.ip ?? null, userAgent: row.userAgent?.slice(0, 300) ?? null, ...(this.opts.client === 'app' ? { client: 'app' as const } : {}),
    });
  }

  async revoke(id: number, at: Date): Promise<boolean> {
    const r = await this.db.update(userSessions).set({ revokedAt: at })
      .where(and(eq(userSessions.id, id), isNull(userSessions.revokedAt))).returning({ id: userSessions.id });
    return r.length > 0;
  }

  async revokeFamily(familyId: string, at: Date, reason: DeviceRevokeReason = 'logout'): Promise<void> {
    await this.db.update(userSessions).set({ revokedAt: at }).where(and(eq(userSessions.familyId, familyId), isNull(userSessions.revokedAt)));
    // the app device of that family (none for a web family)
    await this.db.update(staffDevices).set({ revokedAt: at, revokeReason: reason, pushToken: null })
      .where(and(eq(staffDevices.familyId, familyId), isNull(staffDevices.revokedAt)));
  }

  async revokeSubject(subjectId: number, at: Date, reason: DeviceRevokeReason = 'token_version'): Promise<void> {
    await this.db.update(userSessions).set({ revokedAt: at }).where(and(eq(userSessions.userId, subjectId), isNull(userSessions.revokedAt)));
    await this.db.update(staffDevices).set({ revokedAt: at, revokeReason: reason, pushToken: null })
      .where(and(eq(staffDevices.userId, subjectId), isNull(staffDevices.revokedAt)));
  }

  async familyHasLiveSession(familyId: string, now: Date): Promise<boolean> {
    const r = await this.db.select({ id: userSessions.id }).from(userSessions)
      .where(and(eq(userSessions.familyId, familyId), isNull(userSessions.revokedAt), gt(userSessions.expiresAt, now))).limit(1);
    return r.length > 0;
  }

  async revokeFamilyExcept(familyId: string, keepTokenHash: string, at: Date): Promise<void> {
    await this.db.update(userSessions).set({ revokedAt: at })
      .where(and(eq(userSessions.familyId, familyId), isNull(userSessions.revokedAt), ne(userSessions.tokenHash, keepTokenHash)));
  }
}

export class PlatformSessionStore implements RefreshStore {
  constructor(private readonly db: PlatformConn) {}

  async find(tokenHash: string): Promise<RefreshSession | null> {
    const [r] = await this.db.select().from(platformSessions).where(eq(platformSessions.tokenHash, tokenHash)).limit(1);
    return r ? { id: r.id, subjectId: r.adminId, familyId: r.familyId, expiresAt: r.expiresAt, revokedAt: r.revokedAt } : null;
  }

  async insert(row: Parameters<RefreshStore['insert']>[0]): Promise<void> {
    await this.db.insert(platformSessions).values({ adminId: row.subjectId, familyId: row.familyId, tokenHash: row.tokenHash, expiresAt: row.expiresAt });
  }

  async revoke(id: number, at: Date): Promise<boolean> {
    const r = await this.db.update(platformSessions).set({ revokedAt: at })
      .where(and(eq(platformSessions.id, id), isNull(platformSessions.revokedAt))).returning({ id: platformSessions.id });
    return r.length > 0;
  }

  async revokeFamily(familyId: string, at: Date): Promise<void> {
    await this.db.update(platformSessions).set({ revokedAt: at }).where(and(eq(platformSessions.familyId, familyId), isNull(platformSessions.revokedAt)));
  }

  async revokeSubject(subjectId: number, at: Date): Promise<void> {
    await this.db.update(platformSessions).set({ revokedAt: at }).where(and(eq(platformSessions.adminId, subjectId), isNull(platformSessions.revokedAt)));
  }

  async familyHasLiveSession(familyId: string, now: Date): Promise<boolean> {
    const r = await this.db.select({ id: platformSessions.id }).from(platformSessions)
      .where(and(eq(platformSessions.familyId, familyId), isNull(platformSessions.revokedAt), gt(platformSessions.expiresAt, now))).limit(1);
    return r.length > 0;
  }
}
