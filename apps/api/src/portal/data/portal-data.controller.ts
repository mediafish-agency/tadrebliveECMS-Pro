/**
 * The guardian's / student's data (A7; p4-0 fixed the paths, methods and gates). @PortalApi(): a portal session whose
 * privacy notice is accepted; ctx().portal.studentIds is the live list (PORTAL_ACCESS_RESOLVER, computed by the guard
 * for THIS request). Every answer is a whitelist DTO of @ecms/shared portal.ts (forbiddenPortalKeys() finds nothing;
 * money keys only with showMoney) and writes one portal_access_log row (identity, student, PortalRouteKey) in the same
 * transaction as its reads (one tenant connection per request). A student outside studentIds → 404
 * portal_student_not_found (the same as one that does not exist: the id is never looked up); a section switched off
 * → 404 portal_section_off (balance / receipts: unless showMoney).
 *   GET children                 → PortalChildrenResponse
 *   GET student/:id/overview     → PortalOverview
 *   GET student/:id/attendance   → PortalAttendanceResponse (?page= 1…, PORTAL_LIMITS.attendancePageSize rows a page)
 *   GET student/:id/marks        → PortalMarksResponse
 *   GET student/:id/results      → PortalResultsResponse (modules/marks/results.ts buildResults, teacherId null)
 *   GET student/:id/exams        → PortalExamsResponse (published only)
 *   GET student/:id/schedule     → PortalScheduleResponse
 *   GET student/:id/lms          → PortalLmsResponse
 *   GET student/:id/balance      → PortalBalanceResponse (showMoney)
 *   GET student/:id/receipts     → PortalReceiptsResponse (showMoney; absolute /r/<token> links)
 *   GET student/:id/books        → PortalBooksResponse «كتبي» (inventory/reads.ts portalBooks: prices only with showMoney)
 */
