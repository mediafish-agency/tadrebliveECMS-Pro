/**
 * The staff side of sign-in (A6; the student page's «البوابة» panel, W7's screens):
 *  - a one-time login link «رابط الدخول إلى البوابة» for a phone linked to the student NOW (the live rule, A7's
 *    resolver; Phase 9: or studying the student while «التعلّم» is open): 32 random bytes (base64url, PORTAL_LINK_TOKEN_RE), only their sha256 stored, 24 hours, one use, and
 *    one live link per phone (a new one ends the phone's earlier unused ones); the URL
 *    is ABSOLUTE on the request's own center host with the token in the fragment (portalLoginUrl), with a WhatsApp
 *    message ready for the existing wa.me flow (and the panel's QR code). The fallback while codes cannot be sent.
 *    Phase 5 (M2): with `send` the link also goes out through the center's own WhatsApp Business number while the
 *    `portal_link` kind is `api` (whatsapp/send/wa-portal-link.ts) — `sent` = that message, null = not sent (wa.me);
 *  - the live sessions of the phones of a student; ending one identity's sessions, or every portal session of the
 *    center: `token_version` + 1 (access tokens die at their next call) and every family revoked (refresh dies now).
 *    Ending a phone–student PAIR is A7's block «منع الوصول» (portal_blocks: the resolver drops the pair at once).
 * Phase 8 (P8-A2): while the platform setting `apps.mobile` lists the center, a login link's URL is on the center's
 * PRIMARY host (its own subdomain: the «ECMS Pro» app opens only those as App Links; CONTRACTS Deviation 7) — an
 * unlisted center keeps the request's host as before; ending an identity's (or every) session also ends its app devices.
 * Every action is written to audit_log (never the token; the phone stays in the staff's own tables).
 * Never a teacher-limited user (canManagePortalAccess / canManagePortal), whatever the role grants.
 */
import { randomBytes } from 'node:crypto';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  PORTAL_LIMITS, canManagePortal, canManagePortalAccess, localizeDeviceLabel, portalLoginUrl, type Lang, type PortalAdminSessionDto, type PortalLoginLinkResponse,
} from '@ecms/shared';
import { eq, sql } from 'drizzle-orm';
import { appsMobileListed } from '../../auth/apps-state.js';
import { hashToken } from '../../auth/refresh-tokens.js';
import { slugHost } from '../../cms/center/canonical.js';
import { env, isProd } from '../../config/env.js';
import { publicUrl } from '../../core/tenancy/host.js';
import { ctx, currentTenant, currentUser, maybeCtx, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { auditLog, portalDevices, portalIdentities, portalLoginLinks } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { loadCenter, rows } from '../../modules/billing/sql.js';
import { sendPortalLink } from '../../whatsapp/send/wa-portal-link.js';
import { portalError } from '../portal-http.js';
import { PortalAuthService } from './portal-auth.service.js';
import { revokePortalDevices } from './sessions.js';

/** The WhatsApp message of a login link ({{center}}, {{url}}): Egyptian MSA, the 24 hours and the one use spelled out. */
const LINK_MESSAGE = {
  ar: 'رابط الدخول إلى بوابة الطلاب وأولياء الأمور في {{center}}:\n{{url}}\nالرابط صالح لمدة 24 ساعة ولمرة واحدة فقط. لا تشاركه مع أحد.',
  en: 'Your sign-in link to the {{center}} student and guardian portal:\n{{url}}\nThe link works once and expires in 24 hours. Do not share it.',
} as const;

/**
 * The WhatsApp message of a login link in `lang`: the center's name and the URL inserted VERBATIM, in one pass (a
 * replacement string would read `$&` / `$'` in a name as patterns, and a name holding `{{url}}` would take the link's
 * place: review R3).
 */
export function portalLinkMessage(lang: Lang, center: string, url: string): string {
  return LINK_MESSAGE[lang].replace(/\{\{(center|url)\}\}/g, (_m, key: string) => (key === 'center' ? center : url));
}

export function assertPortalAccess(): void {
  if (!canManagePortalAccess(currentUser())) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'portal:access' } });
}

export function assertPortalManage(): void {
  if (!canManagePortal(currentUser())) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'portal:manage' } });
}

const audit = (conn: TenantConn, model: string, recordId: number | null, changes: Record<string, [unknown, unknown]>, action = 'update') =>
  conn.insert(auditLog).values({ userId: currentUser().id, model, recordId, action, changes, ip: maybeCtx()?.ip ?? null });

@Injectable()
export class PortalStaffService {
  constructor(private readonly auth: PortalAuthService) {}

