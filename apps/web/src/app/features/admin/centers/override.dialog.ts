import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators, type AbstractControl, type ValidationErrors } from '@angular/forms';
import { TuiButton, TuiCalendar, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiInputDate, TuiInputNumber, TuiSegmented, TuiSelect, TuiTextarea } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import {
  API, SAAS_LEARNING_GRACE_MAX_DAYS, SAAS_PERIOD_OPTIONS, SUBSCRIPTION_STATE_OPTIONS, addDays, cairoToday,
  type ApiError, type L, type SaasPeriod, type SaasSubscriptionDto, type SubscriptionOverrideRequest, type SubscriptionState,
} from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LabelPipe } from '../../../core/i18n/pipes';
import { dialogContext } from '../../../core/ui/dialogs';
import { isMissingEndpoint } from '../admin-api';
import { ADMIN_TID } from '../admin-tid';
import { forceStateTargets, overrideRefusal, type ConsoleOverride, type OverrideRefusal } from './subscription-view';
import { PLATFORM_SCOPE } from '../platform-api';
import { LabelFor } from '../../../engine/form/label-for';

export interface OverrideDialogData {
  tenantId: number;
  centerName: string;
  action: ConsoleOverride;
  subscription: SaasSubscriptionDto;
  /** billable plans for «تغيير الباقة» */
  plans: { code: string; name: L }[];
}

export const OVERRIDE_REASON_MAX = 500;

/** Test ids of «استمرار التعلّم» (e2e/admin-plans.spec.ts). */
export const GRACE_TID = { mode: (m: 'set' | 'clear') => `grace-mode-${m}`, date: 'grace-until' } as const;

/** A Cairo date today or later (the grace's last day: B1 answers 422 learning_grace_invalid otherwise). */
const notPast = (c: AbstractControl): ValidationErrors | null => (typeof c.value === 'string' && c.value && c.value < cairoToday() ? { past: true } : null);
/** … and at most SAAS_LEARNING_GRACE_MAX_DAYS (92) from today (the second review, F2: 422 learning_grace_too_far otherwise). */
const notTooFar = (c: AbstractControl): ValidationErrors | null =>
  (typeof c.value === 'string' && c.value && c.value > addDays(cairoToday(), SAAS_LEARNING_GRACE_MAX_DAYS) ? { tooFar: true } : null);

/**
 * One subscription override (POST API.platform.subscriptions.action, SubscriptionOverrideRequest): the fields of that
 * action and the required reason (shown in the timeline and platform_audit). Sends the request itself (busy while it
 * runs) and closes with true once the API accepted it; a refusal stays in the dialog as a toast.
 * Phase 10: «استمرار التعلّم» (`learning-grace`, B1): the last day a center keeps «التعلّم» whatever its plan (a date
 * today or later), or no grace; «تغيير الباقة أو المدة» at the renewal may name another plan (the renewal bills it).
 */
