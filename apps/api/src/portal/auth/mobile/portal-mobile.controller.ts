/**
 * POST MOBILE_PATHS.portal.{request, verify, link, code, refresh, logout} — the «ECMS Pro» app's portal sign-in (P8-A2;
 * the rules: portal-mobile.service.ts). Every route is `@PortalPublic() @MobileApi()` on center hosts: 404
 * portal_disabled while the portal is closed, 404 mobile_disabled while `apps.mobile` does not list the center, 400
 * mobile_client_required without X-ECMS-Client, 403 bad_origin for a browser origin; verify, link and code refuse a
 * version below `app_release.<platform>.min` (426 app_update_required). No cookie, no X-ECMS: the refresh token rides in
 * the BODY; the answers are never cached. request and code keep the web's timing floor (timing.ts).
 * In-memory first lines (the throttler's device tracker; the DB-counted limits are the real ones): request 10 / min per
 * device, 60 per address; verify 20 / 120; link 10 / 30; code 20 / 60; refresh and logout 30 / 600.
 */
import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  MOBILE_LIMITS, MobileLogoutSchema, MobilePortalCodeSchema, MobilePortalLinkSchema, MobilePortalOtpRequestSchema, MobilePortalVerifySchema,
  MobileRefreshSchema, type MobilePortalAuthResponse, type MobilePortalCodeRequest, type MobilePortalLinkRequest, type MobilePortalVerifyRequest,
  type MobileRefreshRequest, type PortalOtpRequestResponse,
} from '@ecms/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { MobileApi, PortalPublic } from '../../../auth/decorators.js';
import { ZodPipe } from '../../../core/http/zod.pipe.js';
import { withTimingFloor } from '../timing.js';
import { PortalMobileService } from './portal-mobile.service.js';

const MIN = 60_000;
const limit = (device: number, ip: number) => ({ default: { limit: device, ttl: MIN }, ip: { limit: ip, ttl: MIN } });
const REQUEST_LIMIT = limit(10, 60);
const VERIFY_LIMIT = limit(20, 120);
const LINK_LIMIT = limit(10, 30);
const CODE_LIMIT = limit(20, 60);
const REFRESH_LIMIT = limit(MOBILE_LIMITS.refresh.perDevicePerMin, MOBILE_LIMITS.refresh.perIpPerMin);

const noStore = (res: Response): void => {
  res.setHeader('Cache-Control', 'no-store');
};

@Controller('api/portal/auth/mobile')
export class PortalMobileController {
  constructor(private readonly portal: PortalMobileService) {}

  @PortalPublic()
  @MobileApi()
  @Throttle(REQUEST_LIMIT)
  @Post('request')
  @HttpCode(200)
  request(@Body(new ZodPipe(MobilePortalOtpRequestSchema)) body: z.infer<typeof MobilePortalOtpRequestSchema>, @Req() req: Request): Promise<PortalOtpRequestResponse> {
    return withTimingFloor(() => this.portal.requestCode(body, req.ip ?? null));
  }

  @PortalPublic()
  @MobileApi({ versionGate: true })
  @Throttle(VERIFY_LIMIT)
  @Post('verify')
  @HttpCode(200)
  verify(@Body(new ZodPipe(MobilePortalVerifySchema)) body: MobilePortalVerifyRequest, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<MobilePortalAuthResponse> {
    noStore(res);
    return this.portal.verifyCode(body, req.ip ?? null);
  }

  @PortalPublic()
  @MobileApi({ versionGate: true })
  @Throttle(LINK_LIMIT)
  @Post('link')
  @HttpCode(200)
  link(@Body(new ZodPipe(MobilePortalLinkSchema)) body: MobilePortalLinkRequest, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<MobilePortalAuthResponse> {
    noStore(res);
    return this.portal.redeemLink(body.token, body.device, req.ip ?? null);
  }

  /** Phase 9 D24 (= LEARN_SIGN_IN_PATHS.mobileCode): a student's code + PIN, the web's checks, locks and timing floor. */
  @PortalPublic()
  @MobileApi({ versionGate: true })
  @Throttle(CODE_LIMIT)
  @Post('code')
  @HttpCode(200)
  code(@Body(new ZodPipe(MobilePortalCodeSchema)) body: MobilePortalCodeRequest, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<MobilePortalAuthResponse> {
    noStore(res);
    return withTimingFloor(() => this.portal.codeSignInOnDevice(body, req.ip ?? null));
  }

  @PortalPublic()
  @MobileApi()
  @Throttle(REFRESH_LIMIT)
  @Post('refresh')
  @HttpCode(200)
  refresh(@Body(new ZodPipe(MobileRefreshSchema)) body: MobileRefreshRequest, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<MobilePortalAuthResponse> {
    noStore(res);
    return this.portal.refresh(body.refreshToken, body.deviceId, req.ip ?? null);
  }

  @PortalPublic()
  @MobileApi()
  @Throttle(REFRESH_LIMIT)
  @Post('logout')
  @HttpCode(204)
  async logout(@Body(new ZodPipe(MobileLogoutSchema)) body: MobileRefreshRequest): Promise<void> {
    await this.portal.logout(body.refreshToken, body.deviceId);
  }
}
