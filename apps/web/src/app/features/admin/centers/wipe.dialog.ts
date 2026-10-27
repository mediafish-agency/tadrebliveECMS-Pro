import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators, type AbstractControl, type ValidationErrors } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiTextarea } from '@taiga-ui/kit';
import { firstValueFrom, map } from 'rxjs';
import { TENANT_WIPE_REASON_MAX, TENANT_WIPE_REASON_MIN, WIPE_DUMP_KEEP_DAYS, type TenantWipeDto, type TenantWipeKind, type TenantWipePreview } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { dialogContext } from '../../../core/ui/dialogs';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE, PlatformApi } from '../platform-api';
import { countRows, previewWarnings, slugMatches, wipeReason, wipeRefusal } from './wipe-view';

export interface WipeDialogData {
  tenantId: number;
  kind: TenantWipeKind;
  slug: string;
  centerName: string;
  preview: TenantWipePreview;
}

const reasonValid = (c: AbstractControl<string>): ValidationErrors | null => (wipeReason(c.value) ? null : { reason: true });

/**
 * «إعادة تهيئة» / «حذف المركز» of one center (the console's «منطقة الخطر», `tenant:wipe`; center-wipe.ts). Opened with
 * a question title. Shows what the center holds now (TenantWipePreview), what goes and what stays, the site / WhatsApp /
 * billing warnings (a live payment reference blocks a delete: the API answers 409 center_payment_pending), then asks for
 * the reason (2–500 characters, audited) and the center's slug typed in full (ConfirmService's typeToConfirm style).
 * POST API.platform.tenantWipe → 202: closes with the queued job; a refusal stays in the dialog.
 */
