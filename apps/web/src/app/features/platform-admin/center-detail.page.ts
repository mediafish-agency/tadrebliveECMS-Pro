import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * OWNER: F1. Platform: one center (status, actions suspend/activate/retry/migrate, domains, provisioning log).
 * Rendered for /centers/:id AND as FORM_OVERRIDES.tenant for /m/tenant/:id. recordId 'new' → redirect to /centers/new.
 */
@Component({
  selector: 'ecms-center-detail',
  template: '<p style="padding:24px">CenterDetailPage — قريباً</p>',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CenterDetailPage {
  /** from FORM_OVERRIDES host */
  readonly recordId = input<string | undefined>(undefined);
  /** from /centers/:id route */
  readonly id = input<string | undefined>(undefined);
}