@Component({
  selector: 'ecms-override-dialog',
  imports: [
    ReactiveFormsModule, TranslocoPipe, LabelPipe, TuiButton, TuiButtonLoading, TuiCalendar, TuiChevron, TuiDataList, TuiDropdown, TuiError,
    TuiIcon, TuiInput, TuiInputDate, TuiInputNumber, TuiLabel, LabelFor, TuiSegmented, TuiSelect, TuiTextarea, TuiTextfield,
  ],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <p class="lead">{{ 'platform.subscription.actions.' + d.action + 'Hint' | transloco }} <bdi class="center">{{ d.centerName }}</bdi></p>

      @switch (d.action) {
        @case ('extend-trial') {
          <div class="field">
            <tui-textfield>
              <label tuiLabel>{{ 'platform.subscription.fields.days' | transloco }}</label>
              <input tuiInputNumber formControlName="days" [min]="1" [max]="90" [postfix]="' ' + ('platform.subscription.fields.daysUnit' | transloco)" />
            </tui-textfield>
            <tui-error formControlName="days" />
          </div>
        }
        @case ('exempt') {
          <div class="field">
            <tui-textfield>
              <label tuiLabel>{{ 'platform.subscription.fields.exemptUntil' | transloco }}</label>
              <input tuiInputDate formControlName="exemptUntil" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <small class="field-hint">{{ 'platform.subscription.fields.exemptHint' | transloco }}</small>
          </div>
        }
        @case ('set-founding') {
          <div class="notice" [class.warn]="!founding">
            <tui-icon icon="@tui.award" />
            <span>{{ (founding ? 'platform.subscription.fields.toFounding' : 'platform.subscription.fields.fromFounding') | transloco }}</span>
          </div>
        }
        @case ('set-plan') {
          <div class="field">
            <tui-textfield tuiChevron [stringify]="planLabel">
              <label tuiLabel>{{ 'platform.subscription.fields.plan' | transloco }}</label>
              <input tuiSelect formControlName="planCode" />
              <tui-data-list *tuiDropdown>
                @for (p of d.plans; track p.code) { <button tuiOption type="button" [value]="p.code">{{ p.name | l }}</button> }
              </tui-data-list>
            </tui-textfield>
            <tui-error formControlName="planCode" />
          </div>
          <div class="field">
            <span class="field-label">{{ 'platform.subscription.fields.period' | transloco }}</span>
            <tui-segmented class="segmented">
              @for (o of periods; track o.value) {
                <label><input type="radio" formControlName="period" [value]="o.value" />{{ o.label | l }}</label>
              }
            </tui-segmented>
          </div>
          <div class="field">
            <span class="field-label">{{ 'platform.subscription.fields.when' | transloco }}</span>
            <tui-segmented class="segmented">
              <label><input type="radio" formControlName="when" value="renewal" />{{ 'platform.subscription.fields.whenRenewal' | transloco }}</label>
              <label><input type="radio" formControlName="when" value="now" />{{ 'platform.subscription.fields.whenNow' | transloco }}</label>
            </tui-segmented>
            @if (form.controls.when.value === 'renewal' && form.controls.planCode.value && form.controls.planCode.value !== d.subscription.plan.code) {
              <small class="field-hint">{{ 'platform.subscription.fields.renewalOtherPlan' | transloco }}</small>
            } @else if (form.controls.when.value === 'now' && d.subscription.state === 'active') {
              <small class="field-hint">{{ 'platform.subscription.fields.nowNoProration' | transloco }}</small>
            }
          </div>
        }
        @case ('learning-grace') {
          <div class="notice"><tui-icon icon="@tui.book-open-check" /><span>{{ 'platform.subscription.fields.graceExplain' | transloco }}</span></div>
          @if (planIncludesLearning) {
            <div class="notice muted"><tui-icon icon="@tui.info" /><span>{{ 'platform.subscription.fields.gracePlanIncludes' | transloco }}</span></div>
          }
          @if (hasGrace) {
            <div class="field">
              <span class="field-label" id="grace-mode-label">{{ 'platform.subscription.fields.graceMode' | transloco }}</span>
              <tui-segmented class="segmented" role="radiogroup" aria-labelledby="grace-mode-label">
                <label><input type="radio" formControlName="graceMode" value="set" [attr.data-testid]="GTID.mode('set')" />{{ 'platform.subscription.fields.graceSet' | transloco }}</label>
                <label><input type="radio" formControlName="graceMode" value="clear" [attr.data-testid]="GTID.mode('clear')" />{{ 'platform.subscription.fields.graceClear' | transloco }}</label>
              </tui-segmented>
            </div>
          }
          @if (form.controls.graceMode.value === 'set') {
            <div class="field">
              <tui-textfield>
                <label tuiLabel>{{ 'platform.subscription.fields.graceUntil' | transloco }}</label>
                <input tuiInputDate formControlName="graceUntil" [attr.data-testid]="GTID.date" />
                <tui-calendar *tuiDropdown />
              </tui-textfield>
              @if (form.controls.graceUntil.touched && form.controls.graceUntil.invalid) {
                <tui-error [error]="(form.controls.graceUntil.hasError('past') ? 'platform.subscription.fields.gracePast' : form.controls.graceUntil.hasError('tooFar') ? 'platform.subscription.fields.graceTooFar' : 'errors.required') | transloco" />
              } @else {
                <small class="field-hint">{{ 'platform.subscription.fields.graceHint' | transloco }}</small>
              }
            </div>
          } @else {
            <div class="notice warn"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'platform.subscription.fields.graceClearWarning' | transloco }}</span></div>
          }
        }
        @case ('force-state') {
          <div class="notice warn"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'platform.subscription.fields.forceWarning' | transloco }}</span></div>
          <div class="field">
            <tui-textfield tuiChevron [stringify]="stateLabel">
              <label tuiLabel>{{ 'platform.subscription.fields.state' | transloco }}</label>
              <input tuiSelect formControlName="state" />
              <tui-data-list *tuiDropdown>
                @for (s of states; track s) { <button tuiOption type="button" [value]="s">{{ stateLabel(s) }}</button> }
              </tui-data-list>
            </tui-textfield>
            <tui-error formControlName="state" />
          </div>
        }
      }

      <div class="field">
        <tui-textfield>
          <label tuiLabel>{{ (d.action === 'note' ? 'platform.subscription.fields.note' : 'platform.subscription.fields.reason') | transloco }}</label>
          <textarea tuiTextarea formControlName="reason" [min]="2" [max]="6" [attr.maxlength]="reasonMax" [attr.data-testid]="TID.overrideReason"></textarea>
        </tui-textfield>
        <tui-error formControlName="reason" />
        <small class="field-hint">{{ 'platform.subscription.fields.reasonHint' | transloco }}</small>
      </div>

      @if (refused(); as why) {
        <div class="notice bad" role="alert" [attr.data-testid]="TID.overrideRefused" [attr.data-why]="why">
          <tui-icon icon="@tui.circle-x" /><span>{{ 'platform.subscription.refused.' + why | transloco }}</span>
        </div>
      }

      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.close(false)" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" [appearance]="d.action === 'force-state' ? 'primary-destructive' : 'accent'" [loading]="busy()"
                [attr.data-testid]="TID.overrideSubmit">{{ 'platform.subscription.actions.' + d.action | transloco }}</button>
      </div>
    </form>
  `,
  styles: `
    .lead { margin: 0; color: var(--ecms-text-2); }
    .center { color: var(--ecms-text); font-weight: 600; }
    .segmented { inline-size: 100%; }
  `,
})
export class OverrideDialog {
  protected readonly TID = ADMIN_TID;
  protected readonly GTID = GRACE_TID;
  protected readonly ctx = dialogContext<OverrideDialogData, boolean>();
  protected readonly d = this.ctx.data;
  private http = inject(HttpClient);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly reasonMax = OVERRIDE_REASON_MAX;
  protected readonly periods = SAAS_PERIOD_OPTIONS;
  protected readonly states = forceStateTargets(this.d.subscription.state);
  /** set-founding: the move it makes (a free subscription leaves founding, any other becomes founding) */
  protected readonly founding = this.d.subscription.billingMode !== 'free';
  protected readonly busy = signal(false);
  /** A1's explained refusal of the last attempt (shown in the dialog; cleared on the next attempt) */
  protected readonly refused = signal<OverrideRefusal | 'learning_grace_invalid' | 'learning_grace_too_far' | null>(null);
  /** «استمرار التعلّم»: the grace now, and whether the plan in force already includes «التعلّم» (the date then only matters after a move to Basic) */
  private readonly ps = this.d.subscription.planState ?? null;
  protected readonly hasGrace = !!this.ps?.learningGraceUntil;
  protected readonly planIncludesLearning = this.ps?.entitlements.source.learning === 'plan' || this.ps?.entitlements.source.learning === 'pending';

  readonly form = inject(NonNullableFormBuilder).group({
    reason: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(OVERRIDE_REASON_MAX)]],
    days: [7 as number | null, this.d.action === 'extend-trial' ? [Validators.required, Validators.min(1), Validators.max(90)] : []],
    exemptUntil: [this.d.subscription.exemptUntil as string | null],
    planCode: [(this.d.plans[0]?.code ?? null) as string | null, this.d.action === 'set-plan' ? [Validators.required] : []],
    period: [(this.d.subscription.period ?? 'month') as SaasPeriod],
    // a trial (or a founding center) has no paid renewal to wait for: A1 applies its change now; a paying center
    // changes at its next renewal unless «الآن» is picked
    when: [(this.d.subscription.state === 'trialing' || this.d.subscription.billingMode === 'free' ? 'now' : 'renewal') as 'now' | 'renewal'],
    state: [null as SubscriptionState | null, this.d.action === 'force-state' ? [Validators.required] : []],
    graceMode: ['set' as 'set' | 'clear'],
    graceUntil: [(this.ps?.learningGraceUntil ?? this.d.subscription.currentPeriodEnd ?? null) as string | null, this.d.action === 'learning-grace' ? [Validators.required, notPast, notTooFar] : []],
  });

  protected readonly planLabel = (code: unknown): string => this.i18n.l(this.d.plans.find((p) => p.code === code)?.name) || String(code ?? '');
  protected readonly stateLabel = (s: unknown): string => this.i18n.l(SUBSCRIPTION_STATE_OPTIONS.find((o) => o.value === s)?.label) || String(s ?? '');

  /** The request body of this action (only its own fields + the trimmed reason). */
  body(): SubscriptionOverrideRequest {
    const v = this.form.getRawValue();
    const reason = v.reason.trim();
    switch (this.d.action) {
      case 'extend-trial': return { reason, days: Number(v.days) };
      case 'exempt': return { reason, exemptUntil: v.exemptUntil || null };
      case 'set-founding': return { reason, founding: this.founding };
      case 'set-plan': return { reason, planCode: v.planCode ?? undefined, period: v.period, when: v.when };
      case 'force-state': return { reason, state: v.state ?? undefined };
      case 'learning-grace': return { reason, learningGraceUntil: v.graceMode === 'clear' ? null : v.graceUntil };
      default: return { reason };
    }
  }

  async submit(): Promise<void> {
    if (this.busy()) return;
    // clearing the grace needs no date
    const grace = this.form.controls.graceUntil;
    if (this.d.action === 'learning-grace' && this.form.controls.graceMode.value === 'clear') grace.disable({ emitEvent: false });
    else grace.enable({ emitEvent: false });
    if (this.form.invalid || !this.form.controls.reason.value.trim()) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.ctx.busy(true);
    this.refused.set(null);
    try {
      await firstValueFrom(this.http.post(API.platform.subscriptions.action(this.d.tenantId, this.d.action), this.body()));
      this.ctx.busy(false);
      this.ctx.close(true);
    } catch (e) {
      const why = overrideRefusal(e);
      const code = (e as { error?: Partial<ApiError> } | null)?.error?.code;
      if (why) this.refused.set(why);
      else if (code === 'learning_grace_invalid' || code === 'learning_grace_too_far') this.refused.set(code);
      else if (isMissingEndpoint(e)) this.toast.info(this.i18n.t('platform.notAvailable'));
      else this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
