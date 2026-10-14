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
 * P1's retention must keep the revoked rows of a LIVE family (reuse detection looks them up), like the staff's.
 */
import { PORTAL_LIMITS, type Lang, type PortalSessionDto } from '@ecms/shared';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { RefreshSession, RefreshStore } from '../../auth/refresh-tokens.js';
import { portalSessions } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { pgArray, rows } from '../../modules/billing/sql.js';
import { deviceIpHash, deviceLabel, uaHash } from './device.js';

export class PortalSessionStore implements RefreshStore {
  constructor(private readonly db: TenantConn, private readonly lang: Lang, private readonly now: () => Date = () => new Date()) {}

  async find(tokenHash: string): Promise<RefreshSession | null> {
    const [r] = await this.db.select({
      id: portalSessions.id, identityId: portalSessions.identityId, familyId: portalSessions.familyId, expiresAt: portalSessions.expiresAt,
      revokedAt: portalSessions.revokedAt,
    }).from(portalSessions).where(eq(portalSessions.tokenHash, tokenHash)).limit(1);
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
