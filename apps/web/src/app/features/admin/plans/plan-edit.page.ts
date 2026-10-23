import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { FieldWidget } from '../../../engine/form/field';
import { FormShell } from '../../../engine/form/form-shell';
import { FormStore } from '../../../engine/form/form-store';
import { PLATFORM_SCOPE } from '../platform-api';
import { PlanPreview } from './plan-preview';
import { PlanPrices } from './plan-prices';
import { PlanPricesStore } from './plan-prices.store';
import { PlanLimits } from './plan-limits';
import { PlanEntitlementsEditor } from './plan-entitlements';

/**
 * Inside the plan's form shell: tells the page which plan id the record has (the prices load for it), and after a new
 * plan's first save moves the address from /plans/new to /plans/<id> (the engine only does that for /m/<model>/new).
 */
@Component({ selector: 'ecms-plan-form-bridge', template: '', changeDetection: ChangeDetectionStrategy.OnPush })
export class PlanFormBridge {
  readonly isNew = input(false);
  readonly planId = output<number | null>();
  private store = inject(FormStore);
  private router = inject(Router);

  constructor() {
    effect(() => {
      const id = this.store.recordId();
      untracked(() => {
        this.planId.emit(id);
        if (id !== null && this.isNew()) void this.router.navigate(['/plans', id], { replaceUrl: true });
      });
    });
  }
}

/**
 * /admin/plans/:id «الباقة» (docs/SAAS-DESIGN.md §5.6): the engine form of `saas-plan` (bilingual name and tagline,
 * the plan-features widget, trial days, public / highlighted / billable), a live preview of the /pricing card beside
 * it, what the plan includes «ما تشمله الباقة» (PlanEntitlementsEditor, Phase 10: «التعلّم», protected video), the
 * plan's limits «حدود الباقة» (PlanLimits, Phase 9), and the plan's prices with their history (PlanPrices). `new`
 * creates a plan. The code of an existing plan is read-only here: `founding`, `standard` (the Basic plan) and `learning`
 * are referenced by code (SAAS_PROTECTED_PLAN_CODES).
 */
@Component({
  selector: 'ecms-plan-edit-page',
  imports: [TranslocoPipe, FormShell, FieldWidget, PlanFormBridge, PlanPreview, PlanPrices, PlanLimits, PlanEntitlementsEditor],
  providers: [PLATFORM_SCOPE, PlanPricesStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-form-shell class="sectioned" model="saas-plan" [recordId]="key()">
      <ecms-plan-form-bridge [isNew]="isNew()" (planId)="onPlan($event)" />
      <div class="grid">
        <div class="main">
          <section class="section">
            <h2 class="section-title">{{ 'platform.plans.details' | transloco }}</h2>
            <div class="fields">
              <ecms-field name="code" [readonly]="!isNew()" />
              <ecms-field name="trialDays" />
              <ecms-field name="name" />
              <ecms-field name="tagline" />
              <ecms-field name="isPublic" />
              <ecms-field name="highlight" />
              <ecms-field name="billable" />
              <ecms-field name="sort" />
            </div>
          </section>
          <section class="section">
            <ecms-field name="features" />
          </section>
          <!-- Phase 10: «ما تشمله الباقة» (plans.entitlements) -->
          <section class="section"><ecms-plan-entitlements /></section>
          <!-- Phase 9 (L-C1): «حدود الباقة» -->
          <section class="section"><ecms-plan-limits /></section>
          @if (planId()) { <ecms-plan-prices /> }
        </div>
        <aside class="side"><div class="sticky"><ecms-plan-preview /></div></aside>
      </div>
    </ecms-form-shell>
  `,
  styles: `
    :host { display: block; --ecms-form-max: 1280px; }
    .grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(300px, 380px); gap: var(--ecms-space-4); align-items: start; }
    .main { display: flex; flex-direction: column; gap: var(--ecms-space-4); min-inline-size: 0; }
    .section { padding: var(--ecms-space-5); background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1); }
    .section-title { margin: 0 0 var(--ecms-space-4); font: var(--ecms-font-heading); color: var(--ecms-text); }
    .fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-4) var(--ecms-space-5); align-items: start; }
    .fields ecms-field.wide { grid-column: 1 / -1; }
    .sticky { position: sticky; inset-block-start: var(--ecms-space-4); }
    @media (max-width: 1023.98px) { .grid { grid-template-columns: minmax(0, 1fr); } .sticky { position: static; } }
    @media (max-width: 719.98px) { .fields { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 599.98px) { .section { padding: var(--ecms-space-4); } }
  `,
})
export class PlanEditPage {
  /** /plans/:id: 'new' or the plan id */
  readonly id = input<string | undefined>(undefined);
  /** FORM_OVERRIDES host (/m/saas-plan/:id, features/views.ts) */
  readonly recordId = input<string | undefined>(undefined);
  protected readonly key = computed(() => this.recordId() ?? this.id() ?? 'new');
  private prices = inject(PlanPricesStore);
  protected readonly planId = signal<number | null>(null);
  protected readonly isNew = computed(() => this.key() === 'new');

  protected onPlan(id: number | null): void {
    if (id === this.planId()) return;
    this.planId.set(id);
    void this.prices.load(id).catch(() => undefined);
  }
}
