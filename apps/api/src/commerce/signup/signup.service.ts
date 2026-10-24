/**
 * Self-serve signup (docs/SAAS-DESIGN.md §5.4, decision 9; `signups`). The mode comes from platform_settings.signup:
 *  - off       start answers 403 signup_closed (the site's CTA goes to /demo);
 *  - assisted  «بياناتك» → «بيانات مركزك» without OTP: the password is kept ONLY as a scrypt hash
 *              (`owner_password_hash`, auth/password.ts format) until an admin approves (POST …/signups/:id/approve,
 *              the center is provisioned with that hash) or rejects; the signup waits as `awaiting_approval` with an
 *              `assisted_signup` lead. The hash is set to NULL as soon as the center row holds it, and at
 *              rejected / expired;
 *  - instant   start → OTP (challenge id = the signup's public id) → verify → a 30-minute signup JWT (aud `signup`,
 *              bound to the phone) → complete → TenantsService.create() (source `signup`, a trialing subscription)
 *              → the wizard polls status → the handoff link into the new center.
 * The wizard's language (`signups.lang`, platform migration 0004: start's `lang`, then complete's when it sends one)
 * becomes the new owner's language (TenantsService.create `ownerLang` → user_settings.lang), in both modes.
 * An instant request falls back to assisted when the hourly / daily cap is reached (counted in `signups`), when codes
 * cannot be delivered (OTP_DELIVERY off, Odoo refusing), or when the signup budget is exhausted.
 * Rules: start answers the same for any phone (nothing says whether it owns a center: that is shown only after the
 * phone is proven, at verify); one trial per verified phone; the slug is held 30 minutes by the slug check (a race →
 * 409 slug_taken through the partial unique index on open signups); public ids only (signups.id is the engine's).
 * A signup that reaches `done` (markDone) queues the new-trial alert to the sales phone (sales-alert.ts; platform setting
 * `sales.trialAlert`, off by default) after that update, in its own transaction: it never fails the signup.
 */
