import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { type AbstractControl, NonNullableFormBuilder, ReactiveFormsModule, type ValidationErrors, Validators } from '@angular/forms';
import { TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiInputNumber, TuiSelect, TuiTextarea } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { OTP_CODE_PLACEHOLDER, type OtpChannel, type PlatformSettings } from '@ecms/shared';
import { formState } from '../../../core/forms/form-state';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { SettingsSection } from '../../settings/center/settings-section';
import { ADMIN_TID } from '../admin-tid';
import { PlatformAccess } from '../platform-access';
import { PORTAL_CHANNEL_CHOICES, SMS_TEMPLATE_LIMITS, channelChoiceKey, smsPreview, smsSize, smsTemplateIssue } from './otp-template';
import { settingResource } from './setting-resource';
import { LabelFor } from '../../../engine/form/label-for';

const templateValidator = (c: AbstractControl): ValidationErrors | null => {
  const issue = smsTemplateIssue(c.value as string);
  return issue === null ? null : issue === 'code' ? { otpCode: true } : issue === 'required' ? { required: true } : { length: true };
};

type OtpValue = PlatformSettings['otp'];

/**
 * «رموز التحقق» (platform_settings.otp, §3.7): how long a code lives, the portal's channel order, the daily budgets per
 * purpose (signup, «نسيت رابط مركزك؟», the portal per center) with the share that raises an ops alert, and the SMS
 * template in both languages — it must contain {{code}} — with a live preview and its SMS part count.
 */