  /**
   * POST links: 422 portal_phone_not_linked unless the phone sees the student now. `send` (Phase 5): also send it through
   * the center's WhatsApp Business number when the `portal_link` kind is `api` (`sent`; null = use `message` with wa.me).
   */
  async issueLink(studentId: number, phoneE164: string, opts: { send?: boolean } = {}): Promise<PortalLoginLinkResponse> {
    const conn = tdb();
    const settings = await this.auth.settings(conn);
    const links = await this.auth.links(conn, phoneE164, settings);
    // Phase 9 (p9-int): a phone that STUDIES the student (its own number while allow_students is off, «التعلّم» open) gets
    // a link too — the redeem accepts exactly that (signIn: follow ∪ study); while learning is not open the study scope is
    // empty, so the answer is the rule before Phase 9 (the follow scope alone)
    if (!links.some((l) => l.studentId === studentId) && !(await this.auth.reach(conn, { phoneE164 }, settings)).study.includes(studentId)) {
      throw portalError('portal_phone_not_linked');
    }
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + PORTAL_LIMITS.loginLinkTtlHours * 3_600_000);
    const linkId = await runInTx(async (tx) => {
      // one live link per phone: a new one ends the phone's earlier unused links (a lost message stops working)
      await tx.execute(sql`
        update portal_login_links set expires_at = ${now}::timestamptz
        where phone_e164 = ${phoneE164} and used_at is null and expires_at > ${now}::timestamptz and created_at < ${now}::timestamptz`);
      const [row] = await tx.insert(portalLoginLinks).values({
        tokenHash: hashToken(token), phoneE164, studentId, createdBy: currentUser().id, createdAt: now, expiresAt,
      }).returning({ id: portalLoginLinks.id });
      await audit(tx, 'portal-login-link', row!.id, { studentId: [null, studentId], expiresAt: [null, expiresAt.toISOString()] }, 'create');
      return row!.id;
    });
    // Phase 8: the primary host while the app exists for the center (an App Link), else the request's host as before
    const host = (await appsMobileListed(currentTenant().id)) ? slugHost(currentTenant()) : ctx().host;
    const url = portalLoginUrl(publicUrl(host, isProd(), env().DEV_WEB_PORT), token);
    const lang = await this.messageLang(conn, phoneE164);
    const center = await loadCenter(conn);
    const name = (lang === 'en' ? center.nameEn : null) || center.nameAr || ctx().tenant?.nameAr || '';
    const message = portalLinkMessage(lang, name, url);
    if (!opts.send) return { url, expiresAt: expiresAt.toISOString(), message };
    const sent = await sendPortalLink(conn, currentTenant(), {
      linkId, studentId, phoneE164, url, centerAr: center.nameAr || ctx().tenant?.nameAr || '', message, userId: currentUser().id,
    });
    return { url, expiresAt: expiresAt.toISOString(), message, sent };
  }

  /**
   * GET sessions?studentId=: the live sessions of every phone on the student's record (guardian, own, contacts); each
   * device's label in the reader's language (Q1).
   */
  async studentSessions(studentId: number): Promise<PortalAdminSessionDto[]> {
    const now = new Date();
    const found = await rows<PortalAdminSessionDto & { id: number; createdAt: Date | string; lastUsedAt: Date | string | null }>(tdb(), sql`
      with phones as (
        select guardian_phone as p from students where id = ${studentId} and guardian_phone is not null
        union select phone from students where id = ${studentId} and phone is not null
        union select phone_e164 from portal_contacts where student_id = ${studentId}
      )
      select * from (
        select distinct on (s.family_id) i.id as "identityId", i.phone_e164 as phone, s.device_label as "deviceLabel",
          s.created_at as "createdAt", s.last_used_at as "lastUsedAt", s.id
        from portal_identities i join portal_sessions s on s.identity_id = i.id
        where i.phone_e164 in (select p from phones) and s.revoked_at is null and s.expires_at > ${now}::timestamptz
        order by s.family_id, s.id desc
      ) f
      order by coalesce("lastUsedAt", "createdAt") desc, id desc`);
    return found.map((x) => ({
      identityId: x.identityId, phone: x.phone, deviceLabel: localizeDeviceLabel(x.deviceLabel, ctx().lang), createdAt: new Date(x.createdAt).toISOString(),
      lastUsedAt: x.lastUsedAt ? new Date(x.lastUsedAt).toISOString() : null,
    }));
  }

  /** DELETE sessions/:identityId: token_version + 1 and every family revoked; 404 for an unknown identity. */
  async endIdentity(identityId: number): Promise<void> {
    const now = new Date();
    await runInTx(async (tx) => {
      const [row] = await tx.update(portalIdentities).set({ tokenVersion: sql`${portalIdentities.tokenVersion} + 1`, updatedAt: now })
        .where(eq(portalIdentities.id, identityId)).returning({ tokenVersion: portalIdentities.tokenVersion });
      if (!row) throw new NotFoundException({ code: 'not_found' });
      await tx.execute(sql`update portal_sessions set revoked_at = ${now}::timestamptz where identity_id = ${identityId} and revoked_at is null`);
      await revokePortalDevices(tx, eq(portalDevices.identityId, identityId), now, 'identity');
      await audit(tx, 'portal-identity', identityId, { tokenVersion: [row.tokenVersion - 1, row.tokenVersion] });
    });
  }

  /** DELETE sessions: every identity of the center (portal:manage). */
  async endAll(): Promise<void> {
    const now = new Date();
    await runInTx(async (tx) => {
      const r = await tx.execute(sql`update portal_identities set token_version = token_version + 1, updated_at = ${now}::timestamptz`);
      await tx.execute(sql`update portal_sessions set revoked_at = ${now}::timestamptz where revoked_at is null`);
      await revokePortalDevices(tx, undefined, now, 'identity');
      await audit(tx, 'portal-identity', null, { allSessions: ['live', 'ended'], identities: [null, r.rowCount ?? 0] });
    });
  }

  /** The guardian's own language when the phone signed in before (its identity), else Arabic. */
  private async messageLang(conn: TenantConn, phoneE164: string): Promise<Lang> {
    const [i] = await conn.select({ lang: portalIdentities.lang }).from(portalIdentities).where(eq(portalIdentities.phoneE164, phoneE164)).limit(1);
    return i?.lang === 'en' ? 'en' : 'ar';
  }
}
