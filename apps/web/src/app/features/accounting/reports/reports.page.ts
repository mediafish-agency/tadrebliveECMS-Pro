import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDataList, TuiDropdown, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiChip, TuiInputDate, TuiSelect, TuiSkeleton } from '@taiga-ui/kit';
import {
  ACC_REPORTS, TID, cairoToday, canPostJournal, canReadAccounts,
  type AccAccountDto, type AccReconciliation, type AccReportKind, type AccReportQuery, type AccountLedger, type DailyCash, type ExpensesByCategory,
  type IncomeStatement, type RevenueBySource, type TrialBalance, type AccEntryDto,
} from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES, ltrNumber } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES, accName, treeOrder } from '../acc-ui';
import { AccountingApi, saveBlob } from '../accounting-api';
import { AccNotLive } from '../acc-not-live';

const isKind = (v: unknown): v is AccReportKind => (ACC_REPORTS as readonly unknown[]).includes(v);
/** the reports read for a period (the others: a day, or now) */
const PERIOD: ReadonlySet<AccReportKind> = new Set(['trial-balance', 'ledger', 'cash-book', 'journal', 'income-statement', 'expenses-by-category', 'revenue-by-source']);
const BY = ['group', 'teacher', 'subject'] as const;
type By = (typeof BY)[number];

/**
 * /accounting/reports?kind= «التقارير المالية» (acc:read; never a teacher-limited user): ميزان المراجعة، دفتر الأستاذ (any
 * account; a heading = its sub-accounts), دفتر النقدية (a treasury), القيود (the journal of a period), تقرير النقدية اليومي
 * (every shift of a day + the treasuries), قائمة الدخل (a period against the one before it), المصروفات حسب البند،
 * الإيرادات حسب المصدر (fees by group / teacher / subject, books, other income) and مطابقة الحسابات (each control account
 * against its records). Every report: «تصدير Excel» (the API's file) and «طباعة» (the page itself, its controls hidden).
 */
