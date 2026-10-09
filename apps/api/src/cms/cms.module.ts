import { Module, type OnModuleInit } from '@nestjs/common';
import { MediaModule } from '../core/media/media.module.js';
import { CmsController } from './cms.controller.js';
import { GlobalsService } from './globals.service.js';
import { registerCmsHooks } from './hooks.js';
import { PagesService } from './pages.service.js';
import { PostsService } from './posts.service.js';
import { CmsPublishJob } from './publish.job.js';

/**
 * The platform CMS (docs/SAAS-DESIGN.md §1.4, §5.3; work package A2): page drafts (If-Match), publish (immutable
 * versions + the site_state epoch, one runInPlatformTx()), restore, globals (incl. signup_texts), blog / help posts,
 * redirects, scheduled publish, and the renderer purge after commit (`POST 127.0.0.1:SITE_PORT/__site/purge` with the
 * HKDF site key: site-purge.ts, site-key.ts). Endpoints: API.platform.cms.* (cms.controller.ts). Sections validate with
 * @ecms/shared site/blocks.ts. The engine hooks of cms-post / cms-category / cms-redirect are registered here
 * (hooks.ts). The seed content is C1's (cms/seed/**).
 */
@Module({
  imports: [MediaModule],
  controllers: [CmsController],
  providers: [PagesService, GlobalsService, PostsService, CmsPublishJob],
  exports: [PagesService, GlobalsService],
})
export class CmsModule implements OnModuleInit {
  onModuleInit(): void {
    registerCmsHooks();
  }
}
