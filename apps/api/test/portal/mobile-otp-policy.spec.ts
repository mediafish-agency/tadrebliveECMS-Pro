/**
 * P8-A2 — otpSendDecision for app requests (unit): the portal's (number, device) windows, the address's 120 an hour, the
 * budget's share per device (5) and per address (30); app_find_center's 5 an hour per device; the web unchanged.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, MOBILE_LIMITS, OTP_LIMITS } from '@ecms/shared';
import { otpSendDecision, type OtpSendCounts } from '../../src/commerce/otp/otp-policy.js';

const otp = DEFAULT_PLATFORM_SETTINGS.otp;
const zero: OtpSendCounts = { phone15m: 0, phoneDay: 0, phoneDayAll: 0, ipHour: 0, ipToday: 0, purposeToday: 0, purposeTodayCentral: 0, deviceToday: 0, deviceHour: 0 };
const ok = { ok: true, budgetAlert: false };

describe('otpSendDecision for the app', () => {
  it('the portal: the address\'s hour is 120 for the app (60 for the web)', () => {
    const c = { ...zero, ipHour: OTP_LIMITS.perIpPerHourPortal };
    expect(otpSendDecision('portal_login', c, otp, 5000, 'central', false)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(otpSendDecision('portal_login', c, otp, 5000, 'central', true)).toMatchObject(ok);
    expect(otpSendDecision('portal_login', { ...zero, ipHour: MOBILE_LIMITS.portalOtp.perIpPerHour }, otp, 5000, 'central', true)).toEqual({ ok: false, code: 'otp_rate_limited' });
  });

  it('the portal: the budget\'s share — 5 a day per device, 30 per address (the web: 10 per address)', () => {
    expect(otpSendDecision('portal_login', { ...zero, ipToday: 10 }, otp, 5000, 'central', false)).toEqual({ ok: false, code: 'otp_budget_exhausted', ipShare: true });
    expect(otpSendDecision('portal_login', { ...zero, ipToday: 10 }, otp, 5000, 'central', true)).toMatchObject(ok);
    expect(otpSendDecision('portal_login', { ...zero, ipToday: 30 }, otp, 5000, 'central', true)).toEqual({ ok: false, code: 'otp_budget_exhausted', ipShare: true });
    expect(otpSendDecision('portal_login', { ...zero, deviceToday: 5 }, otp, 5000, 'central', true)).toEqual({ ok: false, code: 'otp_budget_exhausted', ipShare: true });
    expect(otpSendDecision('portal_login', { ...zero, deviceToday: 4, ipToday: 29 }, otp, 5000, 'central', true)).toMatchObject(ok);
  });

  it('the portal: the (number, device) windows 3 / 15 min and 6 / day; the number\'s 12 a day stays', () => {
    expect(otpSendDecision('portal_login', { ...zero, phone15m: 3 }, otp, 5000, 'central', true)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(otpSendDecision('portal_login', { ...zero, phoneDay: 6 }, otp, 5000, 'central', true)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(otpSendDecision('portal_login', { ...zero, phoneDayAll: 12 }, otp, 5000, 'central', true)).toEqual({ ok: false, code: 'otp_rate_limited' });
  });

  it('app_find_center: 5 an hour per device; the address\'s 40 an hour; the web\'s find-center untouched', () => {
    expect(otpSendDecision('app_find_center', { ...zero, deviceHour: 4 }, otp, null, 'central', true)).toMatchObject(ok);
    expect(otpSendDecision('app_find_center', { ...zero, deviceHour: 5 }, otp, null, 'central', true)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(otpSendDecision('app_find_center', { ...zero, ipHour: 40 }, otp, null, 'central', true)).toEqual({ ok: false, code: 'otp_rate_limited' });
    expect(otpSendDecision('find_center', { ...zero, deviceHour: 99 }, otp, null, 'central', false)).toMatchObject(ok);
  });
});
