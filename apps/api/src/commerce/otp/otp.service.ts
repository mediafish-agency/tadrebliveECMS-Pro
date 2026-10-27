/**
 * One-time codes for every purpose (docs/SAAS-DESIGN.md §3.7; `otp_challenges`): signup, find-center, and the portal
 * from Phase 4. ECMS generates and verifies every code; Odoo only delivers it.
 *
 * A send (first or resend) runs in two steps:
 *  1. runInPlatformTx(), serialized per phone (advisory lock): the limits and the purpose's budget are counted in the
 *     DB (they survive a restart), then the intent is persisted — a new code_hmac, `send_count + 1`, `last_sent_at`,
 *     the new expiry — and committed BEFORE any delivery call (the lms-worker pattern);
 *  2. the delivery with the key `otp:<challengeId>:<send_count>`: a resend is a new key and really sends again, while a
 *     transport retry of the same send is deduplicated by Odoo. The outcome is written back to the row.
 * The raw phone is never stored (phone_hash), nor the code (code_hmac); a code is compared in constant time and is
 * consumed by the first successful verification.
 *
 * Phase 5 (M2, docs/PHASE5-PLAN.md §A «OTP routing»): a `portal_login` code may go through the CENTER's own WhatsApp
 * Business number — OTP_CENTER_ROUTE (whatsapp/send/wa-otp-route.ts) is resolved BEFORE step 1 (for every phone, linked or
 * not: the same work, the same time), and step 1 records `otp_challenges.route`. A center-route code is exempt from the
 * platform's per-center budget (it counts the central route's codes only); the center's own daily cap and every
 * per-phone / per-ip limit count both routes. Step 2 then sends through the center's number; a send Meta REFUSED before
 * accepting falls back, in the same run, to the central route with the SAME code (while the platform's budget of central
 * codes has room) and the challenge's route becomes `central`; an ambiguous one (the answer was lost) never falls back.
 * A resend after a later failure of the center's send (or a refusal) goes central. Signup and find-center are always central.
 *
 * `password_reset` («نسيت كلمة المرور؟» of a center owner, auth/password-reset/**): always central, always `issue()` (a
 * request is a new challenge); its step 1 (ownerResetStep) also takes the center's lock, counts the hourly limits of
 * OWNER_RESET_LIMITS (ownerResetSendDecision: per number on the center, per address, per center — delivered or not) and
 * ends the number's earlier codes on the center (`consumed_at`) before the new challenge is stored, 10 minutes long.
 * `center_reset` (the signed-in owner's «إعادة تهيئة بيانات المركز», commerce/center-reset/**) goes the same way with
 * CENTER_RESET_LIMITS (its own counts: the two purposes never share a limit).
 *
 * Phase 8 (P8-A2): `deviceHash` (an «ECMS Pro» app request's X-ECMS-Device sha256) is stored on the challenge
 * (otp_challenges.device_hash) and counted: a portal code's per-number windows per (number, device), its budget share
 * per device beside the address's; app_find_center per device an hour (otp-policy.ts). Without it nothing changes.
 */
import { randomUUID } from 'node:crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { OTP_LIMITS, cairoToday, type Lang, type OtpChallengeInfo, type OtpChannel, type OtpPrefer, type OtpPurpose } from '@ecms/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { otpChallenges } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { ipHash, otpCodeHmac, phoneHash, sameHex } from '../common/keys.js';
import { saasError } from '../common/messages.js';
import { OdooService } from '../odoo/odoo.service.js';
import { getSetting, platformConn } from '../settings/platform-settings.js';
import { OTP_CENTER_ROUTE, type OtpCenterRoute, type OtpCenterSender } from './otp-center-route.js';
import { deliverOtp, otpDeliveryAvailable, type OtpDeliveryResult } from './otp-delivery.js';
import {
  CHALLENGE_RESEND_WINDOW_SEC, budgetOf, centralFallbackAllowed, generateOtpCode, ipGroupOf, isOwnerCodePurpose, otpSendDecision, otpTtlSec, ownerCodeLimits,
  ownerResetSendDecision, renderSmsText, resendWaitSec, verifyBlock, type OtpRoute, type OtpSendCounts, type OwnerCodePurpose, type OwnerResetCounts,
} from './otp-policy.js';

