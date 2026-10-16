/**
 * M2 — the pure rules of the center route's budgets (commerce/otp/otp-policy.ts) and of the send bodies
 * (whatsapp/send/wa-body.ts, wa-portal-link.ts): the platform's per-center budget counts central codes only, the center's
 * own cap counts both routes, the fallback needs room in the central budget, the alert follows the tightest budget;
 * the body by window (free text + template alt / the template), never a link preview, the stored text masked.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, WA_LIMITS } from '@ecms/shared';
import { budgetOf, centralFallbackAllowed, otpSendDecision, type OtpSendCounts } from '../../src/commerce/otp/otp-policy.js';
import { chooseBody } from '../../src/whatsapp/send/wa-body.js';
import { maskLoginToken } from '../../src/whatsapp/send/wa-portal-link.js';

const otp = { ...DEFAULT_PLATFORM_SETTINGS.otp, alertAtPct: 80, budgets: { ...DEFAULT_PLATFORM_SETTINGS.otp.budgets, portalPerCenterDaily: 10 } };
const counts = (o: Partial<OtpSendCounts> = {}): OtpSendCounts => ({ phone15m: 0, phoneDay: 0, phoneDayAll: 0, ipHour: 0, ipToday: 0, purposeToday: 0, ...o });

describe('portal budgets by route', () => {
  it('central: the smaller of the center cap (every route) and the platform budget (central codes)', () => {
    expect(otpSendDecision('portal_login', counts({ purposeToday: 9, purposeTodayCentral: 9 }), otp, 50)).toMatchObject({ ok: true });
    expect(otpSendDecision('portal_login', counts({ purposeToday: 10, purposeTodayCentral: 10 }), otp, 50)).toMatchObject({ ok: false, code: 'otp_budget_exhausted' });
    // the center's own codes do not use the platform's budget
    expect(otpSendDecision('portal_login', counts({ purposeToday: 30, purposeTodayCentral: 3 }), otp, 50)).toMatchObject({ ok: true });
    // …but count against the center's cap
    expect(otpSendDecision('portal_login', counts({ purposeToday: 50, purposeTodayCentral: 3 }), otp, 50)).toMatchObject({ ok: false, code: 'otp_budget_exhausted' });
    // no route info (before Phase 5): purposeToday is the central count — today's behaviour
    expect(otpSendDecision('portal_login', counts({ purposeToday: 10 }), otp, 50)).toMatchObject({ ok: false });
  });

  it('center: exempt from the platform budget, bounded by the center cap; per-phone / per-ip limits still apply', () => {
    expect(otpSendDecision('portal_login', counts({ purposeToday: 40, purposeTodayCentral: 10 }), otp, 50, 'center')).toMatchObject({ ok: true });
    expect(otpSendDecision('portal_login', counts({ purposeToday: 50, purposeTodayCentral: 0 }), otp, 50, 'center')).toMatchObject({ ok: false, code: 'otp_budget_exhausted' });
    expect(otpSendDecision('portal_login', counts({ phone15m: 3 }), otp, 50, 'center')).toMatchObject({ ok: false, code: 'otp_rate_limited' });
    expect(otpSendDecision('portal_login', counts({ ipToday: 10 }), otp, 50, 'center')).toMatchObject({ ok: false, code: 'otp_budget_exhausted', ipShare: true });
    // without a cap of its own the platform's number still bounds it
    expect(otpSendDecision('portal_login', counts({ purposeToday: 10 }), otp, null, 'center')).toMatchObject({ ok: false });
    expect(budgetOf('portal_login', otp, 50, 'center')).toBe(50);
    expect(budgetOf('portal_login', otp, 50)).toBe(10);
  });

  it('the alert crosses the tightest budget once; the fallback needs room in the central budget', () => {
    expect(otpSendDecision('portal_login', counts({ purposeToday: 7, purposeTodayCentral: 7 }), otp, 50)).toEqual({ ok: true, budgetAlert: true });
    expect(otpSendDecision('portal_login', counts({ purposeToday: 8, purposeTodayCentral: 8 }), otp, 50)).toEqual({ ok: true, budgetAlert: false });
    expect(otpSendDecision('portal_login', counts({ purposeToday: 39, purposeTodayCentral: 0 }), otp, 50, 'center')).toEqual({ ok: true, budgetAlert: true });
    expect(centralFallbackAllowed(counts({ purposeToday: 40, purposeTodayCentral: 9 }), otp)).toBe(true);
    expect(centralFallbackAllowed(counts({ purposeToday: 40, purposeTodayCentral: 10 }), otp)).toBe(false);
    // signup / find-center: unchanged
    expect(otpSendDecision('signup', counts({ purposeToday: 299 }), otp)).toMatchObject({ ok: true });
  });
});

describe('the body of a send', () => {
  const vars = { student: 'يوسف', group: 'رياضيات', day: 'السبت', date: '03/10/2026', time: '4:00 م', center: 'مركز النور' };
  it('window closed → the template; open → the free text (no preview) + the template as alt; too long / empty → the template', () => {
    const closed = chooseBody({ templateKind: 'absence', vars, freeText: 'نص المركز', windowOpen: false });
    expect(closed).toMatchObject({ kind: 'template', altPayload: null, templateName: 'ecms_absence_v1', payload: { type: 'template' } });
    expect(closed.body).toContain('بغياب الطالب يوسف');
    const open = chooseBody({ templateKind: 'absence', vars, freeText: 'نص المركز', windowOpen: true });
    expect(open).toMatchObject({ kind: 'text', body: 'نص المركز', payload: { type: 'text', text: { body: 'نص المركز', preview_url: false } } });
    expect(open.altPayload).toEqual(closed.payload);
    expect(open.alt).toMatchObject({ body: closed.body, templateKind: 'absence', templateName: 'ecms_absence_v1', templateLanguage: 'ar' });
    expect(chooseBody({ templateKind: 'absence', vars, freeText: '   ', windowOpen: true }).kind).toBe('template');
    expect(chooseBody({ templateKind: 'absence', vars, freeText: 'x'.repeat(2001), windowOpen: true, maxText: 2000 }).kind).toBe('template');
    expect(chooseBody({ templateKind: 'absence', vars, freeText: 'x'.repeat(WA_LIMITS.textMax + 1), windowOpen: true }).kind).toBe('template');
  });

  it('a login link: the payload carries it, the stored text masks its token', () => {
    const url = 'https://m2center.ecms.tadreb.live/portal/login#t=k3J9xQ2vT8mN4pR6wZ1aBcD5eF7gH9iJ0kL2mN4oP6q';
    expect(maskLoginToken(`الرابط:\n${url}\nلا تشاركه`)).toBe('الرابط:\nhttps://m2center.ecms.tadreb.live/portal/login#t=…\nلا تشاركه');
    const closed = chooseBody({ templateKind: 'portal_link', vars: { center: 'مركز النور', link: url }, freeText: url, windowOpen: false, redact: maskLoginToken });
    expect(JSON.stringify(closed.payload)).toContain(url);
    expect(closed.body).not.toContain('k3J9xQ2v');
    const open = chooseBody({ templateKind: 'portal_link', vars: { center: 'مركز النور', link: url }, freeText: `الرابط ${url}`, windowOpen: true, redact: maskLoginToken });
    expect(open.payload).toMatchObject({ text: { body: `الرابط ${url}` } });
    expect(open.body).not.toContain('k3J9xQ2v');
    expect(open.alt?.body).not.toContain('k3J9xQ2v');
    expect(JSON.stringify(open.altPayload)).toContain(url);
  });
});
