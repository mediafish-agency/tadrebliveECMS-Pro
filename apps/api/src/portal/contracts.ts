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
import type { PortalIdentityKind, PortalLink, PortalLinkKind } from '@ecms/shared';
import type { lrnSettings, portalSettings } from '../db/tenant.schema.js';
import type { TenantConn } from '../db/types.js';
import { ctx } from '../core/tenancy/tenant-context.js';

export type PortalSettingsRow = typeof portalSettings.$inferSelect;
type LrnSettingsRow = typeof lrnSettings.$inferSelect;

/** The signed-in phone of a portal request (PortalAuthGuard). */
export interface PortalPrincipal {
  identityId: number;
  /**
   * E.164; never logged, never returned (PortalMe has it masked). Phase 9: null for a center-issued code identity
   * (`identityKind = 'code'`).
   */
  phoneE164: string | null;
  /** Phase 9 (p9-0): `phone` or `code` (portal_identities.kind) */
  identityKind: PortalIdentityKind;
  tokenVersion: number;
  /** the refresh family of this device (the access token's `fam` claim): «الأجهزة» marks it `current` */
  familyId: string;
  /** PORTAL_PRIVACY_NOTICE version this identity accepted (null = never) */
  acceptedNoticeVersion: number | null;
  /** Phase 9: LEARNING_PRIVACY_NOTICE version this identity accepted (null = never); LearningGateGuard checks it */
  learningNoticeVersion: number | null;
  /**
   * the students this identity FOLLOWS now (the resolver's answer for this request; never cached across requests): every
   * existing portal route reads only this
   */
  studentIds: number[];
  /**
   * Phase 9 (p9-0 contract; L-A2 fills it, L-A4 / L-Q1 read it): the students this identity may STUDY now (lessons,
   * playback, quizzes) — portal.ts PortalLinkScopes. Empty while learning is not open for the center (and, until L-A2
   * lands, always). The guard answers 401 portal_no_access only when studentIds AND learnerIds are empty.
   */
  learnerIds: number[];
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
  linksFor(conn: TenantConn, phoneE164: string, settings: PortalSettingsRow): Promise<{ studentId: number; via: PortalLinkKind }[]>;
  /**
   * Phase 9 (L-A2): BOTH scopes of an identity — a phone or a center-issued code — as PortalLink {studentId, via,
   * follow, study} (@ecms/shared portal.ts PortalLinkScopes: the §3.3 table). `learning` = the center's lrn_settings
   * while «التعلّم» is OPEN for it, else null: then `study` is false everywhere, a code identity reaches nobody, and the
   * follow scope is exactly linksFor's. Optional: a resolver without it (a test's stand-in) gives the follow scope only.
   */
  scopesFor?(conn: TenantConn, who: PortalWho, settings: PortalSettingsRow, learning: PortalStudySettings | null): Promise<PortalLink[]>;
}

/** Phase 9 (L-A2): who an identity is, for PortalAccessResolver.scopesFor. */
export type PortalWho = { kind: 'phone'; phoneE164: string } | { kind: 'code'; studentId: number };
/** Phase 9 (L-A2): what of lrn_settings the study scope reads. */
export type PortalStudySettings = Pick<LrnSettingsRow, 'studentSignIn' | 'guardiansCanStudy' | 'allowedStatuses'>;
export const PORTAL_ACCESS_RESOLVER = Symbol('PORTAL_ACCESS_RESOLVER');

/**
 * Phase 9, P2 (p9-0 contract; L-V1 provides it in learning/video/**; INERT in P1): the check of a `@PortalPlay()` request
 * (playlists and keys) after the portal is found OPEN — the ticket `t`, the live session, and, when a bearer is sent,
 * that it is the session's identity. `false` (or no provider) = 404 learn_not_found. Found lazily (ModuleRef, not strict).
 */
export interface PortalPlayVerifier {
  verify(req: import('express').Request): Promise<boolean>;
}
export const PORTAL_PLAY_VERIFIER = Symbol('PORTAL_PLAY_VERIFIER');

/** The portal principal of the current request; 401 outside a @PortalApi() route. */
export function currentPortal(): PortalPrincipal {
  const p = ctx().portal;
  if (!p) throw new UnauthorizedException({ code: 'unauthenticated' });
  return p;
}

/** The portal's refresh tokens: 60 days, sliding (refresh-tokens.ts RefreshTokens with this TTL). */
export const PORTAL_REFRESH_TTL_MS = 60 * 24 * 3600_000;
