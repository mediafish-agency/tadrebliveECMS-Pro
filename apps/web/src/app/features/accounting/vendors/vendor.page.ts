import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDropdown, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputDate, TuiSkeleton } from '@taiga-ui/kit';
import { TID, addDays, cairoToday, isOverdue, canPayVendor, canRecordVendorBill, canSeeVendors, type VendorStatement } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES } from '../acc-ui';
import { AccountingApi, saveBlob } from '../accounting-api';

/**
 * /accounting/vendors/:id — a vendor's page «كشف حساب مورد» (ACC-2): what the center owes it now (2101, credit-normal;
 * negative = the vendor holds an advance), its open bills (oldest due first), its advances and «تسوية الدفعات المقدمة»
 * (vendor-payment:create), its goods receipts not billed yet, and the statement of a period (its 2101 lines with the
 * running balance) — Excel and print. «فاتورة مورد جديدة» / «سداد» open the forms for this vendor.
 */
@Component({
  selector: 'ecms-acc-vendor-page',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiCalendar, TuiDropdown, TuiInputDate, TuiLabel, TuiNotification, TuiSkeleton,
    TuiTextfield, PageHeader, EmptyState, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.acc.vendor">
      <ecms-page-header [title]="open()?.vendor?.name ?? t('accounting.vendor.title')" [subtitle]="t('accounting.vendor.subtitle')" [pinnable]="false">
        @if (allowed() && open()) {
          @if (canBill()) {
            <a tuiButton appearance="accent" size="s" iconStart="@tui.file-plus" class="no-print" routerLink="/accounting/vendor-bills/new" [queryParams]="{ vendorId: id() }"
               [attr.data-testid]="TID.acc.vendorNewBill">{{ t('accounting.vendors.newBill') }}</a>
          }
          @if (canPay()) {
            <a tuiButton appearance="secondary" size="s" iconStart="@tui.banknote-arrow-up" class="no-print" routerLink="/accounting/vendor-payments/new"
               [queryParams]="{ vendorId: id() }" [attr.data-testid]="TID.acc.vendorPay">{{ t('accounting.vendors.pay') }}</a>
          }
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.file-spreadsheet" class="no-print" [loading]="exporting()" (click)="exportXlsx()">
            {{ t('accounting.common.export') }}</button>
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.printer" class="no-print" (click)="print()">{{ t('accounting.common.print') }}</button>
        }
      </ecms-page-header>

      @if (!allowed()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else if (openRes.isLoading() && !open()) {
        <div class="card"><span class="sk" [tuiSkeleton]="true">—</span></div>
      } @else if (open(); as o) {
        <dl class="facts card">
          <div [attr.data-testid]="TID.acc.vendorBalance"><dt>{{ o.balance < 0 ? t('accounting.vendor.advanceBalance') : t('accounting.vendor.owed') }}</dt>
            <dd [class.neg]="o.balance < 0">{{ (o.balance < 0 ? -o.balance : o.balance) | money }}</dd></div>
          <div><dt>{{ t('accounting.vendors.openBills') }}</dt><dd><span class="num">{{ o.bills.length | num }}</span></dd></div>
          <div [attr.data-testid]="TID.acc.vendorAdvance"><dt>{{ t('accounting.vendors.advance') }}</dt><dd>{{ advance() | money }}</dd></div>
          @if (o.vendor.phone) { <div><dt>{{ t('accounting.vendors.phone') }}</dt><dd><bdi dir="ltr" class="num">{{ o.vendor.phone | phone }}</bdi></dd></div> }
          @if (o.vendor.taxId) { <div><dt>{{ t('accounting.vendor.taxId') }}</dt><dd><bdi dir="ltr" class="num">{{ o.vendor.taxId }}</bdi></dd></div> }
        </dl>
        @if (advance() > 0 && o.bills.length && canPay()) {
          <div tuiNotification appearance="info" size="s" icon="@tui.info" class="no-print">
            {{ t('accounting.vendor.advanceHint', { amount: (advance() | money) }) }}
            <button tuiButton type="button" appearance="secondary" size="xs" [loading]="applying()" (click)="applyAdvances()" [attr.data-testid]="TID.acc.vendorApplyAdvance">
              {{ t('accounting.vendor.applyAdvance') }}</button>
          </div>
        }

        <div class="card" [attr.data-testid]="TID.acc.vendorOpenBills">
          <h2 class="card-title">{{ t('accounting.vendor.openBills') }}</h2>
          @if (!o.bills.length) { <p class="muted">{{ t('accounting.vendor.noOpenBills') }}</p> } @else {
            <div class="table-wrap">
              <table class="rep">
                <thead><tr><th>{{ t('accounting.bill.no') }}</th><th class="hide-s">{{ t('accounting.common.date') }}</th><th>{{ t('accounting.bill.dueDate') }}</th>
                  <th class="hide-s">{{ t('accounting.bill.reference') }}</th><th class="n hide-s">{{ t('accounting.common.amount') }}</th><th class="n">{{ t('accounting.bill.open') }}</th></tr></thead>
                <tbody>
                  @for (b of o.bills; track b.id) {
                    <tr>
                      <td><a [routerLink]="['/m/vendor-bill', b.id]"><bdi dir="ltr" class="num">{{ b.no }}</bdi></a></td>
                      <td class="nowrap hide-s">{{ b.date | appDate }}</td>
                      <td class="nowrap" [class.bad]="overdue(b.dueDate)">{{ b.dueDate | appDate }}</td>
                      <td class="hide-s"><bdi>{{ b.reference ?? '' }}</bdi></td>
                      <td class="n hide-s">{{ b.amount | money }}</td><td class="n">{{ b.open | money }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>

        @if (o.receipts.length) {
          <div class="card no-print">
            <h2 class="card-title">{{ t('accounting.vendor.unbilledReceipts') }}</h2>
            <p class="muted">{{ t('accounting.vendor.unbilledHint') }}</p>
            <ul class="receipts">
              @for (r of o.receipts; track r.id) {
                <li><bdi dir="ltr" class="num">{{ r.no }}</bdi> · {{ r.date | appDate }}@if (r.grni !== null) { · {{ r.grni | money }} }
                  @if (r.vendorId === null) { <small> · {{ t('accounting.bill.noVendor') }}</small> }
                  @if (canBill()) { <a routerLink="/accounting/vendor-bills/new" [queryParams]="{ vendorId: id(), receiptId: r.id }">{{ t('accounting.vendor.billIt') }}</a> }</li>
              }
            </ul>
          </div>
        }

        <div class="card" [attr.data-testid]="TID.acc.vendorStatement">
          <h2 class="card-title">{{ t('accounting.vendor.statement') }}</h2>
          <form class="filters no-print" (submit)="$event.preventDefault(); apply()">
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.reports.from') }}</label>
              <input tuiInputDate name="from" [(ngModel)]="fromDraft" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.reports.to') }}</label>
              <input tuiInputDate name="to" [(ngModel)]="toDraft" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <button tuiButton type="submit" appearance="secondary" size="m" iconStart="@tui.filter">{{ t('accounting.reports.apply') }}</button>
          </form>
          @if (statement(); as s) {
            <p class="print-only">{{ s.from | appDate }} – {{ s.to | appDate }}</p>
            <p class="muted">{{ t('accounting.reports.opening') }}: {{ s.opening | money }}</p>
            @if (!s.rows.length) { <p class="muted">{{ t('accounting.reports.empty') }}</p> } @else {
              <div class="table-wrap">
                <table class="rep">
                  <thead><tr><th>{{ t('accounting.common.date') }}</th><th>{{ t('accounting.common.document') }}</th><th class="hide-s">{{ t('accounting.common.memo') }}</th>
                    <th class="n">{{ t('accounting.common.debit') }}</th><th class="n">{{ t('accounting.common.credit') }}</th><th class="n">{{ t('accounting.vendor.running') }}</th></tr></thead>
                  <tbody>
                    @for (r of s.rows; track r.lineId; let i = $index) {
                      <tr [attr.data-testid]="TID.acc.reportRow(i)">
                        <td class="nowrap">{{ r.date | appDate }}</td>
                        <td>@if (r.source.link) { <a [routerLink]="r.source.link"><bdi dir="ltr" class="num">{{ r.source.ref ?? ('#' + r.entryId) }}</bdi></a> }
                          @else { <a [routerLink]="['/accounting/entries', r.entryId]" class="num">#{{ r.entryId }}</a> }</td>
                        <td class="hide-s"><bdi>{{ r.memo ?? '' }}</bdi></td>
                        <td class="n">{{ r.debit ? (r.debit | money) : '' }}</td><td class="n">{{ r.credit ? (r.credit | money) : '' }}</td>
                        <td class="n" [class.neg]="r.balance < 0">{{ r.balance | money }}</td>
                      </tr>
                    }
                  </tbody>
                  <tfoot><tr [attr.data-testid]="TID.acc.reportTotal"><th colspan="2">{{ t('accounting.reports.closing') }}</th><th class="hide-s"></th>
                    <th class="n">{{ s.totalDebit | money }}</th><th class="n">{{ s.totalCredit | money }}</th><th class="n">{{ s.closing | money }}</th></tr></tfoot>
                </table>
              </div>
              @if (s.truncated) { <p class="muted">{{ t('accounting.reports.truncated') }}</p> }
            }
          } @else if (stRes.isLoading()) {
            <span class="sk" [tuiSkeleton]="true">—</span>
          }
        </div>
      } @else {
        <div class="card"><div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div></div>
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .filters { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--ecms-space-3); }
    .filters tui-textfield { inline-size: 12rem; }
    .receipts { margin: 0; padding-inline-start: 18px; display: flex; flex-direction: column; gap: 6px; }
    .receipts a { margin-inline-start: 8px; }
    .neg { color: var(--ecms-bad); }
    .print-only { display: none; }
    @media print { .print-only { display: block; } }
    @media (max-width: 599.98px) { .hide-s { display: none; } .filters tui-textfield { inline-size: 100%; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VendorPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private toast = inject(Toast);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly today = cairoToday();
  /** past its due date (isOverdue: one definition everywhere) */
  protected readonly overdue = (due: string) => isOverdue(due, this.today);

  /** :id (component input binding) */
  readonly idParam = input<string>('', { alias: 'id' });
  readonly id = computed(() => Number(this.idParam()) || 0);
  readonly allowed = computed(() => canSeeVendors(this.auth.user()));
  readonly canBill = computed(() => canRecordVendorBill(this.auth.user()));
  readonly canPay = computed(() => canPayVendor(this.auth.user()));

  private readonly version = signal(0);
  protected readonly openRes = rxResource({
    params: () => (this.allowed() && this.id() ? { id: this.id(), v: this.version() } : undefined),
    stream: ({ params }) => this.api.vendorOpen(params.id),
  });
  readonly open = computed(() => (this.openRes.hasValue() ? this.openRes.value() : null));
  readonly advance = computed(() => (this.open()?.advances ?? []).reduce((s, a) => s + a.unallocated, 0));

  protected fromDraft: string | null = addDays(this.today, -90);
  protected toDraft: string | null = this.today;
  private readonly period = signal({ from: addDays(this.today, -90), to: this.today });
  protected readonly stRes = rxResource({
    params: () => (this.allowed() && this.id() ? { vendorId: this.id(), ...this.period(), v: this.version(), lang: this.i18n.lang() } : undefined),
    stream: ({ params }) => this.api.report<VendorStatement>('vendor-statement', { vendorId: params.vendorId, from: params.from, to: params.to }),
  });
  readonly statement = computed(() => (this.stRes.hasValue() ? this.stRes.value() : null));

  apply() {
    let from = this.fromDraft ?? addDays(this.today, -90);
    let to = this.toDraft ?? this.today;
    if (from > to) [from, to] = [to, from];
    this.period.set({ from, to });
  }

  readonly applying = signal(false);
  async applyAdvances() {
    if (this.applying()) return;
    this.applying.set(true);
    try {
      await firstValueFrom(this.api.vendorAllocate(this.id()));
      this.toast.success(this.i18n.t('accounting.vendor.advanceApplied'));
      this.version.update((v) => v + 1);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.applying.set(false);
    }
  }

  readonly exporting = signal(false);
  async exportXlsx() {
    if (this.exporting()) return;
    this.exporting.set(true);
    try {
      saveBlob(await firstValueFrom(this.api.exportReport('vendor-statement', { vendorId: this.id(), ...this.period() })));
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
