import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { type AbstractControl, NonNullableFormBuilder, ReactiveFormsModule, type ValidationErrors, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TID, cleanName, normalizeEgMobile, type L } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PhoneInput } from '../../shared/ui/phone-input';
import { formTick } from './form-tick';
import { sitePath } from './signup-context';
import { consentParts, fillPlaceholders } from './signup-texts';
import { SignupStore } from './signup.store';

/** «اسمك»: at least two letters once spaces and punctuation are gone. */
const ownerNameValidator = (c: AbstractControl): ValidationErrors | null =>
  cleanName(String(c.value ?? '')).replace(/[^\p{L}]/gu, '').length >= 2 ? null : { ownerName: true };

/** Stand-in for `{{link}}` while a label is translated (never typed by anyone). */
const LINK_MARK = '⁣link⁣';

/**
 * Step 1 «بياناتك»: the owner's name, «رقم المحمول» (Maskito EG mask → E.164, `normalizeEgMobile`), the Terms and
 * Privacy consents (both required; the published versions go with them), the optional marketing consent and the
 * honeypot. Values survive «تغيير الرقم» / «السابق» (SignupStore.details).
 */
@Component({
  selector: 'ecms-signup-details',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCheckbox, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield, PhoneInput],
  template: `
    <h2 class="step-title" id="signup-step-title" tabindex="-1">{{ 'signup.steps.details' | transloco }}</h2>
    @if (store.state().notice === 'session') {
      <div class="notice warn" role="alert"><tui-icon icon="@tui.clock-alert" /><span>{{ 'signup.details.session' | transloco }}</span></div>
    }
    <form class="form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <div class="field">
        <tui-textfield iconStart="@tui.user">
          <label tuiLabel for="signup-owner-name">{{ 'signup.details.name' | transloco }}</label>
          <input tuiInput id="signup-owner-name" formControlName="ownerName" autocomplete="name" maxlength="120" [placeholder]="'signup.details.namePlaceholder' | transloco"
                 [attr.data-testid]="TID.signup.ownerName" />
        </tui-textfield>
        @if (nameError()) { <tui-error [error]="'signup.details.errorName' | transloco" /> }
      </div>

      <ecms-phone-input formControlName="phone" [label]="'signup.details.phone' | transloco" [hint]="phoneHint() | transloco"
                        [testId]="TID.signup.phone" />

      <fieldset class="consents">
        <legend class="sr-only">{{ 'signup.details.consents' | transloco }}</legend>
        <label tuiLabel class="check">
          <input tuiCheckbox type="checkbox" formControlName="terms" [attr.data-testid]="TID.signup.terms" />
          <span>{{ terms()[0] }}<a class="consent-link" [href]="site('/legal/terms')" target="_blank" rel="noopener">{{ 'signup.legal.terms' | transloco }}</a>{{ terms()[1] }}</span>
        </label>
        <label tuiLabel class="check">
          <input tuiCheckbox type="checkbox" formControlName="privacy" [attr.data-testid]="TID.signup.privacy" />
          <span>{{ privacy()[0] }}<a class="consent-link" [href]="site('/legal/privacy')" target="_blank" rel="noopener">{{ 'signup.legal.privacy' | transloco }}</a>{{ privacy()[1] }}</span>
        </label>
        <label tuiLabel class="check">
          <input tuiCheckbox type="checkbox" formControlName="marketing" [attr.data-testid]="TID.signup.marketing" />
          <span>{{ marketing() }}</span>
        </label>
        @if (consentError()) { <tui-error [error]="'signup.details.errorTerms' | transloco" /> }
      </fieldset>

      <!-- honeypot: invisible to people, irresistible to form bots -->
      <div class="hp" aria-hidden="true">
        <label>{{ 'signup.details.honeypot' | transloco }}<input type="text" name="website" formControlName="website" tabindex="-1" autocomplete="off" /></label>
      </div>

      @if (store.error(); as err) {
        <div class="notice bad" role="alert"><tui-icon icon="@tui.circle-alert" /><span>{{ err.key | transloco: err.params }}</span></div>
      }

      <div class="actions">
        <button tuiButton type="submit" appearance="accent" size="l" class="primary" [loading]="store.busy()" [attr.data-testid]="TID.signup.start">
          {{ (sendsCode() ? 'signup.details.submit' : 'signup.details.submitAssisted') | transloco }}
        </button>
      </div>
    </form>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DetailsStep {
  protected readonly TID = TID;
  protected readonly store = inject(SignupStore);
  private i18n = inject(I18nService);
  private saved = this.store.details();
  private fb = inject(NonNullableFormBuilder);

  readonly form = this.fb.group({
    ownerName: [this.saved?.ownerName ?? '', [Validators.required, Validators.maxLength(120), ownerNameValidator]],
    /** E.164 once valid (ecms-phone-input), the partial digits while typing */
    phone: this.fb.control<string | null>(this.saved?.phone ?? null, [Validators.required]),
    terms: [this.saved?.terms ?? false, [Validators.requiredTrue]],
    privacy: [this.saved?.privacy ?? false, [Validators.requiredTrue]],
    marketing: [this.saved?.marketing ?? false],
    website: [''],
  });

  private readonly tick = formTick(this.form);
  readonly nameError = computed(() => {
    this.tick();
    const c = this.form.controls.ownerName;
    return c.touched && c.invalid;
  });
  readonly consentError = computed(() => {
    this.tick();
    const { terms, privacy } = this.form.controls;
    return (terms.touched || privacy.touched) && (terms.invalid || privacy.invalid);
  });

  /**
   * «إرسال رمز التأكيد» and its hint only when a code will really be sent (instant); assisted, and a mode not known
   * yet (no config), say «التالي» and a hint that fits both
   */
  readonly sendsCode = computed(() => this.store.flowKnown() && this.store.state().flow === 'instant');
  readonly phoneHint = computed(() =>
    this.sendsCode() ? 'signup.details.phoneHint' : this.store.flowKnown() ? 'signup.details.phoneHintAssisted' : 'signup.details.phoneHintNeutral',
  );

  /** a public-site page in the wizard's language (`/en/…` in English) */
  protected site(path: string): string {
    return sitePath(path, this.i18n.lang());
  }

  /** CMS label (signup_texts) when published in this language, else the i18n one; `{{link}}` marks where the legal link goes */
  private label(cms: L | undefined, key: string): string {
    const own = cms?.[this.i18n.lang()]?.trim() ?? '';
    return own || this.i18n.t(key, { link: LINK_MARK });
  }
  readonly terms = computed(() => consentParts(this.label(this.store.config()?.texts?.termsLabel, 'signup.details.terms'), this.markOf('terms'), this.pageNames()));
  readonly privacy = computed(() => consentParts(this.label(this.store.config()?.texts?.privacyLabel, 'signup.details.privacy'), this.markOf('privacy'), this.pageNames()));
  readonly marketing = computed(() => fillPlaceholders(this.label(this.store.config()?.texts?.marketingLabel, 'signup.details.marketing'), this.pageNames()));
  /** the legal pages' names for a placeholder left in a CMS label (shown as plain text) */
  private pageNames(): Record<string, string> {
    return { terms: this.i18n.t('signup.legal.terms'), privacy: this.i18n.t('signup.legal.privacy'), link: '' };
  }

  /** The i18n texts carry LINK_MARK; a CMS text writes the placeholder itself: `{{link}}`, or `{{terms}}` / `{{privacy}}`. */
  private markOf(which: 'terms' | 'privacy'): string {
    const cms = this.store.config()?.texts?.[which === 'terms' ? 'termsLabel' : 'privacyLabel'];
    const text = cms?.[this.i18n.lang()]?.trim() ?? '';
    if (!text) return LINK_MARK;
    return text.includes(`{{${which}}}`) ? `{{${which}}}` : '{{link}}';
  }

  async submit(): Promise<void> {
    if (this.store.busy()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const phone = normalizeEgMobile(v.phone);
    if (!phone) return;
    this.store.clearError();
    await this.store.start({ ownerName: cleanName(v.ownerName), phone, terms: v.terms, privacy: v.privacy, marketing: v.marketing, website: v.website });
  }
}
