import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import type { Observable } from 'rxjs';
import { PAYMENT_METHODS, TID, type CashierLine, type CashierSummary, type ShiftReport } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { ShiftReportView } from './shift-report';

export interface SummaryDialogData {
  /** GET API.pos.summary (today) */
  load: () => Observable<CashierSummary>;
  /** print the closing slip through the page's printer (its print-only slot is outside this dialog) */
  print: (summary: CashierSummary) => void;
  /**
   * «وردية الصندوق» (docs/ACCOUNTING.md §5): while the user has a shift today, its report (API.acc.shiftReport) replaces
   * the day's summary, printed as the shift slip; null = the summary as always.
   */
  shift?: { load: () => Observable<ShiftReport>; print: (report: ShiftReport) => void } | null;
}

/**
 * «ملخص اليوم»: what the signed-in user collected and refunded today — the totals (collected, refunded, net), by
 * method, the receipt range, the walk-in book sales «بيع سريع» and the free copies handed over, then every line (voided
 * ones listed, not counted; back-dated ones flagged; a walk-in sale shows its buyer, or «بيع سريع»). «طباعة» prints
 * the closing slip (CashierSlip) on this desk's printer. No float, no counting: a summary of the day, not a till.
 * While the user has a cash shift today «وردية الصندوق» it shows the shift report instead (ShiftReportView: the float,
 * the drawer's cash, the close) and prints the shift slip.
 */
