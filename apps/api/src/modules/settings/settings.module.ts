import { Module } from '@nestjs/common';
import { CenterLogoController } from './center-logo.controller.js';
import { CenterSettingsController, MySettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';

/**
 * OWNER: A3. GET/PATCH /api/settings/me (any host) and /api/settings/center (tenant); the center logo (upload /
 * remove, and its public GET).
 * /api/settings/domains belongs to A2 (platform/domains).
 */
@Module({
  controllers: [MySettingsController, CenterSettingsController, CenterLogoController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
