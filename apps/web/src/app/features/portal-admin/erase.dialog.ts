import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators, type AbstractControl, type ValidationErrors } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiError, TuiIcon, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiTextarea } from '@taiga-ui/kit';
import { PORTAL_LIMITS, TID, type PortalEraseResult } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { NumPipe } from '../../core/i18n/pipes';
import { dialogContext } from '../../core/ui/dialogs';
import { PORTAL_ADMIN_SCOPE } from './portal-admin.scope';
import { eraseReason, eraseRequest, eraseSummary, type EraseDefaults, type EraseSummary } from './student-portal.model';
import type { StudentPortalStore } from './student-portal.store';

export interface EraseDialogData extends EraseDefaults {
  store: StudentPortalStore;
  /** E.164 (sent) */
  phone: string;
  /** shown: the masked number */
  masked: string;
}

/** The reason: trimmed, PORTAL_LIMITS.eraseReasonMin to reasonMax characters. */
const reasonValid = (c: AbstractControl<string>): ValidationErrors | null => (eraseReason(c.value ?? '') ? null : { reason: true });

/**
 * OWNER: the portal erase action. «حذف بيانات البوابة لهذا الرقم» (portal:manage): a data subject's erasure request,
 * carried out by the center for ONE number. The dialog says, in plain Egyptian MSA, what goes (the number's portal
 * sign-ins, devices, login links, access history), what stays (the student's data and the number stored on the student's
 * record — corrected there), and that the number can sign in again while it is still linked, unless «منع الوصول أيضًا».
 * A reason is required (it goes to the audit log, and to the blocks it adds). Once done it shows the counts and whether
 * the number still sees a student; it closes with the PortalEraseResult (null when dismissed before).
 */
