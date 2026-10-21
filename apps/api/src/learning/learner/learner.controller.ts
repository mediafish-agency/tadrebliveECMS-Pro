/**
 * The learner API «التعلّم» (L-A4; docs/PHASE9-LMS-PLAN.md §4.4). Every route: @PortalApi() (a portal session whose
 * PORTAL privacy notice is accepted — the portal's gate first, unchanged) + @LearningLearner() (learning OPEN, else 404
 * learn_disabled; the LEARNING privacy addendum accepted, else 403 learn_notice_required — but `me` and `notice`).
 * Writes are @AllowReadOnly() (D17: a read_only center's students keep learning). Answers are no-store (the portal's
 * headers) and pass forbiddenPortalKeys + forbiddenLearnKeys in every spec.
 *   GET  learn/me                               → LearnMe (before the addendum)
 *   POST learn/notice                           LearnNoticeAcceptRequest → LearnMe; 409 learn_notice_outdated {current}
 *   GET  student/:id/learn/courses              → LearnCoursesResponse                           (:id ∈ learnerIds)
 *   GET  student/:id/learn/courses/:courseId    → LearnCourseView (an access-log row `learn`)     (:id ∈ learnerIds)
 *   GET  student/:id/learn/lessons/:lessonId    → LearnLessonView (an access-log row `learn`)     (:id ∈ learnerIds)
 *   GET  student/:id/learn/lessons/:lessonId/pdf → LrnFileLink (5 minutes, LEARNING_STORE)         (:id ∈ learnerIds)
 *   POST student/:id/learn/lessons/:lessonId/progress  LearnProgressRequest → 204 (text / PDF / YouTube; buffered)
 *   GET  student/:id/learn/summary              → LearnSummary (an access-log row `learn`)        (:id ∈ studentIds: FOLLOW)
 * A student outside the scope → 404 portal_student_not_found (the portal's rule: the id is never looked up). The gates
 * of §3.4 are learner.service.ts's (404 learn_not_found, 403 learn_no_access, 423 learn_lesson_locked).
 */
