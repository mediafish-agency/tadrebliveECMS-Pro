import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiTextarea } from '@taiga-ui/kit';
import { PORTAL_LIMITS, TID } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { PORTAL_ADMIN_SCOPE } from './portal-admin.scope';
import type { StudentPortalStore } from './student-portal.store';

export interface BlockDialogData {
  store: StudentPortalStore;
  /** E.164 (sent) */
  phone: string;
  /** shown: the masked number */
  masked: string;
}

/** «منع الوصول»: stop this phone from seeing this student (an optional reason). Closes with true once blocked. */
@Component({
  selector: 'ecms-portal-block-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiLabel, TuiTextarea, TuiTextfield],
  providers: [PORTAL_ADMIN_SCOPE],
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <div class="head">
        <span class="ico" aria-hidden="true"><tui-icon icon="@tui.ban" /></span>
        <div class="txt">
          <strong>{{ 'portalAdmin.block.message' | transloco }}</strong>
          <bdi dir="ltr" class="num">{{ ctx.data.masked }}</bdi>
        </div>
      </div>
      <p class="hint">{{ 'portalAdmin.block.hint' | transloco }}</p>
      <tui-textfield>
        <label tuiLabel>{{ 'portalAdmin.block.reason' | transloco }}</label>
        <textarea tuiTextarea formControlName="reason" [attr.maxlength]="reasonMax" [min]="2" [max]="4" [attr.data-testid]="TID.portalAdmin.blockReason"></textarea>
      </tui-textfield>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="primary-destructive" iconStart="@tui.ban" [loading]="busy()" [attr.data-testid]="TID.portalAdmin.blockConfirm">
          {{ 'portalAdmin.block.confirm' | transloco }}</button>
      </div>
    </form>
  `,
  styles: `
    .head { display: flex; align-items: center; gap: var(--ecms-space-3); }
    .ico { inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); display: grid; place-items: center; flex: none;
      background: var(--ecms-bad-bg); color: var(--ecms-bad); font-size: 20px; }
    .txt { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .num { color: var(--ecms-text-2); text-align: start; font-variant-numeric: tabular-nums; }
    .hint { margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.6; }
    .dialog-actions { margin-block-start: var(--ecms-space-2); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalBlockDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<BlockDialogData, boolean>();
  protected readonly reasonMax = PORTAL_LIMITS.reasonMax;
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  readonly reason = new FormControl('', { nonNullable: true, validators: [Validators.maxLength(PORTAL_LIMITS.reasonMax)] });
  /** a form group: without one (ReactiveFormsModule has no NgForm) the browser would submit the page itself */
  readonly form = new FormGroup({ reason: this.reason });
  readonly busy = signal(false);

  async submit(): Promise<void> {
    if (this.busy() || this.reason.invalid) return;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      if (await this.ctx.data.store.block(this.ctx.data.phone, this.reason.value.trim() || null)) {
        this.toast.success(this.i18n.t('portalAdmin.panel.blocked'));
        this.ctx.close(true);
      }
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
