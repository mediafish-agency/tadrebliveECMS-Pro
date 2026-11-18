import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { LMS_LIMITS, TID, type LmsSubscriptionRow } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { EcmsDialogs, dialogContext } from '../../core/ui/dialogs';
import { LmsApi } from './lms-api';

/** LmsHoldRequest.reason: the API's limit (lms.schemas LmsHoldSchema). */
export const LMS_HOLD_REASON_MAX = LMS_LIMITS.holdReasonMax;

export interface HoldDialogData {
  rowId: number;
  /** «الشهر · الدورة» of the row, shown under the title */
  what: string | null;
}

/** «إيقاف مؤقت»: resolves to the row as the server answered it once held, or null when cancelled. */
export function openHoldDialog(dialogs: EcmsDialogs, data: HoldDialogData): Promise<LmsSubscriptionRow | null> {
  return dialogs.open<LmsSubscriptionRow, HoldDialogData>(HoldDialog, { data, size: 's', closable: false });
}

/**
 * «إيقاف مؤقت» of a month's LMS subscription: says what it does (access stops now, nothing is refunded, every month of
 * the student on that course follows, until «استئناف»), takes an optional reason, then POST API.lms.subscriptionHold.
 * A refusal (e.g. lms_hold_no_course) is a toast and the dialog stays open with the reason typed; Esc / the backdrop
 * do nothing while the request runs.
 */
@Component({
  selector: 'ecms-lms-hold-dialog',
  imports: [ReactiveFormsModule, TranslocoDirective, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiTextfield],
  providers: [provideTranslocoScope('lms')],
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate *transloco="let t">
      <div class="head">
        <span class="ico" aria-hidden="true"><tui-icon icon="@tui.circle-pause" /></span>
        <div class="txt">
          <!-- the modal is labelled by the context id (opened without a Taiga header, like ConfirmDialog) -->
          <h2 [id]="ctx.raw.id">{{ t('lms.actions.holdTitle') }}</h2>
          @if (data.what) { <p class="what"><bdi>{{ data.what }}</bdi></p> }
        </div>
      </div>
      <p class="body">{{ t('lms.actions.holdMessage') }}</p>
      <tui-textfield>
        <label tuiLabel for="lms-hold-reason">{{ t('lms.hold.reasonField') }}</label>
        <input tuiInput id="lms-hold-reason" formControlName="reason" autocomplete="off" [attr.maxlength]="reasonMax"
               [attr.data-testid]="TID.lms.student.holdReason" />
      </tui-textfield>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" size="m" (click)="cancel()" [disabled]="busy()" data-testid="confirm-cancel">
          {{ t('lms.common.cancel') }}</button>
        <button tuiButton type="submit" appearance="accent" size="m" iconStart="@tui.circle-pause" [loading]="busy()" data-testid="confirm-ok">
          {{ t('lms.actions.hold') }}</button>
      </div>
    </form>
  `,
  styles: `
    .head { display: flex; align-items: center; gap: 12px; }
    .ico { inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); display: grid; place-items: center; flex: none;
      background: var(--ecms-warn-bg); color: var(--ecms-warn); font-size: 20px; }
    .txt { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    h2 { font: var(--ecms-font-heading); font-size: 17px; margin: 0; }
    .what { margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); overflow-wrap: anywhere; }
    .body { margin: 0; color: var(--ecms-text-2); line-height: 1.6; }
    .dialog-actions { margin-block-start: var(--ecms-space-2); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HoldDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<HoldDialogData, LmsSubscriptionRow>();
  protected readonly data = this.ctx.data;
  protected readonly reasonMax = LMS_HOLD_REASON_MAX;
  private api = inject(LmsApi);
  private toast = inject(Toast);
  readonly reason = new FormControl('', { nonNullable: true, validators: [Validators.maxLength(LMS_HOLD_REASON_MAX)] });
  /** a form group: without one (ReactiveFormsModule has no NgForm) the browser would submit the page itself */
  protected readonly form = new FormGroup({ reason: this.reason });
  readonly busy = signal(false);

  async submit(): Promise<void> {
    if (this.busy() || this.reason.invalid) return;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const row = await firstValueFrom(this.api.hold(this.data.rowId, this.reason.value.trim() || null));
      this.ctx.close(row);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }

  cancel(): void {
    if (!this.busy()) this.ctx.dismiss();
  }
}
