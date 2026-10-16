/**
 * OWNER: M1 (Meta core). «واتساب للأعمال» — the center's connection (WA_PATHS in whatsapp.ts; W1's settings section).
 * wa-0 fixed the paths, gates, permissions and access tags; the bodies are M1's (modelled on modules/lms/lms-settings.ts:
 * test-then-seal). Every route: @WaManage() (404 wa_unavailable until the platform lists the center), @Can
 * ('whatsapp:manage') + assertWaManage() (never a teacher-limited user).
 *
 *   GET    settings                WaSettingsDto (the token / App Secret never: hasToken, tokenHint, appSecretSet).
 *   PUT    settings                WaSettingsWrite → WaSettingsDto. New credentials are TESTED first (as `test`) and
 *                                  sealed only when it passes (422 wa_test_failed / wa_token_invalid / wa_scopes_missing /
 *                                  wa_app_secret_invalid / wa_phone_not_in_waba / 503 wa_graph_unavailable; nothing
 *                                  stored), 503 wa_server_key_missing without ECMS_SECRET_KEY, 409 wa_phone_in_use (the
 *                                  number of another active center), 409 wa_app_in_use (its Meta app: R5 Q5). The
 *                                  token sealed in wa_settings (AAD waTokenAad(db)), the App Secret + ids in the platform's wa_routes (AAD
 *                                  waAppSecretAad(tenantId); the route + its hook key / verify token created on the first
 *                                  save). `enabled: true` → 409 wa_notice_required / wa_not_configured. A save with
 *                                  credentials or a passing test un-pauses. @AllowReadOnly: in a read_only center only a
 *                                  NARROWING is saved (enabled false, a toggle off, a lower cap) — anything else 402
 *                                  subscription_read_only (the portal settings' rule, review R2).
 *   DELETE settings                204 «إلغاء الربط»: the credentials, the route and the readiness cache go (conversations
 *                                  stay until retention); @AllowReadOnly (it only takes away); @WaDisconnect: also once
 *                                  the platform no longer lists the center, while it still holds a connection (it
 *                                  frees its number).
 *   POST   settings/test           WaTestRequest → WaTestResult (debug_token: scopes, expiry, the App Secret proven;
 *                                  the phone's fields; the phone in the WABA). Throttled. Records last_test_*.
 *   POST   settings/webhook        WaWebhookSetupRequest → WaWebhookSetupResult «ضبط الاستقبال تلقائيًا»: GET
 *                                  /{app}/subscriptions first — an active whatsapp_business_account callback that is
 *                                  not ours (another system's) answers {ok: false, code: wa_app_webhook_in_use,
 *                                  details: {host}} unless `replace: true` (after the confirm) —, then POST
 *                                  /{app}/subscriptions (the callback = waHookUrl(platform origin, key), the verify
 *                                  token) + POST /{waba}/subscribed_apps.
 *   POST   settings/rotate-hook    WaSettingsDto: a new key and verify token (the old URL stops at once); @AllowReadOnly.
 *   POST   settings/register       WaRegisterRequest → WaSettingsDto «تسجيل الرقم» (POST /{phone}/register; the PIN is
 *                                  used once, never stored or logged). Throttled.
 *   POST   settings/accept-notice  WaAcceptNoticeRequest → WaSettingsDto: the center OWNER only (assertWaOwner: 403
 *                                  wa_owner_only); 409 wa_notice_outdated for another version than the current one.
 * The Graph URL and version come from env (WA_GRAPH_URL, WA_GRAPH_VERSION), never from the request. The bodies are in
 * wa-settings.service.ts.
 */
import { Body, Controller, Delete, Get, HttpCode, Post, Put } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { WaAcceptNoticeSchema, WaRegisterSchema, WaSettingsWriteSchema, WaTestSchema, WaWebhookSetupSchema, type WaSettingsDto, type WaTestResult, type WaWebhookSetupResult } from '@ecms/shared';
import type { z } from 'zod';
import { AllowReadOnly, Can, WaDisconnect, WaManage } from '../../auth/decorators.js';
import { accessModeOf } from '../../auth/subscription-access.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { ctx, currentTenant, tdb, type AuthUser } from '../../core/tenancy/tenant-context.js';
import { assertWaManage, assertWaOwner } from '../wa-access.js';
import {
  acceptWaNotice, disconnectWa, registerWaPhone, rotateWaHook, saveWaSettings, setupWaWebhook, testWaSettings, waSettingsDto, type WaActor,
} from './wa-settings.service.js';

const actorOf = (u: AuthUser): WaActor => {
  const c = ctx();
  return { userId: u.id, ip: c.ip ?? null, isOwner: u.isOwner, readOnly: accessModeOf(c.tenant) === 'read_only' };
};

@WaManage()
@Controller('api/whatsapp/settings')
export class WaSettingsController {
  @Can('whatsapp:manage')
  @Get()
  get(): Promise<WaSettingsDto> {
    const u = assertWaManage();
    return waSettingsDto(tdb(), currentTenant(), u);
  }

  @Can('whatsapp:manage')
  @AllowReadOnly()
  @Put()
  save(@Body(new ZodPipe(WaSettingsWriteSchema)) body: z.infer<typeof WaSettingsWriteSchema>): Promise<WaSettingsDto> {
    const u = assertWaManage();
    return saveWaSettings(currentTenant(), body, actorOf(u));
  }

  @Can('whatsapp:manage')
  @WaDisconnect()
  @AllowReadOnly()
  @Delete()
  @HttpCode(204)
  async disconnect(): Promise<void> {
    const u = assertWaManage();
    await disconnectWa(currentTenant(), actorOf(u));
  }

  @Can('whatsapp:manage')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('test')
  @HttpCode(200)
  test(@Body(new ZodPipe(WaTestSchema)) body: z.infer<typeof WaTestSchema>): Promise<WaTestResult> {
    assertWaManage();
    return testWaSettings(currentTenant(), body);
  }

  @Can('whatsapp:manage')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('webhook')
  @HttpCode(200)
  webhook(@Body(new ZodPipe(WaWebhookSetupSchema)) body: z.infer<typeof WaWebhookSetupSchema>): Promise<WaWebhookSetupResult> {
    const u = assertWaManage();
    return setupWaWebhook(currentTenant(), actorOf(u), { replace: body.replace === true });
  }

  @Can('whatsapp:manage')
  @AllowReadOnly()
  @Post('rotate-hook')
  @HttpCode(200)
  rotateHook(): Promise<WaSettingsDto> {
    const u = assertWaManage();
    return rotateWaHook(currentTenant(), actorOf(u));
  }

  @Can('whatsapp:manage')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('register')
  @HttpCode(200)
  register(@Body(new ZodPipe(WaRegisterSchema)) body: z.infer<typeof WaRegisterSchema>): Promise<WaSettingsDto> {
    const u = assertWaManage();
    return registerWaPhone(currentTenant(), body.pin, actorOf(u));
  }

  @Can('whatsapp:manage')
  @Post('accept-notice')
  @HttpCode(200)
  acceptNotice(@Body(new ZodPipe(WaAcceptNoticeSchema)) body: z.infer<typeof WaAcceptNoticeSchema>): Promise<WaSettingsDto> {
    const u = assertWaOwner();
    return acceptWaNotice(currentTenant(), body.version, actorOf(u));
  }
}
