/**
 * The guardian's / student's data (A7 fills the bodies; p4-0 fixed the paths, methods and gates). @PortalApi(): a
 * portal session whose privacy notice is accepted; ctx().portal.studentIds is the live list. Every answer is a
 * whitelist DTO of @ecms/shared portal.ts (forbiddenPortalKeys() finds nothing; money keys only with showMoney) and
 * writes one portal_access_log row (identity, student, PortalRouteKey). A student outside studentIds → 404
 * portal_student_not_found (the same as one that does not exist); a section switched off → 404 portal_section_off.
 *   GET children                 → PortalChildrenResponse
 *   GET student/:id/overview     → PortalOverview
 *   GET student/:id/attendance   → PortalAttendanceResponse (?page=)
 *   GET student/:id/marks        → PortalMarksResponse
 *   GET student/:id/results      → PortalResultsResponse (modules/marks/results.ts buildResults, teacherId null)
 *   GET student/:id/exams        → PortalExamsResponse (published only)
 *   GET student/:id/schedule     → PortalScheduleResponse
 *   GET student/:id/lms          → PortalLmsResponse
 *   GET student/:id/balance      → PortalBalanceResponse (showMoney)
 *   GET student/:id/receipts     → PortalReceiptsResponse (showMoney; absolute /r/<token> links)
 */
import { Controller, Get, Param, ParseIntPipe } from '@nestjs/common';
import { PortalApi } from '../../auth/decorators.js';
import { portalNotImplemented } from '../not-implemented.js';

@PortalApi()
@Controller('api/portal')
export class PortalDataController {
  @Get('children')
  children(): never {
    throw portalNotImplemented();
  }

  @Get('student/:id/overview')
  overview(@Param('id', ParseIntPipe) _id: number): never {
    throw portalNotImplemented();
  }

  @Get('student/:id/attendance')
  attendance(@Param('id', ParseIntPipe) _id: number): never {
    throw portalNotImplemented();
  }

  @Get('student/:id/marks')
  marks(@Param('id', ParseIntPipe) _id: number): never {
    throw portalNotImplemented();
  }

  @Get('student/:id/results')
  results(@Param('id', ParseIntPipe) _id: number): never {
    throw portalNotImplemented();
  }

  @Get('student/:id/exams')
  exams(@Param('id', ParseIntPipe) _id: number): never {
    throw portalNotImplemented();
  }

  @Get('student/:id/schedule')
  schedule(@Param('id', ParseIntPipe) _id: number): never {
    throw portalNotImplemented();
  }

  @Get('student/:id/lms')
  lms(@Param('id', ParseIntPipe) _id: number): never {
    throw portalNotImplemented();
  }

  @Get('student/:id/balance')
  balance(@Param('id', ParseIntPipe) _id: number): never {
    throw portalNotImplemented();
  }

  @Get('student/:id/receipts')
  receipts(@Param('id', ParseIntPipe) _id: number): never {
    throw portalNotImplemented();
  }
}