@Component({
  selector: 'ecms-platform-otp-section',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInputNumber, TuiLabel, LabelFor, TuiSelect, TuiTextarea,
    TuiTextfield, SettingsSection, ...I18N_PIPES,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-settings-section icon="message-square-lock" [title]="'platform.settings.sections.otp' | transloco" [hint]="'platform.settings.hints.otp' | transloco"
                           [savable]="canEdit() && !res.missing()" [dirty]="state.dirty()" [saving]="res.saving()" [saveTestId]="TID.settingsSave"
                           (save)="save()" (discard)="reset()">
      <form [formGroup]="form" (ngSubmit)="save()" novalidate>
        <div class="form-grid">
          <div class="field">
            <tui-textfield>
              <label tuiLabel>{{ 'platform.settings.otp.ttlSec' | transloco }}</label>
              <input tuiInputNumber formControlName="ttlSec" [min]="60" [max]="900" [postfix]="' ' + ('platform.settings.seconds' | transloco)"
                     [attr.data-testid]="TID.settingsField('otp.ttlSec')" />
            </tui-textfield>
            <tui-error formControlName="ttlSec" />
          </div>
          <div class="field">
            <tui-textfield tuiChevron [stringify]="channelsLabel">
              <label tuiLabel>{{ 'platform.settings.otp.portalChannels' | transloco }}</label>
              <input tuiSelect formControlName="channels" [attr.data-testid]="TID.settingsField('otp.portalChannels')" />
              <tui-data-list *tuiDropdown>
                @for (c of channelChoices; track c) { <button tuiOption type="button" [value]="c">{{ channelsLabel(c) }}</button> }
              </tui-data-list>
            </tui-textfield>
            <small class="field-hint">{{ 'platform.settings.otp.portalChannelsHint' | transloco }}</small>
          </div>
        </div>

        <h3 class="sub-title">{{ 'platform.settings.otp.budgets' | transloco }}</h3>
        <div class="form-grid" formGroupName="budgets">
          @for (b of budgetKeys; track b) {
            <div class="field">
              <tui-textfield>
                <label tuiLabel>{{ 'platform.settings.otp.budget.' + b | transloco }}</label>
                <input tuiInputNumber [formControlName]="b" [min]="0" [max]="100000" [attr.data-testid]="TID.settingsField('otp.budgets.' + b)" />
              </tui-textfield>
              <tui-error [formControlName]="b" />
            </div>
          }
          <div class="field">
            <tui-textfield>
              <label tuiLabel>{{ 'platform.settings.otp.alertAtPct' | transloco }}</label>
              <input tuiInputNumber [formControl]="form.controls.alertAtPct" [min]="1" [max]="100" postfix="%"
                     [attr.data-testid]="TID.settingsField('otp.alertAtPct')" />
            </tui-textfield>
            <tui-error [formControl]="form.controls.alertAtPct" />
            <small class="field-hint">{{ 'platform.settings.otp.alertAtPctHint' | transloco }}</small>
          </div>
        </div>

        <h3 class="sub-title">{{ 'platform.settings.otp.template' | transloco }}</h3>
        <!-- the placeholder never goes through a transloco param: its braces would be interpolated again, forever -->
        <div class="notice muted"><tui-icon icon="@tui.info" />
          <span>{{ 'platform.settings.otp.templateHintBefore' | transloco }} <code class="token" dir="ltr">{{ placeholder }}</code>
            {{ 'platform.settings.otp.templateHintAfter' | transloco }}</span>
        </div>
        <div class="form-grid" formGroupName="smsTemplate">
          @for (l of langs; track l.key) {
            <div class="field">
              <tui-textfield>
                <label tuiLabel>{{ 'platform.settings.otp.templateIn.' + l.key | transloco }}</label>
                <textarea tuiTextarea [formControlName]="l.key" [min]="3" [max]="6" [attr.maxlength]="limits.max" [attr.dir]="l.dir" [attr.lang]="l.key"
                          [attr.data-testid]="TID.settingsField('otp.smsTemplate.' + l.key)"></textarea>
              </tui-textfield>
              @if (templateError(l.key); as err) { <tui-error [error]="err | transloco: { min: limits.min, max: limits.max }" /> }
              @let p = preview()[l.key];
              <div class="sms" [attr.dir]="l.dir" [attr.lang]="l.key">{{ p.text }}</div>
              <div class="sms-meta">
                <span>{{ 'platform.settings.otp.chars' | transloco: { n: (p.size.length | num) } }}</span>
                <span [class.bad]="p.size.parts > 1">{{ 'platform.settings.otp.parts' | transloco: { n: (p.size.parts | num) } }}</span>
              </div>
            </div>
          }
        </div>
      </form>
    </ecms-settings-section>
  `,
  styleUrl: './settings-sections.scss',
})
export class PlatformOtpSection {
  protected readonly TID = ADMIN_TID;
  protected readonly placeholder = OTP_CODE_PLACEHOLDER;
  protected readonly limits = SMS_TEMPLATE_LIMITS;
  protected readonly channelChoices = PORTAL_CHANNEL_CHOICES.map((c) => channelChoiceKey(c));
  protected readonly budgetKeys = ['signup', 'find_center', 'portalPerCenterDaily'] as const;
  protected readonly langs = [{ key: 'ar', dir: 'rtl' }, { key: 'en', dir: 'ltr' }] as const;
  protected readonly res = settingResource('otp');
  private access = inject(PlatformAccess);
  private i18n = inject(I18nService);
  protected readonly canEdit = computed(() => this.access.can('settings:platform'));

  readonly form = inject(NonNullableFormBuilder).group({
    ttlSec: [300 as number | null, [Validators.required, Validators.min(60), Validators.max(900)]],
    channels: [channelChoiceKey(['whatsapp', 'sms'])],
    budgets: inject(NonNullableFormBuilder).group({
      signup: [300 as number | null, [Validators.required, Validators.min(0), Validators.max(100_000)]],
      find_center: [300 as number | null, [Validators.required, Validators.min(0), Validators.max(100_000)]],
      portalPerCenterDaily: [50 as number | null, [Validators.required, Validators.min(0), Validators.max(100_000)]],
    }),
    alertAtPct: [80 as number | null, [Validators.required, Validators.min(1), Validators.max(100)]],
    smsTemplate: inject(NonNullableFormBuilder).group({
      ar: ['', [templateValidator]],
      en: ['', [templateValidator]],
    }),
  });
  readonly state = formState(this.form);
  private readonly templates = toSignal(this.form.controls.smsTemplate.valueChanges, { initialValue: this.form.controls.smsTemplate.getRawValue() });
  protected readonly preview = computed(() => {
    const t = this.templates();
    const one = (s: string | undefined) => {
      const text = smsPreview(s ?? '');
      return { text, size: smsSize(text) };
    };
    return { ar: one(t.ar), en: one(t.en) };
  });

  constructor() {
    effect(() => {
      const v = this.res.value();
      untracked(() => (v ? this.fill(v) : undefined));
    });
    effect(() => (this.canEdit() && !this.res.missing() ? this.form.enable() : this.form.disable()));
  }

  protected readonly channelsLabel = (key: unknown): string =>
    String(key ?? '').split('_').map((c) => this.i18n.t(`platform.settings.otp.channel.${c}`)).join(` ${this.i18n.t('platform.settings.otp.then')} `);

  protected templateError(lang: 'ar' | 'en'): string | null {
    const c = this.form.controls.smsTemplate.controls[lang];
    if (!c.touched && !c.dirty) return null;
    const issue = smsTemplateIssue(c.value);
    return issue ? `platform.settings.otp.templateIssue.${issue}` : null;
  }

  private fill(v: OtpValue): void {
    this.form.reset({
      ttlSec: v.ttlSec,
      channels: channelChoiceKey(v.portalChannels),
      budgets: { ...v.budgets },
      alertAtPct: v.alertAtPct,
      smsTemplate: { ...v.smsTemplate },
    });
  }

  reset(): void {
    const v = this.res.value();
    if (v) this.fill(v);
  }

  async save(): Promise<void> {
    if (this.form.invalid) return this.form.markAllAsTouched();
    const v = this.form.getRawValue();
    const value: OtpValue = {
      ttlSec: Number(v.ttlSec),
      portalChannels: v.channels.split('_') as OtpChannel[],
      budgets: { signup: Number(v.budgets.signup), find_center: Number(v.budgets.find_center), portalPerCenterDaily: Number(v.budgets.portalPerCenterDaily) },
      alertAtPct: Number(v.alertAtPct),
      smsTemplate: { ar: v.smsTemplate.ar, en: v.smsTemplate.en },
    };
    if (await this.res.save(value)) this.reset();
  }
}
