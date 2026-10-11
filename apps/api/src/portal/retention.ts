/**
 * The portal's retention (P1 fills it; docs/PORTAL.md, docs/PRIVACY.md R18): run once a day per center by the daily
 * center pass (PortalModule registers it with registerDailyCenterHook). P1 deletes, in bounded batches:
 *   portal_access_log older than PORTAL_LIMITS.accessLogRetentionDays (180);
 *   portal_auth_attempts older than PORTAL_LIMITS.authAttemptRetentionDays;
 *   portal_login_links used or expired more than PORTAL_LIMITS.loginLinkRetentionDays ago;
 *   portal_sessions revoked or expired (rows of dead families);
 *   and whatever docs/PORTAL.md decides for identities that no longer see any student.
 * The p4-0 skeleton deletes nothing.
 */
import type { TenantConn } from '../db/types.js';

export interface PortalPurgeResult {
  accessLog: number;
  authAttempts: number;
  loginLinks: number;
  sessions: number;
  identities: number;
}

export async function purgePortalData(_conn: TenantConn, _now: Date = new Date()): Promise<PortalPurgeResult> {
  return { accessLog: 0, authAttempts: 0, loginLinks: 0, sessions: 0, identities: 0 };
}
