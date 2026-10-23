/**
 * The quizzes' and the attempts' staff routes (L-Q1; @ecms/shared LEARNING_PATHS quizzes* / attempt*): @LearningStaff()
 * + @Can(learning:teach) for authoring, @Can(quiz:grade) for the attempts; writes untagged (402 in read_only).
 * The READ routes a grader needs to reach a quiz — the list, a quiz, its attempts list — take learning:teach OR
 * quiz:grade (p9-int; @Can cannot say «or»: handler-checked by quizReaderScope(), the services' first statement; the
 * teacher scoping as everywhere). Every write stays @Can(learning:teach); the attempt's detail and actions quiz:grade.
 *   GET   quizzes ?status&courseId          LrnQuizRow[] (teach | grade) · POST LrnQuizWrite → LrnQuizDto
 *   GET   quizzes/:id                        LrnQuizDto (teach | grade) · PATCH LrnQuizWrite (rowVersion) → LrnQuizDto
 *   POST  quizzes/:id/publish | close        LrnQuizDto (422 learn_pool_too_small)
 *   PUT   quizzes/:id/exams                  LrnQuizExamsWrite → LrnQuizDto (+ exam:create, handler-checked)
 *   GET   quizzes/:id/print ?form&key        LrnPrintQuizDto
 *   GET   quizzes/:id/attempts ?status&flagged  LrnAttemptRow[] (teach | grade)
 *   GET   attempts/:id                       LrnAttemptDetailDto (quiz:grade)
 *   POST  attempts/:id/grade | void | reopen LrnAttemptDetailDto (quiz:grade)
 * Q2 / L-T (quiz:grade; a teacher-limited grader's own quizzes):
 *   POST  quizzes/:id/regrade                LrnRegradeRequest → LrnRegradeResponse (a dry run = the apply, rolled back)
 *   GET   quizzes/:id/analysis               LrnItemAnalysisDto
 *   GET   quizzes/:id/attempts/export ?status&flagged&needsGrading   the attempts as an Excel file
 *   GET   grading ?quizId                    LrnGradingQueueRow[] (attempts waiting for a grader)
 */
import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { LrnAttemptDetailDto, LrnAttemptRow, LrnGradingQueueRow, LrnItemAnalysisDto, LrnPrintQuizDto, LrnQuizDto, LrnQuizRow, LrnRegradeResponse } from '@ecms/shared';
import { Can, LearningStaff } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { attachmentDisposition, XLSX_MIME } from '../../import-export/xlsx/styles.js';
import { LearningAnalysisService } from './analysis.service.js';
import { LearningAttemptsService } from './attempts.service.js';
import { LearningQuizExportsService } from './exports.js';
import { LearningGradingService } from './grading.js';
import { LearningQuizzesService } from './quizzes.service.js';
import { LearningRegradeService } from './regrade.js';
import {
  AttemptGradeSchema, AttemptListQuerySchema, AttemptVoidSchema, GradingQueueQuerySchema, PrintQuerySchema, QuizExamsSchema, QuizListQuerySchema, QuizWriteSchema,
  RegradeSchema,
  type AttemptGradeBody, type AttemptListQuery, type AttemptVoidBody, type GradingQueueQuery, type PrintQuery, type QuizExamsBody, type QuizListQuery,
  type QuizWriteBody, type RegradeBody,
} from './schemas.js';

@LearningStaff()
@Controller('api/learning')
export class LearningQuizzesController {
  constructor(
    private readonly quizzes: LearningQuizzesService, private readonly attempts: LearningAttemptsService, private readonly regrades: LearningRegradeService,
    private readonly analyses: LearningAnalysisService, private readonly exports: LearningQuizExportsService, private readonly grading: LearningGradingService,
  ) {}

  @Get('quizzes') // learning:teach OR quiz:grade — handler-checked (quizReaderScope)
  list(@Query(new ZodPipe(QuizListQuerySchema)) q: QuizListQuery): Promise<LrnQuizRow[]> {
    return this.quizzes.list(q);
  }

  @Post('quizzes') @Can('learning:teach')
  create(@Body(new ZodPipe(QuizWriteSchema)) body: QuizWriteBody): Promise<LrnQuizDto> {
    return this.quizzes.create(body);
  }

