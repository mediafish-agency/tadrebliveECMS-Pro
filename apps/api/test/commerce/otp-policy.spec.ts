/**
 * OTP rules (docs/SAAS-DESIGN.md §3.7) as pure functions: the code, the per-phone / per-ip limits, the per-purpose
 * budgets and their 80 % alert, the resend cooldown, the verification checks, the SMS text and the Odoo key per send.
 */
import '../core/test-env.js';
import { describe, expect, it } from 'vitest';
import { CENTER_RESET_LIMITS, DEFAULT_PLATFORM_SETTINGS, OTP_LIMITS, OWNER_RESET_LIMITS, otpSendKey } from '@ecms/shared';
import {
  budgetOf, generateOtpCode, ipGroupOf, isOwnerCodePurpose, maskPhone, otpSendDecision, otpTtlSec, ownerCodeLimits, ownerResetSendDecision, perIpPerHour, renderSmsText,
  resendWaitSec, verifyBlock,
  type OtpSendCounts, type OwnerResetCounts,
} from '../../src/commerce/otp/otp-policy.js';

const OTP = DEFAULT_PLATFORM_SETTINGS.otp;
const zero: OtpSendCounts = { phone15m: 0, phoneDay: 0, ipHour: 0, purposeToday: 0 };

describe('OTP codes', () => {
  it('are 6 digits, keep leading zeros and vary', () => {
    const codes = Array.from({ length: 2000 }, generateOtpCode);
    expect(codes.every((c) => /^\d{6}$/.test(c))).toBe(true);
    expect(new Set(codes).size).toBeGreaterThan(1990);
    // ~10 % start with 0: a numeric code would have lost them
    expect(codes.filter((c) => c.startsWith('0')).length).toBeGreaterThan(100);
  });

  it('the Odoo key changes with every send of a challenge (a resend really sends; a retry of one send does not)', () => {
    const id = '3f0b8c1e-2a4d-4b8e-9c1f-0123456789ab';
    expect(otpSendKey(id, 1)).toBe(`otp:${id}:1`);
    expect(otpSendKey(id, 2)).not.toBe(otpSendKey(id, 1));
    expect(otpSendKey(id, 2)).toMatch(/^otp:[A-Za-z0-9_-]{1,100}:[0-9]{1,6}$/);
  });
});

