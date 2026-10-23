import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSwitch } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { LIMIT_DEFAULTS, PLAN_ENTITLEMENT_LABELS, readPlanEntitlements, type PlanEntitlementKey } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LabelPipe } from '../../../core/i18n/pipes';
import { FormStore } from '../../../engine/form/form-store';
import { PlatformAccess } from '../platform-access';
import { formatLimit } from '../limits/limits.model';
import { includedStorage, setEntitlement } from './plan-catalog';

/** Test ids of the plan page's «ما تشمله الباقة» (Phase 10; the e2e suite e2e/admin-plans.spec.ts uses them). */
export const PLAN_ENT_TID = {
  section: 'plan-entitlements',
  key: (k: PlanEntitlementKey) => `plan-entitlement-${k}`,
} as const;

/**
 * Phase 10 — the plan page's «ما تشمله الباقة» (plans.entitlements, saas-plans.ts D1): «التعلّم» (courses, lessons,
 * quizzes, the learner area) and «الفيديو المحمي» (only with «التعلّم»: turning «التعلّم» off takes it with it). Edits
 * the engine form's `entitlements` json field (FormStore, inside <ecms-form-shell>), saved with the plan; the plan hook
 * checks it again (checkPlanEntitlements). A plan's entitlements decide who has «التعلّم» only while Settings ›
 * «التعلّم» › «حسب الباقة» is on; until then the platform setting alone does (the hint says so, with the link for those
 * who may change it). The learning storage the plan includes is its «حدود الباقة» value (below).
 */
@Component({
  selector: 'ecms-plan-entitlements',
  imports: [RouterLink, TranslocoPipe, LabelPipe, TuiIcon, TuiSwitch],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section [attr.data-testid]="TID.section">
      <h2 class="section-title">{{ 'platform.plans.entitlements.title' | transloco }}</h2>
      <p class="hint">{{ 'platform.plans.entitlements.hint' | transloco }}</p>
      <div class="rows">
        @for (k of keys; track k) {
          <label class="switch-row" [class.on]="value()[k]" [class.off]="k === 'video' && !value().learning">
            <input tuiSwitch type="checkbox" [checked]="value()[k]" [disabled]="!writable() || (k === 'video' && !value().learning)"
                   (change)="toggle(k, $any($event.target).checked)" [attr.data-testid]="TID.key(k)" />
            <span class="sw-text">
              <span class="sw-title">{{ labels[k] | l }}</span>
              <span class="sw-hint">
                @if (k === 'learning') {
                  @if (value().learning) { {{ 'platform.plans.entitlements.learningOn' | transloco: { size: storage() } }} }
                  @else { {{ 'platform.plans.entitlements.learningOff' | transloco }} }
                } @else {
                  @if (!value().learning) { {{ 'platform.plans.entitlements.videoNeedsLearning' | transloco }} }
                  @else if (value().video) { {{ 'platform.plans.entitlements.videoOn' | transloco }} }
                  @else { {{ 'platform.plans.entitlements.videoOff' | transloco }} }
                }
              </span>
            </span>
          </label>
        }
      </div>
      <p class="note"><tui-icon icon="@tui.info" />
        <span>{{ 'platform.plans.entitlements.byPlanNote' | transloco }}
          @if (canSettings()) { <a routerLink="/settings/learning" class="link">{{ 'platform.plans.entitlements.byPlanLink' | transloco }}</a> }
        </span>
      </p>
    </section>
  `,
  styles: `
    .section-title { margin: 0 0 var(--ecms-space-2); font: var(--ecms-font-heading); color: var(--ecms-text); }
    .hint { margin: 0 0 var(--ecms-space-4); color: var(--ecms-text-2); line-height: 1.6; }
    .rows { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-3); }
    .switch-row {
      display: flex; align-items: flex-start; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4); cursor: pointer;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m);
      &.on { border-color: var(--ecms-ink); box-shadow: inset 0 0 0 1px var(--ecms-ink); }
      &.off { cursor: default; }
      input { flex: none; margin-block-start: 2px; }
    }
    .sw-text { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .sw-title { font-weight: 600; color: var(--ecms-text); }
    .sw-hint { color: var(--ecms-text-2); font-size: 13px; line-height: 1.5; }
    .note { display: flex; align-items: flex-start; gap: 6px; margin: var(--ecms-space-4) 0 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.6;
      tui-icon { flex: none; font-size: 14px; margin-block-start: 3px; } }
    .link { margin-inline-start: 4px; color: var(--ecms-link); font-weight: 500; text-decoration: none; } .link:hover { text-decoration: underline; }
    @media (max-width: 719.98px) { .rows { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class PlanEntitlementsEditor {
  protected readonly TID = PLAN_ENT_TID;
  protected readonly keys = ['learning', 'video'] as const;
  protected readonly labels = PLAN_ENTITLEMENT_LABELS;
  private store = inject(FormStore);
  private i18n = inject(I18nService);
  private access = inject(PlatformAccess);
  protected readonly writable = computed(() => this.store.canWrite());
  protected readonly canSettings = computed(() => this.access.can('settings:platform'));
  protected readonly value = computed(() => readPlanEntitlements(this.store.values()['entitlements']));
  /** «5 جيجابايت»: the plan's own learning storage, else the default */
  protected readonly storage = computed(() => {
    const v = this.store.values();
    const bytes = includedStorage({ learning: true }, v['limits'], LIMIT_DEFAULTS.learningStorageBytes) ?? LIMIT_DEFAULTS.learningStorageBytes;
    return formatLimit('learningStorageBytes', bytes, this.i18n.lang());
  });

  protected toggle(k: PlanEntitlementKey, on: boolean): void {
    if (!this.writable()) return;
    this.store.setValue('entitlements', setEntitlement(this.store.values()['entitlements'], k, on));
  }
}
