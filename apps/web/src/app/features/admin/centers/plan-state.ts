import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiProgress, TuiStatus } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { cairoToday, type PlanEntitlementKey, type SaasConsolePlanState } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { formatLimit } from '../limits/limits.model';
import { graceStatus, packRows, storageMeter } from './subscription-view';

/** Test ids of the panel's «الباقة وما تشمله» (e2e/admin-plans.spec.ts). */
export const PLAN_STATE_TID = {
  section: 'subscription-plan-state',
  entitlement: (k: PlanEntitlementKey) => `plan-state-${k}`,
  grace: 'plan-state-grace',
  pending: 'plan-state-pending',
  next: 'plan-state-next',
  storage: 'plan-state-storage',
  pack: (code: string) => `plan-state-pack-${code}`,
} as const;

/**
 * Phase 10 — the center page's «الباقة وما تشمله» inside «اشتراك المركز» (SaasSubscriptionDto.planState, B1): what the
 * center has now («التعلّم» / «الفيديو المحمي» and where it comes from — the plan, a paid plan whose day came, or
 * «يستمر التعلّم حتى» the grace), a paid period of another plan starting later, the plan the next renewal bills, the
 * packs (in force, at the renewal, paid ahead) and the learning storage (used of the limit: the plan's or the center's
 * own base + the packs). Read-only: the overrides change it.
 */