@Component({
  selector: 'ecms-wipe-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextarea, TuiTextfield, ...I18N_PIPES],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <div class="head">
        <span class="ico" aria-hidden="true"><tui-icon [icon]="d.kind === 'delete' ? '@tui.trash-2' : '@tui.rotate-ccw'" /></span>
        <p class="lead">{{ 'platform.wipe.' + d.kind + '.lead' | transloco }} <bdi class="center">{{ d.centerName }}</bdi></p>
      </div>

      @if (counts().length) {
        <ul class="counts" [attr.aria-label]="'platform.wipe.countsTitle' | transloco">
          @for (c of counts(); track c.key) { <li [attr.data-key]="c.key">{{ 'platform.wipe.counts.' + c.key | transloco: { n: (c.n | num) } }}</li> }
        </ul>
      }

      <ul class="explain">
        <li><tui-icon icon="@tui.trash-2" class="bad" /><span><b>{{ 'platform.wipe.goesTitle' | transloco }}</b> {{ 'platform.wipe.' + d.kind + '.goes' | transloco }}</span></li>
        <li><tui-icon icon="@tui.shield" /><span><b>{{ 'platform.wipe.staysTitle' | transloco }}</b> {{ 'platform.wipe.' + d.kind + '.stays' | transloco }}</span></li>
        <li><tui-icon icon="@tui.archive" /><span>{{ 'platform.wipe.dump' | transloco: { n: (keepDays | num) } }}</span></li>
      </ul>

      @for (w of warnings(); track w.key) {
        <div class="notice" [class.bad]="w.blocking" [class.warn]="!w.blocking" [attr.data-warning]="w.key">
          <tui-icon [icon]="w.blocking ? '@tui.circle-x' : '@tui.triangle-alert'" />
          <span>{{ 'platform.wipe.warn.' + w.key | transloco: { offer: offerNumber(), n: (d.preview.billing.invoices | num) } }}</span>
        </div>
      }

      <div class="field">
        <tui-textfield>
          <label tuiLabel>{{ 'platform.wipe.reason' | transloco }}</label>
          <textarea tuiTextarea formControlName="reason" [min]="2" [max]="5" [attr.maxlength]="reasonMax" [attr.data-testid]="TID.wipeReason"></textarea>
        </tui-textfield>
        @if (form.controls.reason.touched && form.controls.reason.invalid) {
          <tui-error [error]="'platform.wipe.reasonRequired' | transloco: { min: (reasonMin | num), max: (reasonMax | num) }" />
        } @else {
          <small class="hint">{{ 'platform.wipe.reasonHint' | transloco }}</small>
        }
      </div>

      <div class="field">
        <tui-textfield>
          <label tuiLabel>{{ 'shell.typeToConfirm' | transloco }} <bdi dir="ltr">{{ d.slug }}</bdi></label>
          <input tuiInput formControlName="slug" dir="ltr" class="ltr" autocomplete="off" spellcheck="false" [attr.data-testid]="TID.wipeSlug" />
        </tui-textfield>
      </div>

      @if (refused(); as msg) {
        <div class="notice bad" role="alert"><tui-icon icon="@tui.circle-x" /><span>{{ msg }}</span></div>
      }
      <p class="irreversible">{{ 'platform.wipe.irreversible' | transloco }}</p>

      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="primary-destructive" [iconStart]="d.kind === 'delete' ? '@tui.trash-2' : '@tui.rotate-ccw'"
                [disabled]="!canSubmit()" [loading]="busy()" [attr.data-testid]="TID.wipeConfirm">{{ 'platform.wipe.' + d.kind + '.confirm' | transloco }}</button>
      </div>
    </form>
  `,
  styles: `
    .head { display: flex; align-items: center; gap: var(--ecms-space-3); }
    .ico { inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); display: grid; place-items: center; flex: none; font-size: 20px;
      background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .lead { margin: 0; color: var(--ecms-text-2); }
    .center { color: var(--ecms-text); font-weight: 600; }
    .counts, .explain { list-style: none; margin: 0; padding: 0; }
    .counts { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: var(--ecms-space-2); }
    .counts li { padding: var(--ecms-space-2) var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
      font-variant-numeric: tabular-nums; min-inline-size: 0; overflow-wrap: anywhere; }
    .explain { display: flex; flex-direction: column; gap: var(--ecms-space-2); padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); font: var(--ecms-font-caption); line-height: 1.7; color: var(--ecms-text-2); }
    .explain li { display: flex; align-items: flex-start; gap: var(--ecms-space-2); min-inline-size: 0; }
    .explain tui-icon { flex: none; font-size: 16px; margin-block-start: 3px; color: var(--ecms-text-3); }
    .explain tui-icon.bad { color: var(--ecms-bad); }
    .explain b { color: var(--ecms-text); font-weight: 600; }
    .field { display: flex; flex-direction: column; gap: 4px; }
    .hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .irreversible { margin: 0; color: var(--ecms-bad); font: var(--ecms-font-caption); font-weight: 600; }
    @media (max-width: 479.98px) {
      .counts { grid-template-columns: minmax(0, 1fr); }
      .dialog-actions > [tuiButton] { flex: 1 1 auto; }
    }
  `,
})
export class WipeDialog {
  protected readonly TID = ADMIN_TID;
  protected readonly ctx = dialogContext<WipeDialogData, TenantWipeDto>();
  protected readonly d = this.ctx.data;
  protected readonly reasonMin = TENANT_WIPE_REASON_MIN;
  protected readonly reasonMax = TENANT_WIPE_REASON_MAX;
  protected readonly keepDays = WIPE_DUMP_KEEP_DAYS;
  private api = inject(PlatformApi);
  private toast = inject(Toast);

  readonly form = new FormGroup({
    reason: new FormControl('', { nonNullable: true, validators: [Validators.required, reasonValid] }),
    slug: new FormControl('', { nonNullable: true }),
  });
  private readonly value = toSignal(this.form.valueChanges.pipe(map(() => this.form.getRawValue())), { initialValue: this.form.getRawValue() });
  protected readonly busy = signal(false);
  /** the API's refusal of the last attempt (its message), shown in the dialog */
  protected readonly refused = signal<string | null>(null);
  /** a delete the API refused for a live payment reference: blocked like the preview's flag */
  private readonly paymentPending = signal(this.d.preview.billing.paymentPending);

  protected readonly counts = computed(() => countRows(this.d.preview.counts));
  protected readonly warnings = computed(() =>
    previewWarnings({ ...this.d.preview, billing: { ...this.d.preview.billing, paymentPending: this.paymentPending() } }, this.d.kind));
  protected readonly blocked = computed(() => this.warnings().some((w) => w.blocking));
  protected readonly canSubmit = computed(() => !this.blocked() && slugMatches(this.value().slug, this.d.slug) && !!wipeReason(this.value().reason));
  protected readonly offerNumber = computed(() => this.d.preview.billing.liveOffer?.number ?? '');

  async submit(): Promise<void> {
    if (this.busy()) return;
    this.form.markAllAsTouched();
    const reason = wipeReason(this.form.controls.reason.value);
    if (!reason || !this.canSubmit()) return;
    this.busy.set(true);
    this.ctx.busy(true);
    this.refused.set(null);
    try {
      const job = await firstValueFrom(this.api.wipe(this.d.tenantId, this.d.kind, { slug: this.form.controls.slug.value.trim(), reason }));
      this.ctx.busy(false);
      this.ctx.close(job);
    } catch (e) {
      const why = wipeRefusal(e);
      if (why === 'center_payment_pending') this.paymentPending.set(true);
      if (why) this.refused.set(this.toast.message(e));
      else this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
