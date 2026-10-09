/**
 * How a code leaves ECMS (`OTP_DELIVERY`, docs/SAAS-DESIGN.md §3.7):
 *  - off   nothing is delivered: signup falls back to `assisted`, find-center answers otp_not_configured;
 *  - log   the code is written to the log, kept in a small in-process outbox the specs read, and — when ODOO_API_URL
 *          points at a loopback host (the fake Odoo of test/fakes/fake-odoo-server.ts) — posted to that server's
 *          /__otp, where an e2e reads it; config/env.ts refuses `log` in production;
 *  - odoo  `send_otp` through the Odoo bridge (OdooService.sendOtp; key otp:<challengeId>:<send_count>).
 */
import { Logger } from '@nestjs/common';
import { otpSendKey, type Lang, type OtpChannel, type OtpDeliveryMode, type OtpPrefer, type OtpPurpose } from '@ecms/shared';
import { env } from '../../config/env.js';
import type { OdooService } from '../odoo/odoo.service.js';
import { maskPhone } from './otp-policy.js';

export interface OtpDeliveryRequest {
  challengeId: string;
  sendCount: number;
  purpose: OtpPurpose;
  phoneE164: string;
  code: string;
  lang: Lang;
  prefer: OtpPrefer;
  isResend: boolean;
  smsText: string;
}

export interface OtpDeliveryResult {
  sent: boolean;
  channel: OtpChannel | null;
  reason: string | null;
  /** delivery is impossible right now (off, not configured, not installed, refused credentials) */
  unavailable: boolean;
}

let modeOverride: OtpDeliveryMode | null = null;
/** OTP_DELIVERY (tests may override it). */
export const otpDeliveryMode = (): OtpDeliveryMode => modeOverride ?? env().OTP_DELIVERY;
/** Tests only. null = env OTP_DELIVERY. */
export function setOtpDeliveryModeForTests(m: OtpDeliveryMode | null): void {
  modeOverride = m;
}

/** The log mode's outbox (in memory, newest last, at most 50): never filled in odoo / off mode. */
export interface LoggedOtp {
  at: string;
  challengeId: string;
  purpose: OtpPurpose;
  phoneE164: string;
  code: string;
}
const outbox: LoggedOtp[] = [];
export const loggedOtps = (): readonly LoggedOtp[] => outbox;
/** The newest logged code for a phone (specs). */
export const lastLoggedOtp = (phoneE164: string): string | null => [...outbox].reverse().find((o) => o.phoneE164 === phoneE164)?.code ?? null;

const log = new Logger('OtpDelivery');

/** Whether a code can be delivered at all right now (signup decides instant vs assisted with it). */
export function otpDeliveryAvailable(odoo: Pick<OdooService, 'deliveryLikelyAvailable'>): boolean {
  const mode = otpDeliveryMode();
  if (mode === 'off') return false;
  if (mode === 'log') return true;
  return !!env().ODOO_API_URL && odoo.deliveryLikelyAvailable();
}

/** The fake Odoo's /__otp on a loopback ODOO_API_URL (log mode only; best effort, never awaited by the caller). */
async function postToFakeOutbox(r: OtpDeliveryRequest): Promise<void> {
  const url = env().ODOO_API_URL;
  if (!url) return;
  try {
    const u = new URL(url);
    if (!isLoopbackHost(u.hostname)) return;
    const res = await fetch(`${u.origin}/__otp`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(2_000),
      body: JSON.stringify({
        key: otpSendKey(r.challengeId, r.sendCount), phone: r.phoneE164, code: r.code, channel: 'sms', purpose: r.purpose, lang: r.lang, smsText: r.smsText,
        isResend: r.isResend,
      }),
    });
    await res.body?.cancel().catch(() => undefined);
  } catch {
    /* no fake server listening: the log line is enough */
  }
}

const isLoopbackHost = (h: string): boolean => h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';

export async function deliverOtp(odoo: Pick<OdooService, 'sendOtp'>, r: OtpDeliveryRequest): Promise<OtpDeliveryResult> {
  const mode = otpDeliveryMode();
  if (mode === 'off') return { sent: false, channel: null, reason: 'delivery_off', unavailable: true };
  if (mode === 'log') {
    outbox.push({ at: new Date().toISOString(), challengeId: r.challengeId, purpose: r.purpose, phoneE164: r.phoneE164, code: r.code });
    if (outbox.length > 50) outbox.shift();
    // development / e2e only (refused in production by config/env.ts)
    log.warn({ msg: 'otp (log delivery)', purpose: r.purpose, phone: maskPhone(r.phoneE164), challengeId: r.challengeId, sendCount: r.sendCount, code: r.code });
    void postToFakeOutbox(r);
    return { sent: true, channel: 'sms', reason: null, unavailable: false };
  }
  return odoo.sendOtp({
    idempotencyKey: otpSendKey(r.challengeId, r.sendCount), phoneE164: r.phoneE164, code: r.code, lang: r.lang, purpose: r.purpose,
    prefer: r.prefer, isResend: r.isResend, smsText: r.smsText, brand: 'ECMS Pro',
  });
}
