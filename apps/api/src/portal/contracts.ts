/**
 * The portal's API seams (p4-0, the lead's file; docs/CONTRACTS.md «Phase 4 (portal) — step 0 p4-0»). Work packages
 * implement behind these names and never change them:
 *  - PORTAL_ACCESS_RESOLVER / PortalAccessResolver — A7 (portal/data/access.service.ts): the authorization rule, LIVE
 *    on every request. PortalAuthGuard asks it on every @PortalApi() call (no student → 401 portal_no_access, so a
 *    corrected phone ends a session on its next call); A6 asks it before delivering a code or redeeming a link.
 *  - PortalPrincipal = ctx().portal on @PortalApi() routes (currentPortal()).
 *  - PortalSettingsRow = portal_settings (portal-state.ts loads it with the platform's availability).
 */
import { UnauthorizedException } from '@nestjs/common';
import type { portalSettings } from '../db/tenant.schema.js';
import type { TenantConn } from '../db/types.js';
import { ctx } from '../core/tenancy/tenant-context.js';

export type PortalSettingsRow = typeof portalSettings.$inferSelect;

/** The signed-in phone of a portal request (PortalAuthGuard). */
export interface PortalPrincipal {
  identityId: number;
  /** E.164; never logged, never returned (PortalMe has it masked) */
  phoneE164: string;
  tokenVersion: number;
  /** the refresh family of this device (the access token's `fam` claim): «الأجهزة» marks it `current` */
  familyId: string;
  /** PORTAL_PRIVACY_NOTICE version this identity accepted (null = never) */
  acceptedNoticeVersion: number | null;
  /** the students this phone sees NOW (the resolver's answer for this request; never cached across requests) */
  studentIds: number[];
  /** the center's portal settings as read for this request */
  settings: PortalSettingsRow;
}

/**
 * The authorization rule (docs/SAAS-DESIGN.md §7; portal.ts header), for one phone, on the given tenant connection:
 *   { students.guardian_phone = phone (settings.allowGuardians) } ∪ { students.phone = phone (settings.allowStudents) }
 *   ∪ { portal_contacts.phone_e164 = phone } — never students.whatsapp — minus portal_blocks (phone, student), only
 *   students not archived (students.active) whose status ∈ settings.allowedStatuses, ordered by student id. Uses the indexes
 *   students_phone_idx, students_guardian_phone_idx, portal_contacts_phone_idx, portal_blocks_phone_student_uq.
 * `via` says how each student is reached (guardian > student > contact when several hold).
 */
export interface PortalAccessResolver {
  studentIdsFor(conn: TenantConn, phoneE164: string, settings: PortalSettingsRow): Promise<number[]>;
  linksFor(conn: TenantConn, phoneE164: string, settings: PortalSettingsRow): Promise<{ studentId: number; via: 'guardian' | 'student' | 'contact' }[]>;
}
export const PORTAL_ACCESS_RESOLVER = Symbol('PORTAL_ACCESS_RESOLVER');

/** The portal principal of the current request; 401 outside a @PortalApi() route. */
export function currentPortal(): PortalPrincipal {
  const p = ctx().portal;
  if (!p) throw new UnauthorizedException({ code: 'unauthenticated' });
  return p;
}

/** The portal's refresh tokens: 60 days, sliding (refresh-tokens.ts RefreshTokens with this TTL). */
export const PORTAL_REFRESH_TTL_MS = 60 * 24 * 3600_000;