  @Get('quizzes/:id') // learning:teach OR quiz:grade — handler-checked (quizReaderScope)
  get(@Param('id', ParseIntPipe) id: number): Promise<LrnQuizDto> {
    return this.quizzes.get(id);
  }

  @Patch('quizzes/:id') @Can('learning:teach')
  patch(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(QuizWriteSchema)) body: QuizWriteBody): Promise<LrnQuizDto> {
    return this.quizzes.patch(id, body);
  }

  @Post('quizzes/:id/publish') @Can('learning:teach')
  @HttpCode(200)
  publish(@Param('id', ParseIntPipe) id: number): Promise<LrnQuizDto> {
    return this.quizzes.publish(id);
  }

  @Post('quizzes/:id/close') @Can('learning:teach')
  @HttpCode(200)
  close(@Param('id', ParseIntPipe) id: number): Promise<LrnQuizDto> {
    return this.quizzes.close(id);
  }

  @Put('quizzes/:id/exams') @Can('learning:teach')
  exams(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(QuizExamsSchema)) body: QuizExamsBody): Promise<LrnQuizDto> {
    return this.quizzes.setExams(id, body);
  }

  @Get('quizzes/:id/print') @Can('learning:teach')
  print(@Param('id', ParseIntPipe) id: number, @Query(new ZodPipe(PrintQuerySchema)) q: PrintQuery): Promise<LrnPrintQuizDto> {
    return this.quizzes.print(id, q);
  }

  @Get('quizzes/:id/attempts/export') @Can('quiz:grade')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async attemptsExport(@Param('id', ParseIntPipe) id: number, @Query(new ZodPipe(AttemptListQuerySchema)) q: AttemptListQuery): Promise<StreamableFile> {
    const f = await this.exports.attemptsWorkbook(id, q);
    return new StreamableFile(f.buffer, { type: XLSX_MIME, disposition: attachmentDisposition(f.name), length: f.buffer.length });
  }

  @Post('quizzes/:id/regrade') @Can('quiz:grade')
  @HttpCode(200)
  regrade(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(RegradeSchema)) body: RegradeBody): Promise<LrnRegradeResponse> {
    return this.regrades.regrade(id, body);
  }

  @Get('quizzes/:id/analysis') @Can('quiz:grade')
  analysis(@Param('id', ParseIntPipe) id: number): Promise<LrnItemAnalysisDto> {
    return this.analyses.analysis(id);
  }

  @Get('grading') @Can('quiz:grade')
  gradingQueue(@Query(new ZodPipe(GradingQueueQuerySchema)) q: GradingQueueQuery): Promise<LrnGradingQueueRow[]> {
    return this.grading.queue(q);
  }

  @Get('quizzes/:id/attempts') // learning:teach OR quiz:grade — handler-checked (quizReaderScope)
  attemptsOf(@Param('id', ParseIntPipe) id: number, @Query(new ZodPipe(AttemptListQuerySchema)) q: AttemptListQuery): Promise<LrnAttemptRow[]> {
    return this.attempts.list(id, q);
  }

  @Get('attempts/:id') @Can('quiz:grade')
  attempt(@Param('id', ParseIntPipe) id: number): Promise<LrnAttemptDetailDto> {
    return this.attempts.detail(id);
  }

  @Post('attempts/:id/grade') @Can('quiz:grade')
  @HttpCode(200)
  grade(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(AttemptGradeSchema)) body: AttemptGradeBody): Promise<LrnAttemptDetailDto> {
    return this.attempts.grade(id, body);
  }

  @Post('attempts/:id/void') @Can('quiz:grade')
  @HttpCode(200)
  void(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(AttemptVoidSchema)) body: AttemptVoidBody): Promise<LrnAttemptDetailDto> {
    return this.attempts.void(id, body);
  }

  @Post('attempts/:id/reopen') @Can('quiz:grade')
  @HttpCode(200)
  reopen(@Param('id', ParseIntPipe) id: number): Promise<LrnAttemptDetailDto> {
    return this.attempts.reopen(id);
  }
}
