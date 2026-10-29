import { Module, type OnModuleInit } from '@nestjs/common';
import { registerDailyCenterHook } from '../../modules/billing/monthly-billing.job.js';
import { queueIndexNow } from '../indexnow.js';
import { CENTER_PREVIEW_RENDERER } from './contracts.js';
import { setCenterIndexNow } from './indexnow.js';
import { SiteInquiryController } from './inquiry.controller.js';
import { purgeOldInquiries, registerInquiryHooks, SiteInquiriesService } from './inquiries.service.js';
import { CenterMediaService } from './media.service.js';
import { CenterPagesService } from './pages.service.js';
import { CenterPreviewService } from './preview.js';
import { CenterProfilesService } from './profiles.service.js';
import { SiteDataRefresher } from './refresher.js';
import { CenterSeoService } from './seo.service.js';
import { CenterSettingsService } from './settings.service.js';
import { CenterStatusService } from './status.js';
import { WebsiteController } from './website.controller.js';

/** The daily center pass (monthly-billing.job.ts): the inquiries' retention (any request, 12 months after its last update). */
const inquiryRetention = async (db: Parameters<typeof purgeOldInquiries>[0]): Promise<void> => {
  await purgeOldInquiries(db);
};

/**
 * Center websites «الموقع الإلكتروني» (docs/SAAS-DESIGN.md §6; Phase 3, work package A5): the builder's API
 * (API.website.*: settings + theme check, pages, drafts, versions, preview tokens, media + quota, teacher profiles,
 * group publication, the starter site, the status), publish → the platform snapshot (site_publications, the `t:<id>`
 * epoch, the purge after commit), the public catalog (the whitelist), the data refresher and its chained engine hooks,
 * the canonical-domain check, the inquiry intake + its notification and badge, the `site-inquiry` engine hooks and
 * retention, and the draft preview's CENTER_PREVIEW_RENDERER provider (contracts.ts). Registered in AppModule by p3-0.
 */
@Module({
  controllers: [WebsiteController, SiteInquiryController],
  providers: [
    CenterSettingsService, CenterPagesService, CenterMediaService, CenterProfilesService, CenterStatusService, SiteInquiriesService, SiteDataRefresher, CenterSeoService,
    { provide: CENTER_PREVIEW_RENDERER, useClass: CenterPreviewService },
  ],
  exports: [CENTER_PREVIEW_RENDERER],
})
export class CenterSiteModule implements OnModuleInit {
  onModuleInit(): void {
    registerInquiryHooks();
    registerDailyCenterHook(inquiryRetention);
    // SEO-B: a center publish's changed URLs go to SEO-A's IndexNow queue (cms/indexnow.ts: per host, debounced, off
    // without INDEXNOW_KEY, outside production and under the test runner — the key file answers on every center host)
    setCenterIndexNow({ ping: (p) => queueIndexNow(p.urls) });
  }
}
