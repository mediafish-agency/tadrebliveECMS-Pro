import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators, type AbstractControl, type ValidationErrors } from '@angular/forms';
import { MaskitoDirective } from '@maskito/angular';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiSelect } from '@taiga-ui/kit';
import {
  GOVERNORATES, TID, isValidNationalId, normalizeEgMobile, toLatinDigits,
  type Lang, type SaasBillingDetails, type SaasBillingDetailsRequest,
} from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LatinDigits } from '../../shared/forms/latin-digits';
import { PhoneInput } from '../../shared/ui/phone-input';
import { EG_NID_MASK } from '../../shared/ui/nid-input';

/** The 14-digit national ID «الرقم القومي» (checksum-free check of @ecms/shared, the API's rule). Error key `egNid`. */
const nidValidator = (c: AbstractControl): ValidationErrors | null => (!c.value || isValidNationalId(String(c.value)) ? null : { egNid: true });
/** «رقم التسجيل الضريبي»: digits, letters and dashes (the API's `tax_id` rule). */
const TAX_ID_RE = /^[0-9A-Za-z-]*$/;

/** A governorate typed in either language (or an alias) → its code; null when it is not one of the 27. */
export function governorateCode(text: string | null | undefined): string | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  const g = GOVERNORATES.find((x) => x.label.ar === t || x.label.en.toLowerCase() === t.toLowerCase() || x.aliases?.includes(t));
  return g?.value ?? null;
}

/** The governorate as the invoice writes it: its name in the invoice's language. */
export function governorateText(code: string | null | undefined, lang: Lang): string | null {
  const g = GOVERNORATES.find((x) => x.value === code);
  return g ? g.label[lang] : null;
}

/** The form's values → the request (trimmed; empty → null; the phone as the widget normalized it). */
export function detailsRequest(v: {
  legalName: string; legalNameEn: string; phone: string | null; email: string; taxId: string; nationalId: string; governorate: string | null;
  city: string; street: string; lang: Lang;
}): SaasBillingDetailsRequest {
  const t = (s: string | null | undefined) => (s ?? '').trim() || null;
  const governorate = governorateText(v.governorate, v.lang);
  const city = t(v.city);
  const street = t(v.street);
  return {
    legalName: (v.legalName ?? '').trim(),
    legalNameEn: t(v.legalNameEn),
    phone: normalizeEgMobile(v.phone) ?? (v.phone ?? ''),
    email: t(v.email),
    taxId: t(toLatinDigits(v.taxId ?? '').toUpperCase()),
    nationalId: t(toLatinDigits(v.nationalId ?? '')),
    address: governorate || city || street ? { governorate, city, street } : null,
    lang: v.lang,
  };
}

const FIELDS = ['legalName', 'legalNameEn', 'phone', 'email', 'taxId', 'nationalId', 'governorate', 'city', 'street', 'lang'] as const;
type Field = (typeof FIELDS)[number];

/**
 * «بيانات الفاتورة» — what the invoice is made out to (PUT API.saas.subscriptionBilling.details; B1 sends it to Odoo as
 * the invoice's customer). Plain inputs only: on the paywall only @BillingAccess routes answer, so no engine picker
 * (`name_search`) may appear here — the governorate is a fixed list.
 *  - With saved details and not editing: a summary with «تعديل».
 *  - Without (or editing): the form. In the checkout card (`embedded`) the page's «الاشتراك الآن» saves it first
 *    (`save()`); as its own card it has «حفظ» / «إلغاء».
 * The defaults of a first entry: the center's Arabic name, the owner's mobile and the UI language.
 */
