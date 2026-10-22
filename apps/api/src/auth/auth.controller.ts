/** /api/auth/* on any (platform or center) host. Refresh/logout use the host-only refresh cookie. */
import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthResponse, SessionUser } from '@ecms/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { AuthService, type AuthResult } from './auth.service.js';
import { ChangePasswordSchema, LoginSchema } from './auth.schemas.js';
import { assertSameOriginApiCall, clearRefreshCookie, hasRefreshCookie, readRefreshCookie, setRefreshCookie } from './cookies.js';
import { AllowReadOnly, AnyHost, BillingAccess, Public } from './decorators.js';
import type { SessionMeta } from './refresh-tokens.js';

/** Password guessing: 10 logins / min per host + ip. */
const LOGIN_LIMIT = { default: { limit: 10, ttl: 60_000 } };
/**
 * Every page load restores the session through /refresh, and a center's staff usually share one NAT ip, so this
 * only guards against floods (refresh tokens are 256-bit random — nothing to guess). A 429 here logs the user out.
 */
const REFRESH_LIMIT = { default: { limit: 120, ttl: 60_000 } };

const metaOf = (req: Request): SessionMeta => ({ ip: req.ip ?? null, userAgent: req.header('user-agent') ?? null });

@AnyHost()
@Controller('api/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle(LOGIN_LIMIT)
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(LoginSchema)) body: z.infer<typeof LoginSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthResponse> {
    return this.withCookie(res, await this.auth.login(body.login, body.password, metaOf(req), body.totp));
  }

  /**
   * 200 + a rotated cookie for a valid session. No refresh cookie at all means nobody is signed in on this browser
   * (every pre-login page load asks): 204, no body, no Set-Cookie — an answer, not an error the browser would log.
   * A cookie that is present but empty / unknown / expired / revoked / reused stays a 401 and is cleared.
   */
  @Public()
  @Throttle(REFRESH_LIMIT)
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthResponse | undefined> {
    assertSameOriginApiCall(req);
    if (!hasRefreshCookie(req)) {
      res.status(204).setHeader('Cache-Control', 'no-store');
      return undefined;
    }
    try {
      return this.withCookie(res, await this.auth.refresh(readRefreshCookie(req), metaOf(req)));
    } catch (e) {
      clearRefreshCookie(res);
      throw e;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<{ ok: true }> {
    assertSameOriginApiCall(req);
    await this.auth.logout(readRefreshCookie(req));
    clearRefreshCookie(res);
    return { ok: true };
  }

  // Phase 2 access tags (p2-0, so A4 and B2 never edit the same lines): `me` serves the paywall too
  @BillingAccess()
  @Get('me')
  me(): Promise<SessionUser> {
    return this.auth.me();
  }

  @AllowReadOnly()
  @Post('change-password')
  @HttpCode(200)
  async changePassword(@Body(new ZodPipe(ChangePasswordSchema)) body: z.infer<typeof ChangePasswordSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthResponse> {
    const r = await this.auth.changePassword(body.current, body.next, metaOf(req));
    // Phase 8 (P8-A1): from the «ECMS Pro» app the answer is a MobileAuthResponse — the new refresh token in the BODY, never a cookie
    if ('refreshToken' in r.response) {
      res.setHeader('Cache-Control', 'no-store');
      return r.response;
    }
    return this.withCookie(res, r);
  }

  private withCookie(res: Response, r: AuthResult): AuthResponse {
    setRefreshCookie(res, r.refresh.token, r.refresh.expiresAt);
    res.setHeader('Cache-Control', 'no-store');
    return r.response;
  }
}
