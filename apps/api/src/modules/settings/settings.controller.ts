import { Body, Controller, Get, Patch } from '@nestjs/common';
import type { CenterSettings, UserSettings } from '@ecms/shared';
import { AllowReadOnly, AnyHost, Can } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { assertCan } from '../../core/tenancy/tenant-context.js';
import { type CenterSettingsPatch, CenterSettingsPatchSchema, type UserSettingsPatch, UserSettingsPatchSchema } from './settings.schemas.js';
import { SettingsService } from './settings.service.js';

/** Personal preferences work on both hosts (platform admins have them too). */
@Controller('api/settings/me')
@AnyHost()
export class MySettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  get(): Promise<UserSettings> {
    return this.settings.getMine();
  }

  /** the user's own preferences (language, list columns, menu state): open in read_only («اشتراك المركز», §4.3) */
  @Patch()
  @AllowReadOnly()
  patch(@Body(new ZodPipe(UserSettingsPatchSchema)) body: UserSettingsPatch): Promise<UserSettings> {
    return this.settings.patchMine(body);
  }
}

/** Center settings (tenant hosts): readable by every signed-in user, editable with `settings:center`. */
@Controller('api/settings/center')
export class CenterSettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  get(): Promise<CenterSettings> {
    return this.settings.getCenter();
  }

  @Patch()
  @Can('settings:center')
  patch(@Body(new ZodPipe(CenterSettingsPatchSchema)) body: CenterSettingsPatch): Promise<CenterSettings> {
    assertCan('settings:center');
    return this.settings.patchCenter(body);
  }
}
