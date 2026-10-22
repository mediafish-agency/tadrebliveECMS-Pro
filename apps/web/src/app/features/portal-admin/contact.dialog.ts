import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators, type AbstractControl, type ValidationErrors } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChip } from '@taiga-ui/kit';
import { PORTAL_LIMITS, TID, normalizeEgMobile } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { PORTAL_ADMIN_SCOPE } from './portal-admin.scope';
import type { StudentPortalStore } from './student-portal.store';

export interface ContactDialogData {
  store: StudentPortalStore;
  /** the phones already linked to the student (E.164): a second guardian must be a new one */
  linked: readonly string[];
}

const RELATIONS = ['mother', 'father', 'other'] as const;

/**
 * «إضافة رقم محمول إضافي»: a second guardian's mobile number (any Egyptian format → E.164) and an optional relation
 * («الأم»، «الأب»، «ولي أمر آخر» or typed). Saves through the panel's store; closes with true once added.
 */
@Component({
  selector: 'ecms-portal-contact-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiChip, TuiError, TuiInput, TuiLabel, TuiTextfield],
  providers: [PORTAL_ADMIN_SCOPE],
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <p class="hint">{{ 'portalAdmin.contact.hint' | transloco }}</p>
      <div class="field">
        <tui-textfield iconStart="@tui.smartphone">
          <label tuiLabel>{{ 'portalAdmin.contact.phone' | transloco }}</label>
          <input tuiInput formControlName="phone" dir="ltr" class="ltr" inputmode="tel" autocomplete="off" placeholder="010 1234 5678"
                 [attr.data-testid]="TID.portalAdmin.contactPhone" />
        </tui-textfield>
        @if (form.controls.phone.touched && form.controls.phone.errors; as e) {
          <tui-error [error]="(e['linked'] ? 'portalAdmin.contact.phoneLinked' : 'portalAdmin.contact.phoneInvalid') | transloco" />
        }
      </div>
      <div class="field">
        <tui-textfield iconStart="@tui.users-round">
          <label tuiLabel>{{ 'portalAdmin.contact.relationOptional' | transloco }}</label>
          <input tuiInput formControlName="relation" [attr.maxlength]="relationMax" autocomplete="off" [attr.data-testid]="TID.portalAdmin.contactRelation" />
        </tui-textfield>
        <div class="relations" role="group" [attr.aria-label]="'portalAdmin.contact.relation' | transloco">
          @for (r of relations; track r) {
            @let text = ('portalAdmin.contact.relations.' + r) | transloco;
            <button tuiChip type="button" size="s" [appearance]="form.controls.relation.value === text ? 'primary' : 'neutral'"
                    [attr.aria-pressed]="form.controls.relation.value === text" (click)="pick(text)">{{ text }}</button>
          }
        </div>
      </div>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="accent" iconStart="@tui.user-plus" [loading]="busy()"
                [attr.data-testid]="TID.portalAdmin.contactSave">{{ 'portalAdmin.contact.save' | transloco }}</button>
      </div>
    </form>
  `,
  styles: `
    .hint { margin: 0; color: var(--ecms-text-2); }
    .relations { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); margin-block-start: var(--ecms-space-2); }
    .dialog-actions { margin-block-start: var(--ecms-space-2); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalContactDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<ContactDialogData, boolean>();
  protected readonly relations = RELATIONS;
  protected readonly relationMax = PORTAL_LIMITS.relationMax;
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  readonly busy = signal(false);

  private readonly notLinked = (c: AbstractControl<string>): ValidationErrors | null => {
    const e164 = normalizeEgMobile(c.value);
    if (!c.value?.trim()) return null;
    if (!e164) return { phone_eg: true };
    return this.ctx.data.linked.includes(e164) ? { linked: true } : null;
  };

  readonly form = inject(NonNullableFormBuilder).group({
    phone: ['', [Validators.required, this.notLinked]],
    relation: ['', [Validators.maxLength(PORTAL_LIMITS.relationMax)]],
  });

  protected pick(text: string): void {
    this.form.controls.relation.setValue(this.form.controls.relation.value === text ? '' : text);
  }

  async submit(): Promise<void> {
    if (this.busy()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const phone = normalizeEgMobile(v.phone)!;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      if (await this.ctx.data.store.addContact(phone, v.relation.trim() || null)) {
        this.toast.success(this.i18n.t('portalAdmin.panel.added'));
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
