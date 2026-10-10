import { Module } from '@nestjs/common';
import { SiteInquiryController } from './inquiry.controller.js';
import { WebsiteController } from './website.controller.js';

/**
 * Center websites «الموقع الإلكتروني» (docs/SAAS-DESIGN.md §6; Phase 3, work package A5): the builder's API
 * (API.website.*), publish → the platform snapshot (site_publications) + the `t:<id>` epoch + the purge after commit,
 * the public catalog (the whitelist), the data refresher and its hooks, teacher profiles, group publication, the starter
 * site, the media quota, the canonical-domain check, the inquiry intake and its notification, and the draft preview's
 * CENTER_PREVIEW_RENDERER provider (contracts.ts). Registered in AppModule by p3-0; A5 registers everything else HERE
 * (providers, jobs, hooks in onModuleInit) and never edits app.module.ts.
 */
@Module({
  controllers: [WebsiteController, SiteInquiryController],
})
export class CenterSiteModule {}