export interface OtpSendInput {
  purpose: OtpPurpose;
  phoneE164: string;
  lang: Lang;
  ip: string | null;
  tenantId?: number | null;
  /** the challenge id (a signup's public id); default a random uuid */
  id?: string;
  /** false: the send is counted and stored exactly like a real one, but nothing leaves (find-center for an unknown phone) */
  deliver?: boolean;
  /** deliver after answering (find-center: the same response time for any phone) */
  background?: boolean;
  prefer?: OtpPrefer;
  /**
   * The portal (Phase 4, A6): the center's own daily cap (`portal_settings.daily_otp_cap`); the budget is the smaller of
   * it and the platform's per-center budget. `portal_login` must carry `tenantId` (its sends are counted per center).
   */
  budgetCap?: number | null;
  /** Phase 8 (P8-A2): an «ECMS Pro» app request's device (the sha256 of X-ECMS-Device): the per-device limits; null = the web */
  deviceHash?: string | null;
}

/** The ops-alert subject of a purpose's budget: the portal's is per center (`portal_login:t<id>`), so one center never hides another's. */
export const otpBudgetSubject = (purpose: OtpPurpose, tenantId: number | null | undefined): string =>
  purpose === 'portal_login' && tenantId ? `portal_login:t${tenantId}` : purpose;

export interface OtpSendResult {
  challengeId: string;
  info: OtpChallengeInfo;
  /** null when nothing was delivered yet (background, or deliver: false) */
  delivery: OtpDeliveryResult | null;
}

export interface OtpVerified {
  challengeId: string;
  phoneHash: string;
  tenantId: number | null;
}

type Row = typeof otpChallenges.$inferSelect;

/** The outcome of a send's first (transactional) step. `prefer`: the purpose's own channel order (password_reset). */
type SendStep =
  | { blocked: 'otp_invalid' | 'otp_expired' | 'otp_resend_too_soon' | 'otp_rate_limited' | 'otp_budget_exhausted'; retryAfterSec?: number; used?: number; ipShare?: true }
  | { id: string; sendCount: number; budgetAlert: boolean; counts: OtpSendCounts; route: OtpRoute; fallbackOk: boolean; prefer?: OtpPrefer };

const NO_COUNTS: OtpSendCounts = { phone15m: 0, phoneDay: 0, ipHour: 0, purposeToday: 0 };

/**
 * An owner code purpose's counts (OwnerResetCounts; one query): the number's requests on THIS center in the last hour and
 * its newest one, the address's requests on every center in the last hour (`ipHashes`: the hashes that can name it over
 * the hour — two across Cairo midnight), the center's requests in the last hour. Σ send_count: a request is one send.
 */
async function countOwnerResetSends(tx: PlatformConn, purpose: OwnerCodePurpose, ph: string, ipHashes: string[], tenantId: number, now: Date): Promise<OwnerResetCounts> {
  const hour = sql`created_at > ${now}::timestamptz - interval '1 hour'`;
  const ips = ipHashes.length ? sql`ip_hash in (${sql.join(ipHashes.map((h) => sql`${h}`), sql`, `)})` : sql`false`;
  const r = await tx.execute(sql`
    select
      coalesce(sum(send_count) filter (where phone_hash = ${ph} and tenant_id = ${tenantId}::int and ${hour}), 0)::int as "phoneHour",
      max(last_sent_at) filter (where phone_hash = ${ph} and tenant_id = ${tenantId}::int) as "lastSentAt",
      coalesce(sum(send_count) filter (where ${ips} and ${hour}), 0)::int as "ipHour",
      coalesce(sum(send_count) filter (where tenant_id = ${tenantId}::int and ${hour}), 0)::int as "centerHour"
    from otp_challenges
    where purpose = ${purpose} and created_at > ${now}::timestamptz - interval '1 day'`);
  const row = r.rows[0] as { phoneHour: number; lastSentAt: Date | string | null; ipHour: number; centerHour: number };
  return {
    phoneHour: Number(row.phoneHour), lastSentAt: row.lastSentAt ? new Date(row.lastSentAt) : null, ipHour: Number(row.ipHour), centerHour: Number(row.centerHour),
  };
}