@Component({
  selector: 'ecms-acc-reports-page',
  imports: [
    FormsModule, NgTemplateOutlet, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiCalendar, TuiChevron, TuiChip, TuiDataList, TuiDropdown, TuiInputDate, TuiLabel,
    TuiNotification, TuiSelect, TuiSkeleton, TuiTextfield, PageHeader, EmptyState, AccNotLive, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.acc.reports">
      <ecms-page-header [title]="t('accounting.reports.title')" [subtitle]="t('accounting.reports.subtitle')">
        @if (canRead() && report()) {
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.file-spreadsheet" class="no-print" [loading]="exporting()"
                  (click)="exportXlsx()" [attr.data-testid]="TID.acc.reportExport">{{ t('accounting.common.export') }}</button>
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.printer" class="no-print" (click)="print()"
                  [attr.data-testid]="TID.acc.reportPrint">{{ t('accounting.common.print') }}</button>
        }
      </ecms-page-header>

      @if (!canRead()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else {
        @if (stage(); as st) { @if (st !== 'live') { <ecms-acc-not-live class="no-print" [stage]="st" /> } }
        <div class="tabs no-print" role="tablist" [attr.aria-label]="t('accounting.reports.title')">
          @for (k of kinds; track k) {
            <button tuiChip type="button" size="s" role="tab" class="tab" [attr.aria-selected]="k === kind()" [appearance]="k === kind() ? 'primary' : 'neutral'"
                    (click)="pick(k)" [attr.data-testid]="TID.acc.reportTab(k)">{{ t('accounting.reports.kind.' + k) }}</button>
          }
        </div>

        <form class="filters card no-print" (submit)="$event.preventDefault(); apply()">
          @if (needsAccount()) {
            <tui-textfield tuiChevron [stringify]="accountLabel" class="acc">
              <label tuiLabel>{{ kind() === 'cash-book' ? t('accounting.reports.treasury') : t('accounting.reports.account') }}</label>
              <input tuiSelect name="account" [(ngModel)]="accountDraft" [attr.data-testid]="TID.acc.reportAccount" />
              <tui-data-list *tuiDropdown>
                @for (a of pickable(); track a.id) {
                  <button tuiOption type="button" [value]="a.id"><span [style.padding-inline-start.px]="depthOf(a) * 12">{{ a.code }} — {{ name(a) }}</span></button>
                }
              </tui-data-list>
            </tui-textfield>
          }
          @if (kind() === 'revenue-by-source') {
            <tui-textfield tuiChevron [stringify]="byLabel">
              <label tuiLabel>{{ t('accounting.reports.by') }}</label>
              <input tuiSelect name="by" [(ngModel)]="byDraft" [attr.data-testid]="TID.acc.reportBy" />
              <tui-data-list *tuiDropdown>
                @for (b of byOptions; track b) { <button tuiOption type="button" [value]="b">{{ byLabel(b) }}</button> }
              </tui-data-list>
            </tui-textfield>
          }
          @if (kind() === 'daily-cash') {
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.reports.date') }}</label>
              <input tuiInputDate name="date" [(ngModel)]="dateDraft" [attr.data-testid]="TID.acc.reportDate" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
          }
          @if (hasPeriod()) {
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.reports.from') }}</label>
              <input tuiInputDate name="from" [(ngModel)]="fromDraft" [attr.data-testid]="TID.acc.reportFrom" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.reports.to') }}</label>
              <input tuiInputDate name="to" [(ngModel)]="toDraft" [attr.data-testid]="TID.acc.reportTo" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
          }
          @if (kind() !== 'reconciliation') {
            <button tuiButton type="submit" appearance="secondary" size="m" iconStart="@tui.filter" [attr.data-testid]="TID.acc.reportApply">
              {{ t('accounting.reports.apply') }}
            </button>
          }
        </form>

        <div class="card report">
          <h2 class="print-only print-title">{{ t('accounting.reports.kind.' + kind()) }} — {{ periodText() }}</h2>
          @if (needsAccount() && !query().accountId) {
            <p class="muted">{{ t('accounting.reports.pickAccount') }}</p>
          } @else if (res.isLoading() && !report()) {
            <span class="sk" [tuiSkeleton]="true">—</span>
          } @else if (res.error() && !report()) {
            <div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div>
          } @else if (report() || kind() === 'reconciliation') {
            <div class="table-wrap">
              @switch (kind()) {
                @case ('trial-balance') {
                  @if (lastRecon(); as lr) {
                    @if (!lr.ok) {
                      <div tuiNotification appearance="warning" size="s" icon="@tui.triangle-alert" class="no-print" [attr.data-testid]="TID.acc.reconcileAlert">
                        {{ t('accounting.reports.reconcileAlert', { date: (lr.asOf | appDate) }) }}
                        <a [routerLink]="[]" [queryParams]="{ kind: 'reconciliation' }">{{ t('accounting.reports.reconcileOpen') }}</a></div>
                    }
                  }
                  @if (tb(); as r) {
                    <p class="state" [class.ok]="r.balanced" [class.bad]="!r.balanced" [attr.data-testid]="TID.acc.reportBalanced">
                      {{ r.balanced ? t('accounting.reports.balanced') : t('accounting.reports.unbalanced') }}</p>
                    @if (!r.rows.length) { <p class="muted">{{ t('accounting.reports.empty') }}</p> } @else {
                      <table class="rep">
                        <thead>
                          <tr><th rowspan="2">{{ t('accounting.common.account') }}</th>
                            <th colspan="2" class="n">{{ t('accounting.reports.opening') }}</th><th colspan="2" class="n">{{ t('accounting.reports.movement') }}</th>
                            <th colspan="2" class="n">{{ t('accounting.reports.closing') }}</th></tr>
                          <tr><th class="n">{{ t('accounting.common.debit') }}</th><th class="n">{{ t('accounting.common.credit') }}</th>
                            <th class="n">{{ t('accounting.common.debit') }}</th><th class="n">{{ t('accounting.common.credit') }}</th>
                            <th class="n">{{ t('accounting.common.debit') }}</th><th class="n">{{ t('accounting.common.credit') }}</th></tr>
                        </thead>
                        <tbody>
                          @for (x of r.rows; track x.accountId; let i = $index) {
                            <tr [class.head]="x.isGroup" [attr.data-testid]="TID.acc.reportRow(i)">
                              <td [style.padding-inline-start.px]="8 + x.depth * 14">
                                <bdi dir="ltr" class="num code">{{ x.code }}</bdi>&ngsp;
                                @if (x.isGroup) { <bdi>{{ x.name }}</bdi> } @else {
                                  <a [routerLink]="[]" [queryParams]="{ kind: 'ledger', accountId: x.accountId, from: r.from, to: r.to }"><bdi>{{ x.name }}</bdi></a>
                                }
                              </td>
                              <td class="n">{{ z(x.openingDebit) }}</td><td class="n">{{ z(x.openingCredit) }}</td>
                              <td class="n">{{ z(x.debit) }}</td><td class="n">{{ z(x.credit) }}</td>
                              <td class="n">{{ z(x.closingDebit) }}</td><td class="n">{{ z(x.closingCredit) }}</td>
                            </tr>
                          }
                        </tbody>
                        <tfoot><tr [attr.data-testid]="TID.acc.reportTotal">
                          <th>{{ t('accounting.common.total') }}</th>
                          <th class="n">{{ r.totals.openingDebit | money }}</th><th class="n">{{ r.totals.openingCredit | money }}</th>
                          <th class="n">{{ r.totals.debit | money }}</th><th class="n">{{ r.totals.credit | money }}</th>
                          <th class="n">{{ r.totals.closingDebit | money }}</th><th class="n">{{ r.totals.closingCredit | money }}</th>
                        </tr></tfoot>
                      </table>
                    }
                  }
                }
                @case ('ledger') { <ng-container *ngTemplateOutlet="ledgerTpl" /> }
                @case ('cash-book') { <ng-container *ngTemplateOutlet="ledgerTpl" /> }
                @case ('journal') {
                  @if (journal(); as j) {
                    @if (!j.entries.length) { <p class="muted">{{ t('accounting.reports.empty') }}</p> } @else {
                      <table class="rep">
                        <thead><tr><th>{{ t('accounting.common.entry') }}</th><th>{{ t('accounting.common.date') }}</th><th>{{ t('accounting.common.account') }}</th>
                          <th>{{ t('accounting.common.memo') }}</th><th class="n">{{ t('accounting.common.debit') }}</th><th class="n">{{ t('accounting.common.credit') }}</th></tr></thead>
                        <tbody>
                          @for (e of j.entries; track e.id; let i = $index) {
                            @for (l of e.lines; track l.id; let first = $first) {
                              <tr [class.first]="first" [attr.data-testid]="first ? TID.acc.reportRow(i) : null">
                                <td>@if (first) { <a [routerLink]="['/accounting/entries', e.id]" class="num">#{{ e.id }}</a> @if (e.source.ref) { <br /><small><bdi dir="ltr">{{ e.source.ref }}</bdi></small> } }</td>
                                <td class="nowrap">@if (first) { {{ e.date | appDate }} }</td>
                                <td><bdi dir="ltr" class="num code">{{ l.accountCode }}</bdi>&ngsp;<bdi>{{ l.accountName }}</bdi></td>
                                <td><bdi>{{ l.memo ?? (first ? e.memo : '') }}</bdi></td>
                                <td class="n">{{ z(l.debit) }}</td><td class="n">{{ z(l.credit) }}</td>
                              </tr>
                            }
                          }
                        </tbody>
                      </table>
                      @if (j.truncated) { <p class="muted">{{ t('accounting.reports.truncated') }}</p> }
                    }
                  }
                }
                @case ('daily-cash') {
                  @if (daily(); as d) {
                    <h3 class="card-title">{{ t('accounting.reports.shifts') }}</h3>
                    @if (!d.shifts.length) { <p class="muted">{{ t('accounting.reports.noShifts') }}</p> } @else {
                      <table class="rep">
                        <thead><tr><th>{{ t('accounting.shift.no') }}</th><th>{{ t('accounting.shift.drawer') }}</th><th>{{ t('accounting.shift.cashier') }}</th>
                          <th class="n">{{ t('accounting.shift.float') }}</th><th class="n">{{ t('accounting.shift.receipts') }}</th><th class="n">{{ t('accounting.shift.expenses') }}</th>
                          <th class="n">{{ t('accounting.shift.expected') }}</th><th class="n">{{ t('accounting.shift.counted') }}</th><th class="n">{{ t('accounting.shift.variance') }}</th></tr></thead>
                        <tbody>
                          @for (s of d.shifts; track s.shift.id; let i = $index) {
                            <tr [attr.data-testid]="TID.acc.reportRow(i)">
                              <td><a [routerLink]="['/accounting/shifts', s.shift.id]"><bdi dir="ltr" class="num">{{ s.shift.shiftNo }}</bdi></a>
                                @if (s.shift.state === 'open') { <small> · {{ t('accounting.shift.open') }}</small> }</td>
                              <td><bdi>{{ s.shift.drawerName }}</bdi></td><td><bdi>{{ s.shift.userName }}</bdi></td>
                              <td class="n">{{ s.cash.openingFloat | money }}</td><td class="n">{{ s.cash.receipts | money }}</td>
                              <td class="n">{{ (s.cash.expenses + s.cash.pendingExpenses + (s.cash.rejectedExpenses ?? 0)) | money }}</td>
                              <td class="n">{{ s.cash.expected | money }}</td>
                              <td class="n">{{ s.shift.counted === null ? '—' : (s.shift.counted | money) }}</td>
                              <td class="n" [class.neg]="(s.shift.variance ?? 0) < 0" [class.pos]="(s.shift.variance ?? 0) > 0">
                                {{ s.shift.variance === null ? '—' : (s.shift.variance | money) }}</td>
                            </tr>
                          }
                        </tbody>
                      </table>
                    }
                    <h3 class="card-title">{{ t('accounting.reports.treasuriesAt') }}</h3>
                    <table class="rep">
                      <thead><tr><th>{{ t('accounting.common.account') }}</th><th>{{ t('accounting.treasuries.kind') }}</th><th class="n">{{ t('accounting.common.balance') }}</th></tr></thead>
                      <tbody>
                        @for (tr of d.treasuries; track tr.id) {
                          <tr><td><bdi dir="ltr" class="num code">{{ tr.code }}</bdi>&ngsp;<bdi>{{ tr.name }}</bdi></td><td>{{ t('accounting.treasuryKind.' + tr.kind) }}</td>
                            <td class="n">{{ tr.balance | money }}</td></tr>
                        }
                      </tbody>
                    </table>
                  }
                }
                @case ('income-statement') {
                  @if (income(); as r) {
                    <table class="rep">
                      <thead><tr><th>{{ t('accounting.common.account') }}</th>
                        <th class="n">{{ r.from | appDate }} – {{ r.to | appDate }}</th><th class="n">{{ r.previousFrom | appDate }} – {{ r.previousTo | appDate }}</th></tr></thead>
                      <tbody>
                        <tr class="head"><td colspan="3">{{ t('accounting.reports.revenue') }}</td></tr>
                        @for (x of r.revenue; track x.accountId; let i = $index) {
                          <tr [attr.data-testid]="TID.acc.reportRow(i)"><td><bdi dir="ltr" class="num code">{{ x.code }}</bdi>&ngsp;<bdi>{{ x.name }}</bdi></td>
                            <td class="n">{{ x.current | money }}</td><td class="n">{{ x.previous | money }}</td></tr>
                        }
                        <tr class="total"><th>{{ t('accounting.reports.totalRevenue') }}</th><td class="n">{{ r.totals.revenue | money }}</td><td class="n">{{ r.totals.previousRevenue | money }}</td></tr>
                        <tr class="head"><td colspan="3">{{ t('accounting.reports.expenses') }}</td></tr>
                        @for (x of r.expenses; track x.accountId) {
                          <tr><td><bdi dir="ltr" class="num code">{{ x.code }}</bdi>&ngsp;<bdi>{{ x.name }}</bdi></td>
                            <td class="n">{{ x.current | money }}</td><td class="n">{{ x.previous | money }}</td></tr>
                        }
                        <tr class="total"><th>{{ t('accounting.reports.totalExpenses') }}</th><td class="n">{{ r.totals.expenses | money }}</td><td class="n">{{ r.totals.previousExpenses | money }}</td></tr>
                      </tbody>
                      <tfoot><tr [attr.data-testid]="TID.acc.reportNet">
                        <th>{{ r.totals.net >= 0 ? t('accounting.reports.netProfit') : t('accounting.reports.netLoss') }}</th>
                        <th class="n" [class.neg]="r.totals.net < 0">{{ r.totals.net | money }}</th>
                        <th class="n" [class.neg]="r.totals.previousNet < 0">{{ r.totals.previousNet | money }}</th>
                      </tr></tfoot>
                    </table>
                  }
                }
                @case ('expenses-by-category') {
                  @if (expenses(); as r) {
                    @if (!r.rows.length) { <p class="muted">{{ t('accounting.reports.empty') }}</p> } @else {
                      <table class="rep">
                        <thead><tr><th>{{ t('accounting.common.category') }}</th><th class="n">{{ t('accounting.reports.entries') }}</th><th class="n">{{ t('accounting.common.amount') }}</th></tr></thead>
                        <tbody>
                          @for (x of r.rows; track x.key; let i = $index) {
                            <tr [attr.data-testid]="TID.acc.reportRow(i)"><td><bdi dir="ltr" class="num code">{{ x.key }}</bdi>&ngsp;<bdi>{{ x.name }}</bdi></td>
                              <td class="n num">{{ x.count | num }}</td><td class="n">{{ x.amount | money }}</td></tr>
                          }
                        </tbody>
                        <tfoot><tr [attr.data-testid]="TID.acc.reportTotal"><th colspan="2">{{ t('accounting.common.total') }}</th><th class="n">{{ r.total | money }}</th></tr></tfoot>
                      </table>
                    }
                    @if (r.pending > 0) {
                      <p class="muted">{{ t('accounting.reports.pendingExpenses', { amount: (r.pending | money) }) }}
                        <a routerLink="/m/expense">{{ t('accounting.reports.reviewPending') }}</a></p>
                    }
                  }
                }
                @case ('revenue-by-source') {
                  @if (revenue(); as r) {
                    <table class="rep">
                      <thead><tr><th>{{ t('accounting.reports.source') }}</th><th class="n">{{ t('accounting.reports.count') }}</th>
                        <th class="n">{{ t('accounting.common.amount') }}</th></tr></thead>
                      <tbody>
                        <tr class="head"><td colspan="3">{{ t('accounting.reports.fees') }} — {{ byLabel(r.by) }}</td></tr>
                        @for (x of r.fees; track x.key + (x.id ?? ''); let i = $index) {
                          <tr [attr.data-testid]="TID.acc.reportRow(i)"><td><bdi>{{ x.name }}</bdi></td><td class="n num">{{ x.count | num }}</td><td class="n">{{ x.amount | money }}</td></tr>
                        }
                        <tr class="head"><td>{{ t('accounting.reports.books') }}</td><td></td><td class="n">{{ r.books | money }}</td></tr>
                        <tr class="head"><td colspan="3">{{ t('accounting.reports.otherIncome') }}</td></tr>
                        @for (x of r.other; track x.key) {
                          <tr><td><bdi>{{ x.name }}</bdi></td><td class="n num">{{ x.count | num }}</td><td class="n">{{ x.amount | money }}</td></tr>
                        }
                      </tbody>
                      <tfoot><tr [attr.data-testid]="TID.acc.reportTotal"><th colspan="2">{{ t('accounting.common.total') }}</th><th class="n">{{ r.total | money }}</th></tr></tfoot>
                    </table>
                  }
                }
                @case ('reconciliation') {
                  <div class="recon-head no-print">
                    <p class="muted" [attr.data-testid]="TID.acc.reconcileAt">
                      {{ recon() ? t('accounting.reports.reconcileAt', { date: (recon()!.asOf | appDate) }) : t('accounting.reports.reconcileNever') }}</p>
                    @if (canRun()) {
                      <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.refresh-cw" [loading]="running()"
                              (click)="runReconcile()" [attr.data-testid]="TID.acc.reconcileRun">{{ t('accounting.reports.reconcileRun') }}</button>
                    }
                  </div>
                  @if (recon(); as r) {
                    <p class="state" [class.ok]="r.ok" [class.bad]="!r.ok">{{ r.ok ? t('accounting.reports.reconciled') : t('accounting.reports.notReconciled') }}</p>
                    <table class="rep">
                      <thead><tr><th>{{ t('accounting.reports.check') }}</th><th class="n">{{ t('accounting.reports.ledgerSide') }}</th>
                        <th class="n">{{ t('accounting.reports.subledgerSide') }}</th><th class="n">{{ t('accounting.reports.diff') }}</th><th></th></tr></thead>
                      <tbody>
                        @for (c of r.checks; track c.key) {
                          <tr [attr.data-testid]="TID.acc.reconcileCheck(c.key)">
                            <td>{{ t('accounting.reports.checks.' + c.key) }}
                              @if (c.details.length) {
                                <ul class="details">
                                  @for (d of c.details; track d.id) { <li><bdi>{{ d.name }}</bdi>: {{ d.ledger | money }} / {{ d.subledger | money }}</li> }
                                </ul>
                              }
                            </td>
                            <td class="n">{{ c.ledger | money }}</td><td class="n">{{ c.subledger | money }}</td><td class="n" [class.neg]="c.diff !== 0">{{ c.diff | money }}</td>
                            <td [class.ok]="c.ok" [class.bad]="!c.ok">{{ c.ok ? '✓' : '✗' }}</td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  }
                }
              }
            </div>
          }
        </div>
      }

      <ng-template #ledgerTpl>
        @if (ledger(); as l) {
          <p class="ledger-head"><strong><bdi dir="ltr" class="num">{{ l.account.code }}</bdi>&ngsp;<bdi>{{ name(l.account) }}</bdi></strong>
            · {{ t('accounting.reports.opening') }}: {{ l.opening | money }}</p>
          @if (!l.rows.length) { <p class="muted">{{ t('accounting.reports.empty') }}</p> } @else {
            <table class="rep">
              <thead><tr><th>{{ t('accounting.common.date') }}</th><th>{{ t('accounting.common.document') }}</th><th>{{ t('accounting.common.memo') }}</th>
                <th>{{ t('accounting.common.party') }}</th><th class="n">{{ t('accounting.common.debit') }}</th><th class="n">{{ t('accounting.common.credit') }}</th>
                <th class="n">{{ t('accounting.common.balance') }}</th></tr></thead>
              <tbody>
                @for (r of l.rows; track r.lineId; let i = $index) {
                  <tr [attr.data-testid]="TID.acc.reportRow(i)">
                    <td class="nowrap">{{ r.date | appDate }}</td>
                    <td><a [routerLink]="['/accounting/entries', r.entryId]" class="num">#{{ r.entryId }}</a>
                      @if (r.source.ref) { <br /><small><bdi dir="ltr">{{ r.source.ref }}</bdi></small> }</td>
                    <td><bdi>{{ r.memo ?? '' }}</bdi></td><td><bdi>{{ r.partyName ?? '' }}</bdi></td>
                    <td class="n">{{ z(r.debit) }}</td><td class="n">{{ z(r.credit) }}</td><td class="n">{{ r.balance | money }}</td>
                  </tr>
                }
              </tbody>
              <tfoot><tr [attr.data-testid]="TID.acc.reportTotal"><th colspan="4">{{ t('accounting.reports.closing') }}</th>
                <th class="n">{{ l.totalDebit | money }}</th><th class="n">{{ l.totalCredit | money }}</th><th class="n">{{ l.closing | money }}</th></tr></tfoot>
            </table>
            @if (l.truncated) { <p class="muted">{{ t('accounting.reports.truncated') }}</p> }
          }
        }
      </ng-template>
    </section>
  `,
  styles: [ACC_STYLES, `
    .recon-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); }
    .tabs { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .tab { cursor: pointer; }
    .filters { flex-direction: row; flex-wrap: wrap; align-items: flex-end; gap: var(--ecms-space-3); }
    .filters tui-textfield { inline-size: 12rem; }
    .filters tui-textfield.acc { inline-size: 22rem; max-inline-size: 100%; }
    .state { margin: 0; font-weight: 700; }
    .code { color: var(--ecms-text-2); }
    .ledger-head { margin: 0; }
    .details { margin: 4px 0 0; padding-inline-start: 18px; font-size: 12px; color: var(--ecms-text-2); }
    .rep tr.first td { border-block-start: 1px solid var(--ecms-border-strong); }
    .print-title { margin: 0; font: var(--ecms-font-heading); }
    @media (max-width: 599.98px) {
      .tabs { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; margin-inline: -16px; padding-inline: 16px; }
      .tab { flex: none; }
      .filters tui-textfield, .filters tui-textfield.acc { inline-size: 100%; }
    }
    @media print { .report { border: none; padding: 0; } .rep { font-size: 11px; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccReportsPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private router = inject(Router);
  private toast = inject(Toast);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly kinds = ACC_REPORTS;
  protected readonly byOptions = BY;

  /** ?kind=, ?accountId=, ?from=, ?to= (component input binding) */
  readonly kindParam = input<string | undefined>(undefined, { alias: 'kind' });
  readonly accountIdParam = input<string | undefined>(undefined, { alias: 'accountId' });
  readonly fromParam = input<string | undefined>(undefined, { alias: 'from' });
  readonly toParam = input<string | undefined>(undefined, { alias: 'to' });

  readonly canRead = computed(() => canReadAccounts(this.auth.user()));
  readonly kind = computed<AccReportKind>(() => (isKind(this.kindParam()) ? (this.kindParam() as AccReportKind) : 'trial-balance'));
  readonly hasPeriod = computed(() => PERIOD.has(this.kind()));
  readonly needsAccount = computed(() => this.kind() === 'ledger' || this.kind() === 'cash-book');

  private readonly today = cairoToday();
  /** what the filter boxes hold until «عرض» */
  protected fromDraft: string | null = `${this.today.slice(0, 8)}01`;
  protected toDraft: string | null = this.today;
  protected dateDraft: string | null = this.today;
  protected byDraft: By = 'group';
  protected accountDraft: number | null = null;
  private readonly applied = signal<{ from: string; to: string; date: string; by: By; accountId: number | null }>({
    from: `${this.today.slice(0, 8)}01`, to: this.today, date: this.today, by: 'group', accountId: null,
  });

  /** the query: the URL's account / period when it names them (a link from the trial balance), else the boxes */
  readonly query = computed<AccReportQuery>(() => {
    const a = this.applied();
    const urlAccount = Number(this.accountIdParam());
    const fromUrl = Number.isInteger(urlAccount) && urlAccount > 0 ? urlAccount : undefined;
    const accountId = (!this.touched() && fromUrl) || a.accountId || undefined;
    const from = this.fromParam() && !this.touched() ? this.fromParam()! : a.from;
    const to = this.toParam() && !this.touched() ? this.toParam()! : a.to;
    return {
      ...(this.hasPeriod() ? { from, to } : {}),
      ...(this.kind() === 'daily-cash' ? { date: a.date } : {}),
      ...(this.kind() === 'revenue-by-source' ? { by: a.by } : {}),
      ...(this.needsAccount() && accountId ? { accountId } : {}),
    };
  });
  /** the boxes were applied since the URL last changed (a link from the trial balance names its own account and period) */
  private readonly touched = linkedSignal(() => {
    this.kindParam();
    this.accountIdParam();
    this.fromParam();
    this.toParam();
    return false;
  });

  protected readonly accountsRes = rxResource({
    params: () => (this.canRead() && this.needsAccount() ? { lang: this.i18n.lang() } : undefined),
    stream: () => this.api.accounts(),
  });
  private readonly accounts = computed<AccAccountDto[]>(() => (this.accountsRes.hasValue() ? treeOrder(this.accountsRes.value()) : []));
  private readonly depthMap = computed(() => {
    const m = new Map<number, number>();
    const byId = new Map(this.accounts().map((a) => [a.id, a]));
    const d = (a: AccAccountDto): number => (a.parentId && byId.has(a.parentId) ? d(byId.get(a.parentId)!) + 1 : 0);
    for (const a of this.accounts()) m.set(a.id, d(a));
    return m;
  });
  protected readonly pickable = computed(() => (this.kind() === 'cash-book' ? this.accounts().filter((a) => a.treasuryKind) : this.accounts()));

  protected readonly res = rxResource({
    params: () => {
      if (!this.canRead()) return undefined;
      const q = this.query();
      if (this.needsAccount() && !q.accountId) return undefined;
      return { kind: this.kind(), q, lang: this.i18n.lang() };
    },
    stream: ({ params }) => this.api.report<unknown>(params.kind, params.q),
  });
  readonly report = computed(() => (this.res.hasValue() ? this.res.value() : null));
  readonly tb = computed(() => (this.kind() === 'trial-balance' ? (this.report() as TrialBalance | null) : null));
  readonly ledger = computed(() => (this.needsAccount() ? (this.report() as AccountLedger | null) : null));
  readonly journal = computed(() => (this.kind() === 'journal' ? (this.report() as { entries: AccEntryDto[]; truncated: boolean } | null) : null));
  readonly daily = computed(() => (this.kind() === 'daily-cash' ? (this.report() as DailyCash | null) : null));
  readonly income = computed(() => (this.kind() === 'income-statement' ? (this.report() as IncomeStatement | null) : null));
  readonly expenses = computed(() => (this.kind() === 'expenses-by-category' ? (this.report() as ExpensesByCategory | null) : null));
  readonly revenue = computed(() => (this.kind() === 'revenue-by-source' ? (this.report() as RevenueBySource | null) : null));
  readonly recon = computed(() => (this.kind() === 'reconciliation' ? (this.report() as AccReconciliation | null) : null));

  /** where the center stands (the not-live notice) */
  protected readonly settingsRes = rxResource({ params: () => (this.canRead() ? true : undefined), stream: () => this.api.settings() });
  readonly stage = computed(() => (this.settingsRes.hasValue() ? this.settingsRes.value().stage : null));
  /** the last stored reconciliation: a failed one is said on the trial balance (ACC-2: AP — vendors among its checks) */
  readonly lastRecon = computed(() => (this.settingsRes.hasValue() ? this.settingsRes.value().lastReconcile : null));
  /** «تشغيل المطابقة الآن» (acc:journal): POST API.acc.reconcile, then the stored result again */
  readonly canRun = computed(() => canPostJournal(this.auth.user()));
  readonly running = signal(false);
  async runReconcile() {
    if (this.running()) return;
    this.running.set(true);
    try {
      await firstValueFrom(this.api.reconcile());
      this.res.reload();
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.running.set(false);
    }
  }

  readonly exporting = signal(false);
  readonly periodText = computed(() => {
    const q = this.query();
    return q.date ?? (q.from && q.to ? `${q.from} → ${q.to}` : this.today);
  });

  protected name = (a: { nameAr: string; nameEn: string | null }) => accName(a, this.i18n.lang());
  protected depthOf = (a: AccAccountDto) => this.depthMap().get(a.id) ?? 0;
  protected readonly accountLabel = (id: number | null): string => {
    const a = id ? this.accounts().find((x) => x.id === id) : null;
    return a ? `${a.code} — ${this.name(a)}` : '';
  };
  protected readonly byLabel = (b: By): string => this.i18n.t(`accounting.reports.byOption.${b}`);
  /** an empty cell instead of 0.00 (the trial balance and the ledgers read better) */
  protected z(v: number): string {
    if (!v) return '';
    const s = new Intl.NumberFormat(this.i18n.locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
    return this.i18n.lang() === 'ar' ? ltrNumber(s) : s;
  }

  pick(k: AccReportKind) {
    this.touched.set(false);
    this.applied.update((a) => ({ ...a, accountId: null }));
    this.accountDraft = null;
    void this.router.navigate([], { queryParams: { kind: k }, replaceUrl: true });
  }

  apply() {
    let from = this.fromDraft ?? `${this.today.slice(0, 8)}01`;
    let to = this.toDraft ?? this.today;
    if (from > to) [from, to] = [to, from];
    this.touched.set(true);
    this.applied.set({ from, to, date: this.dateDraft ?? this.today, by: this.byDraft, accountId: this.accountDraft });
  }

  async exportXlsx() {
    if (this.exporting()) return;
    this.exporting.set(true);
    try {
      saveBlob(await firstValueFrom(this.api.exportReport(this.kind(), this.query())));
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
