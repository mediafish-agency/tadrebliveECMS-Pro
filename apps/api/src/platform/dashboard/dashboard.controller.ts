/** The /admin dashboard and menu badges (platform host; every role holds dashboard:read, the service trims per role). */
import { Controller, Get } from '@nestjs/common';
import type { PlatformBadges, PlatformDashboardDto } from '@ecms/shared';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { DashboardService } from './dashboard.service.js';

@PlatformApi()
@Controller('api/platform')
export class PlatformDashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  /** GET API.platform.dashboard */
  @Get('dashboard')
  @Can('dashboard:read')
  get(): Promise<PlatformDashboardDto> {
    return this.dashboard.dashboard();
  }

  /** GET API.platform.badges (polled by the console menu) */
  @Get('badges')
  @Can('dashboard:read')
  badges(): Promise<PlatformBadges> {
    return this.dashboard.badges();
  }
}