/**
 * Σ send_count per window (one query; the windows are anchored on created_at, see otp-policy.ts). The PHONE windows
 * count the purpose's phone group: signup + find-center together, per number; the portal's sends of THIS center only
 * (a portal is public on every center host: its requests can never use up a number's codes on another center or for
 * signup / «find my center»), per (number, ip hash) for the 3 / 15 min and 6 / day, and per number from any address
 * for the ceiling (`phoneDayAll`). The portal's ip windows count this center only (`ipHour`, `ipToday`).
 * A resend moves its challenge to the resending address (ip_hash): one person changing networks mid-sign-in.
 */
async function countSends(tx: PlatformConn, purpose: OtpPurpose, ph: string, ih: string | null, tenantId: number | null, now: Date, dh: string | null = null): Promise<OtpSendCounts> {
  const day = cairoToday(now);
  const portal = purpose === 'portal_login';
  const ipPurposes = sql.join(ipGroupOf(purpose).map((p) => sql`${p}`), sql`, `);
  const sameTenant = portal ? sql`and tenant_id is not distinct from ${tenantId}::int` : sql``;
  const phoneScope = portal
    ? sql`purpose = 'portal_login' and tenant_id is not distinct from ${tenantId}::int`
    : sql`purpose <> 'portal_login'`;
  // the portal's per-number windows are per (number, address) — an app request's per (number, DEVICE) (Phase 8); signup's per number
  const sameIp = portal ? (dh ? sql`and device_hash = ${dh}::text` : sql`and ip_hash is not distinct from ${ih}::text`) : sql``;
  const today = sql`created_at >= (${day}::date)::timestamp at time zone 'Africa/Cairo'`;
  const r = await tx.execute(sql`
    select
      coalesce(sum(send_count) filter (where phone_hash = ${ph} and ${phoneScope} ${sameIp} and created_at > ${now}::timestamptz - interval '15 minutes'), 0)::int as phone15m,
      coalesce(sum(send_count) filter (where phone_hash = ${ph} and ${phoneScope} ${sameIp}), 0)::int as "phoneDay",
      coalesce(sum(send_count) filter (where phone_hash = ${ph} and ${phoneScope}), 0)::int as "phoneDayAll",
      coalesce(sum(send_count) filter (where ${ih}::text is not null and ip_hash = ${ih} and purpose in (${ipPurposes}) ${sameTenant}
        and created_at > ${now}::timestamptz - interval '1 hour'), 0)::int as "ipHour",
      coalesce(sum(send_count) filter (where ${portal}::boolean and ${ih}::text is not null and ip_hash = ${ih} and purpose = 'portal_login' ${sameTenant}
        and ${today}), 0)::int as "ipToday",
      coalesce(sum(send_count) filter (where purpose = ${purpose} ${sameTenant} and ${today}), 0)::int as "purposeToday",
      coalesce(sum(send_count) filter (where purpose = ${purpose} ${sameTenant} and ${today} and route <> 'center'), 0)::int as "purposeTodayCentral",
      coalesce(sum(send_count) filter (where ${portal}::boolean and ${dh}::text is not null and device_hash = ${dh}::text and purpose = 'portal_login' ${sameTenant}
        and ${today}), 0)::int as "deviceToday",
      coalesce(sum(send_count) filter (where ${dh}::text is not null and device_hash = ${dh}::text and purpose = ${purpose}
        and created_at > ${now}::timestamptz - interval '1 hour'), 0)::int as "deviceHour"
    from otp_challenges
    where created_at > ${now}::timestamptz - interval '1 day'`);
  const row = r.rows[0] as {
    phone15m: number; phoneDay: number; phoneDayAll: number; ipHour: number; ipToday: number; purposeToday: number; purposeTodayCentral: number; deviceToday: number; deviceHour: number;
  };
  return {
    phone15m: Number(row.phone15m), phoneDay: Number(row.phoneDay), phoneDayAll: Number(row.phoneDayAll), ipHour: Number(row.ipHour),
    ipToday: Number(row.ipToday), purposeToday: Number(row.purposeToday), purposeTodayCentral: Number(row.purposeTodayCentral),
    ...(dh ? { deviceToday: Number(row.deviceToday), deviceHour: Number(row.deviceHour) } : {}),
  };
}

