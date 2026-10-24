import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiRadio } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { type CenterSubscriptionView, type SaasCenterBillingView, type SaasPeriod } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { SAAS_VAT_PCT, SaasMoneyPipe } from './billing-money';
import { CenterBillingStore } from './billing.store';
import { billingErrorText } from './billing.view';
import { PLAN_PIPES } from './plan-format';
import { PacksField, PlanPicker } from './plan-picker';
import {
  checkoutPlans, planIncludes, renewalDraftForPlan, renewalDraftOf, renewalRequest, renewalStart, renewalTotal, renewalWarnings, sameRenewal, storageAddon, type RenewalDraft,
} from './plans.view';
import { PLAN_TID } from './plans.tids';

export interface RenewalDialogData {
  view: CenterSubscriptionView;
  billing: SaasCenterBillingView;
}

/**
 * Phase 10 «تغيير الباقة عند التجديد» (docs/PHASE10-PLANS-PLAN.md §3.6 flows 5–7): the plan (a downgrade to Basic), the
 * period (monthly ↔ yearly) and the packs (fewer, or more) of the NEXT renewal — they apply from its first day
 * («يُطبَّق اختيارك من أول يوم في الفترة القادمة»), nothing changes now. Before «حفظ الاختيار» it warns what the choice
 * means: «التعلّم» stops from that day on Basic (nothing is deleted), and the files counted now exceed the renewal's
 * storage (uploads refused until they fit; nothing is deleted). PUT renewal answers the subscription view.
 */
