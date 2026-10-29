import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiSkeleton, TuiSwitch } from '@taiga-ui/kit';
import { TID, canPayVendor, canRecordVendorBill, canSeeCosts, canSeeVendors, normalizeArabic, round2, type VendorSummary } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES } from '../acc-ui';
import { AccountingApi } from '../accounting-api';
import { AccNotLive } from '../acc-not-live';

/**
 * /accounting/vendors «الموردون وفواتيرهم» (ACC-2; acc:read or the vendor bills / payments): every vendor with what the
 * center owes it (2101), its open bills, the part overdue, its advances and its goods receipts not billed yet; a vendor's
 * page (/accounting/vendors/:id) holds its statement. «فاتورة مورد جديدة», «سداد مورد», the bills' and payments' lists and
 * «إضافة مورد» (the engine's inv-supplier form). Never a teacher-limited user.
 */
@Component({
  selector: 'ecms-acc-vendors-page',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiInput, TuiLabel, TuiNotification, TuiSkeleton, TuiSwitch, TuiTextfield,
    PageHeader, EmptyState, AccNotLive, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.acc.vendors">
      <ecms-page-header [title]="t('accounting.vendors.title')" [subtitle]="t('accounting.vendors.subtitle')">
        @if (canBill()) {
          <a tuiButton appearance="accent" size="s" iconStart="@tui.file-plus" routerLink="/accounting/vendor-bills/new" [attr.data-testid]="TID.acc.vendorsNewBill">
            {{ t('accounting.vendors.newBill') }}</a>
        }
        @if (canPay()) {
          <a tuiButton appearance="secondary" size="s" iconStart="@tui.banknote-arrow-up" routerLink="/accounting/vendor-payments/new" [attr.data-testid]="TID.acc.vendorsPay">
            {{ t('accounting.vendors.pay') }}</a>
        }
      </ecms-page-header>

      @if (!allowed()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else {
        @if (stage(); as st) { @if (st !== 'live') { <ecms-acc-not-live [stage]="st" /> } }
        <div class="links">
          <a tuiButton appearance="flat" size="s" iconStart="@tui.file-text" routerLink="/m/vendor-bill" [attr.data-testid]="TID.acc.vendorsBills">{{ t('accounting.vendors.bills') }}</a>
          <a tuiButton appearance="flat" size="s" iconStart="@tui.banknote-arrow-up" routerLink="/m/vendor-payment">{{ t('accounting.vendors.payments') }}</a>
          <a tuiButton appearance="flat" size="s" iconStart="@tui.hourglass" routerLink="/accounting/aging">{{ t('accounting.vendors.aging') }}</a>
          @if (canAddVendor()) {
            <a tuiButton appearance="flat" size="s" iconStart="@tui.user-plus" routerLink="/m/inv-supplier/new" [attr.data-testid]="TID.acc.vendorsAdd">{{ t('accounting.vendors.add') }}</a>
          }
        </div>

        @if (res.isLoading() && !list()) {
          <div class="card"><span class="sk" [tuiSkeleton]="true">—</span></div>
        } @else if (res.error() && !list()) {
          <div class="card"><div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div></div>
        } @else if (list(); as all) {
          <dl class="facts card" [attr.data-testid]="TID.acc.vendorsTotal">
            <div><dt>{{ t('accounting.vendors.owed') }}</dt><dd>{{ totals().balance | money }}</dd></div>
            <div><dt>{{ t('accounting.vendors.due') }}</dt><dd>{{ totals().due | money }}</dd></div>
            <div><dt>{{ t('accounting.vendors.overdue') }}</dt><dd [class.bad]="totals().overdue > 0">{{ totals().overdue | money }}</dd></div>
            <div><dt>{{ t('accounting.vendors.advances') }}</dt><dd>{{ totals().advance | money }}</dd></div>
            @if (costs()) { <div><dt>{{ t('accounting.vendors.unbilled') }}</dt><dd>{{ totals().unbilled | money }}</dd></div> }
          </dl>
          <div class="card">
            <div class="tools">
              <tui-textfield class="search" iconStart="@tui.search">
                <label tuiLabel>{{ t('accounting.vendors.search') }}</label>
                <input tuiInput name="q" autocomplete="off" [ngModel]="q()" (ngModelChange)="q.set($event)" [attr.data-testid]="TID.acc.vendorsSearch" />
              </tui-textfield>
              <label class="switch">
                <input tuiSwitch type="checkbox" size="s" name="archived" [ngModel]="archived()" (ngModelChange)="archived.set($event)" />
                {{ t('accounting.vendors.showArchived') }}
              </label>
            </div>
            @if (!all.length) {
              <ecms-empty-state icon="truck" [title]="t('accounting.vendors.empty')" [message]="t('accounting.vendors.emptyHint')" />
            } @else if (!shown().length) {
              <p class="muted">{{ t('accounting.vendors.noMatch') }}</p>
            } @else {
              <div class="table-wrap">
                <table class="rep">
                  <thead><tr>
                    <th>{{ t('accounting.vendors.vendor') }}</th><th class="hide-s">{{ t('accounting.vendors.phone') }}</th>
                    <th class="n">{{ t('accounting.vendors.balance') }}</th><th class="n hide-s">{{ t('accounting.vendors.openBills') }}</th>
                    <th class="n">{{ t('accounting.vendors.overdue') }}</th><th class="n hide-s">{{ t('accounting.vendors.advance') }}</th>
                    @if (costs()) { <th class="n hide-s">{{ t('accounting.vendors.unbilled') }}</th> }
                  </tr></thead>
                  <tbody>
                    @for (v of shown(); track v.id) {
                      <tr [attr.data-testid]="TID.acc.vendorRow(v.id)" [class.archived]="!v.active">
                        <td><a [routerLink]="['/accounting/vendors', v.id]"><bdi>{{ v.name }}</bdi></a>
                          @if (!v.active) { <small> · {{ t('accounting.vendors.archived') }}</small> }</td>
                        <td class="hide-s">@if (v.phone) { <bdi dir="ltr" class="num">{{ v.phone | phone }}</bdi> }</td>
                        <td class="n" [class.neg]="v.balance < 0">{{ v.balance | money }}</td>
                        <td class="n hide-s"><span class="num">{{ v.openBills | num }}</span> · {{ v.openAmount | money }}</td>
                        <td class="n" [class.bad]="v.overdue > 0">{{ v.overdue | money }}</td>
                        <td class="n hide-s">{{ v.advance | money }}</td>
                        @if (costs()) { <td class="n hide-s">{{ (v.unbilled ?? 0) | money }}</td> }
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <p class="muted small">{{ t('accounting.vendors.balanceHint') }}</p>
            }
          </div>
        }
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .links { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .tools { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); }
    .search { flex: 1 1 16rem; max-inline-size: 28rem; }
    .switch { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; }
    tr.archived td { color: var(--ecms-text-3); }
    .small { font-size: 12.5px; }
    @media (max-width: 599.98px) { .hide-s { display: none; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VendorsPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;

  readonly allowed = computed(() => canSeeVendors(this.auth.user()));
  readonly canBill = computed(() => canRecordVendorBill(this.auth.user()));
  readonly canPay = computed(() => canPayVendor(this.auth.user()));
  readonly canAddVendor = computed(() => this.auth.can('inv-supplier:create'));
  /** the goods receipts' value: report:finance only (canSeeCosts; the API sends null otherwise) */
  readonly costs = computed(() => canSeeCosts(this.auth.user()));

  protected readonly res = rxResource({ params: () => (this.allowed() ? true : undefined), stream: () => this.api.vendors() });
  readonly list = computed<VendorSummary[] | null>(() => (this.res.hasValue() ? this.res.value() : null));
  protected readonly settingsRes = rxResource({ params: () => (this.allowed() && this.auth.can('acc:read') ? true : undefined), stream: () => this.api.settings() });
  readonly stage = computed(() => (this.settingsRes.hasValue() ? this.settingsRes.value().stage : null));

  readonly q = signal('');
  readonly archived = signal(false);
  readonly shown = computed(() => {
    const q = normalizeArabic(this.q().trim());
    return (this.list() ?? []).filter((v) => (this.archived() || v.active || v.balance !== 0) && (!q || normalizeArabic(`${v.name} ${v.phone ?? ''}`).includes(q)));
  });
  readonly totals = computed(() => {
    const all = this.list() ?? [];
    const s = (k: 'balance' | 'due' | 'overdue' | 'advance') => round2(all.reduce((t, v) => t + v[k], 0));
    return { balance: s('balance'), due: s('due'), overdue: s('overdue'), advance: s('advance'), unbilled: round2(all.reduce((t, v) => t + (v.unbilled ?? 0), 0)) };
  });
}
