/**
 * /admin/settings: platform settings (settings:platform) and write-only secrets (secrets:manage); both owner only.
 * Bodies are validated in the service with the key's zod schema (the key is a path parameter).
 */
import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import type { PlatformSecretStatus, PlatformSettingDto } from '@ecms/shared';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { PlatformSettingsService, SECRETS_PERM, SETTINGS_PERM } from './platform-settings.service.js';

@PlatformApi()
@Controller('api/platform')
export class PlatformSettingsController {
  constructor(private readonly settings: PlatformSettingsService) {}

  /** GET API.platform.settings(key) */
  @Get('settings/:key')
  @Can(SETTINGS_PERM)
  get(@Param('key') key: string): Promise<PlatformSettingDto> {
    return this.settings.get(key);
  }

  /** PUT API.platform.settings(key) `{value, version}` (the version the editor loaded) */
  @Put('settings/:key')
  @Can(SETTINGS_PERM)
  put(@Param('key') key: string, @Body() body: unknown): Promise<PlatformSettingDto> {
    return this.settings.put(key, body);
  }

  /** GET API.platform.secrets: set or not, never the value */
  @Get('secrets')
  @Can(SECRETS_PERM)
  secrets(): Promise<PlatformSecretStatus[]> {
    return this.settings.secrets();
  }

  /** PUT API.platform.secret(key) PlatformSecretWrite */
  @Put('secrets/:key')
  @Can(SECRETS_PERM)
  putSecret(@Param('key') key: string, @Body() body: unknown): Promise<PlatformSecretStatus> {
    return this.settings.putSecret(key, body);
  }
}