import { Body, Controller, Get, HttpCode, Inject, Param, ParseIntPipe, Post } from '@nestjs/common';
import {
  LEARNING_PRIVACY_NOTICE, type LearnCourseView, type LearnCoursesResponse, type LearnLessonView, type LearnMe, type LearnSummary, type LrnFileLink,
} from '@ecms/shared';
import type { z } from 'zod';
import { AllowReadOnly, LearningLearner, PortalApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentTenant, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { currentPortal } from '../../portal/contracts.js';
import { acceptLearningNotice } from '../../portal/auth/identities.js';
import { logPortalAccess } from '../../portal/data/access-log.js';
import { portalError } from '../../portal/portal-http.js';
import { COURSE_ACCESS, LEARNING_STORE, type CourseAccess, type LearningStore } from '../contracts.js';
import { learnError } from '../learning-http.js';
import { gatedLesson, learnCourse, learnCourses, learnLesson, learnMe, learnPdf, learnSummary } from './learner.service.js';
import { progressBuffer } from './progress-buffer.js';
import { LearnNoticeSchema, LearnProgressSchema } from './schemas.js';

/** The study scope's student (else 404 portal_student_not_found). */
function learner(id: number): void {
  if (!currentPortal().learnerIds.includes(id)) throw portalError('portal_student_not_found');
}

@PortalApi()
@Controller('api/portal')
export class LearningLearnerController {
  constructor(
    @Inject(COURSE_ACCESS) private readonly access: CourseAccess,
    // L-A3's LearningAuthoringModule (imported by LearningLearnerModule) provides it: required since p9-int
    @Inject(LEARNING_STORE) private readonly store: LearningStore,
  ) {}

  @Get('learn/me')
  @LearningLearner({ notice: false })
  me(): Promise<LearnMe> {
    return learnMe(tdb(), currentPortal());
  }

  @Post('learn/notice')
  @LearningLearner({ notice: false })
  @AllowReadOnly()
  @HttpCode(200)
  async notice(@Body(new ZodPipe(LearnNoticeSchema)) body: z.infer<typeof LearnNoticeSchema>): Promise<LearnMe> {
    const p = currentPortal();
    if (body.version !== LEARNING_PRIVACY_NOTICE.version) throw learnError('learn_notice_outdated', { current: LEARNING_PRIVACY_NOTICE.version });
    await acceptLearningNotice(tdb(), p.identityId, body.version, new Date());
    return learnMe(tdb(), p, body.version);
  }

  @Get('student/:id/learn/courses')
  @LearningLearner()
  courses(@Param('id', ParseIntPipe) id: number): Promise<LearnCoursesResponse> {
    learner(id);
    return learnCourses(tdb(), currentTenant().dbName, id, this.access);
  }

  @Get('student/:id/learn/courses/:courseId')
  @LearningLearner()
  course(@Param('id', ParseIntPipe) id: number, @Param('courseId', ParseIntPipe) courseId: number): Promise<LearnCourseView> {
    learner(id);
    return runInTx(async (tx) => {
      const out = await learnCourse(tx, currentTenant().dbName, id, courseId, this.access);
      await logPortalAccess(tx, currentPortal().identityId, id, 'learn');
      return out;
    });
  }

  @Get('student/:id/learn/lessons/:lessonId')
  @LearningLearner()
  lesson(@Param('id', ParseIntPipe) id: number, @Param('lessonId', ParseIntPipe) lessonId: number): Promise<LearnLessonView> {
    learner(id);
    return runInTx(async (tx) => {
      const out = await learnLesson(tx, currentTenant().dbName, id, lessonId, this.access);
      await logPortalAccess(tx, currentPortal().identityId, id, 'learn');
      return out;
    });
  }

  @Get('student/:id/learn/lessons/:lessonId/pdf')
  @LearningLearner()
  pdf(@Param('id', ParseIntPipe) id: number, @Param('lessonId', ParseIntPipe) lessonId: number): Promise<LrnFileLink> {
    learner(id);
    return learnPdf(tdb(), currentTenant().dbName, id, lessonId, this.access, this.store);
  }

  @Post('student/:id/learn/lessons/:lessonId/progress')
  @LearningLearner()
  @AllowReadOnly()
  @HttpCode(204)
  async progress(
    @Param('id', ParseIntPipe) id: number, @Param('lessonId', ParseIntPipe) lessonId: number,
    @Body(new ZodPipe(LearnProgressSchema)) body: z.infer<typeof LearnProgressSchema>,
  ): Promise<void> {
    learner(id);
    const dbName = currentTenant().dbName;
    const { lesson } = await gatedLesson(tdb(), dbName, id, lessonId, this.access);
    // text / PDF / YouTube report here; a video's progress comes from its playback (P2), a quiz's from its attempts
    if (lesson.kind === 'video' || lesson.kind === 'quiz') throw learnError('learn_not_found');
    const cap = lesson.kind === 'youtube' && lesson.durationSec ? lesson.durationSec : 86_400;
    const watched = body.watched.map(([a, b]) => [Math.min(a, cap), Math.min(b, cap)] as [number, number]);
    progressBuffer.add(dbName, id, lessonId, lesson.courseId, { position: Math.min(body.position, cap), watched, completed: body.completed === true });
  }

  @Get('student/:id/learn/summary')
  @LearningLearner()
  summary(@Param('id', ParseIntPipe) id: number): Promise<LearnSummary> {
    if (!currentPortal().studentIds.includes(id)) throw portalError('portal_student_not_found');
    return runInTx(async (tx) => {
      const out = await learnSummary(tx, id, this.access);
      await logPortalAccess(tx, currentPortal().identityId, id, 'learn');
      return out;
    });
  }
}
