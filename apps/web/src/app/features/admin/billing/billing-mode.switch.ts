import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import type { ApiError, SaasBillingMode, SaasBillingReadiness } from '@ecms/shared';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PlatformAccess } from '../platform-access';
import type { settingResource } from '../settings/setting-resource';
import { BillingApi } from './billing-api';
import { cartReadiness, modeSwitchRefusal, type ModeSwitchRefusal, type ReadinessKey } from './billing-view';

type BillingResource = ReturnType<typeof settingResource<'billing'>>;

/**
 * «طريقة دفع المراكز» — the `billing.mode` switch (cart payments, W2; docs/CART-PAYMENTS-PLAN.md §B.5, §F) inside the
 * platform billing settings section: the current mode in words, and one button to the other mode with a clear
 * confirmation of what it does. B4's rules, shown before the click where they can be:
 *  - invoice → cart needs «جاهزية الفوترة» `cart_api` and `cart_methods` (checked here when the member may run the
 *    checklist, `integrations:test`); every open invoice is voided (Odoo cancels or credits it);
 *  - cart → invoice cancels the live orders (drafts locally, the rest at Fawry first); while a payment is being checked
 *    it is refused — the console then offers to cancel those payments too (`force`), with a second confirmation.
 * A refusal (422 mode_switch_refused) is shown in Arabic with the readiness items or the count it names. The PUT sends
 * the stored value with the new mode only (the section's unsaved edits are saved first: the switch waits meanwhile).
 */
