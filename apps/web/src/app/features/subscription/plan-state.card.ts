import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiProgress } from '@taiga-ui/kit';
import { cairoToday, type CenterSubscriptionView, type SaasCenterBillingView } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { CenterBillingStore } from './billing.store';
import { PLAN_PIPES } from './plan-format';
import { checkoutPlans, planActions, planNotes, storageFacts } from './plans.view';
import { PLAN_TID } from './plans.tids';
import { SubscriptionActions } from './subscription.actions';

/**
 * «باقتك» on «اشتراك المركز» (Phase 10; shown when the API sends `planState`): what the plan in force includes (the whole
 * center; «التعلّم» — by the plan, a paid choice whose day has come, or the grace), the learning storage (used of the
 * limit: the plan's part + the packs, the meter warning from 90 %), the statements of what is scheduled (a paid choice
 * that starts later, the renewal's plan and packs, «يستمر التعلّم في باقتك حتى …», a full storage) and the actions:
 * «ترقية إلى باقة التعلّم» / «زيادة المساحة» now (prorated, the change dialog) and «تغيير الباقة عند التجديد». When a
 * change is not possible the card says why — `renewal_paid` with the day it becomes possible.
 */
@Component({
  selector: 'ecms-plan-state-card',
  imports: [TranslocoPipe, TuiButton, TuiIcon, TuiProgress, ...PLAN_PIPES, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let v = view();
    @let ps = v.planState!;
    <section class="card plan-state" [attr.aria-labelledby]="'plan-state-title'" [attr.data-testid]="PLAN_TID.card" [attr.data-plan]="v.plan.code">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.layers" /></span>
        <div class="head-text"><h2 id="plan-state-title">{{ 'subscription.plans.title' | transloco }}</h2><div class="hint">{{ 'subscription.plans.hint' | transloco }}</div></div>
      </header>

      <ul class="inc" [attr.aria-label]="'subscription.plans.includes.label' | transloco">
        <li [attr.data-testid]="PLAN_TID.include('core')"><tui-icon icon="@tui.check" class="yes" />{{ 'subscription.plans.includes.core' | transloco }}</li>
        @if (ps.entitlements.learning) {
          <li [attr.data-testid]="PLAN_TID.include('learning')" [attr.data-source]="ps.entitlements.source.learning">
            <tui-icon icon="@tui.check" class="yes" />{{ 'subscription.plans.includes.learning' | transloco }}</li>
          @if (ps.entitlements.video) {
            <!-- protected video: the approved P2 wording (docs/design/copy/learning/claims.md; the Learning plan's feature line) -->
            <li [attr.data-testid]="PLAN_TID.include('video')" [attr.data-source]="ps.entitlements.source.video">
              <tui-icon icon="@tui.check" class="yes" />{{ 'subscription.plans.includes.video' | transloco }}</li>
          }
        } @else {
          <li class="no" [attr.data-testid]="PLAN_TID.include('learning')" data-source="none"><tui-icon icon="@tui.minus" class="noi" />{{ 'subscription.plans.includes.noLearning' | transloco }}</li>
        }
      </ul>

      @if (storage(); as s) {
        <div class="storage" [attr.data-level]="s.level" [attr.data-testid]="PLAN_TID.storage">
          <div class="s-head">
            <span class="s-title">{{ 'subscription.plans.storage.title' | transloco }}</span>
            <span class="s-used" [attr.data-testid]="PLAN_TID.storageText">{{ 'subscription.plans.storage.used' | transloco: { used: (s.usedBytes | storageSize), limit: (s.limitBytes | storageSize) } }}</span>
          </div>
          <progress tuiProgressBar size="s" [max]="s.limitBytes || 1" [value]="s.usedBytes" [class.warn]="s.level === 'warn'" [class.full]="s.level === 'full'"
                    [attr.aria-label]="'subscription.plans.storage.title' | transloco"></progress>
          <span class="s-split">
            @if (s.addonBytes > 0) { {{ 'subscription.plans.storage.split' | transloco: { base: (s.baseBytes | storageSize), extra: (s.addonBytes | storageSize) } }} }
            @else { {{ 'subscription.plans.storage.splitBase' | transloco: { base: (s.baseBytes | storageSize) } }} }
          </span>
          <span class="s-packs" [attr.data-testid]="PLAN_TID.packsInForce" [attr.data-packs]="s.packs">{{ 'subscription.plans.storage.packsLabel' | transloco }}: {{ s.packs | counted: 'packs' }}</span>
          <span class="s-hint">{{ 'subscription.plans.storage.hint' | transloco }}</span>
        </div>
      }

      @for (n of notes(); track n.key + $index) {
        <div class="notice" [class.warn]="n.tone === 'warn'" [class.bad]="n.tone === 'bad'" [class.ok]="n.tone === 'ok'" [attr.data-testid]="noteTid(n.key)" [attr.data-note]="n.key.split('.').pop()">
          <tui-icon [icon]="n.icon" />
          <span>{{ n.key | transloco: { date: (n.params['date'] | appDate), plan: (n.plan | l), packs: (n.packs | counted: 'packs') } }}</span>
        </div>
      }

      @if (actions().blocked; as b) {
        <div class="notice muted" role="status" [attr.data-testid]="PLAN_TID.changeBlocked" [attr.data-why]="b.why">
          <tui-icon [icon]="b.why === 'renewal_paid' ? '@tui.calendar-clock' : '@tui.info'" />
          <span>{{ 'subscription.plans.blocked.' + b.why | transloco: { date: (b.date | appDate) } }}</span>
        </div>
      }

      @if (actions().upgrade || actions().storage || actions().renewal) {
        <div class="actions">
          @if (actions().renewal && billing()) {
            <button tuiButton type="button" appearance="flat" iconStart="@tui.calendar-sync" [disabled]="!!store.busy()" (click)="actionsSvc.openRenewal(v, billing()!)"
                    [attr.data-testid]="PLAN_TID.renewal">{{ 'subscription.plans.actions.renewal' | transloco }}</button>
          }
          @if (actions().storage && billing()) {
            <button tuiButton type="button" [appearance]="actions().upgrade ? 'secondary' : 'accent'" iconStart="@tui.hard-drive-upload" [disabled]="!!store.busy()"
                    (click)="actionsSvc.openChange('storage', v, billing()!)" [attr.data-testid]="PLAN_TID.addStorage">{{ 'subscription.plans.actions.storage' | transloco }}</button>
          }
          @if (actions().upgrade && billing()) {
            <button tuiButton type="button" appearance="accent" iconStart="@tui.sparkles" [disabled]="!!store.busy()" (click)="actionsSvc.openChange('upgrade', v, billing()!)"
                    [attr.data-testid]="PLAN_TID.change">{{ 'subscription.plans.actions.upgrade' | transloco }}</button>
          }
        </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .plan-state { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .plan-state > .section-header { margin-block-end: 0; }
    .head-text { flex: 1 1 14rem; min-inline-size: 0; }
    .inc { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .inc li { display: flex; align-items: flex-start; gap: var(--ecms-space-2); color: var(--ecms-text); line-height: 1.5; }
    .inc li.no { color: var(--ecms-text-2); }
    .inc tui-icon { flex: none; font-size: 18px; margin-block-start: 2px; }
    .yes { color: var(--ecms-ok); }
    .noi { color: var(--ecms-text-3); }
    .storage { display: flex; flex-direction: column; gap: 6px; padding: var(--ecms-space-4); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .s-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--ecms-space-2); }
    .s-title { font-weight: 600; color: var(--ecms-text); }
    .s-used { color: var(--ecms-text); font-variant-numeric: tabular-nums; }
    progress.warn { color: var(--ecms-warn); }
    progress.full { color: var(--ecms-bad); }
    .s-split, .s-packs { color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .s-hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); line-height: 1.5; }
    .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--ecms-space-2); }
    @media (max-width: 599.98px) {
      .actions { flex-direction: column-reverse; align-items: stretch; }
      .actions > * { inline-size: 100%; }
    }
  `,
})
export class PlanStateCard {
  protected readonly PLAN_TID = PLAN_TID;
  protected readonly store = inject(CenterBillingStore);
  protected readonly actionsSvc = inject(SubscriptionActions);
  private readonly today = cairoToday();

  readonly view = input.required<CenterSubscriptionView>();
  /** the billing view (null while billing is off or loading: no change / renewal actions then) */
  readonly billing = input<SaasCenterBillingView | null>(null);

  protected readonly storage = computed(() => storageFacts(this.view().planState));
  protected readonly actions = computed(() => planActions(this.view(), this.billing(), this.today));
  protected readonly notes = computed(() => planNotes(this.view(), checkoutPlans(this.billing()), this.today));

  /** the grace's notes are `subscription-learning-grace` (T1's flows); the others `subscription-plan-note-<key>` */
  protected noteTid(key: string): string {
    const k = key.split('.').pop()!;
    return k === 'grace' || k === 'graceChosen' || k === 'graceTrial' || k === 'graceAtLeast' || k === 'graceAtLeastTrial' ? PLAN_TID.learningGrace : PLAN_TID.note(k);
  }
}
