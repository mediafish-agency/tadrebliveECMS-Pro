/**
 * Portal identities (A6): one row per verified E.164 mobile of this center (`portal_identities`), created at its first
 * successful sign-in — a code or a staff login link — and never before (a request for a code creates nothing, so an
 * unknown phone leaves no trace but a counted challenge). The row carries `token_version` (+ 1 ends every session of the
 * phone at once), `status` (`disabled` = 401 portal_revoked), the privacy notice version it accepted, its language and
 * its last sign-in. Identities are A6's alone; A7 reads them for the staff panel.
 * Phase 9 (L-A2): a student's center-issued CODE identity (kind `code`: `student_id`, no phone; its PIN in
 * lrn_student_pins) is made by the credential's issue (learning/credentials) and signs in by code + PIN
 * (code-sign-in.ts); it carries the learning addendum's version like any identity.
 */
import { PORTAL_PRIVACY_NOTICE, maskPortalPhone, type Lang, type PortalMe } from '@ecms/shared';
import { eq, sql } from 'drizzle-orm';
import { portalIdentities } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { one } from '../../modules/billing/sql.js';
import { portalError } from '../portal-http.js';

export interface PortalIdentityRow {
  id: number;
  /** null = a center-issued code identity (Phase 9, kind `code`) */
  phoneE164: string | null;
  /** Phase 9: `phone` or `code` */
  kind: 'phone' | 'code';
  /** Phase 9: a code identity's own student (null for phones) */
  studentId: number | null;
  status: 'active' | 'disabled';
  tokenVersion: number;
  acceptedNoticeVersion: number | null;
  lang: Lang | null;
}

const COLUMNS = {
  id: portalIdentities.id, phoneE164: portalIdentities.phoneE164, kind: portalIdentities.kind, studentId: portalIdentities.studentId,
  status: portalIdentities.status, tokenVersion: portalIdentities.tokenVersion, acceptedNoticeVersion: portalIdentities.acceptedNoticeVersion,
  lang: portalIdentities.lang,
};

const RETURNING = sql`returning id, phone_e164 as "phoneE164", kind, student_id as "studentId", status, token_version as "tokenVersion",
  accepted_notice_version as "acceptedNoticeVersion", lang`;

export async function loadIdentity(conn: TenantConn, id: number): Promise<PortalIdentityRow | null> {
  const [r] = await conn.select(COLUMNS).from(portalIdentities).where(eq(portalIdentities.id, id)).limit(1);
  return r ?? null;
}

/**
 * The phone's identity at a successful sign-in: created on the first one; `last_login_at` and `lang` updated on every
 * one. A disabled identity is left untouched and refused (401 portal_revoked).
 */
export async function identityAtSignIn(tx: TenantConn, phoneE164: string, lang: Lang, now: Date): Promise<PortalIdentityRow> {
  const row = await one<PortalIdentityRow>(tx, sql`
    insert into portal_identities (phone_e164, lang, last_login_at, created_at, updated_at)
    values (${phoneE164}, ${lang}, ${now}::timestamptz, ${now}::timestamptz, ${now}::timestamptz)
    on conflict (phone_e164) do update set lang = excluded.lang, last_login_at = excluded.last_login_at, updated_at = excluded.updated_at
      where portal_identities.status = 'active'
    ${RETURNING}`);
  if (!row) throw portalError('portal_revoked');
  return row;
}

/**
 * Phase 9 (L-A2): a student's CODE identity (kind `code`, no phone) at a successful code + PIN sign-in — the row the
 * credential's issue made (created here if missing); `last_login_at` and `lang` updated. A disabled identity (the
 * credential stopped) is left untouched: null.
 */
export async function codeIdentityAtSignIn(tx: TenantConn, studentId: number, lang: Lang, now: Date): Promise<PortalIdentityRow | null> {
  const row = await one<PortalIdentityRow>(tx, sql`
    insert into portal_identities (kind, student_id, lang, last_login_at, created_at, updated_at)
    values ('code', ${studentId}, ${lang}, ${now}::timestamptz, ${now}::timestamptz, ${now}::timestamptz)
    on conflict (student_id) where kind = 'code' do update set lang = excluded.lang, last_login_at = excluded.last_login_at, updated_at = excluded.updated_at
      where portal_identities.status = 'active'
    ${RETURNING}`);
  return row ?? null;
}

/** Phase 9 (L-A2): record the LEARNING privacy addendum of `version` (the first acceptance time of a version is kept). */
export async function acceptLearningNotice(conn: TenantConn, identityId: number, version: number, now: Date): Promise<void> {
  await conn.execute(sql`
    update portal_identities set
      learning_notice_at = case when learning_notice_version is not distinct from ${version}::int then learning_notice_at else ${now}::timestamptz end,
      learning_notice_version = ${version}, updated_at = ${now}::timestamptz
    where id = ${identityId}`);
}

/** Record the privacy notice of `version` (the first acceptance time of a version is kept). */
export async function acceptPrivacyNotice(conn: TenantConn, identityId: number, version: number, now: Date): Promise<void> {
  await conn.execute(sql`
    update portal_identities set
      accepted_at = case when accepted_notice_version is not distinct from ${version}::int then accepted_at else ${now}::timestamptz end,
      accepted_notice_version = ${version}, updated_at = ${now}::timestamptz
    where id = ${identityId}`);
}

/** PortalMe of an identity that sees `studentCount` students now. */
export function portalMe(i: Pick<PortalIdentityRow, 'phoneE164' | 'lang' | 'acceptedNoticeVersion'>, studentCount: number): PortalMe {
  return {
    // a code identity (Phase 9, L-A2) has no phone
    phoneMasked: i.phoneE164 ? maskPortalPhone(i.phoneE164) : '',
    lang: i.lang,
    notice: { required: PORTAL_PRIVACY_NOTICE.version, accepted: i.acceptedNoticeVersion },
    studentCount,
  };
}
