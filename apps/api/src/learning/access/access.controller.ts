/**
 * «إتاحة المقرر», «المتعلمون», «إحصاءات المقرر», «إتاحة يدوية» and the student tab (L-A1). @LearningStaff() — 404
 * learn_disabled until the platform lists the center; the staff token and @Can as on every staff route; the course scope
 * (teacherScope(): another teacher's course 404 learn_item_not_found) in the services. Writes untagged (402 in read_only).
 *   GET    courses/:id/access         learning:teach   → LrnAccessRulesResponse (money rules masked without canSeeBalances)
 *   PUT    courses/:id/access         learning:teach   LrnAccessRulesWrite → LrnAccessRulesResponse (paid kinds:
 *                                                      learning:manage + canSeeBalances, else 403 learn_money_rule_forbidden)
 *   GET    courses/:id/learners       learning:teach   ?source&q&page → LrnCourseLearnersResponse
 *   GET    courses/:id/analytics      learning:teach   → LrnCourseAnalyticsDto
 *   GET    grants                     learning:manage  ?studentId&courseId → LrnGrantDto[]
 *   POST   grants                     learning:manage  LrnGrantCreate → LrnGrantDto (201)
 *   DELETE grants/:id                 learning:manage  → 204 (revoke)
 *   GET    students/:id               learning:teach   → LrnStudentTabDto
 *   DELETE students/:id/devices       learning:manage  → 204 «إعادة ضبط الأجهزة» (every live device)
 *   DELETE students/:id/devices/:d    learning:manage  → 204 (one device; 404 not_found when not the student's)
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import type { LrnAccessRulesResponse, LrnCourseAnalyticsDto, LrnCourseLearnersResponse, LrnGrantDto, LrnStudentTabDto } from '@ecms/shared';
import type { z } from 'zod';
import { Can, LearningStaff } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { tdb } from '../../core/tenancy/tenant-context.js';
import { COURSE_ACCESS, type CourseAccess } from '../contracts.js';
import { LrnAccessRulesWriteSchema, LrnGrantCreateSchema, LrnGrantsQuerySchema, LrnLearnersQuerySchema } from '../settings/schemas.js';
import { getAccessRules, putAccessRules } from './access-rules.service.js';
import { createGrant, listGrants, revokeGrant } from './grants.service.js';
import { courseAnalytics, courseLearners } from './learners.service.js';
import { releaseDevices, studentTab } from './student-tab.service.js';

@LearningStaff()
@Controller('api/learning')
export class LearningAccessController {
  constructor(@Inject(COURSE_ACCESS) private readonly access: CourseAccess) {}

  @Get('courses/:id/access')
  @Can('learning:teach')
  rules(@Param('id', ParseIntPipe) id: number): Promise<LrnAccessRulesResponse> {
    return getAccessRules(tdb(), id);
  }

  @Put('courses/:id/access')
  @Can('learning:teach')
  putRules(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(LrnAccessRulesWriteSchema)) body: z.infer<typeof LrnAccessRulesWriteSchema>): Promise<LrnAccessRulesResponse> {
    return putAccessRules(id, body.rules);
  }

  @Get('courses/:id/learners')
  @Can('learning:teach')
  learners(@Param('id', ParseIntPipe) id: number, @Query(new ZodPipe(LrnLearnersQuerySchema)) q: z.infer<typeof LrnLearnersQuerySchema>): Promise<LrnCourseLearnersResponse> {
    return courseLearners(tdb(), id, q);
  }

  @Get('courses/:id/analytics')
  @Can('learning:teach')
  analytics(@Param('id', ParseIntPipe) id: number): Promise<LrnCourseAnalyticsDto> {
    return courseAnalytics(tdb(), id);
  }

  @Get('grants')
  @Can('learning:manage')
  grants(@Query(new ZodPipe(LrnGrantsQuerySchema)) q: z.infer<typeof LrnGrantsQuerySchema>): Promise<LrnGrantDto[]> {
    return listGrants(tdb(), q);
  }

  @Post('grants')
  @Can('learning:manage')
  grant(@Body(new ZodPipe(LrnGrantCreateSchema)) body: z.infer<typeof LrnGrantCreateSchema>): Promise<LrnGrantDto> {
    return createGrant(body);
  }

  @Delete('grants/:id')
  @Can('learning:manage')
  @HttpCode(204)
  revoke(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return revokeGrant(id);
  }

  @Get('students/:id')
  @Can('learning:teach')
  student(@Param('id', ParseIntPipe) id: number): Promise<LrnStudentTabDto> {
    return studentTab(tdb(), id, this.access);
  }

  @Delete('students/:id/devices')
  @Can('learning:manage')
  @HttpCode(204)
  releaseAll(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return releaseDevices(id);
  }

  @Delete('students/:id/devices/:deviceId')
  @Can('learning:manage')
  @HttpCode(204)
  releaseOne(@Param('id', ParseIntPipe) id: number, @Param('deviceId', ParseIntPipe) deviceId: number): Promise<void> {
    return releaseDevices(id, deviceId);
  }
}
