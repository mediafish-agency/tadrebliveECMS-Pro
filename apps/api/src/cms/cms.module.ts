import { Module } from '@nestjs/common';

/**
 * The platform CMS (docs/SAAS-DESIGN.md §1.4, §5.3; work package A2): page drafts (If-Match), publish (immutable
 * versions + the site_state epoch, one runInPlatformTx()), restore, globals (incl. signup_texts), blog / help posts,
 * redirects, scheduled publish, and the renderer purge after commit (`POST 127.0.0.1:SITE_PORT/__site/purge` with the
 * HKDF site key). Endpoints: API.platform.cms.*. Sections validate with @ecms/shared site/blocks.ts. The seed content
 * is C1's (cms/seed/**). A2 owns this file and registers its controllers / providers here.
 */
@Module({})
export class CmsModule {}
