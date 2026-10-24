import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { cairoToday, type CenterSubscriptionView, type SaasCenterBillingView, type SaasChangeQuote, type SaasOrderView } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { SAAS_VAT_PCT, SaasMoneyPipe } from './billing-money';
import { CenterBillingStore } from './billing.store';
import { billingErrorText } from './billing.view';
import { LinesList } from './lines.list';
import { PLAN_PIPES } from './plan-format';
import { PacksField } from './plan-picker';
import {
  changeDraftOf, changeRequest, changedQuote, checkoutPlans, packsInForce, renewalPaidFrom, storageAddon, zeroTotalChange, type ChangeDraft, type ChangeKind,
} from './plans.view';
import { PLAN_TID } from './plans.tids';

export interface ChangeDialogData {
  view: CenterSubscriptionView;
  billing: SaasCenterBillingView;
  kind: ChangeKind;
  /** the upgrade asked from a storage refusal: one more pack in the first choice (F2 item 6) */
  morePacks?: boolean;
}

/** The `change` order to pay, `{applied}` when nothing had to be paid, `{renewal}` to open «تغيير الباقة عند التجديد» instead. */
export type ChangeDialogResult = SaasOrderView | { applied: true } | { renewal: true };

/** How long the dialog waits after the last pack change before asking for a quote. */
const QUOTE_DEBOUNCE_MS = 250;

/**
 * Phase 10 «ترقية إلى باقة التعلّم» / «زيادة المساحة» (docs/PHASE10-PLANS-PLAN.md §3.6 flows 3–4, §3.7): what applies at
 * once after the payment, the packs (from those in force up to the maximum; removing packs is a renewal choice), and the
 * QUOTE before anything is ordered — POST change/quote answers the prorated lines («ترقية إلى باقة التعلّم — 12 يومًا من
 * … إلى …», the packs × the days), the days charged, the total VAT included, what is in force after the payment and
 * whether an unpaid renewal order is re-issued. «تأكيد والدفع» sends the quoted total (`expectedGross`): a 409
 * `change_quote_changed` (the day or a price moved) shows the fresh quote and waits for another confirmation. Resolves
 * the `change` order (SaasOrderView; the page opens its method list), `{applied}` when nothing had to be paid, `{renewal}`
 * when the change costs nothing for the days left (B1's `nothing_to_change`: «لا يتبقى من المدة الحالية ما يُحاسب عليه»)
 * and the owner chose «تغيير الباقة عند التجديد», or null.
 */
