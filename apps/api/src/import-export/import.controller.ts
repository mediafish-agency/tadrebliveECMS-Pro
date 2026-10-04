import {
  type ArgumentsHost, Body, Catch, Controller, type ExceptionFilter, Get, HttpCode, Param, PayloadTooLargeException, Post, Query,
  Res, StreamableFile, UploadedFile, UseFilters, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import multer from 'multer';
import type { ImportCommitResponse, ImportUploadResponse, ImportValidateResponse } from '@ecms/shared';
import { IMPORT_LIMITS } from '@ecms/shared';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { ImportFilesService, type XlsxFile } from './import-files.service.js';
import { importHttpError } from './import-messages.js';
import { ImportRunnerService } from './import-runner.service.js';
import { ImportStagingService, type UploadedFileLike } from './import-staging.service.js';
import {
  type ImportRunBody, ImportRunSchema, type ImportSheetBody, ImportSheetSchema, type ImportUploadFields, ImportUploadFieldsSchema,
  TemplateQuerySchema,
} from './import.schemas.js';
import { XLSX_MIME, attachmentDisposition } from './xlsx/styles.js';

/** Multer's LIMIT_FILE_SIZE surfaces as 413 — answer it with our bilingual message. */
@Catch(PayloadTooLargeException)
class UploadTooLargeFilter implements ExceptionFilter {
  catch(_e: PayloadTooLargeException, host: ArgumentsHost): void {
    const err = importHttpError.fileTooLarge();
    host.switchToHttp().getResponse<{ status(code: number): { json(body: unknown): void } }>().status(err.getStatus()).json(err.getResponse());
  }
}

const xlsxFile = (f: XlsxFile) => new StreamableFile(f.buffer, { type: XLSX_MIME, disposition: attachmentDisposition(f.fileName), length: f.buffer.length });

/**
 * Excel/CSV import. Permissions are per model, so they are checked in the services
 * (`<model>:import`; the blank template needs `<model>:read`).
 */
@Controller('api')
export class ImportController {
  constructor(
    private readonly staging: ImportStagingService,
    private readonly runner: ImportRunnerService,
    private readonly files: ImportFilesService,
  ) {}

  @Post('m/:model/import')
  @UseFilters(UploadTooLargeFilter)
  @UseInterceptors(FileInterceptor('file', { storage: multer.memoryStorage(), limits: { fileSize: IMPORT_LIMITS.maxBytes, files: 1, fields: 10 } }))
  upload(
    @Param('model') model: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Body(new ZodPipe(ImportUploadFieldsSchema)) fields: ImportUploadFields,
  ): Promise<ImportUploadResponse> {
    return this.staging.upload(model, file, fields);
  }

  @Get('m/:model/import/template')
  async template(@Param('model') model: string, @Query(new ZodPipe(TemplateQuerySchema)) q: { lang?: 'ar' | 'en' }): Promise<StreamableFile> {
    return xlsxFile(await this.files.template(model, q.lang));
  }

  @Post('import/:jobId/sheet')
  @HttpCode(200)
  sheet(@Param('jobId') jobId: string, @Body(new ZodPipe(ImportSheetSchema)) body: ImportSheetBody): Promise<ImportUploadResponse> {
    return this.staging.changeSheet(jobId, body.sheet, body.headerRow);
  }

  @Post('import/:jobId/validate')
  @HttpCode(200)
  validate(@Param('jobId') jobId: string, @Body(new ZodPipe(ImportRunSchema)) body: ImportRunBody): Promise<ImportValidateResponse> {
    return this.runner.validate(jobId, body);
  }

  @Post('import/:jobId/commit')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  commit(@Param('jobId') jobId: string, @Body(new ZodPipe(ImportRunSchema)) body: ImportRunBody): Promise<ImportCommitResponse> {
    return this.runner.commit(jobId, body);
  }

  /** Streamed straight into the response (it can hold up to IMPORT_LIMITS.maxRows rows). */
  @Get('import/:jobId/errors.xlsx')
  errors(@Param('jobId') jobId: string, @Query(new ZodPipe(TemplateQuerySchema)) q: { lang?: 'ar' | 'en' }, @Res() res: Response): Promise<void> {
    return this.files.errorFile(jobId, q.lang, res);
  }
}
