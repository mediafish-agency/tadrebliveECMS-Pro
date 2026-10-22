/**
 * Authoring routes (L-A3; @ecms/shared LEARNING_PATHS courses* / units / lessons / contentCheck): @LearningStaff() +
 * @Can(learning:teach) (a manager passes: canTeach); writes untagged (402 in read_only), POST content/check
 * @ReadOnlySafe (it saves nothing). The record rule (scope.ts) is the service's.
 *   GET    courses ?status&teacherId&q        LrnCourseRow[]
 *   POST   courses                            LrnCourseCreate → LrnCourseDto
 *   GET    courses/:id                        LrnCourseDto
 *   PATCH  courses/:id                        LrnCoursePatch → LrnCourseDto (409 learn_stale, learn_slug_taken)
 *   DELETE courses/:id                        204 (archive)
 *   POST   courses/:id/publish | unpublish    LrnCourseDto (422 learn_publish_blocked {checks})
 *   PUT    courses/:id/outline                LrnOutlineWrite → LrnCourseDto
 *   POST   courses/:courseId/units            LrnUnitWrite → LrnUnitDto
 *   PATCH  units/:id                          LrnUnitWrite → LrnUnitDto · DELETE 204 (409 learn_unit_not_empty)
 *   POST   units/:unitId/lessons              LrnLessonCreate → LrnLessonDto
 *   GET    lessons/:id                        LrnLessonDto · PATCH LrnLessonPatch · DELETE 204
 *   POST   lessons/:id/publish | unpublish    LrnLessonDto
 *   POST   content/check                      LrnContentCheckRequest → LrnContentCheckResponse
 *   POST   embeds/check                       LrnEmbedInput → LrnEmbedCheckResponse (Phase 9b; @ReadOnlySafe: nothing saved)
 */
import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Query } from '@nestjs/common';
import type { LrnContentCheckResponse, LrnCourseDto, LrnEmbedCheckResponse, LrnCourseRow, LrnLessonDto, LrnUnitDto } from '@ecms/shared';
import { Can, LearningStaff, ReadOnlySafe } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { LearningCoursesService } from './courses.service.js';
import {
  ContentCheckSchema, CourseCreateSchema, EmbedInputSchema, CourseListQuerySchema, CoursePatchSchema, LessonCreateSchema, LessonPatchSchema, OutlineSchema, UnitWriteSchema,
  type ContentCheckBody, type CourseCreateBody, type EmbedInputBody, type CourseListQuery, type CoursePatchBody, type LessonCreateBody, type LessonPatchBody, type OutlineBody,
  type UnitWriteBody,
} from './schemas.js';

@LearningStaff()
@Controller('api/learning')
export class LearningCoursesController {
  constructor(private readonly courses: LearningCoursesService) {}

  @Get('courses') @Can('learning:teach')
  list(@Query(new ZodPipe(CourseListQuerySchema)) q: CourseListQuery): Promise<LrnCourseRow[]> {
    return this.courses.list(q);
  }

  @Post('courses') @Can('learning:teach')
  create(@Body(new ZodPipe(CourseCreateSchema)) body: CourseCreateBody): Promise<LrnCourseDto> {
    return this.courses.create(body);
  }

  @Get('courses/:id') @Can('learning:teach')
  get(@Param('id', ParseIntPipe) id: number): Promise<LrnCourseDto> {
    return this.courses.get(id);
  }

  @Patch('courses/:id') @Can('learning:teach')
  patch(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(CoursePatchSchema)) body: CoursePatchBody): Promise<LrnCourseDto> {
    return this.courses.patch(id, body);
  }

  @Delete('courses/:id') @Can('learning:teach')
  @HttpCode(204)
  async archive(@Param('id', ParseIntPipe) id: number): Promise<void> {
    await this.courses.archive(id);
  }

  @Post('courses/:id/publish') @Can('learning:teach')
  @HttpCode(200)
  publish(@Param('id', ParseIntPipe) id: number): Promise<LrnCourseDto> {
    return this.courses.publish(id);
  }

  @Post('courses/:id/unpublish') @Can('learning:teach')
  @HttpCode(200)
  unpublish(@Param('id', ParseIntPipe) id: number): Promise<LrnCourseDto> {
    return this.courses.unpublish(id);
  }

  @Put('courses/:id/outline') @Can('learning:teach')
  outline(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(OutlineSchema)) body: OutlineBody): Promise<LrnCourseDto> {
    return this.courses.outline(id, body);
  }

  @Post('courses/:courseId/units') @Can('learning:teach')
  createUnit(@Param('courseId', ParseIntPipe) courseId: number, @Body(new ZodPipe(UnitWriteSchema)) body: UnitWriteBody): Promise<LrnUnitDto> {
    return this.courses.createUnit(courseId, body);
  }

  @Patch('units/:id') @Can('learning:teach')
  patchUnit(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(UnitWriteSchema)) body: UnitWriteBody): Promise<LrnUnitDto> {
    return this.courses.patchUnit(id, body);
  }

  @Delete('units/:id') @Can('learning:teach')
  @HttpCode(204)
  async deleteUnit(@Param('id', ParseIntPipe) id: number): Promise<void> {
    await this.courses.deleteUnit(id);
  }

  @Post('units/:unitId/lessons') @Can('learning:teach')
  createLesson(@Param('unitId', ParseIntPipe) unitId: number, @Body(new ZodPipe(LessonCreateSchema)) body: LessonCreateBody): Promise<LrnLessonDto> {
    return this.courses.createLesson(unitId, body);
  }

  @Get('lessons/:id') @Can('learning:teach')
  getLesson(@Param('id', ParseIntPipe) id: number): Promise<LrnLessonDto> {
    return this.courses.getLesson(id);
  }

  @Patch('lessons/:id') @Can('learning:teach')
  patchLesson(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(LessonPatchSchema)) body: LessonPatchBody): Promise<LrnLessonDto> {
    return this.courses.patchLesson(id, body);
  }

  @Delete('lessons/:id') @Can('learning:teach')
  @HttpCode(204)
  async deleteLesson(@Param('id', ParseIntPipe) id: number): Promise<void> {
    await this.courses.deleteLesson(id);
  }

  @Post('lessons/:id/publish') @Can('learning:teach')
  @HttpCode(200)
  publishLesson(@Param('id', ParseIntPipe) id: number): Promise<LrnLessonDto> {
    return this.courses.publishLesson(id);
  }

  @Post('lessons/:id/unpublish') @Can('learning:teach')
  @HttpCode(200)
  unpublishLesson(@Param('id', ParseIntPipe) id: number): Promise<LrnLessonDto> {
    return this.courses.unpublishLesson(id);
  }

  /** Phase 9b: the lesson editor's preview of a paste — the platform, the canonical frame, the kind (or why not). */
  @Post('embeds/check') @Can('learning:teach')
  @HttpCode(200)
  @ReadOnlySafe()
  embedCheck(@Body(new ZodPipe(EmbedInputSchema)) body: EmbedInputBody): Promise<LrnEmbedCheckResponse> {
    return this.courses.embedCheck(body);
  }

  @Post('content/check') @Can('learning:teach')
  @HttpCode(200)
  @ReadOnlySafe()
  contentCheck(@Body(new ZodPipe(ContentCheckSchema)) body: ContentCheckBody): Promise<LrnContentCheckResponse> {
    return this.courses.contentCheck(body);
  }
}
