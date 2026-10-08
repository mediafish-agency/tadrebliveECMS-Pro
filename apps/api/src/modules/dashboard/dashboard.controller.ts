import { Controller, ForbiddenException, Get } from '@nestjs/common';
import { isKioskOnly, type DashboardData } from '@ecms/shared';
import { can, ctx, currentUser, tdb } from '../../core/tenancy/tenant-context.js';
import { teacherScope } from '../billing/access.js';
import { dashboard } from './dashboard.service.js';

@Controller('api/dashboard')
export class DashboardController {
  /**
   * GET /api/dashboard — any signed-in center user; content depends on role/permissions. Never a self check-in device
   * (isKioskOnly: it only ever shows /kiosk, which takes the center's name and logo from boot / the center settings).
   */
  @Get()
  async get(): Promise<DashboardData> {
    if (isKioskOnly(currentUser())) throw new ForbiddenException({ code: 'forbidden', details: { kioskOnly: true } });
    const teacherId = teacherScope();
    const finance = teacherId === null && (can('report:finance') || can('payment:read') || can('payment:collect'));
    return dashboard(tdb(), { teacherId, finance }, ctx().lang);
  }
}
