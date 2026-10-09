/**
 * GET API.saas.signup.config (docs/SAAS-DESIGN.md §5.4): what the /signup wizard needs before step 1, in one public
 * call (platform host, no sign-in, no-store):
 *  - `mode`: platform_settings.signup.mode, as `assisted` when it says `instant` but no code can be delivered on this
 *    server (the same fallback step 1 applies; the hourly / daily caps may still switch one request);
 *  - `texts`: the PUBLISHED `cms_globals.signup_texts` (A2's GlobalsService; null = never published);
 *  - `legalVersions`: the `legal_version` of each published legal page (`legal/terms` → `terms`), which the wizard
 *    sends back in `consents.versions` so a signup records what it accepted;
 *  - `salesWhatsApp`: platform_settings.brand.salesWhatsApp.
 */
import { Injectable } from '@nestjs/common';
import type { SignupConfigResponse, SignupTextsGlobal } from '@ecms/shared';
import { and, eq, isNotNull, ne } from 'drizzle-orm';
import { GlobalsService } from '../../cms/globals.service.js';
import { cmsPages } from '../../db/platform.schema.js';
import { OtpService } from '../otp/otp.service.js';
import { getSettings, platformConn } from '../settings/platform-settings.js';

/** `consents.versions` keys the signup API accepts (signup.controller.ts SignupStartSchema). */
const VERSION_KEY_RE = /^[a-z_]{1,20}$/;

@Injectable()
export class SignupConfigService {
  constructor(private readonly globals: GlobalsService, private readonly otp: OtpService) {}

  async config(): Promise<SignupConfigResponse> {
    const conn = platformConn();
    const [settings, texts, legal] = await Promise.all([
      getSettings(['signup', 'brand'], conn),
      this.globals.published('signup_texts', conn),
      conn.select({ slug: cmsPages.slug, version: cmsPages.legalVersion }).from(cmsPages)
        .where(and(eq(cmsPages.kind, 'legal'), isNotNull(cmsPages.publishedVersionId), ne(cmsPages.status, 'archived'), isNotNull(cmsPages.legalVersion))),
    ]);
    const legalVersions: Record<string, string> = {};
    for (const p of legal) {
      const key = p.slug.replace(/^legal\//, '').replace(/-/g, '_');
      if (p.version && VERSION_KEY_RE.test(key)) legalVersions[key] = p.version;
    }
    const mode = settings.signup.mode === 'instant' && !this.otp.deliveryAvailable() ? 'assisted' : settings.signup.mode;
    return { mode, texts: texts as SignupTextsGlobal | null, legalVersions, salesWhatsApp: settings.brand.salesWhatsApp ?? null };
  }
}
