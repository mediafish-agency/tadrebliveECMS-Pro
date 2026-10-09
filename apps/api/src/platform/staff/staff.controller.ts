/** Platform staff «فريق المنصة» (owner only): create with a one-time password, reset a password. */
import { Body, Controller, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import type { PlatformStaffCreateResponse, PlatformStaffResetPasswordResponse } from '@ecms/shared';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { PlatformStaffCreateSchema, type PlatformStaffCreateBody } from './staff.schemas.js';
import { STAFF_MANAGE, StaffService } from './staff.service.js';

@PlatformApi()
@Controller('api/platform/staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  /** POST API.platform.staff.create → the one-time password, shown once */
  @Post()
  @Can(STAFF_MANAGE)
  create(@Body(new ZodPipe(PlatformStaffCreateSchema)) body: PlatformStaffCreateBody): Promise<PlatformStaffCreateResponse> {
    return this.staff.create(body);
  }

  /** POST API.platform.staff.resetPassword(id) */
  @Post(':id/reset-password')
  @HttpCode(200)
  @Can(STAFF_MANAGE)
  resetPassword(@Param('id', ParseIntPipe) id: number): Promise<PlatformStaffResetPasswordResponse> {
    return this.staff.resetPassword(id);
  }
}
