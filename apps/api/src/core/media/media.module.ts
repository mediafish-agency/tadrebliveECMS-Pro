import { Module } from '@nestjs/common';

/**
 * Uploaded media (docs/SAAS-DESIGN.md §5.3 "Media library"; work package A2): server-side checks of the browser-made
 * variants (magic bytes, dimensions, ≤ 2 MB, PNG / JPEG / WebP only, metadata stripped or refused), content-addressed
 * storage under FILES_DIR (served by Caddy at /files/*), usage counts, the one-time YouTube poster capture. Generalizes
 * modules/settings/logo-image.ts. Contracts: @ecms/shared cms.ts (CMS_MEDIA_MIMES, MEDIA_LIMITS, CmsMediaDto).
 */
@Module({})
export class MediaModule {}