@Component({
  selector: 'ecms-renewal-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiRadio, PacksField, PlanPicker, SaasMoneyPipe, ...PLAN_PIPES, ...I18N_PIPES],
  providers: [provideTranslocoScope('subscription')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="dialog-form" [attr.data-testid]="PLAN_TID.renewalDialog">
      @if (start(); as d) { <p class="lead">{{ 'subscription.plans.renewal.lead' | transloco: { date: (d | appDate) } }}</p> }
      @else { <p class="lead">{{ 'subscription.plans.renewal.leadNoDate' | transloco }}</p> }

      @if (plans.length) {
        <h3 class="step">{{ 'subscription.plans.checkout.planStep' | transloco }}</h3>
        <ecms-plan-picker [plans]="plans" [period]="draft().period" [value]="draft().planCode" (valueChange)="pickPlan($event)"
                          [disabled]="busy()" name="renewal-plan" />
      }

      <h3 class="step">{{ 'subscription.checkout.period' | transloco }}</h3>
      <div class="periods" role="radiogroup" [attr.aria-label]="'subscription.checkout.period' | transloco">
        @for (p of periods(); track p) {
          <label class="period" [class.on]="draft().period === p">
            <input tuiRadio type="radio" name="renewal-period" [value]="p" [ngModel]="draft().period" (ngModelChange)="patch({ period: $event })" [disabled]="busy()"
                   [attr.data-testid]="PLAN_TID.renewalPeriod(p)" />
            <span>{{ 'subscription.periods.' + p | transloco }}</span>
          </label>
        }
      </div>

      @if (addon(); as a) {
        <h3 class="step">{{ 'subscription.plans.checkout.packsStep' | transloco }}</h3>
        @if (packsAllowed()) {
          <ecms-packs-field [addon]="a" [period]="draft().period" [value]="draft().packs" (valueChange)="patch({ packs: $event })" [disabled]="busy()"
                            inputId="renewal-packs" />
        } @else {
          <p class="muted">{{ 'subscription.plans.renewal.packsNoLearning' | transloco }}</p>
        }
      }

      @if (warnings().learningStops) {
        <div class="notice warn" role="status" [attr.data-testid]="PLAN_TID.warnStops"><tui-icon icon="@tui.triangle-alert" />
          <span>{{ 'subscription.plans.renewal.warnStops' | transloco: { date: (start() | appDate) } }}</span></div>
      }
      @if (warnings().overLimit; as o) {
        <div class="notice warn" role="status" [attr.data-testid]="PLAN_TID.warnOver"><tui-icon icon="@tui.hard-drive" />
          <span>{{ 'subscription.plans.renewal.warnOver' | transloco: { used: (o.usedBytes | storageSize), limit: (o.limitBytes | storageSize) } }}</span></div>
      }

      @if (total() !== null) {
        <div class="price">
          <span class="p-label">{{ 'subscription.plans.renewal.price' | transloco }}</span>
          <span class="p-amount" [attr.data-testid]="PLAN_TID.renewalPrice">{{ total() | saasMoney }}</span>
          <span class="p-note">{{ 'subscription.checkout.per.' + draft().period | transloco }} · {{ 'subscription.vatIncluded' | transloco: { pct: (vatPct | num: 0 : 'percent') } }}</span>
        </div>
      }
      <p class="muted"><tui-icon icon="@tui.repeat" />{{ 'subscription.plans.renewal.reoffer' | transloco }}</p>

      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="ctx.dismiss()">{{ 'subscription.plans.renewal.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" iconStart="@tui.check" [loading]="busy()" [disabled]="unchanged() || busy() || total() === null"
                (click)="save()" [attr.data-testid]="PLAN_TID.renewalSave">{{ 'subscription.plans.renewal.save' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .lead { margin: 0; color: var(--ecms-text); line-height: 1.6; }
    .step { margin: 0; font: var(--ecms-font-subheading); font-weight: 600; color: var(--ecms-text); }
    .periods { display: flex; flex-wrap: wrap; gap: var(--ecms-space-3); }
    .period { display: inline-flex; align-items: center; gap: var(--ecms-space-2); padding: var(--ecms-space-3) var(--ecms-space-4); cursor: pointer;
      min-block-size: 44px; box-sizing: border-box; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface);
      &.on { border-color: var(--ecms-ink); box-shadow: inset 0 0 0 1px var(--ecms-ink); } }
    .price { display: flex; flex-direction: column; gap: 2px; padding-block-start: var(--ecms-space-3); border-block-start: 1px solid var(--ecms-border); }
    .p-label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .p-amount { font: var(--ecms-font-title); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--ecms-text); }
    .p-note { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .muted { display: flex; align-items: flex-start; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.5;
      tui-icon { flex: none; font-size: 16px; color: var(--ecms-text-3); } }
    .dialog-actions { margin-block-start: 0; }
    @media (max-width: 599.98px) { .dialog-actions button { flex: 1 1 100%; } .period { flex: 1 1 8rem; } }
  `,
})
export class RenewalDialog {
  protected readonly PLAN_TID = PLAN_TID;
  protected readonly vatPct = SAAS_VAT_PCT;
  protected readonly ctx = dialogContext<RenewalDialogData, CenterSubscriptionView>();
  private readonly store = inject(CenterBillingStore);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);

  protected readonly plans = checkoutPlans(this.ctx.data.billing);
  protected readonly addon = signal(storageAddon(this.ctx.data.billing));
  private readonly initial = renewalDraftOf(this.ctx.data.view);
  readonly draft = signal<RenewalDraft>(this.initial);
  protected readonly start = signal(renewalStart(this.ctx.data.view));
  protected readonly busy = computed(() => this.store.busy() === 'renewal');
  protected readonly plan = computed(() => this.plans.find((p) => p.code === this.draft().planCode) ?? null);
  /** the periods the chosen plan has a price for (an API of Phase 9: the subscription's own prices) */
  protected readonly periods = computed<SaasPeriod[]>(() => {
    const p = this.plan();
    const list = p ? p.prices.map((x) => x.period) : this.ctx.data.billing.checkout.periods.map((x) => x.period);
    return (['month', 'year'] as const).filter((x) => list.includes(x));
  });
  /** packs go with a plan that includes their entitlement; sold where order lines are (or kept when there are some) */
  protected readonly packsAllowed = computed(() => {
    const a = this.addon();
    const b = this.ctx.data.billing;
    const plan = this.plan();
    if (!a || (a.requires && plan && !planIncludes(plan, a.requires))) return false;
    return (b.mode === 'cart' && b.checkout.linesSupported === true) || this.initial.packs > 0;
  });
  protected readonly warnings = computed(() => renewalWarnings(this.ctx.data.view, this.effective(), this.plans, this.addon()));
  protected readonly total = computed(() => (this.plans.length ? renewalTotal(this.effective(), this.plans, this.addon()) : (this.ctx.data.billing.checkout.periods.find((p) => p.period === this.draft().period)?.amountGross ?? null)));
  protected readonly unchanged = computed(() => sameRenewal(this.initial, this.effective()));

  /** the draft as it would be saved (no packs on a plan without them) */
  private effective(): RenewalDraft {
    const d = this.draft();
    return this.packsAllowed() ? d : { ...d, packs: 0 };
  }

  protected patch(p: Partial<RenewalDraft>): void {
    this.draft.set({ ...this.draft(), ...p });
  }

  /** A plan picked: back to a plan that holds the packs, the packs held are proposed again (re-review N1). */
  protected pickPlan(code: string | null): void {
    if (!code) return;
    this.draft.set(renewalDraftForPlan(this.ctx.data.view, this.draft(), code, this.plans, this.addon()));
  }

  protected async save(): Promise<void> {
    if (this.unchanged() || this.busy()) return;
    this.ctx.busy(true);
    try {
      const r = await this.store.run('renewal', () => this.store.saveRenewal(renewalRequest(this.effective(), this.plans, this.addon())));
      if (r) this.ctx.close(r);
    } catch (e) {
      const t = billingErrorText(e);
      if (t) this.toast.error({ message: this.i18n.t(t.key) });
      else this.toast.error(e, 'subscription.errors.generic');
    } finally {
      this.ctx.busy(false);
    }
  }
}
