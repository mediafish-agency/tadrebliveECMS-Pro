/**
 * The desktop app's update gate (D1; @ecms/shared desktop.ts): GET DESKTOP_PATHS.version?version=x.y.z → DesktopVersionDto.
 * `@Public() @AnyHost() @SiteSafe() @SkipThrottle()`, like the mobile app's (app-version.controller.ts): every host answers,
 * so an app that cannot reach anything else still learns it must update. The data is the platform setting `desktop_release`
 * (the console's «تطبيق ECMS Pro»), read once per process a minute. ANY FAILURE ANSWERS `ok`: an outage or a typo must never
 * lock a center out, and the later offline releases must never depend on this answer to work.
 */
import { Controller, Get, Query, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { MOBILE_LIMITS, desktopVersionStatus, isSemver, type DesktopReleaseSetting, type DesktopVersionDto } from '@ecms/shared';
import { AnyHost, Public, SiteSafe } from '../../auth/decorators.js';
import { desktopReleaseSetting } from '../../auth/desktop-state.js';

/** The answer for a query value and the setting (null: unreadable). Pure; never throws. */
export function desktopVersionAnswer(rel: DesktopReleaseSetting | null, version: unknown): DesktopVersionDto {
  const min = isSemver(rel?.min) ? rel.min : null;
  return { status: desktopVersionStatus(min, version), min };
}

@Controller()
export class DesktopVersionController {
  @Public()
  @AnyHost()
  @SiteSafe()
  @SkipThrottle()
  @Get('api/public/desktop/version')
  async version(@Query('version') version: unknown, @Res({ passthrough: true }) res: Response): Promise<DesktopVersionDto> {
    res.setHeader('Cache-Control', `public, max-age=${MOBILE_LIMITS.settingsCacheSec}`);
    try {
      return desktopVersionAnswer(await desktopReleaseSetting(), version);
    } catch {
      return { status: 'ok', min: null };
    }
  }
}
