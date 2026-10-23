import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { TuiButton, TuiHint, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiStatus } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { saasNetOf, type L, type SaasPeriod } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { FormStore } from '../../../engine/form/form-store';
import { ADMIN_TID } from '../admin-tid';
import { PlatformAccess } from '../platform-access';
import { PriceDialog, type PriceDialogData } from './price.dialog';
import { livePrice, type PriceRow } from './plan-pricing';
import { PlanPricesStore } from './plan-prices.store';
import { productCodeRequired, type PriceOwner } from './plan-catalog';

/**
 * «الأسعار» of a plan: the live price per period and the full price history (archived rows included). «إضافة سعر»
 * adds a row (PriceDialog): the API makes it the period's live price and archives the previous one (A1's hook keeps
 * one active price per period). A price is never edited in place (§4.4: subscriptions keep their price until an admin
 * migrates them); an archived price can be made live again («إعادة التفعيل», which archives the current one).
 * Phase 10: the same panel lists an add-on's prices per pack (PlanPricesStore.source); every price row of a plan but the
 * Basic one, and of every add-on, carries its own mediafish product code — a live row without one is marked.
 */
@Component({
  selector: 'ecms-plan-prices',
  imports: [TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiHint, TuiIcon, TuiStatus, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="section">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.tag" /></span>
        <div>
          <h2>{{ (isAddon() ? 'platform.addons.prices' : 'platform.plans.prices') | transloco }}</h2>
          <div class="hint">{{ (isAddon() ? 'platform.addons.pricesHint' : 'platform.plans.pricesHint') | transloco }}</div>
        </div>
        @if (canWrite()) {
          <div class="actions">
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" (click)="add()" [attr.data-testid]="TID.priceAdd">
              {{ 'platform.plans.addPrice' | transloco }}
            </button>
          </div>
        }
      </header>

      <div class="live">
        @for (p of periods; track p) {
          <div class="live-cell">
            <span class="live-label">{{ 'platform.subscription.period.' + p | transloco }}</span>
            @if (live(p); as row) {
              <span class="live-amount">{{ row.amountGross | money }}</span>
              <span class="live-net">{{ 'platform.plans.netHint' | transloco: { net: (net(row.amountGross) | money) } }}</span>
            } @else {
              <span class="live-none">{{ 'platform.plans.noPrice' | transloco }}</span>
            }
          </div>
        }
      </div>

      <h3 class="sub">{{ 'platform.plans.history' | transloco }}</h3>
      @if (!store.history().length) {
        <p class="muted">{{ 'platform.plans.noHistory' | transloco }}</p>
      } @else {
        <div class="table-wrap stack-sm">
          <table class="simple" [attr.data-testid]="TID.priceHistory">
            <thead>
              <tr>
                <th>{{ 'platform.plans.period' | transloco }}</th>
                <th>{{ 'platform.plans.amountGross' | transloco }}</th>
                <th>{{ 'platform.plans.net' | transloco }}</th>
                <th>{{ 'platform.plans.validFrom' | transloco }}</th>
                <th>{{ 'platform.plans.status' | transloco }}</th>
                <th>{{ 'platform.plans.odooCode' | transloco }}</th>
                @if (canWrite()) { <th><span class="sr-only">{{ 'common.actions' | transloco }}</span></th> }
              </tr>
            </thead>
            <tbody>
              @for (r of store.history(); track r.id) {
                <tr [class.archived]="!r.active">
                  <td class="c-period">{{ 'platform.subscription.period.' + r.period | transloco }}</td>
                  <td class="num c-amount">{{ r.amountGross | money }}</td>
                  <td class="num muted c-net">{{ net(r.amountGross) | money }}</td>
                  <td class="num c-from" [attr.data-label]="'platform.plans.validFrom' | transloco">{{ (r.validFrom | appDate) || '—' }}</td>
                  <td class="c-status">
                    @if (isLive(r)) { <span tuiBadge tuiStatus appearance="positive" size="s">{{ 'platform.plans.live' | transloco }}</span> }
                    @else { <span tuiBadge tuiStatus appearance="neutral" size="s">{{ 'platform.plans.archived' | transloco }}</span> }
                  </td>
                  <td class="c-odoo"><bdi dir="ltr" class="mono">{{ r.odooProductCode || '—' }}</bdi>
                    @if (!r.odooProductCode && r.active && codeRequired()) {
                      <span class="code-missing" role="note">{{ 'platform.plans.codeMissing' | transloco }}</span>
                    }
                  </td>
                  @if (canWrite()) {
                    <td class="actions c-actions">
                      <button tuiIconButton type="button" size="s" appearance="flat" [iconStart]="r.active ? '@tui.archive' : '@tui.archive-restore'"
                              [tuiHint]="(r.active ? 'common.archive' : 'platform.plans.reactivate') | transloco" [loading]="busy() === r.id"
                              (click)="setActive(r, !r.active)">{{ (r.active ? 'common.archive' : 'platform.plans.reactivate') | transloco }}</button>
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .section {
      padding: var(--ecms-space-5); background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1);
    }
    .live { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-3); }
    .live-cell { display: flex; flex-direction: column; gap: 2px; padding: var(--ecms-space-3) var(--ecms-space-4);
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .live-label { color: var(--ecms-text-2); font: var(--ecms-font-label); }
    .live-amount { font: var(--ecms-font-kpi); font-size: 24px; }
    .live-net, .live-none { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .sub { margin: var(--ecms-space-5) 0 var(--ecms-space-3); font: var(--ecms-font-subheading); font-weight: 600; }
    .muted { color: var(--ecms-text-3); }
    p.muted { margin: 0; }
    tr.archived td { color: var(--ecms-text-3); }
    .code-missing { display: block; color: var(--ecms-bad); font: var(--ecms-font-caption); }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    /* the visually hidden header text is positioned inside the scrolling table, never beside it (a phone would scroll sideways) */
    .table-wrap { position: relative; }
    @media (max-width: 599.98px) {
      .section { padding: var(--ecms-space-4); }
      .live { grid-template-columns: minmax(0, 1fr); }
      /* the history as one row-card per price:  period · amount · [archive] / valid from · status */
      .table-wrap.stack-sm {
        overflow: visible;
        table, tbody { display: block; }
        thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
        tbody tr {
          display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 4px var(--ecms-space-3);
          padding: 10px 4px; border-block-start: 1px solid var(--ecms-border);
        }
        tbody tr:first-child { border-block-start: 0; }
        td { display: block; padding: 0; border: 0; white-space: normal; min-inline-size: 0; }
        .c-net, .c-odoo { display: none; }
        .c-period { grid-column: 1; grid-row: 1; font-weight: 500; }
        .c-amount { grid-column: 2; grid-row: 1; justify-self: end; font-weight: 600; }
        .c-from { grid-column: 1; grid-row: 2; color: var(--ecms-text-2); font-size: 12px; }
        .c-status { grid-column: 2; grid-row: 2; justify-self: end; }
        .c-actions { grid-column: 3; grid-row: 1 / span 2; }
        td[data-label]::before { content: attr(data-label) ' '; color: var(--ecms-text-3); }
      }
    }
  `,
})
export class PlanPrices {
  /** the plan's name for the dialog title (the record form around this panel) */
  private form = inject(FormStore, { optional: true });
  protected readonly planName = computed(() => {
    const name = this.form?.values()['name'] as L | null | undefined;
    return (name && typeof name === 'object' ? this.i18n.l(name) : '') || this.form?.displayName() || '';
  });

  protected readonly TID = ADMIN_TID;
  protected readonly store = inject(PlanPricesStore);
  private models = inject(ModelApi);
  private dialogs = inject(EcmsDialogs);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private access = inject(PlatformAccess);
  private destroyRef = inject(DestroyRef);
  protected readonly periods: readonly SaasPeriod[] = ['month', 'year'];
  protected readonly busy = signal<number | null>(null);
  protected readonly canWrite = computed(() => this.access.can(`${this.store.source().model}:create`));
  protected readonly isAddon = computed(() => this.store.source().kind === 'addon');
  /** the plan's or add-on's code (the form's), for the product code a new price proposes */
  protected readonly owner = computed<PriceOwner>(() => ({ kind: this.store.source().kind, code: String(this.form?.values()['code'] ?? '') }));
  protected readonly codeRequired = computed(() => productCodeRequired(this.owner()));

  protected live(p: SaasPeriod): PriceRow | null {
    return livePrice(this.store.prices(), p);
  }
  protected isLive(r: PriceRow): boolean {
    return this.live(r.period)?.id === r.id;
  }
  protected net(gross: number): number {
    return saasNetOf(gross);
  }

  protected async add(): Promise<void> {
    const planId = this.store.planId();
    if (!planId) return;
    const created = await this.dialogs.open<PriceRow | null, PriceDialogData>(PriceDialog, {
      label: this.i18n.t(this.isAddon() ? 'platform.addons.newPrice' : 'platform.plans.newPrice'), size: 's', destroyRef: this.destroyRef,
      data: { planId, planName: this.planName(), period: 'month', source: this.store.source(), owner: this.owner() },
    });
    if (!created) return;
    this.toast.success(this.i18n.t('platform.plans.priceAdded'));
    await this.store.load();
  }

  /** Archive a price (the period then shows «تواصل معنا»), or make an archived one live again (the current one is archived). */
  protected async setActive(r: PriceRow, active: boolean): Promise<void> {
    const ok = await this.confirm.ask(active
      ? { title: this.i18n.t('platform.plans.reactivateTitle'), message: this.i18n.t('platform.plans.reactivateMessage'), icon: 'archive-restore',
          confirmText: this.i18n.t('platform.plans.reactivate') }
      : { title: this.i18n.t('platform.plans.archiveTitle'), message: this.i18n.t('platform.plans.archiveMessage'), icon: 'archive', danger: true,
          confirmText: this.i18n.t('common.archive') });
    if (!ok) return;
    this.busy.set(r.id);
    try {
      await firstValueFrom(this.models.bulk(this.store.source().model, { ids: [r.id], action: active ? 'unarchive' : 'archive' }));
      this.toast.success(this.i18n.t(active ? 'platform.plans.priceRestored' : 'platform.plans.priceArchived'));
      await this.store.load();
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(null);
    }
  }
}