import { Controller, Get, Inject, Param, ParseIntPipe, Query } from '@nestjs/common';
import { z } from 'zod';
import type {
  PortalAttendanceResponse, PortalBalanceResponse, PortalChildrenResponse, PortalExamsResponse, PortalLmsResponse, PortalMarksResponse,
  PortalBooksResponse, PortalOverview, PortalReceiptsResponse, PortalResultsResponse, PortalRouteKey, PortalScheduleResponse, PortalSection,
} from '@ecms/shared';
import { portalBooks } from '../../inventory/reads.js';
import { PortalApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { ctx, currentTenant, runInTx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { PORTAL_ACCESS_RESOLVER, currentPortal, type PortalAccessResolver, type PortalPrincipal } from '../contracts.js';
import { portalError } from '../portal-http.js';
import { logPortalAccess } from './access-log.js';
import {
  attendanceOf, balanceOf, childrenOf, examsOf, lmsOf, marksOf, overviewOf, receiptsOf, resultsOf, scheduleOf, type PortalReadScope,
} from './portal-data.service.js';

/** `?page=`: 1 when absent; a positive integer otherwise (422 `validation`). */
const PageSchema = z.coerce.number().int().min(1).max(100_000).default(1);

/** The section a route key belongs to (null = always on: the children list and the overview). */
const SECTION_OF: Record<PortalRouteKey, PortalSection | 'money' | null> = {
  children: null, overview: null, attendance: 'attendance', marks: 'marks', results: 'results', exams: 'exams', schedule: 'schedule',
  lms: 'lms', balance: 'money', receipts: 'money', books: 'books',
  // Phase 9: «التعلّم»'s access-log key (its routes are L-A4's learner controller, not this one)
  learn: null,
};

function sectionOn(p: PortalPrincipal, key: PortalRouteKey): boolean {
  const section = SECTION_OF[key];
  if (section === null) return true;
  if (section === 'money') return p.settings.showMoney === true;
  return p.settings.sections?.[section] !== false;
}

@PortalApi()
@Controller('api/portal')
export class PortalDataController {
  constructor(@Inject(PORTAL_ACCESS_RESOLVER) private readonly resolver: PortalAccessResolver) {}

  @Get('children')
  children(): Promise<PortalChildrenResponse> {
    const p = currentPortal();
    return runInTx(async (tx) => {
      // a code identity (Phase 9: no phone) follows nobody
      const links = (p.phoneE164 ? await this.resolver.linksFor(tx, p.phoneE164, p.settings) : []).filter((l) => p.studentIds.includes(l.studentId));
      const out = await childrenOf(this.scope(tx, p), links);
      await logPortalAccess(tx, p.identityId, null, 'children');
      return out;
    });
  }

  @Get('student/:id/overview')
  overview(@Param('id', ParseIntPipe) id: number): Promise<PortalOverview> {
    return this.read(id, 'overview', async (s, p, tx) => {
      const link = (p.phoneE164 ? await this.resolver.linksFor(tx, p.phoneE164, p.settings) : []).find((l) => l.studentId === id);
      if (!link) throw portalError('portal_student_not_found');
      return overviewOf(s, link);
    });
  }

  @Get('student/:id/attendance')
  attendance(@Param('id', ParseIntPipe) id: number, @Query('page', new ZodPipe(PageSchema)) page: number): Promise<PortalAttendanceResponse> {
    return this.read(id, 'attendance', (s) => attendanceOf(s, id, page));
  }

  @Get('student/:id/marks')
  marks(@Param('id', ParseIntPipe) id: number): Promise<PortalMarksResponse> {
    return this.read(id, 'marks', (s) => marksOf(s, id));
  }

  @Get('student/:id/results')
  results(@Param('id', ParseIntPipe) id: number): Promise<PortalResultsResponse> {
    return this.read(id, 'results', (s) => resultsOf(s, id));
  }

  @Get('student/:id/exams')
  exams(@Param('id', ParseIntPipe) id: number): Promise<PortalExamsResponse> {
    return this.read(id, 'exams', (s) => examsOf(s, id));
  }

  @Get('student/:id/schedule')
  schedule(@Param('id', ParseIntPipe) id: number): Promise<PortalScheduleResponse> {
    return this.read(id, 'schedule', (s) => scheduleOf(s, id));
  }

  @Get('student/:id/lms')
  lms(@Param('id', ParseIntPipe) id: number): Promise<PortalLmsResponse> {
    return this.read(id, 'lms', (s) => lmsOf(s, id));
  }

  @Get('student/:id/balance')
  balance(@Param('id', ParseIntPipe) id: number): Promise<PortalBalanceResponse> {
    return this.read(id, 'balance', (s) => balanceOf(s, id));
  }

  @Get('student/:id/receipts')
  receipts(@Param('id', ParseIntPipe) id: number): Promise<PortalReceiptsResponse> {
    return this.read(id, 'receipts', (s) => receiptsOf(s, id));
  }

  @Get('student/:id/books')
  books(@Param('id', ParseIntPipe) id: number): Promise<PortalBooksResponse> {
    return this.read(id, 'books', (s) => portalBooks(s.conn, id, s.lang, s.settings.showMoney === true));
  }

  /**
   * One student's section: the student must be in this request's live set (else 404 portal_student_not_found, before
   * anything is read — the id of another family's child answers exactly like an unknown id), the section on (else 404
   * portal_section_off); then the reads and the access-log row in one transaction.
   */
  private read<T>(id: number, key: PortalRouteKey, fn: (scope: PortalReadScope, p: PortalPrincipal, tx: TenantConn) => Promise<T>): Promise<T> {
    const p = currentPortal();
    if (!Number.isSafeInteger(id) || !p.studentIds.includes(id)) throw portalError('portal_student_not_found');
    if (!sectionOn(p, key)) throw portalError('portal_section_off');
    return runInTx(async (tx) => {
      const out = await fn(this.scope(tx, p), p, tx);
      await logPortalAccess(tx, p.identityId, id, key);
      return out;
    });
  }

  private scope(conn: TenantConn, p: PortalPrincipal): PortalReadScope {
    return { conn, lang: ctx().lang, settings: p.settings, tenant: currentTenant() };
  }
}
