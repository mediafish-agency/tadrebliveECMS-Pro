/**
 * The portal's sessions over `portal_sessions` (A6): the RefreshStore that auth/refresh-tokens.ts RefreshTokens runs on
 * (rotation, family reuse detection and stale families exactly as the staff's; PORTAL_REFRESH_TTL_MS = 60 days, every
 * rotation restarts it), and the device views «الأجهزة».
 *  - one refresh FAMILY = one device sign-in; every rotation adds a row and revokes the previous one;
 *  - each row carries the device: `device_label` («Chrome على Android»), `ua_hash`, `ip_hash` (HMACs);
 *  - `created_at` of every row of a family = the family's sign-in time (carried over by each rotation), `last_used_at` =
 *    when that row was issued (the device's latest refresh): «الأجهزة» shows both without reading revoked rows;
 *  - at most PORTAL_LIMITS.maxSessionsPerIdentity live families per identity: a new sign-in revokes the least recently
 *    used ones beyond it.
 * P1's retention keeps the revoked rows of a LIVE family for 30 days (reuse detection looks them up; an older one is
 * purged and then presents as an unknown token: refused, the family untouched — docs/PORTAL.md R22).
 *
 * One identity's sessions change ONE AT A TIME (Phase 4 final follow-up Q7): a refresh (this store's find, which waits
 * for the lock and then reads its row again), «تسجيل الخروج», «تسجيل الخروج من الأجهزة الأخرى», ending one device and a
 * sign-in (with its 5-device cap) each take lockIdentitySessions() in their transaction. Without it a sign-out racing a
 * refresh revoked the presented row but never saw the successor the refresh was inserting: that device stayed signed
 * in. The staff's revocations and the switch-off bump token_version instead, which no in-flight refresh survives.
 */
import { PORTAL_LIMITS, type Lang, type PortalSessionDto } from '@ecms/shared';
import { and, eq, gt, isNull, sql, type SQL } from 'drizzle-orm';
import type { RefreshSession, RefreshStore } from '../../auth/refresh-tokens.js';
import { portalSessions } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { pgArray, rows } from '../../modules/billing/sql.js';
import { deviceIpHash, deviceLabel, uaHash } from './device.js';

/**
 * The identity's session lock (a transaction-level advisory lock, released at commit / rollback). `conn` must be a
 * transaction: outside one the lock would end with the statement.
 */
export async function lockIdentitySessions(conn: TenantConn, identityId: number): Promise<void> {
  await conn.execute(sql`select pg_advisory_xact_lock(hashtext('portal_sessions'), ${identityId}::int)`);
}

export class PortalSessionStore implements RefreshStore {
  /**
   * `lock` (default): find() takes the found row's identity lock and reads the row again after the wait — every
   * RefreshTokens call on this store (rotate, revoke) then runs alone among that identity's session changes. `conn` must
   * be a transaction then. A sign-in revoking the browser's PREVIOUS session (maybe another identity's) passes false:
   * it holds its own identity's lock, and two identities' locks are never taken in one transaction (no lock cycle).
   */
  constructor(
    private readonly db: TenantConn, private readonly lang: Lang, private readonly now: () => Date = () => new Date(), private readonly lock: boolean = true,
  ) {}

  async find(tokenHash: string): Promise<RefreshSession | null> {
    const r = await this.row(eq(portalSessions.tokenHash, tokenHash));
    if (!r || !this.lock) return r;
    await lockIdentitySessions(this.db, r.subjectId);
    // after the wait: a sign-out or a rotation of this identity may have committed meanwhile
    return this.row(eq(portalSessions.id, r.id));
  }

  private async row(where: SQL): Promise<RefreshSession | null> {
    const [r] = await this.db.select({
      id: portalSessions.id, identityId: portalSessions.identityId, familyId: portalSessions.familyId, expiresAt: portalSessions.expiresAt,
      revokedAt: portalSessions.revokedAt,
    }).from(portalSessions).where(where).limit(1);
    return r ? { id: r.id, subjectId: r.identityId, familyId: r.familyId, expiresAt: r.expiresAt, revokedAt: r.revokedAt } : null;
  }