@Injectable()
export class OtpService {
  private readonly log = new Logger('Otp');
  /** OTP_CENTER_ROUTE (Phase 5, M2's provider), found once; null without it */
  private centerRouteRef: OtpCenterRoute | null | undefined;

  constructor(private readonly odoo: OdooService, @Optional() private readonly moduleRef?: ModuleRef) {}

  /** Codes can be delivered right now through the CENTRAL route (OTP_DELIVERY and the Odoo bridge). */
  deliveryAvailable(): boolean {
    return otpDeliveryAvailable(this.odoo);
  }

  /**
   * A center's portal codes can be delivered right now: the central route, or the center's own WhatsApp Business number
   * (OTP_CENTER_ROUTE.ready). Without the Phase 5 provider it is exactly deliveryAvailable(). Never throws: a failing
   * readiness check reads as "no center route".
   */
  async deliveryAvailableFor(tenantId: number): Promise<boolean> {
    if (this.deliveryAvailable()) return true;
    const route = this.centerRoute();
    if (!route) return false;
    return route.ready(tenantId).catch(() => false);
  }

  /** The Phase 5 center route provider (M2), or null. */
  centerRoute(): OtpCenterRoute | null {
    if (this.centerRouteRef === undefined) {
      try {
        this.centerRouteRef = this.moduleRef?.get<OtpCenterRoute>(OTP_CENTER_ROUTE, { strict: false }) ?? null;
      } catch {
        this.centerRouteRef = null;
      }
    }
    return this.centerRouteRef;
  }

  /** A new challenge and its first send. Throws otp_rate_limited / otp_budget_exhausted (nothing stored then). */
  async issue(i: OtpSendInput): Promise<OtpSendResult> {
    return this.send(i, null);
  }

  /** Send a challenge again with a NEW code (its old one stops working). `phoneE164` must be the challenge's phone. */
  async resend(challengeId: string, i: Omit<OtpSendInput, 'id'>): Promise<OtpSendResult> {
    return this.send(i, challengeId);
  }

  /**
   * Check a code; consumes the challenge on success. A wrong code counts an attempt (committed even though the call
   * fails). Errors: otp_invalid (also an unknown or used challenge), otp_expired, otp_attempts_exceeded.
   */
  async verify(challengeId: string, code: string, purpose: OtpPurpose, now: Date = new Date()): Promise<OtpVerified> {
    if (!/^[0-9a-f-]{36}$/i.test(challengeId)) throw saasError('otp_invalid');
    const r = await runInPlatformTx(async (tx): Promise<{ ok: OtpVerified } | { err: 'otp_invalid' | 'otp_expired' | 'otp_attempts_exceeded'; left?: number }> => {
      const [c] = await tx.select().from(otpChallenges).where(eq(otpChallenges.id, challengeId)).for('update');
      if (!c) return { err: 'otp_invalid' };
      const block = verifyBlock(c, purpose, now);
      if (block) return { err: block };
      if (!/^\d{6}$/.test(code) || !sameHex(otpCodeHmac(c.id, code), c.codeHmac)) {
        const attempts = c.attempts + 1;
        await tx.update(otpChallenges).set({ attempts }).where(eq(otpChallenges.id, c.id));
        return attempts >= c.maxAttempts ? { err: 'otp_attempts_exceeded' } : { err: 'otp_invalid', left: c.maxAttempts - attempts };
      }
      await tx.update(otpChallenges).set({ verifiedAt: now, consumedAt: now }).where(eq(otpChallenges.id, c.id));
      return { ok: { challengeId: c.id, phoneHash: c.phoneHash, tenantId: c.tenantId } };
    });
    if ('err' in r) throw saasError(r.err, r.left !== undefined ? { attemptsLeft: r.left } : undefined);
    return r.ok;
  }

