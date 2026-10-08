import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { PageHeader } from '../../core/ui/page-header';
import { EmptyState } from '../../shared/ui/empty-state';

/**
 * «اشتراك المركز» — the center's own SaaS subscription (docs/SAAS-DESIGN.md §4, §1.3 "One subscription route").
 * The ONE top-level route `subscription`: /subscription under the root base, /admin/subscription under /admin; the
 * center settings only link to it. Center hosts only; the page itself is for the owner (users.is_owner; the API answers
 * 403 owner_only otherwise). OWNER: W3 (trial view, «الاشتراك الآن» shows «التواصل معنا» while billing is off), then W4
 * (Phase 2 checkout, invoices, the billing_only paywall view). p1-0 placeholder.
 */
@Component({
  selector: 'ecms-subscription-page',
  imports: [TranslocoPipe, PageHeader, EmptyState],
  providers: [provideTranslocoScope('subscription')],
  template: `
    <section class="page" [attr.data-testid]="TID.subscription.page">
      <ecms-page-header [title]="'subscription.title' | transloco" icon="calendar-sync" [pinnable]="false" />
      <ecms-empty-state icon="calendar-sync" [title]="'common.comingSoonTitle' | transloco" [message]="'common.comingSoon' | transloco" />
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubscriptionPage {
  protected readonly TID = TID;
}
