/**
 * POST API.platform.signups.action(id, 'approve' | 'reject') — assisted signups «اعتماد» / «رفض» (`signup:approve`).
 * `:id` is the ENGINE id (signups.id). Approve provisions the center with the stored password hash and answers the
 * signup's status (the console then sends «بيانات الدخول» — the center's address and the login phone — through
 * wa.me; the password is never sent and nobody sees it). Reject needs a reason (kept on the signup, audited).
 */
import { Body, Controller, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import type { SignupStatusResponse } from '@ecms/shared';
import { z } from 'zod';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentUser } from '../../core/tenancy/tenant-context.js';
import { SignupService } from './signup.service.js';

const ApproveSchema = z.object({ reason: z.string().trim().max(500).nullish().transform((v) => v || null) }).nullish();
const RejectSchema = z.object({ reason: z.string().trim().min(2, { error: 'required' }).max(500) });
const SignupId = new ParseIntPipe({ errorHttpStatusCode: 404 });

@PlatformApi()
@Controller('api/platform/signups')
export class SignupsAdminController {
  constructor(private readonly signup: SignupService) {}

  @Post(':id/approve')
  @HttpCode(200)
  @Can('signup:approve')
  approve(@Param('id', SignupId) id: number, @Body(new ZodPipe(ApproveSchema)) b: z.infer<typeof ApproveSchema>): Promise<SignupStatusResponse> {
    return this.signup.approve(id, currentUser().id, b?.reason ?? null);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Can('signup:approve')
  reject(@Param('id', SignupId) id: number, @Body(new ZodPipe(RejectSchema)) b: z.infer<typeof RejectSchema>): Promise<SignupStatusResponse> {
    return this.signup.reject(id, currentUser().id, b.reason);
  }
}