  /**
   * The newest challenge of `purpose` for this number on this center created in the last day, or null — the password
   * reset's confirm (its request answers no challenge id: the number and the center name the challenge).
   */
  async latestFor(purpose: OtpPurpose, tenantId: number, phoneE164: string, conn: PlatformConn = platformConn()): Promise<Row | null> {
    const [c] = await conn.select().from(otpChallenges)
      .where(and(eq(otpChallenges.phoneHash, phoneHash(phoneE164)), eq(otpChallenges.purpose, purpose), eq(otpChallenges.tenantId, tenantId),
        sql`${otpChallenges.createdAt} > now() - interval '1 day'`))
      .orderBy(sql`${otpChallenges.createdAt} desc`).limit(1);
    return c ?? null;
  }

  /** The challenge row (status of a signup's OTP, tests). */
  async get(challengeId: string, conn: PlatformConn = platformConn()): Promise<Row | null> {
    const [c] = await conn.select().from(otpChallenges).where(eq(otpChallenges.id, challengeId)).limit(1);
    return c ?? null;
  }

  private async send(i: OtpSendInput, resendOf: string | null): Promise<OtpSendResult> {
    const now = new Date();
    if (i.purpose === 'portal_login' && !i.tenantId) throw new Error('otp: a portal_login code needs its tenantId');
    if (isOwnerCodePurpose(i.purpose) && (!i.tenantId || resendOf)) throw new Error(`otp: a ${i.purpose} code needs its tenantId and is never re-sent`);
    const otp = await getSetting('otp');
    const ph = phoneHash(i.phoneE164);
    const ih = ipHash(i.ip, now);
    const code = generateOtpCode();
    let prefer: OtpPrefer = i.prefer ?? (i.purpose === 'portal_login' ? 'whatsapp_first' : resendOf ? 'whatsapp_only' : 'sms_first');
    const ttlSec = otpTtlSec(i.purpose, otp);
    const expiresAt = new Date(now.getTime() + ttlSec * 1000);
    // Phase 5: the center's own number, resolved BEFORE the budget step (never for signup / find-center)
    const center = i.purpose === 'portal_login' && i.tenantId ? await this.resolveCenter(i.tenantId, i.lang, resendOf) : null;
    const route: OtpRoute = center ? 'center' : 'central';

    const step = await runInPlatformTx(async (tx): Promise<SendStep> => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`otp:${ph}`}))`);
      if (isOwnerCodePurpose(i.purpose)) return this.ownerResetStep(tx, i.purpose, i, ph, code, expiresAt, now);
      let existing: Row | null = null;
      if (resendOf) {
        const [c] = await tx.select().from(otpChallenges).where(eq(otpChallenges.id, resendOf)).for('update');
        if (!c || c.phoneHash !== ph || c.purpose !== i.purpose || c.consumedAt) return { blocked: 'otp_invalid' };
        if (now.getTime() - c.createdAt.getTime() > CHALLENGE_RESEND_WINDOW_SEC * 1000) return { blocked: 'otp_expired' };
        const wait = resendWaitSec(c.lastSentAt, now);
        if (wait > 0) return { blocked: 'otp_resend_too_soon', retryAfterSec: wait };
        existing = c;
      }
      const dh = i.deviceHash ?? null;
      const counts = await countSends(tx, i.purpose, ph, ih, i.tenantId ?? null, now, dh);
      const decision = otpSendDecision(i.purpose, counts, otp, i.budgetCap, route, dh !== null);
      if (!decision.ok) return { blocked: decision.code, used: counts.purposeToday, ...(decision.ipShare ? { ipShare: true as const } : {}) };
      const id = existing?.id ?? i.id ?? randomUUID();
      const values = {
        codeHmac: otpCodeHmac(id, code), attempts: 0, expiresAt, lastSentAt: now, deliveryStatus: 'pending', channel: null as OtpChannel | null,
        deliveryReason: null as string | null, route,
      };
      let sendCount: number;
      if (existing) {
        sendCount = existing.sendCount + 1;
        await tx.update(otpChallenges).set({ ...values, sendCount, ipHash: ih ?? existing.ipHash, ...(i.deviceHash ? { deviceHash: i.deviceHash } : {}) }).where(eq(otpChallenges.id, id));
      } else {
        sendCount = 1;
        await tx.insert(otpChallenges).values({
          id, purpose: i.purpose, tenantId: i.tenantId ?? null, phoneHash: ph, ipHash: ih, maxAttempts: OTP_LIMITS.maxAttempts, sendCount, createdAt: now, ...values,
          ...(i.deviceHash ? { deviceHash: i.deviceHash } : {}),
        });
      }
      return { id, sendCount, budgetAlert: decision.budgetAlert, counts, route, fallbackOk: route === 'center' && centralFallbackAllowed(counts, otp) };
    });

    if ('blocked' in step) {
      if (step.ipShare) {
        // one address used its share of this center's codes today (Q1): a warning of its own — never the budget's
        // critical alert (one network must not be able to page the team), no address in it
        await raiseOpsAlert({ kind: 'otp_budget', severity: 'warning', subject: `${otpBudgetSubject(i.purpose, i.tenantId)}:ip_share`, details: { day: cairoToday(now), share: OTP_LIMITS.perIpPerDayPortal } });
      } else if (step.blocked === 'otp_budget_exhausted') {
        await raiseOpsAlert({ kind: 'otp_budget', severity: 'critical', subject: otpBudgetSubject(i.purpose, i.tenantId), details: { day: cairoToday(now), used: step.used ?? null, budget: budgetOf(i.purpose, otp, i.budgetCap), exhausted: true } });
      }
      throw saasError(step.blocked, step.retryAfterSec !== undefined ? { retryAfterSec: step.retryAfterSec } : undefined);
    }
    if (step.budgetAlert) {
      await raiseOpsAlert({ kind: 'otp_budget', severity: 'warning', subject: otpBudgetSubject(i.purpose, i.tenantId), details: { day: cairoToday(now), used: step.counts.purposeToday + 1, budget: budgetOf(i.purpose, otp, i.budgetCap, step.route), alertAtPct: otp.alertAtPct } });
    }

    if (step.prefer && !i.prefer) prefer = step.prefer;
    const info: OtpChallengeInfo = { channel: null, resendAfterSec: OTP_LIMITS.resendCooldownSec, expiresInSec: ttlSec };
    if (i.deliver === false) {
      // not awaited: an unknown phone must not answer later (or sooner) than an owner's, whose delivery runs after
      void this.record(step.id, { sent: false, channel: null, reason: 'not_sent', unavailable: false }, 'skipped');
      return { challengeId: step.id, info, delivery: null };
    }
    const central = (): Promise<OtpDeliveryResult> => deliverOtp(this.odoo, {
      challengeId: step.id, sendCount: step.sendCount, purpose: i.purpose, phoneE164: i.phoneE164, code, lang: i.lang, prefer,
      isResend: step.sendCount > 1, smsText: renderSmsText(otp.smsTemplate, i.lang, code),
    });
    const run = async (): Promise<OtpDeliveryResult> => {
      let d: OtpDeliveryResult;
      let fellBack = false;
      if (center) {
        // the center's number; a refusal BEFORE Meta accepted it → the central route with the SAME code (same run)
        const c = await center.send({ tenantId: i.tenantId!, challengeId: step.id, sendCount: step.sendCount, phoneE164: i.phoneE164, code, lang: i.lang })
          .catch(() => ({ sent: false, channel: null, reason: 'wa_error', unavailable: false, refused: false }));
        const { refused, ...res } = c;
        d = res;
        if (!c.sent && refused && step.fallbackOk && this.deliveryAvailable()) {
          d = await central();
          fellBack = true;
        }
      } else d = await central();
      await this.record(step.id, d, d.sent ? 'sent' : 'failed', fellBack ? 'central' : undefined);
      if (!d.sent && !d.unavailable) await this.watchFailures(i.purpose);
      return d;
    };
    if (i.background) {
      void run().catch((e: unknown) => this.log.warn({ msg: 'otp delivery failed', purpose: i.purpose, err: e instanceof Error ? e.message : String(e) }));
      return { challengeId: step.id, info, delivery: null };
    }
    const delivery = await run();
    return { challengeId: step.id, info: { ...info, channel: delivery.sent ? delivery.channel : null }, delivery };
  }

  /**
   * Step 1 of an owner code request — a password reset or a center reset (inside the send's transaction, after the
   * number's lock): the center's lock too (its hourly limit counts every number), the purpose's limits, then the number's
   * earlier live codes of that purpose on the center end and the new challenge is stored (the purpose's maxAttempts tries,
   * `expiresAt` = 10 minutes).
   */
  private async ownerResetStep(tx: PlatformConn, purpose: OwnerCodePurpose, i: OtpSendInput, ph: string, code: string, expiresAt: Date, now: Date): Promise<SendStep> {
    const tenantId = i.tenantId!;
    const limits = ownerCodeLimits(purpose);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`otp-reset:t${tenantId}`}))`);
    const ipHashes = [...new Set([ipHash(i.ip, now), ipHash(i.ip, new Date(now.getTime() - 3_600_000))].filter((h): h is string => !!h))];
    const decision = ownerResetSendDecision(await countOwnerResetSends(tx, purpose, ph, ipHashes, tenantId, now), now, limits);
    if (!decision.ok) return decision.code === 'otp_resend_too_soon' ? { blocked: decision.code, retryAfterSec: decision.retryAfterSec } : { blocked: decision.code };
    await tx.update(otpChallenges).set({ consumedAt: now })
      .where(and(eq(otpChallenges.purpose, purpose), eq(otpChallenges.tenantId, tenantId), eq(otpChallenges.phoneHash, ph), isNull(otpChallenges.consumedAt)));
    const id = i.id ?? randomUUID();
    await tx.insert(otpChallenges).values({
      id, purpose, tenantId, phoneHash: ph, ipHash: ipHashes[0] ?? null, codeHmac: otpCodeHmac(id, code), attempts: 0,
      maxAttempts: limits.maxAttempts, expiresAt, sendCount: 1, lastSentAt: now, deliveryStatus: 'pending', channel: null, deliveryReason: null,
      route: 'central', createdAt: now,
    });
    return { id, sendCount: 1, budgetAlert: false, counts: NO_COUNTS, route: 'central', fallbackOk: false, prefer: decision.prefer };
  }

  /**
   * The center route of a portal code (OTP_CENTER_ROUTE.resolve), or null: no provider, not ready, a resend after a failed
   * center send. Never throws (a failure is the central route).
   */
  private async resolveCenter(tenantId: number, lang: Lang, resendOf: string | null): Promise<OtpCenterSender | null> {
    const route = this.centerRoute();
    if (!route) return null;
    try {
      // the resend's challenge: wa-otp-route.ts sends a resend after a refused / failed center send centrally
      return await route.resolve(tenantId, lang, resendOf ? { challengeId: resendOf } : undefined);
    } catch {
      return null;
    }
  }

  /** The delivery outcome (after the send's transaction; a background delivery outlives its request: the pool). `route`: a fallback changed it. */
  private async record(id: string, d: OtpDeliveryResult, status: string, route?: OtpRoute): Promise<void> {
    await platformDb().update(otpChallenges).set({ deliveryStatus: status, channel: d.channel, deliveryReason: d.reason, ...(route ? { route } : {}) }).where(eq(otpChallenges.id, id))
      .catch((e: unknown) => this.log.warn({ msg: 'otp delivery status not recorded', err: e instanceof Error ? e.message : String(e) }));
  }

  /** An `otp_failure_rate` alert when at least 5 of the last hour's deliveries of a purpose failed and they are ≥ 50 %. */
  private async watchFailures(purpose: OtpPurpose): Promise<void> {
    const r = await platformDb().execute(sql`
      select count(*) filter (where delivery_status = 'failed')::int as failed, count(*) filter (where delivery_status in ('sent', 'failed'))::int as total
      from otp_challenges where purpose = ${purpose} and last_sent_at > now() - interval '1 hour'`);
    const { failed, total } = r.rows[0] as { failed: number; total: number };
    if (failed >= 5 && failed * 2 >= total) {
      await raiseOpsAlert({ kind: 'otp_failure_rate', severity: 'warning', subject: purpose, details: { failed, total, window: '1h' } });
    }
  }
}
