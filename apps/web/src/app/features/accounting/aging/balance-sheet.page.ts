import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDropdown, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputDate, TuiSkeleton } from '@taiga-ui/kit';
import { TID, addDays, cairoToday, canReadAccounts, type AccReportQuery, type BalanceSheet, type BalanceSheetRow } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES } from '../acc-ui';
import { AccountingApi, saveBlob } from '../accounting-api';

/**
 * /accounting/balance-sheet «الميزانية» (ACC-2; acc:read): the assets, the liabilities and the equity as of a date (and,
 * optionally, a comparison date) from the same ledger; the revenue and expenses not closed yet show in equity as this
 * fiscal year's result and the earlier years'. Assets = liabilities + equity (said on the page). An account opens its
 * ledger; «تصدير Excel» and «طباعة».
 */
@Component({
  selector: 'ecms-acc-balance-sheet-page',
  imports: [
    FormsModule, NgTemplateOutlet, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiCalendar, TuiDropdown, TuiInputDate, TuiLabel, TuiNotification,
    TuiSkeleton, TuiTextfield, PageHeader, EmptyState, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.acc.balanceSheet">
      <ecms-page-header [title]="t('accounting.bs.title')" [subtitle]="t('accounting.bs.subtitle')">
        @if (canRead() && sheet()) {
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.file-spreadsheet" class="no-print" [loading]="exporting()" (click)="exportXlsx()"
                  [attr.data-testid]="TID.acc.bsExport">{{ t('accounting.common.export') }}</button>
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.printer" class="no-print" (click)="print()" [attr.data-testid]="TID.acc.bsPrint">
            {{ t('accounting.common.print') }}</button>
        }
      </ecms-page-header>

      @if (!canRead()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else {
        <form class="filters card no-print" (submit)="$event.preventDefault(); apply()">
          <tui-textfield>
            <label tuiLabel>{{ t('accounting.bs.asOf') }}</label>
            <input tuiInputDate name="date" [(ngModel)]="dateDraft" [attr.data-testid]="TID.acc.bsDate" />
            <tui-calendar *tuiDropdown />
          </tui-textfield>
          <tui-textfield>
            <label tuiLabel>{{ t('accounting.bs.compare') }}</label>
            <input tuiInputDate name="compare" [(ngModel)]="compareDraft" [attr.data-testid]="TID.acc.bsCompare" />
            <tui-calendar *tuiDropdown />
          </tui-textfield>
          <button tuiButton type="submit" appearance="secondary" size="m" iconStart="@tui.filter" [attr.data-testid]="TID.acc.bsApply">{{ t('accounting.reports.apply') }}</button>
        </form>
        <div class="card report">
          @if (res.isLoading() && !sheet()) {
            <span class="sk" [tuiSkeleton]="true">—</span>
          } @else if (res.error() && !sheet()) {
            <div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div>
          } @else if (sheet(); as s) {
            <h2 class="print-title">{{ t('accounting.bs.title') }} — {{ s.asOf | appDate }}</h2>
            <p class="state" [class.ok]="s.balanced" [class.bad]="!s.balanced" [attr.data-testid]="TID.acc.bsBalanced">
              {{ s.balanced ? t('accounting.bs.balanced') : t('accounting.bs.unbalanced') }}</p>
            <div class="table-wrap">
              <table class="rep">
                <thead><tr><th>{{ t('accounting.common.account') }}</th><th class="n">{{ s.asOf | appDate }}</th>
                  @if (s.compareTo) { <th class="n">{{ s.compareTo | appDate }}</th> }</tr></thead>
                <tbody>
                  <ng-container *ngTemplateOutlet="part; context: { $implicit: s.assets, title: t('accounting.bs.assets'), key: 'assets', total: s.totals.assets, compare: s.totals.compareAssets, s }" />
                  <ng-container *ngTemplateOutlet="part; context: { $implicit: s.liabilities, title: t('accounting.bs.liabilities'), key: 'liabilities', total: s.totals.liabilities, compare: s.totals.compareLiabilities, s }" />
                  <ng-container *ngTemplateOutlet="part; context: { $implicit: s.equity, title: t('accounting.bs.equity'), key: 'equity', total: s.totals.equity, compare: s.totals.compareEquity, s }" />
                </tbody>
                <tfoot><tr [attr.data-testid]="TID.acc.bsTotal('liabilitiesAndEquity')">
                  <th>{{ t('accounting.bs.liabilitiesAndEquity') }}</th><th class="n">{{ s.totals.liabilitiesAndEquity | money }}</th>
                  @if (s.compareTo) { <th class="n">{{ (s.totals.compareLiabilitiesAndEquity ?? 0) | money }}</th> }
                </tr></tfoot>
              </table>
            </div>
            <p class="muted small">{{ t('accounting.bs.hint', { fy: (s.fiscalYearStart | appDate) }) }}</p>
          }
        </div>
      }

      <ng-template #part let-rows let-title="title" let-key="key" let-total="total" let-compare="compare" let-s="s">
        <ng-container *transloco="let t">
          <tr class="head"><td [attr.colspan]="s.compareTo ? 3 : 2">{{ title }}</td></tr>
          @for (r of asRows(rows); track r.accountId ?? r.key) {
            <tr [class.group]="r.isGroup" [class.result]="!!r.key" [attr.data-testid]="TID.acc.bsRow(r.key ?? r.code)">
              <td [style.padding-inline-start.px]="8 + r.depth * 14">
                @if (r.key) { <span [attr.data-testid]="TID.acc.bsResult">{{ r.name }}</span> }
                @else {
                  <bdi dir="ltr" class="num code">{{ r.code }}</bdi>&ngsp;
                  @if (r.isGroup || !r.accountId) { <bdi>{{ r.name }}</bdi> } @else {
                    <a routerLink="/accounting/reports" [queryParams]="{ kind: 'ledger', accountId: r.accountId, from: fyOf(s), to: s.asOf }"><bdi>{{ r.name }}</bdi></a>
                  }
                }
              </td>
              <td class="n" [class.neg]="r.amount < 0">{{ r.amount | money }}</td>
              @if (s.compareTo) { <td class="n" [class.neg]="(r.compare ?? 0) < 0">{{ (r.compare ?? 0) | money }}</td> }
            </tr>
          }
          <tr class="total" [attr.data-testid]="TID.acc.bsTotal(key)"><th>{{ t('accounting.bs.total.' + key) }}</th><td class="n">{{ total | money }}</td>
            @if (s.compareTo) { <td class="n">{{ (compare ?? 0) | money }}</td> }</tr>
        </ng-container>
      </ng-template>
    </section>
  `,
  styles: [ACC_STYLES, `
    .filters { flex-direction: row; flex-wrap: wrap; align-items: flex-end; gap: var(--ecms-space-3); }
    .filters tui-textfield { inline-size: 12rem; }
    .state { margin: 0; font-weight: 700; }
    .code { color: var(--ecms-text-2); }
    .rep tr.group td { font-weight: 600; }
    .rep tr.result td { font-style: italic; }
    .small { font-size: 12.5px; }
    .print-title { margin: 0; font: var(--ecms-font-heading); }
    @media (max-width: 599.98px) { .filters tui-textfield { inline-size: 100%; } }
    @media print { .report { border: none; padding: 0; } .rep { font-size: 11px; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BalanceSheetPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private toast = inject(Toast);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;
  private readonly today = cairoToday();

  readonly canRead = computed(() => canReadAccounts(this.auth.user()));
  protected dateDraft: string | null = this.today;
  protected compareDraft: string | null = null;
  private readonly applied = signal<{ date: string; compare: string | null }>({ date: this.today, compare: null });
  private readonly query = computed<AccReportQuery>(() => ({ date: this.applied().date, ...(this.applied().compare ? { compare: this.applied().compare! } : {}) }));
  protected readonly res = rxResource({
    params: () => (this.canRead() ? { q: this.query(), lang: this.i18n.lang() } : undefined),
    stream: ({ params }) => this.api.report<BalanceSheet>('balance-sheet', params.q),
  });
  readonly sheet = computed(() => (this.res.hasValue() ? this.res.value() : null));

  protected asRows = (x: unknown) => x as BalanceSheetRow[];
  /** a ledger link's period: from the fiscal year's start (at most a year back) to the date */
  protected fyOf = (s: BalanceSheet) => (s.fiscalYearStart < addDays(s.asOf, -366) ? addDays(s.asOf, -366) : s.fiscalYearStart);

  apply() {
    const date = this.dateDraft ?? this.today;
    this.applied.set({ date: date > this.today ? this.today : date, compare: this.compareDraft && this.compareDraft !== date ? this.compareDraft : null });
  }

  readonly exporting = signal(false);
  async exportXlsx() {
    if (this.exporting()) return;
    this.exporting.set(true);
    try {
      saveBlob(await firstValueFrom(this.api.exportReport('balance-sheet', this.query())));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.exporting.set(false);
    }
  }

  print() {
    window.print();
  }
}
