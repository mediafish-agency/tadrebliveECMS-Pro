/**
 * OWNER: M1 (Meta core). The center's templates (WA_PATHS.templates*; whatsapp-templates.ts WA_TEMPLATE_SET). @WaManage()
 * + @Can('whatsapp:manage') + assertWaManage().
 *   GET  templates         WaTemplatesResponse — one row per (kind, language) of the set, `draft` until submitted.
 *   POST templates/submit  «إرسال القوالب للمراجعة»: POST /{waba}/message_templates (templateSubmissions) for each
 *                          template not yet submitted or rejected → `pending`; 409 wa_not_configured. Refused in
 *                          read_only (it asks Meta for something new).
 *   POST templates/sync    «تحديث الحالة»: GET /{waba}/message_templates → status / reason / category (a change to
 *                          MARKETING is kept in category_changed_to and flagged); @AllowReadOnly (it mirrors Meta).
 * Statuses also arrive by the `message_template_status_update` / `template_category_update` webhooks; a rejection
 * notifies once (`whatsapp.template_rejected`). Any change drops the OTP route readiness (OTP_CENTER_ROUTE.invalidate).
 */
import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { WaTemplatesResponse } from '@ecms/shared';
import { AllowReadOnly, Can, WaManage } from '../../auth/decorators.js';
import { ctx, currentTenant, tdb } from '../../core/tenancy/tenant-context.js';
import { assertWaManage } from '../wa-access.js';
import { listWaTemplates, submitWaTemplates, syncWaTemplates } from './wa-templates.service.js';

@WaManage()
@Controller('api/whatsapp/templates')
export class WaTemplatesController {
  @Can('whatsapp:manage')
  @Get()
  list(): Promise<WaTemplatesResponse> {
    assertWaManage();
    return listWaTemplates(tdb());
  }

  @Can('whatsapp:manage')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('submit')
  @HttpCode(200)
  submit(): Promise<WaTemplatesResponse> {
    const u = assertWaManage();
    return submitWaTemplates(currentTenant(), { userId: u.id, ip: ctx().ip ?? null });
  }

  @Can('whatsapp:manage')
  @AllowReadOnly()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('sync')
  @HttpCode(200)
  sync(): Promise<WaTemplatesResponse> {
    const u = assertWaManage();
    return syncWaTemplates(currentTenant(), { userId: u.id, ip: ctx().ip ?? null });
  }
}