@Component({
  selector: 'ecms-pos-summary',
  imports: [TuiButton, TuiButtonLoading, TuiIcon, TuiLoader, TranslocoDirective, ShiftReportView, ...I18N_PIPES],
  providers: [provideTranslocoScope('pos')],
  template: `
    <div class="sum" *transloco="let t; read: 'pos.summary'" [attr.data-testid]="TID.pos.summaryDialog">
      @if (report(); as r) {
        <ecms-pos-shift-report [report]="r" />
      } @else if (data(); as d) {
        <p class="meta">
          <span [attr.data-testid]="TID.pos.summaryDate">{{ d.date | appDate: 'weekday' }}</span>
          <span aria-hidden="true">·</span>
          <bdi>{{ d.cashier.name }}</bdi>
          @if (d.firstReceiptNo) {
            <span aria-hidden="true">·</span>
            <span>{{ t('receipts') }}: <bdi dir="ltr">{{ d.firstReceiptNo }}@if (d.lastReceiptNo && d.lastReceiptNo !== d.firstReceiptNo) { – {{ d.lastReceiptNo }} }</bdi></span>
          }
        </p>
        <div class="kpis">
          <div class="kpi"><span class="k-label">{{ t('collected') }}</span><span class="k-value">{{ d.collected | money }}</span><span class="k-sub">{{ t('payments') }}: {{ d.payments | num }}</span></div>
          <div class="kpi"><span class="k-label">{{ t('refunded') }}</span><span class="k-value">{{ d.refunded | money }}</span><span class="k-sub">{{ t('refunds') }}: {{ d.refunds | num }}</span></div>
          <div class="kpi net"><span class="k-label">{{ t('net') }}</span><span class="k-value" [attr.data-testid]="TID.pos.summaryNet">{{ d.net | money }}</span></div>
        </div>
        @if (d.voided || d.backdated) {
          <ul class="notes">
            @if (d.voided) { <li><tui-icon icon="@tui.ban" />{{ t('voided', { n: (d.voided | num) }) }} · {{ d.voidedAmount | money }}</li> }
            @if (d.backdated) { <li><tui-icon icon="@tui.calendar-clock" />{{ t('backdatedCount', { n: (d.backdated | num) }) }}</li> }
          </ul>
        }
        @if (d.walkIns || d.handovers) {
          <!-- «الكتب والمذكرات»: walk-in sales (already inside the totals) and the free copies handed over (no money) -->
          <ul class="books">
            @if (d.walkIns) { <li><tui-icon icon="@tui.shopping-bag" />{{ t('walkIns', { n: (d.walkIns | num) }) }} · {{ d.walkInNet | money }}</li> }
            @if (d.handovers) { <li><tui-icon icon="@tui.gift" />{{ t('handovers', { n: (d.handovers | num) }) }}</li> }
          </ul>
        }

        @if (d.methods.length) {
          <h3>{{ t('byMethod') }}</h3>
          <table>
            <thead><tr><th>{{ t('method') }}</th><th class="end">{{ t('collected') }}</th><th class="end">{{ t('refunded') }}</th><th class="end">{{ t('net') }}</th></tr></thead>
            <tbody>
              @for (m of d.methods; track m.method) {
                <tr [attr.data-testid]="TID.pos.summaryMethod(m.method)">
                  <td>{{ methodLabel(m.method) }}</td>
                  <td class="end">{{ m.collected | money }}</td>
                  <td class="end">{{ m.refunded | money }}</td>
                  <td class="end strong">{{ m.net | money }}</td>
                </tr>
              }
            </tbody>
          </table>
        }

        <h3>{{ t('lines') }}</h3>
        @if (d.lines.length) {
          <div class="lines-wrap">
            <table>
              <thead><tr><th>{{ t('no') }}</th><th>{{ t('student') }}</th><th>{{ t('method') }}</th><th>{{ t('time') }}</th><th class="end">{{ t('amount') }}</th></tr></thead>
              <tbody>
                @for (l of d.lines; track l.kind + l.id) {
                  <tr [class.void]="!l.counted" [attr.data-testid]="TID.pos.summaryLine(l.kind, l.id)">
                    <td><bdi dir="ltr" class="num">{{ l.no }}</bdi></td>
                    <td><bdi class="trunc">{{ l.studentName ?? t('kind.walk_in') }}</bdi></td>
                    <td>
                      {{ methodLabel(l.method) }}
                      @if (l.kind !== 'payment') { <span class="tag">{{ t('kind.' + l.kind) }}</span> }
                      @if (l.state === 'void') { <span class="tag bad">{{ t('void') }}</span> }
                      @if (l.backdated) { <span class="tag warn">{{ t('backdated') }}</span> }
                    </td>
                    <td>{{ l.createdAt | appDate: 'time' }}</td>
                    <td class="end strong">{{ signed(l) | money }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <p class="empty">{{ t('empty') }}</p>
        }
      } @else if (loading()) {
        <div class="loading"><tui-loader size="m" /></div>
      }

      <div class="dialog-actions">
        <button tuiButton type="button" size="l" appearance="flat" iconStart="@tui.refresh-cw" [loading]="loading()" (click)="reload()">{{ t('refresh') }}</button>
        <span class="grow"></span>
        <button tuiButton type="button" size="l" appearance="secondary" (click)="ctx.dismiss()">{{ t('close') }}</button>
        <button tuiButton type="button" size="l" appearance="primary" iconStart="@tui.printer" [disabled]="!data() && !report()"
                [attr.data-testid]="report() ? TID.pos.shift.reportPrint : TID.pos.summaryPrint" (click)="print()">{{ t('print') }}</button>
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .sum { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .meta { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-text-2); }
    .kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--ecms-space-3); }
    .kpi {
      display: flex; flex-direction: column; gap: 2px; padding: var(--ecms-space-3) var(--ecms-space-4);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
    }
    .kpi.net { background: var(--ecms-ink-soft); }
    .k-label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .k-value { font: var(--ecms-font-kpi); font-variant-numeric: tabular-nums; }
    .k-sub { font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .notes, .books { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; color: var(--ecms-warn);
      li { display: flex; align-items: center; gap: 6px; } }
    .books { color: var(--ecms-text-2); }
    h3 { font: var(--ecms-font-subheading); margin: var(--ecms-space-2) 0 0; }
    .lines-wrap { max-block-size: 40dvh; overflow: auto; border-radius: var(--ecms-radius-m); }
    table { inline-size: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
    th { text-align: start; font: var(--ecms-font-label); color: var(--ecms-text-2); padding: 8px; border-block-end: 1px solid var(--ecms-border-strong);
      position: sticky; inset-block-start: 0; background: var(--ecms-overlay); }
    td { padding: 8px; border-block-end: 1px solid var(--ecms-border); }
    tbody tr:last-child td { border-block-end: 0; }
    .end { text-align: end; white-space: nowrap; }
    .strong { font-weight: 600; }
    tr.void td { color: var(--ecms-text-3); }
    tr.void .strong { text-decoration: line-through; }
    .tag { display: inline-block; margin-inline-start: 6px; padding: 0 6px; border-radius: var(--ecms-radius-pill); font-size: 12px;
      background: var(--ecms-muted-bg); color: var(--ecms-muted); }
    .tag.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .tag.warn { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    .empty { margin: 0; color: var(--ecms-text-2); }
    .loading { display: grid; place-items: center; min-block-size: 160px; }
    .dialog-actions { display: flex; gap: var(--ecms-space-2); margin-block-start: var(--ecms-space-3); }
    .grow { flex: 1; }
    @media (max-width: 599.98px) { .kpis { grid-template-columns: minmax(0, 1fr); } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SummaryDialog {
  protected readonly ctx = dialogContext<SummaryDialogData, void>();
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;

  readonly data = signal<CashierSummary | null>(null);
  /** the shift report (shift mode) */
  readonly report = signal<ShiftReport | null>(null);
  readonly loading = signal(false);
  private readonly methods = computed(() => new Map(PAYMENT_METHODS.map((m) => [m.value, m.label])));

  constructor() {
    this.reload();
  }

  reload(): void {
    if (this.loading()) return;
    this.loading.set(true);
    const shift = this.ctx.data.shift;
    if (shift) {
      shift.load().subscribe({
        next: (r) => {
          this.report.set(r);
          this.loading.set(false);
        },
        error: (e) => {
          this.loading.set(false);
          this.toast.error(e);
        },
      });
      return;
    }
    this.ctx.data.load().subscribe({
      next: (s) => {
        this.data.set(s);
        this.loading.set(false);
      },
      error: (e) => {
        this.loading.set(false);
        this.toast.error(e);
      },
    });
  }

  print(): void {
    const r = this.report();
    if (r && this.ctx.data.shift) {
      this.ctx.data.shift.print(r);
      return;
    }
    const d = this.data();
    if (d) this.ctx.data.print(d);
  }

  protected methodLabel(method: string): string {
    const l = this.methods().get(method);
    return l ? this.i18n.l(l) : method;
  }

  /** a refund and a walk-in's cash back read as money out */
  protected signed(l: CashierLine): number {
    return l.kind === 'refund' || l.kind === 'walk_in_return' ? -l.amount : l.amount;
  }
}
