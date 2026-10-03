import { Module } from '@nestjs/common';
import { CenterSettingsController, MySettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';

/**
 * OWNER: A3. GET/PATCH /api/settings/me (any host) and /api/settings/center (tenant).
 * /api/settings/domains belongs to A2 (platform/domains).
 */
@Module({
  controllers: [MySettingsController, CenterSettingsController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
