import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * The shell's subscription banner slot (docs/SAAS-DESIGN.md §4.3, §4.5): trial days left, past_due grace, read-only
 * notice — with a link to the `subscription` route (owner) or «تواصل مع مالك المركز». OWNER: W3. p1-0 placeholder:
 * renders nothing. Read the access mode from AppContext (BootResponse.access) and the details from
 * API.saas.subscription (owner only); never render on the platform host.
 */
@Component({
  selector: 'ecms-subscription-banner',
  template: ``,
  styles: `:host { display: contents; }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubscriptionBanner {}
