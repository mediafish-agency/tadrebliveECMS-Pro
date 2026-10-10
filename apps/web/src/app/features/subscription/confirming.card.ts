import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TID } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { CONFIRM_PATIENCE, type PaymentConfirmation } from './payment-confirmation';

/**
 * The return page «جارٍ تأكيد الدفع…» (PaymentConfirmation's phases): a calm live region while the pulls run (the
 * invoice's «الدفع الآن» waits meanwhile); after CONFIRM_PATIENCE answers it says it takes long and the invoice offers
 * «الدفع الآن» again (a declined card comes back here too) with the warning not to pay twice; after ≈ 2 minutes
 * «لم يصل تأكيد الدفع بعد» with «تحديث حالة الدفع». Paid / reference / void hand over to the page.
 */
@Component({
  selector: 'ecms-confirming-card',
  imports: [TranslocoPipe, TuiButton, TuiIcon, TuiLoader, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = confirmation().phase();
    <section class="card confirming" role="status" aria-live="polite" [attr.data-testid]="TID.subscription.confirming" [attr.data-phase]="p">
      @switch (p) {
        @case ('timeout') {
          <span class="ico warn" aria-hidden="true"><tui-icon icon="@tui.clock-alert" /></span>
          <div class="text">
            <h2>{{ 'subscription.confirm.timeoutTitle' | transloco }}</h2>
            <p>{{ 'subscription.confirm.timeoutBody' | transloco }}</p>
            <div class="actions">
              <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="confirmation().retry()"
                      [attr.data-testid]="TID.subscription.refresh">{{ 'subscription.invoice.refresh' | transloco }}</button>
            </div>
          </div>
        }
        @case ('notFound') {
          <span class="ico bad" aria-hidden="true"><tui-icon icon="@tui.file-question" /></span>
          <div class="text"><h2>{{ 'subscription.errors.invoice_not_found' | transloco }}</h2><p>{{ 'subscription.confirm.notFoundBody' | transloco }}</p></div>
        }
        @case ('failed') {
          <span class="ico bad" aria-hidden="true"><tui-icon icon="@tui.circle-alert" /></span>
          <div class="text"><h2>{{ 'subscription.confirm.failedTitle' | transloco }}</h2><p>{{ 'subscription.errors.generic' | transloco }}</p></div>
        }
        @default {
          <span class="ico" aria-hidden="true"><tui-loader size="m" /></span>
          <div class="text">
            <h2>{{ 'subscription.confirm.title' | transloco }}</h2>
            @if (late()) {
              <p>{{ 'subscription.confirm.lateBody' | transloco }}</p>
            } @else {
              <p>{{ 'subscription.confirm.body' | transloco }}</p>
            }
          </div>
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .confirming { display: flex; align-items: flex-start; gap: var(--ecms-space-4); }
    .ico {
      display: grid; place-items: center; inline-size: 48px; block-size: 48px; flex: none; border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); color: var(--ecms-text-2); tui-icon { font-size: 24px; }
      &.warn { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
      &.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    }
    .text { display: flex; flex-direction: column; gap: var(--ecms-space-2); min-inline-size: 0; flex: 1; }
    h2 { margin: 0; font: var(--ecms-font-heading); }
    p { margin: 0; color: var(--ecms-text-2); line-height: 1.6; max-inline-size: 64ch; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); margin-block-start: var(--ecms-space-2); }
    @media (max-width: 599.98px) {
      .confirming { flex-direction: column; }
      .actions > * { flex: 1 1 100%; }
    }
  `,
})
export class ConfirmingCard {
  protected readonly TID = TID;
  readonly confirmation = input.required<PaymentConfirmation>();
  /** still waiting after CONFIRM_PATIENCE answers: say so, and offer to pay again (a declined card comes back here too) */
  protected readonly late = computed(() => this.confirmation().attempts() >= CONFIRM_PATIENCE);

}
