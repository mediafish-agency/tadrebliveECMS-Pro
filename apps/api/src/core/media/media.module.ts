import { Module } from '@nestjs/common';
import { MediaController } from './media.controller.js';
import { MediaService } from './media.service.js';

/**
 * Uploaded media (docs/SAAS-DESIGN.md §5.3 "Media library"; work package A2): server-side checks of the browser-made
 * variants (magic bytes, dimensions, ≤ 2 MB, PNG / JPEG / WebP only, metadata stripped or refused: image.ts),
 * content-addressed storage under FILES_DIR (served by Caddy at /files/*: storage.ts), usage counts, the one-time
 * YouTube poster capture (youtube.ts). Generalizes modules/settings/logo-image.ts. Contracts: @ecms/shared cms.ts
 * (CMS_MEDIA_MIMES, MEDIA_LIMITS, CmsMediaDto). The CMS and the preview import MediaService.
 */
@Module({
  controllers: [MediaController],
  providers: [MediaService],
  exports: [MediaService],
})
export class MediaModule {}
