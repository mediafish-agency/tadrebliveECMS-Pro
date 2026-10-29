import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiNotification } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TID, cairoToday, canReadAccounts, canTransferCash, round2, type DailyCash } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES } from '../acc-ui';
import { AccountingApi } from '../accounting-api';
import { AccNotLive } from '../acc-not-live';

/**
 * /accounting/treasuries «الخزائن والورديات» (acc:read; «تحويل بين الخزائن» with cash:transfer): each treasury's balance now
 * (cash, reception drawers, banks, wallets) and their total, today's shifts (opened today: float, expected, counted, the
 * difference) with their reports, «كل الورديات» (the engine list), the cash book of a treasury.
 */
@Component({
  selector: 'ecms-acc-treasuries-page',
  imports: [RouterLink, TranslocoDirective, TuiButton, TuiNotification, TuiSkeleton, PageHeader, EmptyState, AccNotLive, ...I18N_PIPES],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.acc.treasuries">
      <ecms-page-header [title]="t('accounting.treasuries.title')" [subtitle]="t('accounting.treasuries.subtitle')">
        @if (canTransfer()) {
          <a tuiButton appearance="accent" size="s" iconStart="@tui.arrow-right-left" routerLink="/accounting/transfers/new" [attr.data-testid]="TID.acc.newTransfer">
            {{ t('accounting.transfer.new') }}</a>
        }
        <a tuiButton appearance="secondary" size="s" iconStart="@tui.list" routerLink="/m/cash-session" [attr.data-testid]="TID.acc.allShifts">{{ t('accounting.treasuries.allShifts') }}</a>
      </ecms-page-header>

      @if (!canRead()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else if (res.isLoading() && !data()) {
        <div class="card"><span class="sk" [tuiSkeleton]="true">—</span></div>
      } @else if (res.error() && !data()) {
        <div class="card"><div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div></div>
      } @else if (data(); as d) {
        @if (stage(); as st) { @if (st !== 'live') { <ecms-acc-not-live [stage]="st" /> } }
        <div class="tiles">
          @for (tr of d.treasuries; track tr.id) {
            <a class="tile" [routerLink]="['/accounting/reports']" [queryParams]="{ kind: 'cash-book', accountId: tr.id }" [attr.data-testid]="TID.acc.treasury(tr.id)">
              <span class="tile-kind">{{ t('accounting.treasuryKind.' + tr.kind) }}</span>
              <bdi class="tile-name">{{ tr.name }}</bdi>
              <strong class="tile-amount" [class.neg]="tr.balance < 0">{{ tr.balance | money }}</strong>
            </a>
          }
          <div class="tile total" [attr.data-testid]="TID.acc.cashTotal">
            <span class="tile-kind">{{ t('accounting.treasuries.total') }}</span>
            <strong class="tile-amount">{{ total() | money }}</strong>
          </div>
        </div>

        <div class="card">
          <h2 class="card-title">{{ t('accounting.treasuries.todayShifts') }}</h2>
          @if (!d.shifts.length) {
            <p class="muted">{{ t('accounting.treasuries.noShifts') }}</p>
          } @else {
            <div class="table-wrap">
              <table class="rep">
                <thead><tr><th>{{ t('accounting.shift.no') }}</th><th>{{ t('accounting.shift.drawer') }}</th><th>{{ t('accounting.shift.cashier') }}</th>
                  <th>{{ t('accounting.shift.state') }}</th><th class="n">{{ t('accounting.shift.float') }}</th><th class="n">{{ t('accounting.shift.expected') }}</th>
                  <th class="n">{{ t('accounting.shift.counted') }}</th><th class="n">{{ t('accounting.shift.variance') }}</th></tr></thead>
                <tbody>
                  @for (s of d.shifts; track s.shift.id) {
                    <tr [attr.data-testid]="TID.acc.openShift(s.shift.id)">
                      <td><a [routerLink]="['/accounting/shifts', s.shift.id]"><bdi dir="ltr" class="num">{{ s.shift.shiftNo }}</bdi></a></td>
                      <td><bdi>{{ s.shift.drawerName }}</bdi></td><td><bdi>{{ s.shift.userName }}</bdi></td>
                      <td>{{ t('accounting.shift.' + s.shift.state) }}</td>
                      <td class="n">{{ s.cash.openingFloat | money }}</td><td class="n">{{ s.cash.expected | money }}</td>
                      <td class="n">{{ s.shift.counted === null ? '—' : (s.shift.counted | money) }}</td>
                      <td class="n" [class.neg]="(s.shift.variance ?? 0) < 0" [class.pos]="(s.shift.variance ?? 0) > 0">{{ s.shift.variance === null ? '—' : (s.shift.variance | money) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
          <p class="muted links">
            <a routerLink="/accounting/reports" [queryParams]="{ kind: 'daily-cash' }">{{ t('accounting.treasuries.dailyCash') }}</a> ·
            <a routerLink="/m/cash-transfer">{{ t('accounting.treasuries.transfers') }}</a>
          </p>
        </div>
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 210px), 1fr)); gap: var(--ecms-space-3); }
    .tile { display: flex; flex-direction: column; gap: 4px; padding: var(--ecms-space-4); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-l);
      background: var(--ecms-surface); color: inherit; text-decoration: none; }
    a.tile:hover, a.tile:focus-visible { border-color: var(--ecms-signal); }
    .tile.total { background: var(--ecms-surface-2); }
    .tile-kind { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .tile-name { font-weight: 600; }
    .tile-amount { font-size: 20px; font-variant-numeric: tabular-nums; }
    .tile-amount.neg { color: var(--ecms-bad); }
    .links a { color: inherit; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TreasuriesPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  protected readonly TID = TID;

  readonly canRead = computed(() => canReadAccounts(this.auth.user()));
  readonly canTransfer = computed(() => canTransferCash(this.auth.user()));
  protected readonly res = rxResource({
    params: () => (this.canRead() ? { lang: this.i18n.lang() } : undefined),
    stream: () => this.api.report<DailyCash>('daily-cash', { date: cairoToday() }),
  });
  readonly data = computed(() => (this.res.hasValue() ? this.res.value() : null));
  readonly total = computed(() => round2((this.data()?.treasuries ?? []).reduce((s, t) => s + t.balance, 0)));
  /** «لم تبدأ الحسابات بعد»: the balances are the books' only until the go-live step */
  protected readonly settingsRes = rxResource({ params: () => (this.canRead() ? true : undefined), stream: () => this.api.settings() });
  readonly stage = computed(() => (this.settingsRes.hasValue() ? this.settingsRes.value().stage : null));
}