@Component({
  selector: 'ecms-portal-erase-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCheckbox, TuiError, TuiIcon, TuiLabel, TuiTextarea, TuiTextfield, NumPipe],
  providers: [PORTAL_ADMIN_SCOPE],
  template: `
    @if (summary(); as s) {
      <div class="done" role="status" [attr.data-testid]="TID.portalAdmin.eraseResult">
        <div class="head">
          <span class="ico ok" aria-hidden="true"><tui-icon icon="@tui.circle-check" /></span>
          <div class="txt">
            <strong>{{ 'portalAdmin.erase.doneTitle' | transloco }}</strong>
            <bdi dir="ltr" class="num">{{ ctx.data.masked }}</bdi>
          </div>
        </div>
        @if (s.nothing) {
          <p class="notice muted"><tui-icon icon="@tui.info" /><span>{{ 'portalAdmin.erase.nothing' | transloco }}</span></p>
        }
        <ul class="counts">
          @for (c of s.counts; track c.key) {
            <li [attr.data-key]="c.key">{{ 'portalAdmin.erase.counts.' + c.key | transloco: { n: (c.n | num) } }}</li>
          }
        </ul>
        @if (s.linkedStudents > 0) {
          <p class="notice warn"><tui-icon icon="@tui.circle-alert" /><span>{{ 'portalAdmin.erase.stillLinked' | transloco: { n: (s.linkedStudents | num) } }}</span></p>
        } @else {
          <p class="notice ok"><tui-icon icon="@tui.shield-check" /><span>{{ 'portalAdmin.erase.notLinked' | transloco }}</span></p>
        }
        <div class="dialog-actions">
          <button tuiButton type="button" appearance="accent" (click)="ctx.close(result()!)" [attr.data-testid]="TID.portalAdmin.eraseDone">{{ 'portalAdmin.erase.close' | transloco }}</button>
        </div>
      </div>
    } @else {
      <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
        <div class="head">
          <span class="ico bad" aria-hidden="true"><tui-icon icon="@tui.eraser" /></span>
          <div class="txt">
            <strong>{{ 'portalAdmin.erase.message' | transloco }}</strong>
            <bdi dir="ltr" class="num">{{ ctx.data.masked }}</bdi>
          </div>
        </div>
        <ul class="explain">
          <li><tui-icon icon="@tui.trash-2" class="bad" /><span><b>{{ 'portalAdmin.erase.deletedTitle' | transloco }}</b> {{ 'portalAdmin.erase.deleted' | transloco }}</span></li>
          <li><tui-icon icon="@tui.shield" /><span><b>{{ 'portalAdmin.erase.keptTitle' | transloco }}</b> {{ 'portalAdmin.erase.kept' | transloco }}</span></li>
          <li><tui-icon icon="@tui.log-in" /><span><b>{{ 'portalAdmin.erase.againTitle' | transloco }}</b> {{ 'portalAdmin.erase.again' | transloco }}</span></li>
        </ul>
        <div class="field">
          <tui-textfield>
            <label tuiLabel>{{ 'portalAdmin.erase.reason' | transloco }}</label>
            <textarea tuiTextarea formControlName="reason" required [attr.maxlength]="reasonMax" [min]="2" [max]="4"
                      [attr.data-testid]="TID.portalAdmin.eraseReason"></textarea>
          </tui-textfield>
          @if (form.controls.reason.touched && form.controls.reason.invalid) {
            <tui-error [error]="'portalAdmin.erase.reasonRequired' | transloco: { n: reasonMin }" />
          } @else {
            <small class="hint">{{ 'portalAdmin.erase.reasonHint' | transloco }}</small>
          }
        </div>
        <label tuiLabel class="check">
          <input tuiCheckbox type="checkbox" formControlName="block" [attr.data-testid]="TID.portalAdmin.eraseBlock" />
          <span class="c-text"><span>{{ 'portalAdmin.erase.block' | transloco }}</span><small>{{ 'portalAdmin.erase.blockHint' | transloco }}</small></span>
        </label>
        @if (ctx.data.contactsOption) {
          <label tuiLabel class="check">
            <input tuiCheckbox type="checkbox" formControlName="contacts" [attr.data-testid]="TID.portalAdmin.eraseContacts" />
            <span class="c-text"><span>{{ 'portalAdmin.erase.contacts' | transloco }}</span><small>{{ 'portalAdmin.erase.contactsHint' | transloco }}</small></span>
          </label>
        }
        <p class="irreversible">{{ 'portalAdmin.erase.irreversible' | transloco }}</p>
        <div class="dialog-actions">
          <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
          <button tuiButton type="submit" appearance="primary-destructive" iconStart="@tui.eraser" [loading]="busy()" [attr.data-testid]="TID.portalAdmin.eraseConfirm">
            {{ 'portalAdmin.erase.confirm' | transloco }}</button>
        </div>
      </form>
    }
  `,
  styles: `
    .head { display: flex; align-items: center; gap: var(--ecms-space-3); }
    .ico { inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); display: grid; place-items: center; flex: none; font-size: 20px; }
    .ico.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .ico.ok { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .txt { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .num { color: var(--ecms-text-2); text-align: start; font-variant-numeric: tabular-nums; }
    .explain, .counts { list-style: none; margin: 0; padding: 0; }
    .explain { display: flex; flex-direction: column; gap: var(--ecms-space-2); padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); font: var(--ecms-font-caption); line-height: 1.7; color: var(--ecms-text-2); }
    .explain li { display: flex; align-items: flex-start; gap: var(--ecms-space-2); min-inline-size: 0; }
    .explain tui-icon { flex: none; font-size: 16px; margin-block-start: 3px; color: var(--ecms-text-3); }
    .explain tui-icon.bad { color: var(--ecms-bad); }
    .explain b { color: var(--ecms-text); font-weight: 600; }
    .field { display: flex; flex-direction: column; gap: 4px; }
    .hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .check { display: flex; align-items: flex-start; gap: var(--ecms-space-2); min-block-size: 44px; min-inline-size: 0; cursor: pointer; }
    .check input { flex: none; margin-block-start: 2px; }
    .c-text { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0;
      small { color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.6; } }
    .irreversible { margin: 0; color: var(--ecms-bad); font: var(--ecms-font-caption); font-weight: 600; }
    .done { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .counts { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: var(--ecms-space-2); }
    .counts li { padding: var(--ecms-space-2) var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
      font-variant-numeric: tabular-nums; min-inline-size: 0; overflow-wrap: anywhere; }
    .dialog-actions { margin-block-start: var(--ecms-space-2); }
    @media (max-width: 479.98px) {
      .counts { grid-template-columns: minmax(0, 1fr); }
      .dialog-actions > [tuiButton] { flex: 1 1 auto; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalEraseDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<EraseDialogData, PortalEraseResult>();
  protected readonly reasonMax = PORTAL_LIMITS.reasonMax;
  protected readonly reasonMin = PORTAL_LIMITS.eraseReasonMin;
  private toast = inject(Toast);

  readonly form = new FormGroup({
    reason: new FormControl('', { nonNullable: true, validators: [Validators.required, reasonValid] }),
    block: new FormControl(this.ctx.data.block, { nonNullable: true }),
    contacts: new FormControl(true, { nonNullable: true }),
  });
  readonly busy = signal(false);
  /** the answer, once erased: the dialog then shows the counts */
  readonly result = signal<PortalEraseResult | null>(null);
  readonly summary = signal<EraseSummary | null>(null);

  async submit(): Promise<void> {
    if (this.busy() || this.result()) return;
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    const v = this.form.getRawValue();
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const res = await this.ctx.data.store.erase(eraseRequest(this.ctx.data.phone, v.reason, { block: v.block, contactsOption: this.ctx.data.contactsOption, contacts: v.contacts }));
      if (res) {
        this.result.set(res);
        this.summary.set(eraseSummary(res));
      }
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
