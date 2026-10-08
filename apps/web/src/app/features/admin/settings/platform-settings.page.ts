import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { PLATFORM_SCOPE } from '../../platform-admin/platform-api';
import { AdminPlaceholder } from '../admin-placeholder';

/**
 * /admin/settings/:section — signup, lifecycle, otp, integrations (platform_settings; docs/SAAS-DESIGN.md §5.6).
 * OWNER: W1. p1-0 placeholder.
 */
@Component({
  selector: 'ecms-platform-settings-page',
  imports: [AdminPlaceholder],
  providers: [PLATFORM_SCOPE],
  template: `<ecms-admin-placeholder titleKey="platform.admin.settings" icon="settings" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformSettingsPage {
  /** route param (withComponentInputBinding): signup | lifecycle | otp | integrations */
  readonly section = input<string | undefined>(undefined);
}