  async insert(row: Parameters<RefreshStore['insert']>[0]): Promise<void> {
    const now = this.now();
    const label = deviceLabel(row.userAgent, this.lang);
    await this.db.execute(sql`
      insert into portal_sessions (identity_id, token_hash, family_id, expires_at, device_label, ua_hash, ip_hash, last_used_at, created_at)
      values (${row.subjectId}, ${row.tokenHash}, ${row.familyId}, ${row.expiresAt}::timestamptz,
        coalesce(${label}::text, (select device_label from portal_sessions where family_id = ${row.familyId} order by id desc limit 1)),
        ${uaHash(row.userAgent)}, ${deviceIpHash(row.ip, now)}, ${now}::timestamptz,
        coalesce((select min(created_at) from portal_sessions where family_id = ${row.familyId}), ${now}::timestamptz))`);
  }

  async revoke(id: number, at: Date): Promise<boolean> {
    const r = await this.db.update(portalSessions).set({ revokedAt: at })
      .where(and(eq(portalSessions.id, id), isNull(portalSessions.revokedAt))).returning({ id: portalSessions.id });
    return r.length > 0;
  }

  async revokeFamily(familyId: string, at: Date): Promise<void> {
    await this.db.update(portalSessions).set({ revokedAt: at }).where(and(eq(portalSessions.familyId, familyId), isNull(portalSessions.revokedAt)));
  }

  async revokeSubject(subjectId: number, at: Date): Promise<void> {
    await this.db.update(portalSessions).set({ revokedAt: at }).where(and(eq(portalSessions.identityId, subjectId), isNull(portalSessions.revokedAt)));
  }

  async familyHasLiveSession(familyId: string, now: Date): Promise<boolean> {
    const r = await this.db.select({ id: portalSessions.id }).from(portalSessions)
      .where(and(eq(portalSessions.familyId, familyId), isNull(portalSessions.revokedAt), gt(portalSessions.expiresAt, now))).limit(1);
    return r.length > 0;
  }
}

/** One live family (device) of an identity: its newest live row. */
export interface LiveFamily {
  /** the family's newest live portal_sessions.id */
  id: number;
  familyId: string;
  deviceLabel: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
}

/** The identity's live families, most recently used first. */
export async function liveFamilies(conn: TenantConn, identityId: number, now: Date): Promise<LiveFamily[]> {
  const found = await rows<LiveFamily>(conn, sql`
    select * from (
      select distinct on (family_id) id, family_id as "familyId", device_label as "deviceLabel", created_at as "createdAt", last_used_at as "lastUsedAt"
      from portal_sessions
      where identity_id = ${identityId} and revoked_at is null and expires_at > ${now}::timestamptz
      order by family_id, id desc
    ) f
    order by coalesce("lastUsedAt", "createdAt") desc, id desc`);
  return found.map((f) => ({ ...f, createdAt: new Date(f.createdAt), lastUsedAt: f.lastUsedAt ? new Date(f.lastUsedAt) : null }));
}

/** «الأجهزة» (PortalSessionDto[], newest first; `current` = the access token's family). */
export async function sessionDtos(conn: TenantConn, identityId: number, currentFamily: string, now: Date): Promise<PortalSessionDto[]> {
  return (await liveFamilies(conn, identityId, now)).map((f) => ({
    id: f.id, deviceLabel: f.deviceLabel, createdAt: f.createdAt.toISOString(), lastUsedAt: f.lastUsedAt?.toISOString() ?? null,
    current: f.familyId === currentFamily,
  }));
}

/** Revoke every live row of these families of the identity. */
export async function revokeFamilies(conn: TenantConn, identityId: number, familyIds: string[], at: Date): Promise<void> {
  if (!familyIds.length) return;
  await conn.execute(sql`
    update portal_sessions set revoked_at = ${at}::timestamptz
    where identity_id = ${identityId} and revoked_at is null and family_id = any(${pgArray(familyIds)}::text[])`);
}

/** ≤ PORTAL_LIMITS.maxSessionsPerIdentity live families: `keep` (the new sign-in) and the most recently used others. */
export async function enforceSessionCap(conn: TenantConn, identityId: number, keep: string, now: Date): Promise<void> {
  const others = (await liveFamilies(conn, identityId, now)).filter((f) => f.familyId !== keep);
  const evict = others.slice(PORTAL_LIMITS.maxSessionsPerIdentity - 1).map((f) => f.familyId);
  await revokeFamilies(conn, identityId, evict, now);
}
