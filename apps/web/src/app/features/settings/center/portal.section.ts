import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TID } from '@ecms/shared';

/**
 * OWNER: W7 (Phase 4). «بوابة الطلاب وأولياء الأمور» in center settings — an extra section (extra-sections.ts `portal`),
 * shown only once the platform made the portal available and for portal:manage. p4-0 placeholder: W7 builds it on
 * GET|PUT API.portalAdmin.settings + POST API.portalAdmin.acceptNotice (PORTAL_PROCESSOR_NOTICE, the owner only) and
 * DELETE API.portalAdmin.sessions, with its own `portal-admin` i18n scope.
 */
@Component({
  selector: 'ecms-portal-section',
  template: `<div class="placeholder" [attr.data-testid]="TID.portalAdmin.section"></div>`,
  styles: ':host { display: block; } .placeholder { min-block-size: 48px; }',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalSection {
  protected readonly TID = TID;
}
