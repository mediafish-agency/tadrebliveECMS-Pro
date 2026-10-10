/**
 * «التحقق بخطوتين» endpoints (Phase 2, A4; totp.service.ts): API.auth.totp.* for the signed-in platform member (any
 * host; 403 totp_platform_only on a center host), and the owner's reset of a member's TOTP
 * (`POST /api/platform/staff/:id/reset-totp`, staff:manage). Answers holding a secret or recovery codes are no-store;
 * the code-checking routes share the sign-in's throttle (10 / min per host + ip) on top of the per-account lock.
 */
import { Body, Controller, Get, Header, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { PlatformTotpRecoveryCodes, PlatformTotpSetupResponse, PlatformTotpStatus } from '@ecms/shared';
import type { z } from 'zod';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { StaffTotpResetSchema, TotpCodeSchema, TotpDisableSchema } from './auth.schemas.js';
import { AnyHost, Can, PlatformApi } from './decorators.js';
import { TotpService } from './totp.service.js';

const CODE_LIMIT = { default: { limit: 10, ttl: 60_000 } };

@AnyHost()
@Controller('api/auth/totp')
export class TotpController {
  constructor(private readonly totp: TotpService) {}

  /** GET API.auth.totp.status */
  @Get()
  @Header('Cache-Control', 'no-store')
  status(): Promise<PlatformTotpStatus> {
    return this.totp.status();
  }

  /** POST API.auth.totp.setup: a new pending secret, shown once */
  @Post('setup')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  setup(): Promise<PlatformTotpSetupResponse> {
    return this.totp.setup();
  }

  /** POST API.auth.totp.confirm: the first code turns TOTP on; the recovery codes, shown once */
  @Post('confirm')
  @HttpCode(200)
  @Throttle(CODE_LIMIT)
  @Header('Cache-Control', 'no-store')
  confirm(@Body(new ZodPipe(TotpCodeSchema)) body: z.infer<typeof TotpCodeSchema>): Promise<PlatformTotpRecoveryCodes> {
    return this.totp.confirm(body.code);
  }

  /** POST API.auth.totp.disable: the password and a current code (403 totp_mandatory for a required role while billing is live) */
  @Post('disable')
  @HttpCode(204)
  @Throttle(CODE_LIMIT)
  async disable(@Body(new ZodPipe(TotpDisableSchema)) body: z.infer<typeof TotpDisableSchema>): Promise<void> {
    await this.totp.disable(body.password, body.code);
  }

  /** POST API.auth.totp.recoveryCodes: a current TOTP code → new recovery codes, shown once */
  @Post('recovery-codes')
  @HttpCode(200)
  @Throttle(CODE_LIMIT)
  @Header('Cache-Control', 'no-store')
  recoveryCodes(@Body(new ZodPipe(TotpCodeSchema)) body: z.infer<typeof TotpCodeSchema>): Promise<PlatformTotpRecoveryCodes> {
    return this.totp.regenerateRecoveryCodes(body.code);
  }
}

/** The owner's reset of a member's two-step verification (the member lost their device). */
@PlatformApi()
@Controller('api/platform/staff')
export class StaffTotpController {
  constructor(private readonly totp: TotpService) {}

  /** POST /api/platform/staff/:id/reset-totp (204): another member — no body; the owner's own — password + code */
  @Post(':id/reset-totp')
  @HttpCode(204)
  @Throttle(CODE_LIMIT)
  @Can('staff:manage')
  async reset(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(StaffTotpResetSchema)) body: z.infer<typeof StaffTotpResetSchema>): Promise<void> {
    await this.totp.resetStaff(id, body);
  }
}