@Component({
  selector: 'ecms-billing-mode-switch',
  imports: [TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiLoader, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="mode" data-testid="admin-billing-mode" [attr.data-mode]="mode()">
      <h3 class="sub-title">{{ 'platform.settings.billing.mode.title' | transloco }}</h3>
      <div class="current">
        <span class="ico"><tui-icon [icon]="mode() === 'cart' ? '@tui.shopping-cart' : '@tui.receipt-text'" /></span>
        <span class="txt">
          <span class="name">{{ 'platform.settings.billing.mode.modes.' + mode() + '.name' | transloco }}</span>
          <span class="hint">{{ 'platform.settings.billing.mode.modes.' + mode() + '.hint' | transloco }}</span>
        </span>
      </div>

      @if (mode() === 'invoice') {
        <div class="ready" data-testid="admin-billing-mode-readiness">
          <span class="r-title">{{ 'platform.settings.billing.mode.readinessTitle' | transloco }}</span>
          @switch (readinessState()) {
            @case ('loading') { <tui-loader size="s" /> }
            @case ('forbidden') { <span class="muted">{{ 'platform.settings.billing.mode.readinessForbidden' | transloco }}</span> }
            @case ('error') { <span class="muted">{{ 'platform.settings.billing.mode.readinessError' | transloco }}</span> }
            @case ('ready') {
              <ul class="items">
                @for (k of cartKeys; track k) {
                  @let ok = !cart().failed.includes(k);
                  <li [attr.data-ok]="ok" [attr.data-key]="k">
                    <tui-icon [icon]="ok ? '@tui.circle-check' : '@tui.circle-x'" />
                    <span>{{ 'platform.billing.readiness.items.' + k | transloco }}</span>
                    @if (detail(k); as d) { <bdi dir="ltr" class="mono">{{ d }}</bdi> }
                  </li>
                }
              </ul>
            }
          }
          @if (canCheck()) {
            <button tuiButton type="button" size="xs" appearance="flat" iconStart="@tui.refresh-cw" (click)="check()" [disabled]="readinessState() === 'loading'">
              {{ 'platform.settings.billing.mode.recheck' | transloco }}</button>
          }
        </div>
      }

      @if (refusal(); as r) {
        <div class="notice bad" role="alert" data-testid="admin-billing-mode-refused">
          <tui-icon icon="@tui.shield-alert" />
          <span>{{ 'platform.settings.billing.mode.refused.' + r.why | transloco }}
            @if (r.failed.length) { @for (k of r.failed; track k; let last = $last) { «{{ 'platform.billing.readiness.items.' + k | transloco }}»@if (!last) {، } } }
            @if (r.count !== null) { {{ 'platform.settings.billing.mode.count' | transloco: { n: (r.count | num) } }} }</span>
        </div>
      }

      @if (canEdit()) {
        <div class="actions">
          @if (mode() === 'invoice') {
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.shopping-cart" [loading]="busy()"
                    [disabled]="locked() || (canCheck() && readinessState() === 'ready' && !cart().ready)" (click)="switchTo('cart')"
                    data-testid="admin-billing-mode-to-cart">{{ 'platform.settings.billing.mode.toCart' | transloco }}</button>
          } @else {
            <button tuiButton type="button" size="s" appearance="secondary-destructive" iconStart="@tui.receipt-text" [loading]="busy()" [disabled]="locked()"
                    (click)="switchTo('invoice')" data-testid="admin-billing-mode-to-invoice">{{ 'platform.settings.billing.mode.toInvoice' | transloco }}</button>
          }
          @if (locked()) { <span class="muted small">{{ 'platform.settings.billing.mode.saveFirst' | transloco }}</span> }
        </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .mode { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .sub-title { margin: 0; }
    .current { display: flex; align-items: flex-start; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4);
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .ico { flex: none; display: grid; place-items: center; inline-size: 32px; block-size: 32px; border-radius: var(--ecms-radius-s); background: var(--ecms-surface-2);
      tui-icon { font-size: 18px; color: var(--ecms-text-2); } }
    .txt { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .name { font-weight: 600; color: var(--ecms-text); }
    .hint { color: var(--ecms-text-2); font-size: 13px; line-height: 1.5; }
    .ready { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-4); }
    .r-title { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .items { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-4); }
    .items li { display: inline-flex; align-items: center; gap: 6px; tui-icon { font-size: 16px; } }
    .items li[data-ok='true'] tui-icon { color: var(--ecms-ok); }
    .items li[data-ok='false'] tui-icon { color: var(--ecms-bad); }
    .mono { font-family: ui-monospace, monospace; font-size: 12px; color: var(--ecms-text-3); }
    .muted { color: var(--ecms-text-3); }
    .small { font: var(--ecms-font-caption); }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); }
    /* Taiga's negative red on the secondary fill is 4.1:1: the theme's «bad» text colour keeps 4.5:1 (axe color-contrast) */
    [tuiButton][data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
  `,
})
export class BillingModeSwitch {
  readonly res = input.required<BillingResource>();
  /** the member may change platform settings */
  readonly canEdit = input(false);
  /** the section has unsaved edits: they are saved first */
  readonly locked = input(false);

  protected readonly cartKeys = ['cart_api', 'cart_methods'] as const;
  private api = inject(BillingApi);
  private access = inject(PlatformAccess);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);

  protected readonly mode = computed<SaasBillingMode>(() => this.res().value()?.mode ?? 'invoice');
  protected readonly canCheck = computed(() => this.access.can('integrations:test'));
  readonly readiness = signal<SaasBillingReadiness | null>(null);
  readonly readinessState = signal<'idle' | 'loading' | 'ready' | 'error' | 'forbidden'>('idle');
  protected readonly cart = computed(() => cartReadiness(this.readiness()));
  readonly refusal = signal<{ why: ModeSwitchRefusal; failed: ReadinessKey[]; count: number | null } | null>(null);
  readonly busy = signal(false);

  constructor() {
    // the cart's readiness is shown before the switch to cart (once per section load)
    effect(() => {
      const m = this.mode();
      const v = this.res().value();
      if (!v || m !== 'invoice') return;
      untracked(() => {
        if (this.readinessState() === 'idle') void this.check();
      });
    });
  }

  async check(): Promise<void> {
    if (!this.canCheck()) {
      this.readinessState.set('forbidden');
      return;
    }
    this.readinessState.set('loading');
    try {
      this.readiness.set(await firstValueFrom(this.api.readiness()));
      this.readinessState.set('ready');
    } catch {
      this.readinessState.set('error');
    }
  }

  protected detail(k: ReadinessKey): string | null {
    return this.readiness()?.items.find((i) => i.key === k)?.detail ?? null;
  }

  async switchTo(target: SaasBillingMode, force = false): Promise<void> {
    const r = this.res();
    const v = r.value();
    if (!v || this.busy() || v.mode === target) return;
    if (!force) {
      const ok = await this.confirm.ask({
        title: this.i18n.t(`platform.settings.billing.mode.confirm.${target}.title`), message: this.i18n.t(`platform.settings.billing.mode.confirm.${target}.message`),
        confirmText: this.i18n.t(`platform.settings.billing.mode.confirm.${target}.ok`), icon: target === 'cart' ? 'shopping-cart' : 'receipt-text',
        danger: target === 'invoice', confirmTestId: 'admin-billing-mode-confirm',
      });
      if (!ok) return;
    }
    this.busy.set(true);
    this.refusal.set(null);
    try {
      const dto = await firstValueFrom(this.api.switchMode({ ...v, mode: target }, r.version() ?? 0, force));
      r.value.set(dto.value);
      r.version.set(dto.version);
      r.updatedAt.set(dto.updatedAt);
      this.toast.success(this.i18n.t(`platform.settings.billing.mode.switched.${target}`));
      if (target === 'cart') this.readinessState.set('idle');
    } catch (e) {
      const refused = modeSwitchRefusal(e);
      const status = (e as { status?: number }).status;
      if (refused?.why === 'attempt_live' && !force) {
        this.busy.set(false);
        const again = await this.confirm.ask({
          title: this.i18n.t('platform.settings.billing.mode.force.title'),
          message: this.i18n.t('platform.settings.billing.mode.force.message', { n: refused.count ?? 1 }),
          confirmText: this.i18n.t('platform.settings.billing.mode.force.ok'), danger: true, icon: 'circle-x', confirmTestId: 'admin-billing-mode-force',
        });
        if (again) return this.switchTo(target, true);
        this.refusal.set(refused);
        return;
      }
      if (refused) this.refusal.set(refused);
      else if (status === 409) {
        this.toast.error(e, 'platform.settings.conflict');
        await r.load();
      } else this.toast.error(e, (e as { error?: Partial<ApiError> }).error?.code === 'billing_unavailable' ? 'platform.billing.errors.billing_unavailable' : 'errors.generic');
    } finally {
      this.busy.set(false);
    }
  }
}
