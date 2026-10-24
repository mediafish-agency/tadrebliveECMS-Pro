/**
 * The media library API (platform host, platform staff):
 *   POST   /api/platform/cms/media                  multipart (media:manage): `original` + optional `w640` / `w1280` /
 *                                                    `w1920` (WebP) + optional `og` (1200×630 JPEG) + `meta` (JSON
 *                                                    CmsMediaUploadMeta) → CmsMediaDto; 413 cms_media_too_large over
 *                                                    2 MB a file, 422 cms_media_invalid otherwise
 *   GET    /api/platform/cms/media?q=&before=       (cms:edit) → CmsMediaDto[] with usage, newest first
 *   PATCH  /api/platform/cms/media/:id              (media:manage) CmsMediaUploadMeta → CmsMediaDto
 *   DELETE /api/platform/cms/media/:id              (media:manage) → 204; 409 cms_media_in_use
 *   POST   /api/platform/cms/media/youtube-poster   (cms:edit) {youtubeId} → CmsMediaDto (the captured poster)
 *   POST   /api/platform/cms/media/video            Phase 7, multipart (media:manage): `video` (an MP4, ≤
 *                                                    MEDIA_LIMITS.video.maxBytes: 24 MiB since Phase 11) + `meta`
 *                                                    (JSON CmsMediaVideoUploadMeta: alt, posterMediaId) → CmsMediaDto
 *                                                    (kind video); 413 cms_media_too_large (multer's file limit is
 *                                                    that same maxBytes; Caddy lets 26 MB through on this one path:
 *                                                    deploy/caddy/api.caddy `@cmsVideo`), 422 cms_media_invalid with
 *                                                    details.reason (video.ts: type / layout / codec / tracks /
 *                                                    dimensions / duration / malformed; meta.posterMediaId)
 *   GET    ?kind=image|video                       Phase 7: one kind only (the picker of a field's mediaKind)
 */
import {
  type ArgumentsHost, BadRequestException, Body, Catch, Controller, Delete, type ExceptionFilter, Get, HttpCode, Param, ParseIntPipe, Patch,
  PayloadTooLargeException, Post, Query, UploadedFiles, UseFilters, UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { CMS_MEDIA_KINDS, CMS_MEDIA_VIDEO_FIELDS, MEDIA_LIMITS, YOUTUBE_ID_RE, type CmsMediaDto, type CmsMediaKind, type CmsYoutubePosterRequest } from '@ecms/shared';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { CMS_ERRORS, cmsError } from '../../cms/errors.js';
import { ZodPipe } from '../http/zod.pipe.js';
import { MEDIA_FILE_FIELDS, MEDIA_UPLOAD_FIELDS, MediaService, platformMediaPatchSchema, type UploadedParts } from './media.service.js';

/** Multer's limits surface as 413 / 400: answer them with the media codes. */
@Catch(PayloadTooLargeException, BadRequestException)
class UploadLimitFilter implements ExceptionFilter {
  protected readonly maxBytes: number = MEDIA_LIMITS.maxVariantBytes;

  catch(e: PayloadTooLargeException | BadRequestException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (e instanceof PayloadTooLargeException) {
      const err = CMS_ERRORS.cms_media_too_large;
      res.status(err.status).json({ statusCode: err.status, code: 'cms_media_too_large', message: err.message, details: { maxBytes: this.maxBytes } });
      return;
    }
    const body = e.getResponse();
    // an unexpected field / too many parts from multer; our own 400s keep their body
    if (typeof body === 'object' && body && 'code' in body) {
      res.status(400).json(body);
      return;
    }
    const err = CMS_ERRORS.cms_media_invalid;
    res.status(err.status).json({ statusCode: err.status, code: 'cms_media_invalid', message: err.message, details: { reason: 'multipart' } });
  }
}

/** The same answers for a video upload, with the video's limit. */
@Catch(PayloadTooLargeException, BadRequestException)
class VideoUploadLimitFilter extends UploadLimitFilter {
  protected override readonly maxBytes: number = MEDIA_LIMITS.video.maxBytes;
}

const posterSchema: z.ZodType<CmsYoutubePosterRequest> = z.object({ youtubeId: z.string().regex(YOUTUBE_ID_RE) });

@PlatformApi()
@Controller('api/platform/cms/media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post()
  @Can('media:manage')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseFilters(UploadLimitFilter)
  @UseInterceptors(FileFieldsInterceptor(MEDIA_FILE_FIELDS.map((name) => ({ name, maxCount: 1 })), {
    storage: multer.memoryStorage(),
    limits: { fileSize: MEDIA_LIMITS.maxVariantBytes, files: MEDIA_FILE_FIELDS.length, fields: 1, fieldSize: 4096, parts: MEDIA_FILE_FIELDS.length + 1 },
  }))
  upload(@UploadedFiles() files: UploadedParts | undefined, @Body() body: Record<string, unknown> | undefined): Promise<CmsMediaDto> {
    return this.media.upload(files ?? {}, body?.[MEDIA_UPLOAD_FIELDS.meta]);
  }

  @Post('video')
  @Can('media:manage')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseFilters(VideoUploadLimitFilter)
  @UseInterceptors(FileFieldsInterceptor([{ name: CMS_MEDIA_VIDEO_FIELDS.video, maxCount: 1 }], {
    storage: multer.memoryStorage(),
    limits: { fileSize: MEDIA_LIMITS.video.maxBytes, files: 1, fields: 1, fieldSize: 4096, parts: 2 },
  }))
  uploadVideo(@UploadedFiles() files: UploadedParts | undefined, @Body() body: Record<string, unknown> | undefined): Promise<CmsMediaDto> {
    return this.media.uploadVideo(files ?? {}, body?.[CMS_MEDIA_VIDEO_FIELDS.meta]);
  }

  @Get()
  @Can('cms:edit')
  list(@Query('q') q?: string, @Query('before') before?: string, @Query('kind') kind?: string): Promise<CmsMediaDto[]> {
    const b = before && /^\d{1,9}$/.test(before) ? Number(before) : undefined;
    const k = (CMS_MEDIA_KINDS as readonly string[]).includes(kind ?? '') ? (kind as CmsMediaKind) : undefined;
    return this.media.list(typeof q === 'string' ? q : undefined, b, k);
  }

  @Post('youtube-poster')
  @Can('cms:edit')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  poster(@Body(new ZodPipe(posterSchema)) body: CmsYoutubePosterRequest): Promise<CmsMediaDto> {
    return this.media.capturePoster(body.youtubeId);
  }

  @Patch(':id')
  @Can('media:manage')
  update(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(platformMediaPatchSchema)) body: z.infer<typeof platformMediaPatchSchema>): Promise<CmsMediaDto> {
    if (body.alt === undefined && body.focal === undefined && body.posterMediaId === undefined) throw cmsError('cms_media_invalid', { reason: 'empty' });
    return this.media.update(id, body);
  }

  @Delete(':id')
  @Can('media:manage')
  @HttpCode(204)
  async remove(@Param('id', ParseIntPipe) id: number): Promise<void> {
    await this.media.remove(id);
  }
}
