/**
 * The Odoo integration checks of /admin/settings/integrations (`integrations:test`):
 *  - POST API.platform.integrations.odooPing → OdooPingResult «اختبار الاتصال» (a failure is 200 with ok: false);
 *  - POST API.platform.integrations.odooTestOtp (OdooTestOtpRequest) → OdooTestOtpResponse «إرسال رمز تجريبي» to a
 *    staff phone (the SMS text is the configured template; the code is never shown, stored or logged).
 * The URL and environment come only from env (ODOO_API_URL, ODOO_ENV); the keys only from the CLI.
 */
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { OTP_PREFER, type OdooPingResult, type OdooTestOtpResponse } from '@ecms/shared';
import { z } from 'zod';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { EgMobileSchema, LangSchema } from '../common/schemas.js';
import { getSetting } from '../settings/platform-settings.js';
import { OdooService } from './odoo.service.js';

const TestOtpSchema = z.object({ phone: EgMobileSchema, lang: LangSchema, prefer: z.enum(OTP_PREFER).optional() });

@PlatformApi()
@Controller('api/platform/integrations/odoo')
export class OdooIntegrationController {
  constructor(private readonly odoo: OdooService) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('ping')
  @HttpCode(200)
  @Can('integrations:test')
  ping(): Promise<OdooPingResult> {
    return this.odoo.ping();
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('test-otp')
  @HttpCode(200)
  @Can('integrations:test')
  async testOtp(@Body(new ZodPipe(TestOtpSchema)) b: z.infer<typeof TestOtpSchema>): Promise<OdooTestOtpResponse> {
    const otp = await getSetting('otp');
    return this.odoo.testOtp(b.phone, b.lang, b.prefer, otp.smsTemplate[b.lang] || otp.smsTemplate.ar);
  }
}