@Component({
  selector: 'ecms-change-dialog',
  imports: [TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiLoader, LinesList, PacksField, SaasMoneyPipe, ...PLAN_PIPES, ...I18N_PIPES],
  providers: [provideTranslocoScope('subscription')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="dialog-form" [attr.data-testid]="PLAN_TID.changeDialog" [attr.data-kind]="ctx.data.kind">
      <p class="lead">{{ (ctx.data.kind === 'upgrade' ? 'subscription.plans.change.leadUpgrade' : 'subscription.plans.change.leadStorage') | transloco }}</p>

      @if (addon(); as a) {
        <div class="packs-block">
          <span class="current">{{ 'subscription.plans.change.packsCurrent' | transloco: { packs: (inForce() | counted: 'packs') } }}</span>
          <ecms-packs-field [addon]="a" [period]="period()" [min]="inForce()" [value]="draft().packs" (valueChange)="setPacks($event)" [disabled]="busy()"
                            inputId="change-packs" [showTotal]="false" />
        </div>
      }

      <section class="quote" aria-live="polite" [attr.aria-busy]="quoting()" [attr.data-testid]="PLAN_TID.quote">
        <h3 class="q-title">{{ 'subscription.plans.change.due' | transloco }}</h3>
        @if (changed()) {
          <div class="notice warn" role="alert" [attr.data-testid]="PLAN_TID.quoteChanged"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'subscription.plans.change.quoteChanged' | transloco }}</span></div>
        }
        @if (quote(); as q) {
          @if (q.available) {
            <ecms-lines-list [lines]="q.lines" [lineTid]="PLAN_TID.changeLine" />
            <div class="q-total">
              <span class="q-amount" [attr.data-testid]="PLAN_TID.changeTotal">{{ q.totalGross | saasMoney }}</span>
              <span class="q-note">{{ 'subscription.vatIncluded' | transloco: { pct: (vatPct | num: 0 : 'percent') } }}</span>
            </div>
            @if (q.periodStart && q.periodEnd) {
              <p class="q-line" [attr.data-testid]="PLAN_TID.quoteRange"><tui-icon icon="@tui.calendar-range" />
                <bdi>{{ 'subscription.plans.change.range' | transloco: { from: (q.periodStart | appDate), to: (q.periodEnd | appDate) } }}</bdi></p>
            }
            <p class="q-line" [attr.data-testid]="PLAN_TID.quoteAfter"><tui-icon icon="@tui.badge-check" />
              {{ 'subscription.plans.change.after' | transloco: { plan: afterPlan(q), size: (q.after.learningStorageBytes | storageSize) } }}</p>
            @if (q.renewalReoffered) {
              <p class="q-line" [attr.data-testid]="PLAN_TID.reoffered"><tui-icon icon="@tui.repeat" />{{ 'subscription.plans.change.renewalReoffered' | transloco }}</p>
            }
            @if (q.renewalPeriodKept) {
              <!-- the new plan is not sold for the period chosen for the renewal: it renews for the current one -->
              <p class="q-line" [attr.data-testid]="PLAN_TID.renewalKept"><tui-icon icon="@tui.calendar-sync" />{{
                (q.renewalPeriodKept === 'year' ? 'subscription.plans.change.renewalKeptYear' : 'subscription.plans.change.renewalKeptMonth') | transloco }}</p>
            }
          } @else if (zeroTotal()) {
            <!-- B1 refuses a change that costs nothing for the days left (nothing_to_change): the renewal is the way -->
            <div class="notice" role="status" [attr.data-testid]="PLAN_TID.quoteBlocked" data-why="zero_total">
              <tui-icon icon="@tui.info" /><span>{{ 'subscription.plans.change.zeroTotal' | transloco }}</span>
            </div>
            <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.calendar-sync" class="retry" (click)="toRenewal()"
                    [attr.data-testid]="PLAN_TID.changeToRenewal">{{ 'subscription.plans.actions.renewal' | transloco }}</button>
          } @else {
            <div class="notice" role="status" [attr.data-testid]="PLAN_TID.quoteBlocked" [attr.data-why]="q.blockedBy">
              <tui-icon icon="@tui.info" /><span>{{ 'subscription.plans.blocked.' + (q.blockedBy ?? 'nothing_to_change') | transloco: { date: (paidFrom() | appDate) } }}</span>
            </div>
          }
        } @else if (quoteFailed()) {
          <div class="notice bad" role="alert"><tui-icon icon="@tui.circle-alert" /><span>{{ 'subscription.plans.change.quoteFailed' | transloco }}</span></div>
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.refresh-cw" class="retry" (click)="requote()">{{ 'subscription.plans.change.retry' | transloco }}</button>
        } @else {
          <p class="q-wait"><tui-loader size="s" [inheritColor]="true" />{{ 'subscription.plans.change.quoting' | transloco }}</p>
        }
      </section>

      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="ctx.dismiss()">{{ 'subscription.plans.change.back' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" iconStart="@tui.lock" [loading]="busy()" [disabled]="!confirmable()" (click)="confirm()"
                [attr.data-testid]="PLAN_TID.changeConfirm">{{ 'subscription.plans.change.confirm' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .lead { margin: 0; color: var(--ecms-text); line-height: 1.6; }
    .packs-block { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .current { color: var(--ecms-text-2); font: var(--ecms-font-label); }
    .quote { display: flex; flex-direction: column; gap: var(--ecms-space-3); padding: var(--ecms-space-4); border: 1px solid var(--ecms-border);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); min-block-size: 6rem; }
    .q-title { margin: 0; font: var(--ecms-font-subheading); font-weight: 600; color: var(--ecms-text); }
    .q-total { display: flex; align-items: baseline; flex-wrap: wrap; gap: var(--ecms-space-2); padding-block-start: var(--ecms-space-2);
      border-block-start: 1px solid var(--ecms-border); }
    .q-amount { font: var(--ecms-font-display); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--ecms-text); }
    .q-note { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .q-line { display: flex; align-items: flex-start; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-text-2); line-height: 1.5;
      tui-icon { flex: none; font-size: 16px; margin-block-start: 2px; color: var(--ecms-text-3); } }
    .q-wait { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-text-2); }
    .retry { align-self: flex-start; }
    .dialog-actions { margin-block-start: 0; }
    @media (max-width: 599.98px) { .dialog-actions button { flex: 1 1 100%; } }
  `,
})
export class ChangeDialog {
  protected readonly PLAN_TID = PLAN_TID;
  protected readonly vatPct = SAAS_VAT_PCT;
  protected readonly ctx = dialogContext<ChangeDialogData, ChangeDialogResult>();
  private readonly store = inject(CenterBillingStore);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);

  private readonly plans = checkoutPlans(this.ctx.data.billing);
  protected readonly addon = signal(storageAddon(this.ctx.data.billing));
  protected readonly period = signal(this.ctx.data.view.period ?? 'month');
  protected readonly inForce = signal(packsInForce(this.ctx.data.view.planState));
  /** `renewal_paid`: the day changes become possible (the paid period's first day) */
  protected readonly paidFrom = signal(renewalPaidFrom(this.ctx.data.view, cairoToday()));
  readonly draft = signal<ChangeDraft>(changeDraftOf(this.ctx.data.view, this.ctx.data.kind, this.addon()?.maxQuantity ?? 0, { morePacks: this.ctx.data.morePacks === true }));
  readonly quote = signal<SaasChangeQuote | null>(null);
  protected readonly quoting = signal(false);
  protected readonly quoteFailed = signal(false);
  /** the server answered change_quote_changed: the fresh quote is shown and needs another confirmation */
  protected readonly changed = signal(false);
  protected readonly busy = computed(() => this.store.busy() === 'change');
  protected readonly confirmable = computed(() => !!this.quote()?.available && !this.quoting() && !this.busy() && !this.store.busy());
  /** the asked change costs nothing for the days left (refused `nothing_to_change`): «تغيير الباقة عند التجديد» instead */
  protected readonly zeroTotal = computed(() => !this.quoting() && zeroTotalChange(this.quote(), this.draft(), this.ctx.data.view));
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const d = this.draft();
      untracked(() => this.schedule(d));
    });
    inject(DestroyRef).onDestroy(() => this.timer && clearTimeout(this.timer));
  }

  protected setPacks(n: number): void {
    if (n === this.draft().packs) return;
    // another choice: a new quote, so «تغيّر المبلغ المستحق» no longer applies
    this.changed.set(false);
    this.draft.set({ ...this.draft(), packs: n });
  }

  /** closes the dialog for «تغيير الباقة عند التجديد» (SubscriptionActions opens it) */
  protected toRenewal(): void {
    this.ctx.close({ renewal: true });
  }

  protected requote(): void {
    this.schedule(this.draft(), 0);
  }

  /** the plan's name after the payment (the plans the billing view offers; else the plan in force) */
  protected afterPlan(q: SaasChangeQuote): string {
    const p = this.plans.find((x) => x.code === q.after.planCode);
    return p ? this.i18n.l(p.name) : this.i18n.l(this.ctx.data.view.plan.name);
  }

  private schedule(d: ChangeDraft, wait = QUOTE_DEBOUNCE_MS): void {
    if (this.timer) clearTimeout(this.timer);
    const n = ++this.seq;
    this.quoting.set(true);
    this.quoteFailed.set(false);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.store.quoteChange(changeRequest(d)).then(
        (q) => {
          if (n !== this.seq) return;
          this.quote.set(q);
          this.quoting.set(false);
        },
        (e) => {
          if (n !== this.seq) return;
          this.quote.set(null);
          this.quoting.set(false);
          this.quoteFailed.set(true);
          const t = billingErrorText(e);
          if (t) this.toast.error({ message: this.i18n.t(t.key) });
        },
      );
    }, wait);
  }

  protected async confirm(): Promise<void> {
    const q = this.quote();
    if (!q?.available || !this.confirmable()) return;
    this.ctx.busy(true);
    try {
      const r = await this.store.run('change', () => this.store.change(changeRequest(this.draft(), q.totalGross)));
      if (r === undefined) return;
      this.ctx.close(r && (r as SaasOrderView).order ? r : { applied: true });
    } catch (e) {
      const fresh = changedQuote(e);
      if (fresh) {
        // the day or a price moved: the new amount is shown, and nothing was ordered
        this.seq++;
        this.quote.set(fresh);
        this.changed.set(true);
        return;
      }
      const t = billingErrorText(e);
      if (t) this.toast.error({ message: this.i18n.t(t.key) });
      else this.toast.error(e, 'subscription.errors.generic');
      if (t?.reload) void this.store.reload();
    } finally {
      this.ctx.busy(false);
    }
  }
}
