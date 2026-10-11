/**
 * The p4-0 seams that need no database: the portal's tokens and their audience, the refresh TTL, the cookie names, the
 * per-center OTP budget cap, the login-link redaction and the portal headers' path rule.
 */
import '../core/test-env.js';
import { JwtService } from '@nestjs/jwt';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, PORTAL_LIMITS, portalLoginUrl } from '@ecms/shared';
import { RefreshTokens, type RefreshStore } from '../../src/auth/refresh-tokens.js';
import { TokenService } from '../../src/auth/token.service.js';
import { budgetOf, otpSendDecision } from '../../src/commerce/otp/otp-policy.js';
import { otpBudgetSubject } from '../../src/commerce/otp/otp.service.js';
import { PORTAL_API_PATH } from '../../src/core/http/portal-headers.js';
import { redactPath } from '../../src/core/http/request-log.js';
import { PORTAL_REFRESH_TTL_MS } from '../../src/portal/contracts.js';
import { portalRefreshCookieName } from '../../src/portal/portal-http.js';
import { PortalTokens } from '../../src/portal/portal-token.js';

const jwt = new JwtService({ secret: process.env['JWT_SECRET'] });
const OTP = DEFAULT_PLATFORM_SETTINGS.otp;

describe('portal access tokens', () => {
  const tokens = new PortalTokens(jwt);
  const staff = new TokenService(jwt);

  it('round-trips the identity, its token_version and the family, for its own center only', async () => {
    const t = await tokens.sign(7, { identityId: 3, tokenVersion: 2, familyId: 'abc.v2' });
    expect(await tokens.verify(t, 7)).toEqual({ identityId: 3, tokenVersion: 2, familyId: 'abc.v2' });
    await expect(tokens.verify(t, 8)).rejects.toMatchObject({ response: { code: 'token_invalid' } });
    const decoded = jwt.decode<{ aud: string; exp: number; iat: number }>(t);
    expect(decoded.aud).toBe('p:7');
    expect(decoded.exp - decoded.iat).toBe(PORTAL_LIMITS.accessTtlSec);
  });

  it('a staff token is never a portal one, and a portal token never a staff one (same key, other audiences)', async () => {
    const staffToken = await staff.signAccess(3, 0, 't:7');
    await expect(tokens.verify(staffToken, 7)).rejects.toMatchObject({ response: { code: 'token_invalid' } });
    const consoleToken = await staff.signAccess(3, 0, 'platform');
    await expect(tokens.verify(consoleToken, 7)).rejects.toMatchObject({ response: { code: 'token_invalid' } });
    const portalToken = await tokens.sign(7, { identityId: 3, tokenVersion: 0, familyId: 'f.v0' });
    await expect(staff.verifyAccess(portalToken, 't:7')).rejects.toMatchObject({ response: { code: 'token_invalid' } });
    await expect(staff.verifyAccess(portalToken, 'platform')).rejects.toMatchObject({ response: { code: 'token_invalid' } });
  });

  it('refuses a token without its claims, and says when one expired', async () => {
    const noFamily = await jwt.signAsync({ ver: 0 }, { subject: '3', audience: 'p:7', expiresIn: 60, algorithm: 'HS256' });
    await expect(tokens.verify(noFamily, 7)).rejects.toMatchObject({ response: { code: 'token_invalid' } });
    const expired = await jwt.signAsync({ ver: 0, fam: 'f' }, { subject: '3', audience: 'p:7', expiresIn: -10, algorithm: 'HS256' });
    await expect(tokens.verify(expired, 7)).rejects.toMatchObject({ response: { code: 'token_expired' } });
  });
});

describe('portal refresh tokens and cookie', () => {
  it('RefreshTokens takes the portal\'s 60 days (staff keep 30)', async () => {
    const rows: { expiresAt: Date }[] = [];
    const store = { insert: async (r: { expiresAt: Date }) => void rows.push(r) } as unknown as RefreshStore;
    const now = new Date('2026-10-11T10:00:00Z');
    await new RefreshTokens(store, () => now, PORTAL_REFRESH_TTL_MS).issue(1);
    await new RefreshTokens(store, () => now).issue(1);
    expect(rows.map((r) => (r.expiresAt.getTime() - now.getTime()) / 86_400_000)).toEqual([60, 30]);
  });

  it('the cookie is the portal\'s own name, never the staff\'s', () => {
    expect(portalRefreshCookieName()).toBe('ecms_prt'); // tests run outside production: __Host-ecms_prt there
  });
});

describe('the portal\'s OTP budget (platform otp_challenges, purpose portal_login)', () => {
  it('the center\'s cap only lowers the platform\'s per-center budget', () => {
    expect(budgetOf('portal_login', OTP)).toBe(OTP.budgets.portalPerCenterDaily);
    expect(budgetOf('portal_login', OTP, 10)).toBe(10);
    expect(budgetOf('portal_login', OTP, 10_000)).toBe(OTP.budgets.portalPerCenterDaily);
    expect(budgetOf('portal_login', OTP, 0)).toBe(0);
    expect(budgetOf('signup', OTP, 1)).toBe(OTP.budgets.signup); // other purposes ignore a cap
    const zero = { phone15m: 0, phoneDay: 0, ipHour: 0, purposeToday: 0 };
    expect(otpSendDecision('portal_login', { ...zero, purposeToday: 10 }, OTP, 10)).toEqual({ ok: false, code: 'otp_budget_exhausted' });
    expect(otpSendDecision('portal_login', { ...zero, purposeToday: 9 }, OTP, 10).ok).toBe(true);
    expect(otpSendDecision('portal_login', zero, OTP, 0)).toEqual({ ok: false, code: 'otp_budget_exhausted' });
  });

  it('its alerts are per center, so one center never hides another\'s', () => {
    expect(otpBudgetSubject('portal_login', 7)).toBe('portal_login:t7');
    expect(otpBudgetSubject('signup', 7)).toBe('signup');
    expect(otpBudgetSubject('find_center', null)).toBe('find_center');
  });
});

describe('login links never reach a log', () => {
  it('redacts the fragment token of /portal/login (and a `t` parameter anywhere)', () => {
    const token = 'A'.repeat(43);
    expect(redactPath(`/portal/login#t=${token}`)).toBe('/portal/login#t=:token');
    expect(redactPath(portalLoginUrl('https://demo.ecms.tadreb.live', token).replace('https://demo.ecms.tadreb.live', ''))).toBe('/portal/login#t=:token');
    expect(redactPath(`/portal/login?x=1&t=${token}`)).toBe('/portal/login?x=1&t=:token');
    expect(redactPath('/portal/s/12')).toBe('/portal/s/12');
  });
});

describe('the portal headers\' paths', () => {
  it('cover /api/portal and /api/portal-admin only', () => {
    for (const p of ['/api/portal', '/api/portal/children', '/api/portal/auth/config', '/api/portal-admin', '/api/portal-admin/settings', '//api//portal/x', '/API/Portal/me']) {
      expect(PORTAL_API_PATH.test(p), p).toBe(true);
    }
    for (const p of ['/api/portals', '/api/portal-x', '/portal', '/portal/login', '/api/public/portal', '/api/auth/me']) expect(PORTAL_API_PATH.test(p), p).toBe(false);
  });
});