@Component({
  selector: 'ecms-plan-state',
  imports: [TranslocoPipe, TuiBadge, TuiIcon, TuiProgress, TuiStatus, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let ps = state();
    <section class="plan-state" [attr.data-testid]="TID.section" aria-labelledby="plan-state-title">
      <h3 class="ps-title" id="plan-state-title">{{ 'platform.subscription.planState.title' | transloco }}</h3>
      <ul class="ents">
        @for (k of keys; track k) {
          @let src = ps.entitlements.source[k];
          <li class="ent" [class.on]="ps.entitlements[k]" [attr.data-testid]="TID.entitlement(k)" [attr.data-source]="src">
            <tui-icon [icon]="ps.entitlements[k] ? '@tui.circle-check' : '@tui.circle-minus'" />
            <span class="ent-text">
              <span class="ent-name">{{ 'platform.subscription.planState.ent.' + k | transloco }}</span>
              <span class="ent-src">
                @if (src === 'grace') { {{ 'platform.subscription.planState.source.grace' | transloco: { date: (ps.entitlements.graceUntil | appDate) } }} }
                @else { {{ 'platform.subscription.planState.source.' + src | transloco }} }
              </span>
            </span>
          </li>
        }
      </ul>
      <dl class="kv">
        @if (grace(); as g) {
          <dt>{{ 'platform.subscription.planState.grace' | transloco }}</dt>
          <dd [attr.data-testid]="TID.grace" [attr.data-grace]="g.key">
            @if (g.key === 'running') { {{ g.date | appDate }} } @else { {{ 'platform.subscription.planState.graceEnded' | transloco: { date: (g.date | appDate) } }} }
          </dd>
        }
        @if (ps.pendingPlan; as p) {
          <dt>{{ 'platform.subscription.planState.pending' | transloco }}</dt>
          <dd [attr.data-testid]="TID.pending">{{ 'platform.subscription.planState.pendingValue' | transloco: { plan: (p.name | l), date: (p.from | appDate) } }}</dd>
        }
        @if (ps.nextPlan; as n) {
          <dt>{{ 'platform.subscription.planState.next' | transloco }}</dt>
          <dd [attr.data-testid]="TID.next">{{ n.name | l }}</dd>
        }
        @if (ps.learningStorage; as st) {
          <dt>{{ 'platform.subscription.planState.storage' | transloco }}</dt>
          <dd class="storage" [attr.data-testid]="TID.storage" [attr.data-over]="meter()?.over || null">
            <span>{{ 'platform.subscription.planState.storageValue' | transloco: { used: bytes(st.usedBytes), limit: bytes(st.limitBytes) } }}</span>
            @if (meter(); as m) {
              <progress tuiProgressBar size="s" [max]="100" [value]="m.pct" [class.over]="m.over"
                        [attr.aria-label]="'platform.subscription.planState.storage' | transloco"></progress>
            }
            <small class="muted">
              @if (st.addonBytes > 0) { {{ 'platform.subscription.planState.storageSplit' | transloco: { base: bytes(st.baseBytes), packs: bytes(st.addonBytes) } }} }
              @else { {{ 'platform.subscription.planState.storageBase' | transloco: { base: bytes(st.baseBytes) } }} }
            </small>
            @if (meter()?.over) { <span tuiBadge tuiStatus appearance="warning" size="s">{{ 'platform.subscription.planState.over' | transloco }}</span> }
          </dd>
        }
      </dl>
      @if (packs().length) {
        <h4 class="packs-title">{{ 'platform.subscription.planState.packs' | transloco }}</h4>
        <ul class="packs">
          @for (r of packs(); track r.code) {
            <li [attr.data-testid]="TID.pack(r.code)" [attr.data-quantity]="r.quantity" [attr.data-renewal]="r.renewal">
              <span class="pk-name">{{ r.name | l }}</span>
              <span class="pk-q">{{ 'platform.subscription.planState.packsNow' | transloco: { n: (r.quantity | num) } }}</span>
              @if (r.renewal !== r.quantity) {
                <span class="pk-r">{{ 'platform.subscription.planState.packsRenewal' | transloco: { n: (r.renewal | num) } }}</span>
              }
              @if (r.pending !== null && r.pendingFrom) {
                <span class="pk-p">{{ 'platform.subscription.planState.packsPending' | transloco: { n: (r.pending | num), date: (r.pendingFrom | appDate) } }}</span>
              }
            </li>
          }
        </ul>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .plan-state { display: flex; flex-direction: column; gap: var(--ecms-space-3); padding: var(--ecms-space-4); margin-block-end: var(--ecms-space-4);
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .ps-title { margin: 0; font: var(--ecms-font-subheading); font-weight: 600; }
    .ents { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-2); }
    .ent { display: flex; align-items: flex-start; gap: var(--ecms-space-2); color: var(--ecms-text-2); }
    .ent tui-icon { flex: none; font-size: 18px; color: var(--ecms-text-3); margin-block-start: 1px; }
    .ent.on tui-icon { color: var(--ecms-ok); }
    .ent-text { display: flex; flex-direction: column; min-inline-size: 0; }
    .ent-name { color: var(--ecms-text); font-weight: 500; }
    .ent-src { font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .kv { margin: 0; }
    .storage { display: flex; flex-direction: column; gap: 4px; align-items: stretch; }
    .storage progress { inline-size: 100%; max-inline-size: 320px; }
    .muted { color: var(--ecms-text-3); }
    .packs-title { margin: 0; font-weight: 600; font-size: 14px; }
    .packs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .packs li { display: flex; flex-wrap: wrap; gap: 4px var(--ecms-space-3); align-items: baseline; padding-block: 4px; border-block-start: 1px solid var(--ecms-border); }
    .packs li:first-child { border-block-start: 0; }
    .pk-name { font-weight: 500; color: var(--ecms-text); }
    .pk-q { color: var(--ecms-text); }
    .pk-r, .pk-p { color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    @media (max-width: 599.98px) { .ents { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class PlanStatePanel {
  readonly state = input.required<SaasConsolePlanState>();
  protected readonly TID = PLAN_STATE_TID;
  protected readonly keys = ['learning', 'video'] as const;
  private i18n = inject(I18nService);
  protected readonly grace = computed(() => graceStatus(this.state(), cairoToday()));
  protected readonly packs = computed(() => packRows(this.state()));
  protected readonly meter = computed(() => storageMeter(this.state()));

  /** «1.25 جيجابايت» in the reader's language */
  protected bytes(n: number): string {
    return formatLimit('learningStorageBytes', n, this.i18n.lang());
  }
}