@Component({
  selector: 'ecms-billing-details',
  imports: [
    ReactiveFormsModule, MaskitoDirective, TranslocoPipe, TuiButton, TuiButtonLoading, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput,
    TuiLabel, TuiRadio, TuiSelect, TuiTextfield, LatinDigits, PhoneInput, ...I18N_PIPES,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="details" [class.embedded]="embedded()" [attr.data-testid]="TID.subscription.details">
      @if (!editing() && details(); as d) {
        <div class="summary">
          <dl class="kv">
            <dt>{{ 'subscription.details.legalName' | transloco }}</dt><dd><bdi>{{ d.legalName }}</bdi></dd>
            @if (d.legalNameEn) { <dt>{{ 'subscription.details.legalNameEn' | transloco }}</dt><dd><bdi>{{ d.legalNameEn }}</bdi></dd> }
            <dt>{{ 'subscription.details.phone' | transloco }}</dt><dd><bdi dir="ltr">{{ d.phone | phone }}</bdi></dd>
            @if (d.email) { <dt>{{ 'subscription.details.email' | transloco }}</dt><dd><bdi dir="ltr">{{ d.email }}</bdi></dd> }
            @if (d.taxId) { <dt>{{ 'subscription.details.taxId' | transloco }}</dt><dd><bdi dir="ltr" class="mono">{{ d.taxId }}</bdi></dd> }
            @if (d.nationalId) { <dt>{{ 'subscription.details.nationalId' | transloco }}</dt><dd><bdi dir="ltr" class="mono">{{ d.nationalId }}</bdi></dd> }
            @if (addressLine(); as a) { <dt>{{ 'subscription.details.address' | transloco }}</dt><dd><bdi>{{ a }}</bdi></dd> }
            <dt>{{ 'subscription.details.lang' | transloco }}</dt><dd>{{ 'subscription.details.langs.' + d.lang | transloco }}</dd>
          </dl>
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.pencil" class="edit" (click)="edit()" [disabled]="locked()"
                  [attr.data-testid]="TID.subscription.detailsField('edit')">{{ 'subscription.details.edit' | transloco }}</button>
        </div>
        @if (d.syncFailed) {
          <div class="notice warn"><tui-icon icon="@tui.cloud-alert" /><span>{{ 'subscription.details.syncFailed' | transloco }}</span></div>
        }
      } @else {
        <form [formGroup]="form" class="form-grid" (ngSubmit)="saveOwn()" ecmsLatinDigits novalidate>
          <div class="field">
            <tui-textfield iconStart="@tui.building-2">
              <label tuiLabel for="bd-legalName">{{ 'subscription.details.legalName' | transloco }}<span class="req" aria-hidden="true">*</span></label>
              <input tuiInput id="bd-legalName" formControlName="legalName" maxlength="128" autocomplete="organization" [attr.data-testid]="TID.subscription.detailsField('legalName')" />
            </tui-textfield>
            @if (form.controls.legalName.touched && form.controls.legalName.invalid) { <tui-error formControlName="legalName" /> }
            @else { <small class="field-hint">{{ 'subscription.details.legalNameHint' | transloco }}</small> }
          </div>
          <div class="field">
            <tui-textfield>
              <label tuiLabel for="bd-legalNameEn">{{ 'subscription.details.legalNameEn' | transloco }}</label>
              <input tuiInput id="bd-legalNameEn" formControlName="legalNameEn" maxlength="128" dir="ltr" lang="en" [attr.data-testid]="TID.subscription.detailsField('legalNameEn')" />
            </tui-textfield>
            <small class="field-hint">{{ 'subscription.details.optional' | transloco }}</small>
          </div>
          <div class="field">
            <ecms-phone-input formControlName="phone" [label]="'subscription.details.phone' | transloco" [required]="true"
                              [testId]="TID.subscription.detailsField('phone')" />
          </div>
          <div class="field">
            <tui-textfield iconStart="@tui.mail">
              <label tuiLabel for="bd-email">{{ 'subscription.details.email' | transloco }}</label>
              <input tuiInput id="bd-email" type="email" formControlName="email" maxlength="254" dir="ltr" autocomplete="email" inputmode="email"
                     [attr.data-testid]="TID.subscription.detailsField('email')" />
            </tui-textfield>
            @if (form.controls.email.touched && form.controls.email.invalid) { <tui-error formControlName="email" /> }
            @else { <small class="field-hint">{{ 'subscription.details.emailHint' | transloco }}</small> }
          </div>
          <div class="field">
            <tui-textfield iconStart="@tui.landmark">
              <label tuiLabel for="bd-taxId">{{ 'subscription.details.taxId' | transloco }}</label>
              <input tuiInput id="bd-taxId" formControlName="taxId" maxlength="32" dir="ltr" autocomplete="off" [attr.data-testid]="TID.subscription.detailsField('taxId')" />
            </tui-textfield>
            @if (form.controls.taxId.touched && form.controls.taxId.invalid) { <tui-error formControlName="taxId" /> }
            @else { <small class="field-hint">{{ 'subscription.details.taxIdHint' | transloco }}</small> }
          </div>
          <div class="field">
            <tui-textfield iconStart="@tui.id-card">
              <label tuiLabel for="bd-nationalId">{{ 'subscription.details.nationalId' | transloco }}</label>
              <input tuiInput id="bd-nationalId" formControlName="nationalId" inputmode="numeric" dir="ltr" autocomplete="off" [maskito]="nidMask"
                     [attr.data-testid]="TID.subscription.detailsField('nationalId')" />
            </tui-textfield>
            @if (form.controls.nationalId.touched && form.controls.nationalId.invalid) { <tui-error formControlName="nationalId" /> }
            @else { <small class="field-hint">{{ 'subscription.details.nationalIdHint' | transloco }}</small> }
          </div>
          <div class="field">
            <tui-textfield tuiChevron [stringify]="governorateLabel">
              <label tuiLabel for="bd-governorate">{{ 'subscription.details.governorate' | transloco }}</label>
              <input tuiSelect id="bd-governorate" formControlName="governorate" [attr.data-testid]="TID.subscription.detailsField('governorate')" />
              <tui-data-list *tuiDropdown>
                @for (g of governorates; track g.value) { <button tuiOption type="button" [value]="g.value">{{ g.label | l }}</button> }
              </tui-data-list>
            </tui-textfield>
          </div>
          <div class="field">
            <tui-textfield>
              <label tuiLabel for="bd-city">{{ 'subscription.details.city' | transloco }}</label>
              <input tuiInput id="bd-city" formControlName="city" maxlength="128" autocomplete="address-level2" [attr.data-testid]="TID.subscription.detailsField('city')" />
            </tui-textfield>
          </div>
          <div class="field span-2">
            <tui-textfield iconStart="@tui.map-pin">
              <label tuiLabel for="bd-street">{{ 'subscription.details.street' | transloco }}</label>
              <input tuiInput id="bd-street" formControlName="street" maxlength="128" autocomplete="street-address" [attr.data-testid]="TID.subscription.detailsField('street')" />
            </tui-textfield>
          </div>
          <fieldset class="field span-2 langs">
            <legend class="field-label">{{ 'subscription.details.lang' | transloco }}</legend>
            <div class="lang-row">
              @for (l of langs; track l) {
                <label class="lang" [class.on]="form.controls.lang.value === l">
                  <input tuiRadio type="radio" formControlName="lang" [value]="l" [attr.data-testid]="TID.subscription.detailsField('lang-' + l)" />
                  <span>{{ 'subscription.details.langs.' + l | transloco }}</span>
                </label>
              }
            </div>
          </fieldset>
          @if (!embedded()) {
            <div class="actions span-2">
              @if (details()) {
                <button tuiButton type="button" appearance="flat" (click)="cancelEdit()" [disabled]="locked()">{{ 'subscription.details.cancel' | transloco }}</button>
              }
              <button tuiButton type="submit" appearance="accent" iconStart="@tui.check" [loading]="saving()" [disabled]="locked() && !saving()"
                      [attr.data-testid]="TID.subscription.detailsSave">{{ 'subscription.details.save' | transloco }}</button>
            </div>
          } @else if (details()) {
            <div class="actions span-2">
              <button tuiButton type="button" appearance="flat" size="s" (click)="cancelEdit()" [disabled]="locked()">{{ 'subscription.details.cancel' | transloco }}</button>
            </div>
          }
        </form>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .summary { display: flex; align-items: flex-start; gap: var(--ecms-space-4); }
    .summary .kv { flex: 1; min-inline-size: 0; }
    .summary .edit { flex: none; }
    .notice { margin-block-start: var(--ecms-space-3); }
    .req { color: var(--ecms-text-3); margin-inline-start: 2px; }
    .mono { font-variant-numeric: tabular-nums; letter-spacing: .02em; }
    .langs { border: 0; margin: 0; padding: 0; min-inline-size: 0; }
    .lang-row { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .lang {
      display: inline-flex; align-items: center; gap: var(--ecms-space-2); padding: 8px 14px; min-block-size: 44px; box-sizing: border-box; cursor: pointer;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface);
      transition: border-color var(--ecms-dur) var(--ecms-ease);
      &.on { border-color: var(--ecms-ink); box-shadow: inset 0 0 0 1px var(--ecms-ink); }
    }
    .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--ecms-space-2); }
    @media (max-width: 599.98px) {
      .summary { flex-direction: column; gap: var(--ecms-space-3); }
      .summary .edit { align-self: stretch; }
      .actions button { flex: 1; }
    }
  `,
})
export class BillingDetailsForm {
  protected readonly TID = TID;
  protected readonly governorates = GOVERNORATES;
  protected readonly langs: readonly Lang[] = ['ar', 'en'];
  protected readonly nidMask = EG_NID_MASK;
  private i18n = inject(I18nService);

  /** the saved details (null = never entered) */
  readonly details = input<SaasBillingDetails | null>(null);
  /** a first entry's defaults (the center's name, the owner's mobile) */
  readonly defaults = input<{ legalName: string; phone: string | null }>({ legalName: '', phone: null });
  /** inside the checkout card: no own «حفظ»; the page's «الاشتراك الآن» calls save() */
  readonly embedded = input(false);
  /** another billing action runs on the page */
  readonly locked = input(false);
  /** this form's own «حفظ» is running */
  readonly saving = input(false);
  /** «حفظ» of the card (the page runs it through the store, so one action at a time) */
  readonly saveRequest = output<SaasBillingDetailsRequest>();

  private readonly editingSig = signal(false);
  /** the form shows: editing, or nothing saved yet */
  readonly editing = computed(() => this.editingSig() || !this.details());

  readonly form = new FormGroup({
    legalName: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(2), Validators.maxLength(128)] }),
    legalNameEn: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(128)] }),
    phone: new FormControl<string | null>(null, { validators: [Validators.required] }),
    email: new FormControl('', { nonNullable: true, validators: [Validators.email, Validators.maxLength(254)] }),
    taxId: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(32), Validators.pattern(TAX_ID_RE)] }),
    nationalId: new FormControl('', { nonNullable: true, validators: [nidValidator] }),
    governorate: new FormControl<string | null>(null),
    city: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(128)] }),
    street: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(128)] }),
    lang: new FormControl<Lang>('ar', { nonNullable: true }),
  });

  protected readonly governorateLabel = (code: unknown): string => {
    const g = GOVERNORATES.find((x) => x.value === code);
    return g ? this.i18n.l(g.label) : '';
  };

  protected readonly addressLine = computed(() => {
    const a = this.details()?.address;
    return a ? [a.street, a.city, a.governorate].filter(Boolean).join('، ') : '';
  });

  constructor() {
    // the form follows the saved details (or the defaults of a first entry) whenever it is not being edited
    effect(() => {
      const d = this.details();
      const def = this.defaults();
      untracked(() => {
        if (this.editingSig() && this.form.dirty) return;
        this.fill(d, def);
      });
    });
    effect(() => {
      const busy = this.locked();
      untracked(() => (busy ? this.form.disable({ emitEvent: false }) : this.form.enable({ emitEvent: false })));
    });
  }

  private fill(d: SaasBillingDetails | null, def: { legalName: string; phone: string | null }): void {
    this.form.reset({
      legalName: d?.legalName ?? def.legalName ?? '',
      legalNameEn: d?.legalNameEn ?? '',
      phone: d?.phone ?? def.phone ?? null,
      email: d?.email ?? '',
      taxId: d?.taxId ?? '',
      nationalId: d?.nationalId ?? '',
      governorate: governorateCode(d?.address?.governorate),
      city: d?.address?.city ?? '',
      street: d?.address?.street ?? '',
      lang: d?.lang ?? this.i18n.lang(),
    });
  }

  edit(): void {
    this.fill(this.details(), this.defaults());
    this.editingSig.set(true);
  }

  cancelEdit(): void {
    this.editingSig.set(false);
    this.fill(this.details(), this.defaults());
  }

  /** The request when the form is valid; otherwise marks every field so their errors show, and null. */
  request(): SaasBillingDetailsRequest | null {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return null;
    }
    return detailsRequest(this.form.getRawValue());
  }

  /** Whether the page must save the form before a checkout (nothing saved yet, or edits in progress). */
  needsSave(): boolean {
    return this.editing();
  }

  /** After a successful save: back to the summary. */
  saved(): void {
    this.editingSig.set(false);
    this.form.markAsPristine();
  }

  /** The API refused fields (422 `validation`, issues[].path): those fields show «القيمة غير صحيحة». */
  markServerErrors(paths: readonly string[]): void {
    for (const p of paths) {
      const key = (p.startsWith('address.') ? p.slice('address.'.length) : p) as Field;
      const c = (this.form.controls as Record<string, AbstractControl>)[key];
      if (c) {
        c.setErrors({ ...(c.errors ?? {}), pattern: true });
        c.markAsTouched();
      }
    }
  }

  protected saveOwn(): void {
    const req = this.request();
    if (req) this.saveRequest.emit(req);
  }
}
