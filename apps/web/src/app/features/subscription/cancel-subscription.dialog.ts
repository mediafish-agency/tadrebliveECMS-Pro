import { ChangeDetectionStrategy, Component } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiTextarea } from '@taiga-ui/kit';
import { TID } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { dialogContext } from '../../core/ui/dialogs';

export interface CancelSubscriptionData {
  /** the last paid day (Cairo date): the subscription runs until it ends */
  periodEnd: string | null;
}

/**
 * «إلغاء اشتراك المركز» (POST API.saas.subscriptionBilling.cancel {cancel: true}): what happens (the paid period runs to
 * its last day, then the center is read-only for the export), an optional reason «سبب الإلغاء» (≤ 500, kept on the
 * subscription's timeline), «تأكيد الإلغاء» (destructive) / «تراجع». Resolves `{reason}` or null.
 */
@Component({
  selector: 'ecms-cancel-subscription-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiIcon, TuiLabel, TuiTextarea, TuiTextfield, ...I18N_PIPES],
  providers: [provideTranslocoScope('subscription')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="dialog-form">
      @if (ctx.data.periodEnd) {
        <p class="lead">{{ 'subscription.cancel.dialogBody' | transloco: { date: (ctx.data.periodEnd | appDate) } }}</p>
      } @else {
        <p class="lead">{{ 'subscription.cancel.dialogBodyNoDate' | transloco }}</p>
      }
      <ul class="points">
        <li><tui-icon icon="@tui.calendar-check" /><span>{{ 'subscription.cancel.point1' | transloco }}</span></li>
        <li><tui-icon icon="@tui.download" /><span>{{ 'subscription.cancel.point2' | transloco }}</span></li>
        <li><tui-icon icon="@tui.undo-2" /><span>{{ 'subscription.cancel.point3' | transloco }}</span></li>
      </ul>
      <tui-textfield>
        <label tuiLabel>{{ 'subscription.cancel.reason' | transloco }}</label>
        <textarea tuiTextarea [formControl]="reason" [max]="5" maxlength="500" [attr.data-testid]="TID.subscription.cancelReason"></textarea>
      </tui-textfield>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'subscription.cancel.back' | transloco }}</button>
        <button tuiButton type="button" appearance="primary-destructive" iconStart="@tui.calendar-x" (click)="confirm()"
                [attr.data-testid]="TID.subscription.cancelConfirm">{{ 'subscription.cancel.confirm' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .lead { margin: 0; color: var(--ecms-text); line-height: 1.6; }
    .points { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .points li { display: flex; gap: var(--ecms-space-2); align-items: flex-start; color: var(--ecms-text-2); line-height: 1.5; }
    .points tui-icon { flex: none; font-size: 18px; margin-block-start: 2px; color: var(--ecms-text-3); }
    .dialog-actions { margin-block-start: 0; }
    @media (max-width: 599.98px) { .dialog-actions button { flex: 1; } }
  `,
})
export class CancelSubscriptionDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<CancelSubscriptionData, { reason: string | null }>();
  readonly reason = new FormControl('', { nonNullable: true, validators: [Validators.maxLength(500)] });

  confirm(): void {
    this.ctx.close({ reason: this.reason.value.trim() || null });
  }
}
