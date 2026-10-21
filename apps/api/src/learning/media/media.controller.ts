/**
 * «ملفات التعلّم» routes (L-A3; @ecms/shared LEARNING_PATHS uploads* / images / media*): @LearningStaff() (404
 * learn_disabled until the platform lists the center) + @Can(learning:teach); writes untagged (402 in read_only: uploads
 * wait for the subscription, D17). The record rule (a teacher-limited user's own files) is the service's.
 *   POST   uploads                    LrnUploadStart → LrnUploadStartResponse (single PUT | multipart)
 *   POST   uploads/:mediaId/parts     LrnUploadPartsRequest → LrnUploadPartsResponse
 *   POST   uploads/:mediaId/complete  LrnUploadCompleteRequest → LrnMediaDto
 *   DELETE uploads/:mediaId           204 (abort)
 *   POST   images                     multipart `meta` + `v640` [+ `v1280`] → LrnMediaDto
 *   GET    media ?kind&status&q&before → LrnMediaListResponse
 *   GET    media/:id                  LrnMediaDto · PATCH LrnMediaPatch · DELETE 204 (409 learn_media_in_use)
 *   GET    media/:id/file             LrnFileLink (a PDF, 5 minutes)
 * (POST media/:id/retry and media/:id/play are L-V1's, P2.)
 */
import {
  type ArgumentsHost, BadRequestException, Body, Catch, Controller, Delete, type ExceptionFilter, Get, HttpCode, Param, ParseIntPipe, Patch,
  PayloadTooLargeException, Post, Query, UploadedFiles, UseFilters, UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import multer from 'multer';
import { LEARNING_ERRORS, LRN_UPLOAD_LIMITS, type LrnFileLink, type LrnMediaDto, type LrnMediaListResponse, type LrnUploadPartsResponse, type LrnUploadStartResponse } from '@ecms/shared';
import { Can, LearningStaff } from '../../auth/decorators.js';
import type { UploadedParts } from '../../core/media/media.service.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import {
  LearningMediaService, LRN_IMAGE_FIELDS, LRN_IMAGE_META_FIELD, MediaListQuerySchema, MediaPatchSchema, UploadCompleteSchema, UploadPartsSchema, UploadStartSchema,
  type MediaListQuery, type MediaPatchBody, type UploadCompleteBody, type UploadPartsBody, type UploadStartBody,
} from './media.service.js';

/** Multer's limits answer the learning codes (413 learn_upload_too_large / 422 learn_file_invalid). */
@Catch(PayloadTooLargeException, BadRequestException)
class ImageUploadFilter implements ExceptionFilter {
  catch(e: PayloadTooLargeException | BadRequestException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const body = e.getResponse();
    if (e instanceof BadRequestException && typeof body === 'object' && body && 'code' in body) {
      res.status(400).json(body);
      return;
    }
    const code = e instanceof PayloadTooLargeException ? 'learn_upload_too_large' : 'learn_file_invalid';
    const err = LEARNING_ERRORS[code];
    res.status(err.status).json({ statusCode: err.status, code, message: err.message, ...(code === 'learn_upload_too_large' ? { details: { limit: LRN_UPLOAD_LIMITS.imageMaxBytes } } : {}) });
  }
}

@LearningStaff()
@Controller('api/learning')
export class LearningMediaController {
  constructor(private readonly media: LearningMediaService) {}

  @Post('uploads') @Can('learning:teach')
  @HttpCode(200)
  start(@Body(new ZodPipe(UploadStartSchema)) body: UploadStartBody): Promise<LrnUploadStartResponse> {
    return this.media.start(body);
  }

  @Post('uploads/:mediaId/parts') @Can('learning:teach')
  @HttpCode(200)
  parts(@Param('mediaId', ParseIntPipe) id: number, @Body(new ZodPipe(UploadPartsSchema)) body: UploadPartsBody): Promise<LrnUploadPartsResponse> {
    return this.media.parts(id, body);
  }

  @Post('uploads/:mediaId/complete') @Can('learning:teach')
  @HttpCode(200)
  complete(@Param('mediaId', ParseIntPipe) id: number, @Body(new ZodPipe(UploadCompleteSchema)) body: UploadCompleteBody): Promise<LrnMediaDto> {
    return this.media.complete(id, body);
  }

  @Delete('uploads/:mediaId') @Can('learning:teach')
  @HttpCode(204)
  async abort(@Param('mediaId', ParseIntPipe) id: number): Promise<void> {
    await this.media.abort(id);
  }

  @Post('images') @Can('learning:teach')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @UseFilters(ImageUploadFilter)
  @UseInterceptors(FileFieldsInterceptor(LRN_IMAGE_FIELDS.map((name) => ({ name, maxCount: 1 })), {
    storage: multer.memoryStorage(),
    limits: { fileSize: LRN_UPLOAD_LIMITS.imageMaxBytes, files: LRN_IMAGE_FIELDS.length, fields: 1, fieldSize: 4096, parts: LRN_IMAGE_FIELDS.length + 1 },
  }))
  image(@UploadedFiles() files?: UploadedParts, @Body() body?: Record<string, unknown>): Promise<LrnMediaDto> {
    return this.media.uploadImage(files ?? {}, body?.[LRN_IMAGE_META_FIELD]);
  }

  @Get('media') @Can('learning:teach')
  list(@Query(new ZodPipe(MediaListQuerySchema)) q: MediaListQuery): Promise<LrnMediaListResponse> {
    return this.media.list(q);
  }

  @Get('media/:id') @Can('learning:teach')
  get(@Param('id', ParseIntPipe) id: number): Promise<LrnMediaDto> {
    return this.media.get(id);
  }

  @Patch('media/:id') @Can('learning:teach')
  patch(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(MediaPatchSchema)) body: MediaPatchBody): Promise<LrnMediaDto> {
    return this.media.patch(id, body);
  }

  @Delete('media/:id') @Can('learning:teach')
  @HttpCode(204)
  async remove(@Param('id', ParseIntPipe) id: number): Promise<void> {
    await this.media.remove(id);
  }

  @Get('media/:id/file') @Can('learning:teach')
  file(@Param('id', ParseIntPipe) id: number): Promise<LrnFileLink> {
    return this.media.fileLink(id);
  }
}
