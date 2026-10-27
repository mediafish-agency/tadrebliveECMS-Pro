/**
 * The console's «منطقة الخطر» of a center (center-wipe.ts; platform host only):
 *   GET  :id/wipe-preview           `tenant` read — TenantWipePreview (wipe-preview.ts)
 *   POST :id/reset | :id/delete     `tenant:wipe` (the owner role only) — TenantWipeRequest {slug, reason}: the reason
 *                                   trimmed 2–500, the typed slug the center's (422 wipe_confirm_mismatch); the job, its
 *                                   status and the console audit row in one transaction (WipeService.request) → 202
 *                                   TenantWipeDto. 409 wipe_in_progress / tenant_bad_state / center_payment_pending.
 *   GET  :id/wipes                  `tenant` read — the center's jobs, newest first
 *   POST :id/wipes/:wipeId/resume   `tenant:wipe` — «استكمال» of a job that failed once something was destroyed
 * No TOTP step (owner decision): the typed slug and the audited reason are the confirmation.
 */
import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import { TENANT_WIPE_REASON_MAX, TENANT_WIPE_REASON_MIN, type TenantWipeDto, type TenantWipePreview } from '@ecms/shared';
import { z } from 'zod';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentUser } from '../../core/tenancy/tenant-context.js';
import { WipePreviewService } from './wipe-preview.js';
import { WipeService } from './wipe.service.js';

export const TenantWipeRequestSchema = z.object({
  slug: z.string().trim().max(64),
  reason: z.string().trim().min(TENANT_WIPE_REASON_MIN, { error: 'required' }).max(TENANT_WIPE_REASON_MAX),
});
type WipeBody = z.infer<typeof TenantWipeRequestSchema>;

@PlatformApi()
@Controller('api/platform/tenants')
export class TenantWipesController {
  constructor(private readonly wipes: WipeService, private readonly previews: WipePreviewService) {}

  @Get(':id/wipe-preview')
  @Can('tenant', 'read')
  preview(@Param('id', ParseIntPipe) id: number): Promise<TenantWipePreview> {
    return this.previews.preview(id);
  }

  @Post(':id/reset')
  @HttpCode(202)
  @Can('tenant:wipe')
  reset(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(TenantWipeRequestSchema)) b: WipeBody): Promise<TenantWipeDto> {
    return this.wipes.request({ tenantId: id, kind: 'reset', actor: `admin:${currentUser().id}`, reason: b.reason, confirm: b.slug });
  }

  @Post(':id/delete')
  @HttpCode(202)
  @Can('tenant:wipe')
  delete(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(TenantWipeRequestSchema)) b: WipeBody): Promise<TenantWipeDto> {
    return this.wipes.request({ tenantId: id, kind: 'delete', actor: `admin:${currentUser().id}`, reason: b.reason, confirm: b.slug });
  }

  @Get(':id/wipes')
  @Can('tenant', 'read')
  list(@Param('id', ParseIntPipe) id: number): Promise<TenantWipeDto[]> {
    return this.wipes.list(id);
  }

  @Post(':id/wipes/:wipeId/resume')
  @HttpCode(200)
  @Can('tenant:wipe')
  resume(@Param('id', ParseIntPipe) id: number, @Param('wipeId', ParseIntPipe) wipeId: number): Promise<TenantWipeDto> {
    return this.wipes.resume(id, wipeId);
  }
}