import { randomUUID } from 'node:crypto';
import { HttpException, Injectable, Logger } from '@nestjs/common';
import {
  HANDOFF_FRAGMENT, HANDOFF_TTL_SEC, SAAS_TRIAL_PLAN, SIGNUP_LIMITS, SIGNUP_OPEN_STATUSES, e164ToLocal, type FoundCenter, type Lang,
  type ProvisionStatus, type SaasConsents, type SaasPeriod, type SignupCompleteRequest, type SignupMode, type SignupSlugCheck, type SignupStartResponse,
  type SignupStatus, type SignupStatusResponse, type SignupVerifyResponse,
} from '@ecms/shared';
import { and, count, eq, gt, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { hashPassword } from '../../auth/password.js';
import { env, isProd } from '../../config/env.js';
import { loggableError } from '../../core/http/all-exceptions.filter.js';
import { findPgError } from '../../core/http/error-mapping.js';
import { primaryDomainFor, publicUrl } from '../../core/tenancy/host.js';
import { maybeCtx, runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { authHandoffs, leads, signups, tenantDomains, tenants } from '../../db/platform.schema.js';
import type { PlatformConn, TenantRecord } from '../../db/types.js';
import { platformAuditLog } from '../../platform/audit.js';
import { TenantsService } from '../../platform/tenants.service.js';
import { slugProblem } from '../../platform/validation.js';
import { ServerEvents, type LiveRequest } from '../analytics/server-events.js';
import { assertHuman, FORM_TOKEN_MIN_SEC } from '../common/form-guard.js';
import { limitAddress, limitIpHash, phoneHash } from '../common/keys.js';
import { saasError, TRIAL_USED_MESSAGE } from '../common/messages.js';
import { visitorAudit } from '../common/request.js';
import { insertLead } from '../leads/leads.service.js';
import { InvoiceIssuerRef } from '../lifecycle/subscription-billing.js';
import { OtpService } from '../otp/otp.service.js';
import { planByCode } from '../plans/plans.service.js';
import { getSetting, platformConn } from '../settings/platform-settings.js';
import { queueSalesTrialAlert } from './sales-alert.js';
import { sha256Hex, signHandoffToken, signSignupToken, verifySignupToken } from './signup-tokens.js';
import { slugCandidates } from './slug.js';

export type SignupRow = typeof signups.$inferSelect;

/** DB-counted limits of POST …/start (besides the OTP ones). */
export const SIGNUP_START_LIMITS = { perIpPerHour: 10, perPhonePerDay: 5 } as const;
/** an assisted signup nobody decided expires after this many days */
export const ASSISTED_EXPIRE_DAYS = 30;
/** a center may be entered through a handoff only this long after its creation */
export const HANDOFF_WINDOW_MS = 10 * 60_000;
/** handoff links minted per signup at most */
const HANDOFF_MAX_PER_SIGNUP = 10;
/** a `provisioning` signup still without its center after this long was interrupted (the sweep settles it) */
const ORPHAN_AFTER_MS = 10 * 60_000;

export interface StartInput {
  ownerName: string;
  phoneE164: string;
  consents: SaasConsents;
  planCode?: string | null;
  period?: SaasPeriod | null;
  utm?: SignupRow['utm'];
  /** Phase 7: the first touch (the controller keeps it only with the stored analytics consent) */
  utmFirst?: SignupRow['utmFirst'];
  /** Phase 7: the consent and the consented ad ids of this request (server-events.ts adContextOf; never an IP) */
  adCtx?: SignupRow['adCtx'];
  cid?: string | null;
  lang: Lang;
  website?: string | null;
  formToken?: string | null;
}

const OPEN = SIGNUP_OPEN_STATUSES as readonly SignupStatus[];

const trialUsed = () => new HttpException({ statusCode: 409, code: 'signup_bad_state', message: TRIAL_USED_MESSAGE, details: { reason: 'trial_used' } }, 409);

/** Whether a 23505 is the partial unique index on open signups' slugs. */
const isSlugRace = (e: unknown): boolean => {
  const pg = findPgError(e);
  return !!pg && pg.code === '23505' && (pg.constraint ?? '').includes('signups_open_slug');
};

/** The center's home page and its sign-in page (dev: the web dev server's port). */
export function centerUrls(slug: string): { root: string; login: string } {
  const root = publicUrl(primaryDomainFor(slug, env().TENANT_BASE_DOMAIN), isProd(), env().DEV_WEB_PORT);
  return { root, login: `${root}/admin/login` };
}

@Injectable()
export class SignupService {
  private readonly log = new Logger('Signup');

  constructor(
    private readonly otp: OtpService,
    private readonly tenantsService: TenantsService,
    private readonly events: ServerEvents,
    private readonly issuer: InvoiceIssuerRef,
  ) {}

  /* ------------------------------------------------------------------ step 1 «بياناتك» */

  async start(i: StartInput, ip: string | null, now: Date = new Date()): Promise<SignupStartResponse> {
    const settings = await getSetting('signup');
    if (settings.mode === 'off') throw saasError('signup_closed');
    assertHuman(i, now);
    // the per-address limits (signups an hour, the OTP sends) count an IPv6 client by its /64 (limitAddress; IPv4 as
    // before: its hash unchanged) — as the portal's since p9-fix (O2) and the app's find-center (P8-Q)
    const ih = limitIpHash(ip, now);

    // Phase 10: `?plan=` is kept as the owner's PREFERENCE (the checkout selects it first); the trial itself is always the
    // Learning plan (SAAS_TRIAL_PLAN, decision 5). An unknown / private / free code is no preference.
    const plan = i.planCode ? await planByCode(i.planCode) : null;
    const planCode = plan && plan.active && plan.isPublic && plan.billable ? plan.code : null;
    const counts = await this.startCounts(i.phoneE164, ih, now);
    if (counts.perIp >= SIGNUP_START_LIMITS.perIpPerHour || counts.perPhone >= SIGNUP_START_LIMITS.perPhonePerDay) throw saasError('signup_rate_limited');

    let mode: Exclude<SignupMode, 'off'> = settings.mode;
    if (mode === 'instant' && (!this.otp.deliveryAvailable() || counts.hour >= settings.hourlyCap || counts.day >= settings.dailyCap)) mode = 'assisted';

    const publicId = randomUUID();
    const [row] = await runInPlatformTx((tx) => tx.insert(signups).values({
      publicId, status: 'started', phoneE164: i.phoneE164, ownerName: i.ownerName, planCode, periodPref: i.period ?? null,
      consents: { terms: i.consents.terms, privacy: i.consents.privacy, marketing: i.consents.marketing, versions: i.consents.versions ?? {}, at: now.toISOString() },
      utm: i.utm ?? null, utmFirst: i.utmFirst ?? null, adCtx: i.adCtx ?? null, cid: i.cid ?? null, ipHash: ih, lang: i.lang,
    }).returning());

    if (mode === 'instant') {
      try {
        const r = await this.otp.issue({ purpose: 'signup', phoneE164: i.phoneE164, lang: i.lang, ip: limitAddress(ip), id: publicId, prefer: 'sms_first' });
        if (r.delivery?.unavailable) mode = 'assisted';
        else {
          // only from `started`: a complete racing this start (while the code was on its way) already made it an
          // assisted request awaiting approval, which must not turn back into an OTP signup
          const moved = await platformConn().update(signups).set({ status: 'otp_sent', updatedAt: new Date() })
            .where(and(eq(signups.id, row!.id), eq(signups.status, 'started'))).returning({ id: signups.id });
          if (!moved.length) return { signupId: publicId, mode: 'assisted', otp: null };
          // docs/ODOO-ECMS-API.md §9: a failed delivery is the visitor's otp_delivery_failed; the challenge stays, so
          // the wizard keeps the signup id from the details and offers «إعادة الإرسال» after the cooldown
          if (r.delivery && !r.delivery.sent) throw saasError('otp_delivery_failed', { signupId: publicId, resendAfterSec: r.info.resendAfterSec });
          return { signupId: publicId, mode, otp: r.info };
        }
      } catch (e) {
        // the signup budget is spent: an admin takes over (assisted) instead of refusing the visitor
        if (!(e instanceof HttpException) || (e.getResponse() as { code?: string }).code !== 'otp_budget_exhausted') throw e;
        mode = 'assisted';
      }
    }
    return { signupId: publicId, mode, otp: null };
  }

  /** POST …/otp/resend: a new code by WhatsApp (signup resends never use SMS). */
  async resend(publicId: string, lang: Lang, ip: string | null) {
    const s = await this.byPublicId(publicId);
    if (s.status !== 'otp_sent') throw saasError('signup_bad_state');
    const r = await this.otp.resend(publicId, { purpose: 'signup', phoneE164: s.phoneE164, lang, ip: limitAddress(ip), prefer: 'whatsapp_only' });
    if (r.delivery && !r.delivery.sent) throw saasError(r.delivery.unavailable ? 'otp_not_configured' : 'otp_delivery_failed');
    return r.info;
  }

  /* ------------------------------------------------------------------ step 2 «تأكيد الرقم» */

  async verify(publicId: string, code: string): Promise<SignupVerifyResponse> {
    const s = await this.byPublicId(publicId);
    if (s.status !== 'otp_sent') throw saasError('signup_bad_state');
    const v = await this.otp.verify(publicId, code, 'signup');
    if (v.phoneHash !== phoneHash(s.phoneE164)) throw saasError('otp_invalid');
    await platformConn().update(signups).set({ status: 'verified', verifiedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(signups.id, s.id), eq(signups.status, 'otp_sent')));
    return { token: await signSignupToken(publicId, v.phoneHash), existingCenters: await this.centersOf(s.phoneE164) };
  }

  /* ------------------------------------------------------------------ step 3 «بيانات مركزك» */

  /** GET …/slug?s= (and an optional signup id: then the slug is held for that signup for 30 minutes). */
  async checkSlug(raw: string, publicId: string | null, now: Date = new Date()): Promise<SignupSlugCheck> {
    const slug = raw.trim().toLowerCase();
    const host = primaryDomainFor(slug, env().TENANT_BASE_DOMAIN);
    const problem = slugProblem(slug);
    if (problem) return { slug, available: false, problem, host };
    if (await this.slugUsedByCenter(platformConn(), slug)) return { slug, available: false, problem: 'slug_taken', host };
    const own = publicId ? await this.findByPublicId(publicId) : null;
    // only a signup at step 3 holds a slug: assisted (`started`) or instant once the phone is proven (`verified`)
    if (own && (own.status === 'started' || own.status === 'verified')) {
      const held = await this.reserveSlug(own.id, slug, now);
      return { slug, available: held, problem: held ? null : 'slug_taken', host };
    }
    const holder = await platformConn().select({ id: signups.id }).from(signups).where(and(
      eq(signups.slug, slug), inArray(signups.status, [...OPEN]),
      or(inArray(signups.status, ['awaiting_approval', 'provisioning']), gt(signups.slugReservedUntil, now)))).limit(1);
    return { slug, available: !holder.length, problem: holder.length ? 'slug_taken' : null, host };
  }

  /** The first free slug suggested for a center name (GET …/slug?name=). */
  async suggest(nameAr: string, nameEn: string | null, now: Date = new Date()): Promise<SignupSlugCheck> {
    let last: SignupSlugCheck | null = null;
    for (const c of slugCandidates(nameAr, nameEn)) {
      last = await this.checkSlug(c, null, now);
      if (last.available) return last;
    }
    return last!;
  }

  /**
   * POST …/complete. Instant (status `verified`): needs the signup token, provisions the center now. Assisted (status
   * `started`): stores the password hash and waits for an admin. A repeated call answers the current status. Phase 7:
   * an accepted complete (either mode) queues the server's `sign_up` (server-events.ts; the start's consent, narrowed by
   * this request's cookie; `live` = this request, the only source of the IP address); a repeated call sends nothing.
   */
  async complete(publicId: string, body: SignupCompleteRequest, bearer: string | null, now: Date = new Date(), live: LiveRequest | null = null): Promise<SignupStatusResponse> {
    const s = await this.byPublicId(publicId);
    if (await getSetting('signup').then((x) => x.mode === 'off')) throw saasError('signup_closed');
    if (s.status === 'verified') {
      const r = await this.completeInstant(s, body, bearer, now);
      this.events.signUp(s, live, now);
      return r;
    }
    if (s.status === 'started') {
      const r = await this.completeAssisted(s, body, now);
      this.events.signUp(s, live, now);
      return r;
    }
    if ((s.status === 'provisioning' || s.status === 'done' || s.status === 'awaiting_approval') && s.slug === body.slug) return this.statusOf(s, null);
    throw saasError(s.status === 'expired' ? 'signup_expired' : 'signup_bad_state');
  }

  private async completeInstant(s: SignupRow, body: SignupCompleteRequest, bearer: string | null, now: Date): Promise<SignupStatusResponse> {
    const claims = await verifySignupToken(bearer);
    if (!claims || claims.signupId !== s.publicId || claims.phoneHash !== phoneHash(s.phoneE164)) throw saasError('signup_token_invalid');
    await this.claim(s, body, 'provisioning', null, now, undefined, async (tx) => {
      await this.lockPhone(tx, s.phoneE164);
      if (await this.trialAlreadyUsed(tx, s)) throw trialUsed();
    });
    try {
      const created = await this.tenantsService.create({
        slug: body.slug, nameAr: body.centerNameAr, nameEn: body.centerNameEn ?? null, ownerName: s.ownerName ?? body.centerNameAr, ownerPhone: s.phoneE164,
        ownerPassword: body.password, subscription: { planCode: SAAS_TRIAL_PLAN }, plan: undefined,
      }, {
        source: 'signup', signupId: s.id, periodPref: s.periodPref, actor: 'system', ownerLang: body.lang ?? s.lang,
        onProvisioned: (t) => this.markDone(s.id, t),
        onFailed: (_id, err) => this.markFailed(s.id, err),
      });
      await platformConn().update(signups).set({ tenantId: created.tenantId, updatedAt: new Date() }).where(eq(signups.id, s.id));
    } catch (e) {
      // the center could not be created (slug taken by a console create meanwhile, plan archived…): back to step 3
      await platformConn().update(signups).set({ status: 'verified', updatedAt: new Date() }).where(and(eq(signups.id, s.id), eq(signups.status, 'provisioning')));
      throw e;
    }
    return this.statusOf(await this.byPublicId(s.publicId), bearer);
  }

  private async completeAssisted(s: SignupRow, body: SignupCompleteRequest, now: Date): Promise<SignupStatusResponse> {
    // the signup's own time trap: a human needs more than a few seconds between step 1 and step 3
    if (now.getTime() - s.createdAt.getTime() < FORM_TOKEN_MIN_SEC * 1000) throw saasError('form_rejected', { reason: 'too_fast' });
    const hash = await hashPassword(body.password);
    const lang = body.lang ?? s.lang ?? maybeCtx()?.lang ?? 'ar';
    await this.claim(s, body, 'awaiting_approval', hash, now, async (tx) => {
      const lead = await insertLead(tx, {
        kind: 'assisted_signup', name: s.ownerName ?? body.centerNameAr, phoneE164: s.phoneE164, centerName: body.centerNameAr, governorate: body.governorate,
        studentsRange: body.studentsRange, utm: s.utm, lang, consent: { privacy: s.consents.privacy ?? true, marketing: s.consents.marketing ?? false },
        ipHash: s.ipHash, signupId: s.id, sourcePath: '/signup',
      });
      await tx.update(signups).set({ leadId: lead.id }).where(eq(signups.id, s.id));
    });
    await visitorAudit('signup.awaiting_approval', null, { signupId: s.id });
    return this.statusOf(await this.byPublicId(s.publicId), null);
  }

  /**
   * Move the signup to `status` with the center details and the slug (the open-signup unique index makes a slug race
   * a 409). `guard` runs first and `extra` last, both in the same transaction.
   */
  private async claim(s: SignupRow, body: SignupCompleteRequest, status: 'provisioning' | 'awaiting_approval', hash: string | null, now: Date,
    extra?: (tx: PlatformConn) => Promise<void>, guard?: (tx: PlatformConn) => Promise<void>): Promise<void> {
    const slug = body.slug.trim().toLowerCase();
    const problem = slugProblem(slug);
    if (problem) throw saasError(problem);
    await runInPlatformTx(async (tx) => {
      await guard?.(tx);
      const [cur] = await tx.select().from(signups).where(eq(signups.id, s.id)).for('update');
      if (!cur || cur.status !== s.status) throw saasError('signup_bad_state');
      if (await this.slugUsedByCenter(tx, slug)) throw saasError('slug_taken');
      await this.releaseStaleHolders(tx, slug, s.id, now);
      try {
        await tx.transaction(async (sp) => {
          await sp.update(signups).set({
            status, slug, slugReservedUntil: null, centerNameAr: body.centerNameAr, centerNameEn: body.centerNameEn ?? null, governorate: body.governorate,
            studentsRange: body.studentsRange, ownerPasswordHash: hash, updatedAt: now, ...(body.lang ? { lang: body.lang } : {}),
          }).where(eq(signups.id, s.id));
        });
      } catch (e) {
        if (isSlugRace(e)) throw saasError('slug_taken');
        throw e;
      }
      await extra?.(tx);
    });
  }

  /* ------------------------------------------------------------------ step 4 «تجهيز مركزك» */

  /** GET …/status; with the signup token (instant, done) it carries the handoff link into the center. */
  async status(publicId: string, bearer: string | null): Promise<SignupStatusResponse> {
    let s = await this.byPublicId(publicId);
    if ((s.status === 'provisioning' || s.status === 'failed') && s.tenantId) {
      await this.reconcile(s);
      s = await this.byPublicId(publicId);
    }
    return this.statusOf(s, bearer);
  }

  private async statusOf(s: SignupRow, bearer: string | null): Promise<SignupStatusResponse> {
    let provision: ProvisionStatus | null = null;
    let tenant: TenantRecord | null = null;
    if (s.tenantId) {
      tenant = await this.tenantsService.get(s.tenantId).catch(() => null);
      provision = tenant ? await this.tenantsService.status(tenant.id) : null;
    }
    const urls = s.slug && tenant ? centerUrls(tenant.slug) : null;
    let handoffUrl: string | null = null;
    if (s.status === 'done' && tenant && urls && bearer) {
      const claims = await verifySignupToken(bearer);
      if (claims && claims.signupId === s.publicId && claims.phoneHash === phoneHash(s.phoneE164)) {
        const token = await this.mintHandoff(s, tenant);
        if (token) handoffUrl = `${urls.login}#${HANDOFF_FRAGMENT}=${token}`;
      }
    }
    return { signupId: s.publicId, status: s.status, provision, handoffUrl, centerUrl: urls?.root ?? null };
  }

  /** A single-use handoff into the new center (120 s, jti stored hashed), or null past the 10-minute window / cap. */
  private async mintHandoff(s: SignupRow, t: TenantRecord, now: Date = new Date()): Promise<string | null> {
    if (t.status !== 'active' || t.signupId !== s.id || now.getTime() - t.createdAt.getTime() > HANDOFF_WINDOW_MS || !t.ownerPhone) return null;
    const [{ n }] = (await platformConn().select({ n: count() }).from(authHandoffs).where(eq(authHandoffs.signupId, s.id))) as [{ n: number }];
    if (Number(n) >= HANDOFF_MAX_PER_SIGNUP) return null;
    const { token, jti } = await signHandoffToken(t.id);
    await platformConn().insert(authHandoffs).values({
      jtiHash: sha256Hex(jti), tenantId: t.id, userLogin: e164ToLocal(t.ownerPhone), signupId: s.id, expiresAt: new Date(now.getTime() + HANDOFF_TTL_SEC * 1000),
    });
    return token;
  }

  /* ------------------------------------------------------------------ admin decisions (assisted) */

  /** «اعتماد»: provision the center with the stored password hash (signups.id = the engine id). */
  async approve(id: number, adminId: number, reason: string | null): Promise<SignupStatusResponse> {
    const s = await this.byId(id);
    if (s.status !== 'awaiting_approval' || !s.ownerPasswordHash || !s.slug || !s.centerNameAr) throw saasError('signup_bad_state');
    await runInPlatformTx(async (tx) => {
      await this.lockPhone(tx, s.phoneE164);
      if (await this.trialAlreadyUsed(tx, s)) throw trialUsed();
      const moved = await tx.update(signups).set({ status: 'provisioning', updatedAt: new Date() })
        .where(and(eq(signups.id, s.id), eq(signups.status, 'awaiting_approval'))).returning({ id: signups.id });
      if (!moved.length) throw saasError('signup_bad_state');
    });
    try {
      const created = await this.tenantsService.create({
        slug: s.slug, nameAr: s.centerNameAr, nameEn: s.centerNameEn, ownerName: s.ownerName ?? s.centerNameAr, ownerPhone: s.phoneE164, ownerPassword: null,
        subscription: { planCode: SAAS_TRIAL_PLAN }, plan: undefined,
      }, {
        source: 'signup', signupId: s.id, ownerPasswordHash: s.ownerPasswordHash, periodPref: s.periodPref, actor: `admin:${adminId}`, ownerLang: s.lang,
        onProvisioned: (t) => this.markDone(s.id, t),
        onFailed: (_id, err) => this.markFailed(s.id, err),
      });
      // the center row now holds the hash (tenants.settings.pendingOwner, removed by the seed): none left here
      await platformConn().update(signups).set({ tenantId: created.tenantId, ownerPasswordHash: null, updatedAt: new Date() }).where(eq(signups.id, s.id));
      if (s.leadId) await platformConn().update(leads).set({ tenantId: created.tenantId, updatedAt: new Date() }).where(eq(leads.id, s.leadId));
    } catch (e) {
      await platformConn().update(signups).set({ status: 'awaiting_approval', updatedAt: new Date() }).where(and(eq(signups.id, s.id), eq(signups.status, 'provisioning')));
      throw e;
    }
    await platformAuditLog('signup.approved', null, { signupId: s.id, adminId, reason: reason ?? null });
    return this.statusOf(await this.byId(id), null);
  }

  /** «رفض»: the reason is kept on the signup (`error`) and audited; the password hash is dropped. */
  async reject(id: number, adminId: number, reason: string): Promise<SignupStatusResponse> {
    const s = await this.byId(id);
    const moved = await platformConn().update(signups).set({ status: 'rejected', error: reason.slice(0, 500), ownerPasswordHash: null, slugReservedUntil: null, updatedAt: new Date() })
      .where(and(eq(signups.id, s.id), inArray(signups.status, ['started', 'otp_sent', 'verified', 'awaiting_approval']))).returning({ id: signups.id });
    if (!moved.length) throw saasError('signup_bad_state');
    await platformAuditLog('signup.rejected', null, { signupId: s.id, adminId, reason });
    return this.statusOf(await this.byId(id), null);
  }

  /* ------------------------------------------------------------------ the sweep (commerce/jobs.ts, every 15 min) */

  /**
   * - provisioning / failed signups follow their center (done → handoff possible, analytics; failed → error); one
 *   left in provisioning without a center for 10 minutes is linked to the center made for it, or failed;
   * - unverified signups (started, otp_sent) expire after 24 h; verified ones too, after becoming a `signup_abandoned`
   *   lead when the owner gave marketing consent;
   * - assisted signups nobody decided expire after 30 days. Expiring clears the password hash.
   */
  async sweep(now: Date = new Date()): Promise<{ reconciled: number; expired: number; abandonedLeads: number }> {
    let reconciled = 0;
    let expired = 0;
    let abandonedLeads = 0;
    // a signup left in `provisioning` without its center (the process stopped between the claim and the center's
    // transaction, or before the link was written): link the center made for it, else it failed — otherwise it would
    // hold its slug and count as the phone's trial forever
    const orphans = await platformConn().select({ id: signups.id }).from(signups).where(and(
      eq(signups.status, 'provisioning'), isNull(signups.tenantId), lt(signups.updatedAt, new Date(now.getTime() - ORPHAN_AFTER_MS))));
    for (const o of orphans) {
      const [t] = await platformConn().select({ id: tenants.id }).from(tenants).where(eq(tenants.signupId, o.id)).limit(1);
      if (t) await platformConn().update(signups).set({ tenantId: t.id, updatedAt: now }).where(and(eq(signups.id, o.id), isNull(signups.tenantId)));
      else if (await this.markFailed(o.id, 'interrupted before the center was created')) reconciled++;
    }
    const pending = await platformConn().select().from(signups).where(and(inArray(signups.status, ['provisioning', 'failed']), isNotNull(signups.tenantId)));
    for (const s of pending) if (await this.reconcile(s)) reconciled++;

    const dayAgo = new Date(now.getTime() - SIGNUP_LIMITS.abandonedLeadAfterHours * 3_600_000);
    const abandoned = await platformConn().select().from(signups)
      .where(and(eq(signups.status, 'verified'), lt(signups.verifiedAt, dayAgo), sql`${signups.leadId} is null`));
    for (const s of abandoned) {
      await runInPlatformTx(async (tx) => {
        const [cur] = await tx.select().from(signups).where(eq(signups.id, s.id)).for('update');
        if (!cur || cur.status !== 'verified') return;
        if (cur.consents.marketing) {
          const lead = await insertLead(tx, {
            kind: 'signup_abandoned', name: cur.ownerName ?? '—', phoneE164: cur.phoneE164, centerName: cur.centerNameAr, governorate: cur.governorate,
            studentsRange: cur.studentsRange, utm: cur.utm, lang: cur.lang ?? 'ar', consent: { privacy: cur.consents.privacy ?? true, marketing: true },
            ipHash: cur.ipHash, signupId: cur.id, sourcePath: '/signup',
          });
          await tx.update(signups).set({ leadId: lead.id }).where(eq(signups.id, cur.id));
          abandonedLeads++;
        }
        await tx.update(signups).set({ status: 'expired', ownerPasswordHash: null, slugReservedUntil: null, updatedAt: now }).where(eq(signups.id, cur.id));
        expired++;
      });
    }
    const stale = await platformConn().update(signups).set({ status: 'expired', ownerPasswordHash: null, slugReservedUntil: null, updatedAt: now }).where(or(
      and(inArray(signups.status, ['started', 'otp_sent']), lt(signups.createdAt, dayAgo)),
      and(eq(signups.status, 'awaiting_approval'), lt(signups.updatedAt, new Date(now.getTime() - ASSISTED_EXPIRE_DAYS * 86_400_000))),
    )).returning({ id: signups.id });
    expired += stale.length;
    return { reconciled, expired, abandonedLeads };
  }

  /* ------------------------------------------------------------------ helpers */

  async byPublicId(publicId: string): Promise<SignupRow> {
    const s = await this.findByPublicId(publicId);
    if (!s) throw saasError('signup_not_found');
    return s;
  }

  private async findByPublicId(publicId: string): Promise<SignupRow | null> {
    if (!/^[0-9a-f-]{36}$/i.test(publicId)) return null;
    const [s] = await platformConn().select().from(signups).where(eq(signups.publicId, publicId)).limit(1);
    return s ?? null;
  }

  private async byId(id: number): Promise<SignupRow> {
    const [s] = await platformConn().select().from(signups).where(eq(signups.id, id)).limit(1);
    if (!s) throw saasError('signup_not_found');
    return s;
  }

  /** Signups by phone / ip and the platform caps, counted in `signups` (so they survive a restart). */
  private async startCounts(phoneE164: string, ih: string | null, now: Date): Promise<{ perIp: number; perPhone: number; hour: number; day: number }> {
    const r = await platformConn().execute(sql`
      select
        count(*) filter (where ${ih}::text is not null and ip_hash = ${ih} and created_at > ${now}::timestamptz - interval '1 hour')::int as "perIp",
        count(*) filter (where phone_e164 = ${phoneE164})::int as "perPhone",
        count(*) filter (where created_at > ${now}::timestamptz - interval '1 hour')::int as hour,
        count(*)::int as day
      from signups where created_at > ${now}::timestamptz - interval '1 day'`);
    const c = r.rows[0] as Record<string, number>;
    return { perIp: Number(c['perIp']), perPhone: Number(c['perPhone']), hour: Number(c['hour']), day: Number(c['day']) };
  }

  /**
   * One trial per verified phone: another signup of this phone that reached provisioning / done, or a center it owns
   * that came from a signup or ever had a trial (a billable subscription). A founding center's owner may still try
   * a second center. Call it inside the transaction that holds lockPhone().
   */
  private async trialAlreadyUsed(conn: PlatformConn, s: SignupRow): Promise<boolean> {
    const done = await conn.select({ id: signups.id }).from(signups)
      .where(and(eq(signups.phoneE164, s.phoneE164), ne(signups.id, s.id), inArray(signups.status, ['provisioning', 'done']))).limit(1);
    if (done.length) return true;
    const owned = await conn.execute(sql`
      select 1 from tenants t left join subscriptions sub on sub.tenant_id = t.id
      where t.owner_phone = ${s.phoneE164} and (t.source = 'signup' or sub.billing_mode = 'invoice') limit 1`);
    return owned.rows.length > 0;
  }

  /** Serializes the trial decision of one phone (two signups of the same phone completing at once). */
  private async lockPhone(tx: PlatformConn, phoneE164: string): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`signup-phone:${phoneE164}`}))`);
  }

  /** The centers this phone owns (shown once the phone is proven). */
  private async centersOf(phoneE164: string): Promise<FoundCenter[]> {
    const rows = await platformConn().select({ slug: tenants.slug, nameAr: tenants.nameAr, nameEn: tenants.nameEn }).from(tenants)
      .where(and(eq(tenants.ownerPhone, phoneE164), inArray(tenants.status, ['active', 'suspended']))).orderBy(tenants.id);
    return rows.map((t) => ({ slug: t.slug, nameAr: t.nameAr, nameEn: t.nameEn, url: centerUrls(t.slug).login }));
  }

  private async slugUsedByCenter(conn: PlatformConn, slug: string): Promise<boolean> {
    const t = await conn.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, slug)).limit(1);
    if (t.length) return true;
    const d = await conn.select({ id: tenantDomains.id }).from(tenantDomains).where(eq(tenantDomains.domain, primaryDomainFor(slug, env().TENANT_BASE_DOMAIN))).limit(1);
    return d.length > 0;
  }

  /** Free the slug from open signups (not this one) whose 30-minute hold ran out (assisted / provisioning ones keep it). */
  private async releaseStaleHolders(tx: PlatformConn, slug: string, ownId: number, now: Date): Promise<void> {
    await tx.update(signups).set({ slug: null, slugReservedUntil: null }).where(and(
      eq(signups.slug, slug), ne(signups.id, ownId), inArray(signups.status, ['started', 'otp_sent', 'verified']),
      or(sql`${signups.slugReservedUntil} is null`, lt(signups.slugReservedUntil, now))));
  }

  /** Hold `slug` for signup `id` for 30 minutes; false when another open signup holds it. */
  private async reserveSlug(id: number, slug: string, now: Date): Promise<boolean> {
    try {
      await runInPlatformTx(async (tx) => {
        await this.releaseStaleHolders(tx, slug, id, now);
        await tx.update(signups).set({ slug, slugReservedUntil: new Date(now.getTime() + SIGNUP_LIMITS.slugReserveMinutes * 60_000), updatedAt: now })
          .where(eq(signups.id, id));
      });
      return true;
    } catch (e) {
      if (isSlugRace(e)) return false;
      throw e;
    }
  }

  /** Bring a provisioning / failed signup in line with its center; true when it changed. */
  private async reconcile(s: SignupRow): Promise<boolean> {
    if (!s.tenantId) return false;
    const t = await this.tenantsService.get(s.tenantId).catch(() => null);
    if (!t) return false;
    if (t.status === 'active') return this.markDone(s.id, t);
    if (t.status === 'failed' && s.status === 'provisioning') return this.markFailed(s.id, t.migrationError ?? 'provisioning failed');
    return false;
  }

  /**
   * provisioning / failed → done (once): password hash gone, the lead linked, the server-side trial_start event, then
   * the new-trial alert to the sales phone.
   */
  private async markDone(id: number, t: TenantRecord): Promise<boolean> {
    const [s] = await platformConn().update(signups).set({ status: 'done', ownerPasswordHash: null, slugReservedUntil: null, error: null, tenantId: t.id, updatedAt: new Date() })
      .where(and(eq(signups.id, id), inArray(signups.status, ['provisioning', 'failed']))).returning();
    if (!s) return false;
    if (s.leadId) await platformConn().update(leads).set({ tenantId: t.id, updatedAt: new Date() }).where(eq(leads.id, s.leadId));
    this.events.trialStart(s);
    await visitorAudit('signup.done', t.id, { signupId: s.id });
    this.log.log({ msg: 'signup done', signupId: s.id, tenantId: t.id });
    await this.salesAlert(s, t);
    return true;
  }

  /** The new-trial alert (sales-alert.ts): logged, never thrown — the signup is done whatever happens here. */
  private async salesAlert(s: SignupRow, t: TenantRecord): Promise<void> {
    try {
      const outcome = await queueSalesTrialAlert(this.issuer.get(), s, t);
      if (outcome === 'queued') this.log.log({ msg: 'sales alert queued', signupId: s.id, tenantId: t.id });
      else this.log.debug({ msg: 'sales alert not queued', signupId: s.id, tenantId: t.id, reason: outcome });
    } catch (e) {
      this.log.warn({ msg: 'sales alert failed', signupId: s.id, tenantId: t.id, err: e instanceof Error ? loggableError(e).msg : String(e) });
    }
  }

  /** provisioning → failed: the error kept; the password hash goes (a retried center uses the copy its own row holds). */
  private async markFailed(id: number, error: string): Promise<boolean> {
    const r = await platformConn().update(signups).set({ status: 'failed', error: error.slice(0, 500), ownerPasswordHash: null, updatedAt: new Date() })
      .where(and(eq(signups.id, id), eq(signups.status, 'provisioning'))).returning({ id: signups.id });
    return r.length > 0;
  }
}
