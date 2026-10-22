/**
 * The question bank's routes (L-Q1; @ecms/shared LEARNING_PATHS banks / questions*): @LearningStaff() +
 * @Can(learning:teach); writes untagged (402 in read_only). The record rule is the service's (scope.ts).
 *   GET   banks                       LrnBankDto[] · POST LrnBankWrite → LrnBankDto · PATCH banks/:id
 *   GET   questions ?bankId&type&tags&difficulty&gradeId&subjectId&unit&status&q&before   LrnQuestionListResponse
 *   POST  questions                   LrnQuestionWrite → LrnQuestionSaveResponse (a question + version 1)
 *   GET   questions/template ?lang    the Excel template (xlsx)
 *   POST  questions/import            multipart `file` + `bankId` → LrnQuestionImportPreview
 *   POST  questions/import/:jobId/commit → LrnQuestionImportResult
 *   GET   questions/:id               LrnQuestionDto · PATCH LrnQuestionWrite → LrnQuestionSaveResponse (a new version)
 *   POST  questions/:id/retire | activate → LrnQuestionDto
 * Q2: POST questions/bulk  LrnQuestionBulkRequest → LrnQuestionBulkResponse (the Word import's check / commit, bulk.ts)
 *     GET  questions/export ?bankId&lang  the bank in the import template (xlsx, exports.ts)
 */
import {
  type ArgumentsHost, Body, Catch, Controller, type ExceptionFilter, Get, HttpCode, Param, ParseIntPipe, Patch, PayloadTooLargeException, Post, Query,
  StreamableFile, UploadedFile, UseFilters, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  IMPORT_LIMITS, LEARNING_ERRORS,
  type LrnBankDto, type LrnQuestionBulkResponse, type LrnQuestionDto, type LrnQuestionImportPreview, type LrnQuestionImportResult, type LrnQuestionListResponse, type LrnQuestionSaveResponse,
} from '@ecms/shared';
import { Can, LearningStaff } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { attachmentDisposition, XLSX_MIME } from '../../import-export/xlsx/styles.js';
import { LearningQuestionBulkService } from './bulk.js';
import { LearningQuizExportsService } from './exports.js';
import { LearningQuestionImportService, questionTemplate } from './import.js';
import { LearningQuestionsService } from './questions.service.js';
import {
  BankWriteSchema, QuestionBulkSchema, QuestionExportQuerySchema, QuestionListQuerySchema, QuestionWriteSchema,
  type BankWriteBody, type QuestionBulkBody, type QuestionExportQuery, type QuestionListQuery, type QuestionWriteBody,
} from './schemas.js';

/** Multer's size limit answers 413 learn_upload_too_large {limit}. */
@Catch(PayloadTooLargeException)
class ImportTooLargeFilter implements ExceptionFilter {
  catch(_e: PayloadTooLargeException, host: ArgumentsHost): void {
    const err = LEARNING_ERRORS.learn_upload_too_large;
    host.switchToHttp().getResponse<Response>().status(err.status).json({ statusCode: err.status, code: 'learn_upload_too_large', message: err.message, details: { limit: IMPORT_LIMITS.maxBytes } });
  }
}

const TemplateQuery = z.object({ lang: z.enum(['ar', 'en']).default('ar') });

@LearningStaff()
@Controller('api/learning')
export class LearningBankController {
  constructor(
    private readonly questions: LearningQuestionsService, private readonly imports: LearningQuestionImportService,
    private readonly bulks: LearningQuestionBulkService, private readonly exports: LearningQuizExportsService,
  ) {}

  @Get('banks') @Can('learning:teach')
  banks(): Promise<LrnBankDto[]> {
    return this.questions.listBanks();
  }

  @Post('banks') @Can('learning:teach')
  createBank(@Body(new ZodPipe(BankWriteSchema)) body: BankWriteBody): Promise<LrnBankDto> {
    return this.questions.createBank(body);
  }

  @Patch('banks/:id') @Can('learning:teach')
  patchBank(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(BankWriteSchema)) body: BankWriteBody): Promise<LrnBankDto> {
    return this.questions.patchBank(id, body);
  }

  @Get('questions') @Can('learning:teach')
  list(@Query(new ZodPipe(QuestionListQuerySchema)) q: QuestionListQuery): Promise<LrnQuestionListResponse> {
    return this.questions.list(q);
  }

  @Post('questions') @Can('learning:teach')
  create(@Body(new ZodPipe(QuestionWriteSchema)) body: QuestionWriteBody): Promise<LrnQuestionSaveResponse> {
    return this.questions.create(body);
  }

  @Post('questions/bulk') @Can('learning:teach')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  bulk(@Body(new ZodPipe(QuestionBulkSchema)) body: QuestionBulkBody): Promise<LrnQuestionBulkResponse> {
    return this.bulks.bulk(body);
  }

  @Get('questions/export') @Can('learning:teach')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async export(@Query(new ZodPipe(QuestionExportQuerySchema)) q: QuestionExportQuery): Promise<StreamableFile> {
    const f = await this.exports.bankWorkbook(q);
    return new StreamableFile(f.buffer, { type: XLSX_MIME, disposition: attachmentDisposition(f.name), length: f.buffer.length });
  }

  @Get('questions/template') @Can('learning:teach')
  async template(@Query(new ZodPipe(TemplateQuery)) q: z.infer<typeof TemplateQuery>): Promise<StreamableFile> {
    const buf = await questionTemplate(q.lang);
    const name = q.lang === 'ar' ? 'نموذج-استيراد-الأسئلة.xlsx' : 'questions-import-template.xlsx';
    return new StreamableFile(buf, { type: XLSX_MIME, disposition: attachmentDisposition(name), length: buf.length });
  }

  @Post('questions/import') @Can('learning:teach')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseFilters(ImportTooLargeFilter)
  @UseInterceptors(FileInterceptor('file', { storage: multer.memoryStorage(), limits: { fileSize: IMPORT_LIMITS.maxBytes, files: 1, fields: 5 } }))
  importPreview(@UploadedFile() file: { buffer: Buffer } | undefined, @Body() body: Record<string, unknown>): Promise<LrnQuestionImportPreview> {
    return this.imports.preview(file?.buffer, body?.['bankId']);
  }

  @Post('questions/import/:jobId/commit') @Can('learning:teach')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  importCommit(@Param('jobId') jobId: string): Promise<LrnQuestionImportResult> {
    return this.imports.commit(jobId);
  }

  @Get('questions/:id') @Can('learning:teach')
  get(@Param('id', ParseIntPipe) id: number): Promise<LrnQuestionDto> {
    return this.questions.get(id);
  }

  @Patch('questions/:id') @Can('learning:teach')
  patch(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(QuestionWriteSchema)) body: QuestionWriteBody): Promise<LrnQuestionSaveResponse> {
    return this.questions.patch(id, body);
  }

  @Post('questions/:id/retire') @Can('learning:teach')
  @HttpCode(200)
  retire(@Param('id', ParseIntPipe) id: number): Promise<LrnQuestionDto> {
    return this.questions.setStatus(id, 'retired');
  }

  @Post('questions/:id/activate') @Can('learning:teach')
  @HttpCode(200)
  activate(@Param('id', ParseIntPipe) id: number): Promise<LrnQuestionDto> {
    return this.questions.setStatus(id, 'active');
  }
}
