/**
 * POST MOBILE_PATHS.staff.{login, refresh, logout, pair} — the «ECMS Pro» app's staff sign-in (P8-A1; the service's header
 * has the rules). Every route is `@Public() @MobileApi()` on center hosts (the gate: 404 mobile_disabled unless the
 * platform setting `apps.mobile` lists the center, 400 mobile_client_required without X-ECMS-Client, 403 bad_origin for a
 * browser origin; login and pair refuse a version below `app_release.<platform>.min`: 426 app_update_required). The
 * answers carry the refresh token in the BODY (the app keeps it in the Keychain / Keystore) and are never cached.
 *
 * Limits (MOBILE_LIMITS, the throttler's device tracker — auth/guards/throttler.guard.ts): login 10 / min per device
 * and 40 per address; refresh and logout 30 / 600; pair 10 / min per address.
 */
import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  KioskPairSchema, MOBILE_LIMITS, MobileLoginSchema, MobileLogoutSchema, MobileRefreshSchema, type MobileAuthResponse, type MobileLoginRequest,
  type MobileRefreshRequest,
} from '@ecms/shared';
import type { z } from 'zod';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { MobileApi, Public } from '../decorators.js';
import { MobileAuthService, appSessionMeta } from './mobile-auth.service.js';

const MIN = 60_000;
const LOGIN_LIMIT = { default: { limit: MOBILE_LIMITS.staffLogin.perDevicePerMin, ttl: MIN }, ip: { limit: MOBILE_LIMITS.staffLogin.perIpPerMin, ttl: MIN } };
const REFRESH_LIMIT = { default: { limit: MOBILE_LIMITS.refresh.perDevicePerMin, ttl: MIN }, ip: { limit: MOBILE_LIMITS.refresh.perIpPerMin, ttl: MIN } };
const PAIR_LIMIT = { default: { limit: MOBILE_LIMITS.pairing.perIpPerMin, ttl: MIN }, ip: { limit: MOBILE_LIMITS.pairing.perIpPerMin, ttl: MIN } };

const noStore = (res: Response): void => {
  res.setHeader('Cache-Control', 'no-store');
};

@Controller('api/auth/mobile')
export class MobileAuthController {
  constructor(private readonly mobile: MobileAuthService) {}

  @Public()
  @MobileApi({ versionGate: true })
  @Throttle(LOGIN_LIMIT)
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(MobileLoginSchema)) body: MobileLoginRequest, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<MobileAuthResponse> {
    noStore(res);
    return this.mobile.login(body.login, body.password, body.device, appSessionMeta(req.ip));
  }

  @Public()
  @MobileApi()
  @Throttle(REFRESH_LIMIT)
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Body(new ZodPipe(MobileRefreshSchema)) body: MobileRefreshRequest, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<MobileAuthResponse> {
    noStore(res);
    return this.mobile.refresh(body.refreshToken, body.deviceId, appSessionMeta(req.ip));
  }

  @Public()
  @MobileApi()
  @Throttle(REFRESH_LIMIT)
  @Post('logout')
  @HttpCode(204)
  async logout(@Body(new ZodPipe(MobileLogoutSchema)) body: MobileRefreshRequest): Promise<void> {
    await this.mobile.logout(body.refreshToken, body.deviceId);
  }

  @Public()
  @MobileApi({ versionGate: true })
  @Throttle(PAIR_LIMIT)
  @Post('pair')
  @HttpCode(200)
  async pair(@Body(new ZodPipe(KioskPairSchema)) body: z.output<typeof KioskPairSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<MobileAuthResponse> {
    noStore(res);
    return this.mobile.pair(body.code, body.device, appSessionMeta(req.ip));
  }
}