describe('send limits and budgets', () => {
  it('per phone: 3 sends in 15 minutes, 6 a day (counted per phone group: otp.service.ts countSends)', () => {
    expect(otpSendDecision('signup', { ...zero, phone15m: 2, phoneDay: 2 }, OTP)).toEqual({ ok: true, budgetAlert: false });
    expect(otpSendDecision('signup', { ...zero, phone15m: 3, phoneDay: 3 }, OTP)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(otpSendDecision('find_center', { ...zero, phone15m: 0, phoneDay: OTP_LIMITS.perPhonePerDay }, OTP)).toEqual({ ok: false, code: 'otp_rate_limited' });
  });

  it('per ip: 20 an hour for signup and find-center together, 60 for the portal', () => {
    expect(perIpPerHour('signup')).toBe(20);
    expect(perIpPerHour('find_center')).toBe(20);
    expect(perIpPerHour('portal_login')).toBe(60);
    expect(ipGroupOf('find_center')).toEqual(['signup', 'find_center']);
    expect(ipGroupOf('portal_login')).toEqual(['portal_login']);
    expect(otpSendDecision('signup', { ...zero, ipHour: 19 }, OTP).ok).toBe(true);
    expect(otpSendDecision('signup', { ...zero, ipHour: 20 }, OTP)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(otpSendDecision('portal_login', { ...zero, ipHour: 59 }, OTP).ok).toBe(true);
    expect(otpSendDecision('portal_login', { ...zero, ipHour: 60 }, OTP)).toEqual({ ok: false, code: 'otp_rate_limited' });
  });

  it('Phase 8 (p8-0): the app\'s find-center — its own address group (40 an hour), the phone limits of signup, find-center\'s daily number', () => {
    expect(perIpPerHour('app_find_center')).toBe(OTP_LIMITS.perIpPerHourAppFind);
    expect(ipGroupOf('app_find_center')).toEqual(['app_find_center']);
    expect(ipGroupOf('signup')).toEqual(['signup', 'find_center']);
    expect(budgetOf('app_find_center', OTP)).toBe(OTP.budgets.find_center);
    expect(otpSendDecision('app_find_center', { ...zero, ipHour: OTP_LIMITS.perIpPerHourAppFind - 1 }, OTP).ok).toBe(true);
    expect(otpSendDecision('app_find_center', { ...zero, ipHour: OTP_LIMITS.perIpPerHourAppFind }, OTP)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(otpSendDecision('app_find_center', { ...zero, phone15m: OTP_LIMITS.perPhonePer15Min }, OTP)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(otpSendDecision('app_find_center', { ...zero, purposeToday: OTP.budgets.find_center }, OTP)).toEqual({ ok: false, code: 'otp_budget_exhausted' });
  });

  it('the portal (Phase 4 final follow-up): per (number, address) under a per-number ceiling of 12 a day; an address\'s share of 10 a day answered like the budget', () => {
    // phone15m / phoneDay count (number, address) there; phoneDayAll the number from any address
    expect(otpSendDecision('portal_login', { ...zero, phone15m: 2, phoneDay: 5, phoneDayAll: 11 }, OTP)).toEqual({ ok: true, budgetAlert: false });
    expect(otpSendDecision('portal_login', { ...zero, phoneDayAll: OTP_LIMITS.perPhonePerDayPortal }, OTP)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(otpSendDecision('portal_login', { ...zero, phoneDay: OTP_LIMITS.perPhonePerDay, phoneDayAll: 6 }, OTP)).toEqual({ ok: false, code: 'otp_rate_limited' });
    // signup has no such ceiling (and no share): only its per-number windows
    expect(otpSendDecision('signup', { ...zero, phoneDayAll: 50, ipToday: 50 }, OTP).ok).toBe(true);
    expect(otpSendDecision('portal_login', { ...zero, ipToday: OTP_LIMITS.perIpPerDayPortal - 1 }, OTP).ok).toBe(true);
    expect(otpSendDecision('portal_login', { ...zero, ipToday: OTP_LIMITS.perIpPerDayPortal }, OTP)).toEqual({ ok: false, code: 'otp_budget_exhausted', ipShare: true });
    // the center's own budget first (its critical alert), then the share
    expect(otpSendDecision('portal_login', { ...zero, ipToday: OTP_LIMITS.perIpPerDayPortal, purposeToday: 5 }, OTP, 5)).toEqual({ ok: false, code: 'otp_budget_exhausted' });
    expect([OTP_LIMITS.perPhonePerDayPortal, OTP_LIMITS.perIpPerDayPortal]).toEqual([12, 10]);
    // brute force: ≤ 12 codes × 5 checks a day per number and center
    expect(OTP_LIMITS.perPhonePerDayPortal * OTP_LIMITS.maxAttempts).toBe(60);
  });

  it('per purpose and day: an alert once at 80 %, a hard stop at 100 % (the portal per center)', () => {
    expect(budgetOf('signup', OTP)).toBe(300);
    expect(budgetOf('find_center', OTP)).toBe(300);
    expect(budgetOf('portal_login', OTP)).toBe(OTP.budgets.portalPerCenterDaily);
    // 240 = 80 % of 300: the 240th send (239 before it) crosses the threshold, the next ones do not alert again
    expect(otpSendDecision('signup', { ...zero, purposeToday: 238 }, OTP)).toEqual({ ok: true, budgetAlert: false });
    expect(otpSendDecision('signup', { ...zero, purposeToday: 239 }, OTP)).toEqual({ ok: true, budgetAlert: true });
    expect(otpSendDecision('signup', { ...zero, purposeToday: 240 }, OTP)).toEqual({ ok: true, budgetAlert: false });
    expect(otpSendDecision('signup', { ...zero, purposeToday: 299 }, OTP)).toEqual({ ok: true, budgetAlert: false });
    expect(otpSendDecision('signup', { ...zero, purposeToday: 300 }, OTP)).toEqual({ ok: false, code: 'otp_budget_exhausted' });
    // the phone limits come first (a phone over its limit never touches the budget)
    expect(otpSendDecision('signup', { ...zero, phone15m: 3, purposeToday: 300 }, OTP)).toEqual({ ok: false, code: 'otp_rate_limited' });
    // a zero budget stops everything (and never divides by zero)
    const closed = { ...OTP, budgets: { ...OTP.budgets, find_center: 0 } };
    expect(otpSendDecision('find_center', zero, closed)).toEqual({ ok: false, code: 'otp_budget_exhausted' });
  });
});

describe('resend and verify', () => {
  it('a challenge is re-sent at most once a minute', () => {
    const now = new Date('2026-10-08T10:00:00Z');
    expect(resendWaitSec(null, now)).toBe(0);
    expect(resendWaitSec(new Date(now.getTime() - 10_000), now)).toBe(50);
    expect(resendWaitSec(new Date(now.getTime() - 60_000), now)).toBe(0);
  });

  it('verification needs the same purpose, an unused, unexpired challenge with attempts left', () => {
    const now = new Date('2026-10-08T10:00:00Z');
    const c = { purpose: 'signup' as const, expiresAt: new Date(now.getTime() + 60_000), attempts: 0, maxAttempts: 5, consumedAt: null };
    expect(verifyBlock(c, 'signup', now)).toBeNull();
    expect(verifyBlock(c, 'find_center', now)).toBe('otp_invalid');
    expect(verifyBlock({ ...c, consumedAt: now }, 'signup', now)).toBe('otp_invalid');
    expect(verifyBlock({ ...c, attempts: 5 }, 'signup', now)).toBe('otp_attempts_exceeded');
    expect(verifyBlock({ ...c, expiresAt: now }, 'signup', now)).toBe('otp_expired');
  });

  it('the SMS text is the template with the code; the phone is masked in logs', () => {
    expect(renderSmsText(OTP.smsTemplate, 'ar', '012345')).toContain('012345');
    expect(renderSmsText(OTP.smsTemplate, 'en', '012345')).toMatch(/^Your ECMS Pro verification code is 012345\./);
    expect(renderSmsText({ ar: 'الرمز {{code}}', en: '' }, 'en', '111111')).toBe('الرمز 111111');
    expect(maskPhone('+201012345678')).toBe('+2010****5678');
  });
});

describe('«نسيت كلمة المرور؟» of a center owner (purpose password_reset)', () => {
  const now = new Date('2026-10-20T10:00:00Z');
  const none: OwnerResetCounts = { phoneHour: 0, lastSentAt: null, ipHour: 0, centerHour: 0 };

  it('10 minutes a code (the other purposes keep the platform\'s TTL); 5 tries', () => {
    expect(otpTtlSec('password_reset', OTP)).toBe(600);
    expect(otpTtlSec('signup', OTP)).toBe(OTP.ttlSec);
    expect(otpTtlSec('portal_login', { ttlSec: 120 })).toBe(120);
    expect(OWNER_RESET_LIMITS.maxAttempts).toBe(5);
  });

  it('3 an hour per number on a center, 10 per address, 20 per center; then 60 s between two', () => {
    expect(ownerResetSendDecision(none, now)).toEqual({ ok: true, prefer: 'sms_first' });
    // a repeat within the hour: WhatsApp first (as signup's resend), once the cooldown is over
    expect(ownerResetSendDecision({ ...none, phoneHour: 1, lastSentAt: new Date(now.getTime() - 61_000) }, now)).toEqual({ ok: true, prefer: 'whatsapp_first' });
    expect(ownerResetSendDecision({ ...none, phoneHour: 1, lastSentAt: new Date(now.getTime() - 10_000) }, now)).toEqual({ ok: false, code: 'otp_resend_too_soon', retryAfterSec: 50 });
    expect(ownerResetSendDecision({ ...none, phoneHour: 3, lastSentAt: new Date(now.getTime() - 600_000) }, now)).toEqual({ ok: false, code: 'otp_rate_limited' });
    // the limit wins over the cooldown (waiting a minute would not help)
    expect(ownerResetSendDecision({ ...none, phoneHour: 3, lastSentAt: new Date(now.getTime() - 5_000) }, now)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(ownerResetSendDecision({ ...none, ipHour: 9 }, now).ok).toBe(true);
    expect(ownerResetSendDecision({ ...none, ipHour: 10 }, now)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(ownerResetSendDecision({ ...none, centerHour: 19 }, now).ok).toBe(true);
    expect(ownerResetSendDecision({ ...none, centerHour: 20 }, now)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(resendWaitSec(new Date(now.getTime() - 59_500), now, 60)).toBe(1);
  });
});

describe('«إعادة تهيئة بيانات المركز» of a center owner (purpose center_reset)', () => {
  const now = new Date('2026-10-27T10:00:00Z');
  const none: OwnerResetCounts = { phoneHour: 0, lastSentAt: null, ipHour: 0, centerHour: 0 };
  const limits = ownerCodeLimits('center_reset');

  it('an owner code purpose of its own: 10 minutes, 5 tries, its own limits', () => {
    expect(isOwnerCodePurpose('center_reset')).toBe(true);
    expect(isOwnerCodePurpose('password_reset')).toBe(true);
    expect(isOwnerCodePurpose('portal_login')).toBe(false);
    expect(otpTtlSec('center_reset', OTP)).toBe(600);
    expect(limits).toBe(CENTER_RESET_LIMITS);
    expect(ownerCodeLimits('password_reset')).toBe(OWNER_RESET_LIMITS);
    expect(CENTER_RESET_LIMITS.maxAttempts).toBe(5);
  });

  it('3 an hour per center (and per number), 10 per address; then 60 s between two', () => {
    expect(ownerResetSendDecision(none, now, limits)).toEqual({ ok: true, prefer: 'sms_first' });
    expect(ownerResetSendDecision({ ...none, phoneHour: 1, centerHour: 1, lastSentAt: new Date(now.getTime() - 30_000) }, now, limits))
      .toEqual({ ok: false, code: 'otp_resend_too_soon', retryAfterSec: 30 });
    expect(ownerResetSendDecision({ ...none, centerHour: 2 }, now, limits).ok).toBe(true);
    // a password reset's 20 a center would still allow it: the center reset stops at 3
    expect(ownerResetSendDecision({ ...none, centerHour: 3 }, now, limits)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(ownerResetSendDecision({ ...none, centerHour: 3 }, now).ok).toBe(true);
    expect(ownerResetSendDecision({ ...none, phoneHour: 3 }, now, limits)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(ownerResetSendDecision({ ...none, ipHour: 10 }, now, limits)).toEqual({ ok: false, code: 'otp_rate_limited' });
  });
});
