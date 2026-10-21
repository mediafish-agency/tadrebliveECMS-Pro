/**
 * The learner's quiz routes (L-Q1; @ecms/shared LEARN_PATHS.student(id).quiz / attempts / attempt / answers / next /
 * submit / review): @PortalApi() (a portal session whose portal notice is accepted) + @LearningLearner() (learning OPEN
 * for the center, then the learning privacy addendum: 403 learn_notice_required); writes @AllowReadOnly() (D17: a
 * read_only center's students keep learning); no staff permission. `:id` must be in ctx().portal.learnerIds — the
 * STUDY scope (L-A2) — else 404 portal_student_not_found, the same as a student that does not exist (no oracle). Every
 * answer is `no-store` (core/http/portal-headers.ts) and a whitelist DTO: never a key, a correctness, a score, points or
 * an explanation before the review mode allows it (forbiddenLearnKeys in every spec). The autosave and `next` skip the
 * per-IP bucket (a classroom shares one address) and have their own (60 a minute per attempt). One access-log row
 * (`learn`) per attempt start and per submit, never per save.
 */
import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { AttemptResult, AttemptReview, AttemptSaved, AttemptView, QuizIntro } from '@ecms/shared';
import { AllowReadOnly, LearningLearner, PortalApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentPortal } from '../../portal/contracts.js';
import { portalError } from '../../portal/portal-http.js';
import { LearningAttemptsService } from './attempts.service.js';
import { AttemptAnswersSchema, AttemptNextSchema, type AttemptAnswersBody, type AttemptNextBody } from './schemas.js';

/** The study scope's student, or 404 portal_student_not_found. */
function learner(id: number): number {
  if (!currentPortal().learnerIds.includes(id)) throw portalError('portal_student_not_found');
  return id;
}

@Controller('api/portal/student/:id/learn')
export class LearnerQuizController {
  constructor(private readonly attempts: LearningAttemptsService) {}

  @Get('quizzes/:quizId')
  @PortalApi() @LearningLearner()
  intro(@Param('id', ParseIntPipe) id: number, @Param('quizId', ParseIntPipe) quizId: number): Promise<QuizIntro> {
    return this.attempts.intro(learner(id), quizId);
  }

  @Post('quizzes/:quizId/attempts')
  @PortalApi() @LearningLearner() @AllowReadOnly()
  @HttpCode(200)
  start(@Param('id', ParseIntPipe) id: number, @Param('quizId', ParseIntPipe) quizId: number): Promise<AttemptView> {
    return this.attempts.start(learner(id), quizId);
  }

  @Get('attempts/:attemptId')
  @PortalApi() @LearningLearner()
  get(@Param('id', ParseIntPipe) id: number, @Param('attemptId', ParseIntPipe) attemptId: number): Promise<AttemptView> {
    return this.attempts.get(learner(id), attemptId);
  }

  @Put('attempts/:attemptId/answers')
  @PortalApi() @LearningLearner() @AllowReadOnly()
  @SkipThrottle()
  answers(@Param('id', ParseIntPipe) id: number, @Param('attemptId', ParseIntPipe) attemptId: number, @Body(new ZodPipe(AttemptAnswersSchema)) body: AttemptAnswersBody): Promise<AttemptSaved> {
    return this.attempts.saveAnswers(learner(id), attemptId, body);
  }

  @Post('attempts/:attemptId/next')
  @PortalApi() @LearningLearner() @AllowReadOnly()
  @SkipThrottle()
  @HttpCode(200)
  next(@Param('id', ParseIntPipe) id: number, @Param('attemptId', ParseIntPipe) attemptId: number, @Body(new ZodPipe(AttemptNextSchema)) body: AttemptNextBody): Promise<AttemptView> {
    return this.attempts.next(learner(id), attemptId, body);
  }

  @Post('attempts/:attemptId/submit')
  @PortalApi() @LearningLearner() @AllowReadOnly()
  @HttpCode(200)
  submit(@Param('id', ParseIntPipe) id: number, @Param('attemptId', ParseIntPipe) attemptId: number): Promise<AttemptResult> {
    return this.attempts.submit(learner(id), attemptId);
  }

  @Get('attempts/:attemptId/review')
  @PortalApi() @LearningLearner()
  review(@Param('id', ParseIntPipe) id: number, @Param('attemptId', ParseIntPipe) attemptId: number): Promise<AttemptReview> {
    return this.attempts.review(learner(id), attemptId);
  }
}
