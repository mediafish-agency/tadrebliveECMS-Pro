import { Controller, Get } from '@nestjs/common';
import type { DashboardData } from '@ecms/shared';
import { can, ctx, currentUser, tdb } from '../../core/tenancy/tenant-context.js';
import { teacherScope } from '../billing/access.js';
import { dashboard } from './dashboard.service.js';

@Controller('api/dashboard')
export class DashboardController {
  /** GET /api/dashboard — any signed-in center user; content depends on role/permissions. */
  @Get()
  get(): Promise<DashboardData> {
    currentUser();
    const teacherId = teacherScope();
    const finance = teacherId === null && (can('report:finance') || can('payment:read') || can('payment:collect'));
    return dashboard(tdb(), { teacherId, finance }, ctx().lang);
  }
}
