import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { PAYMENT_METHODS, TID, type ReceiptPaper, type ShiftLine, type ShiftReport } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { cashRows, signedLine } from './cash-math';
import { ShiftCashView } from './shift-cash';

/** The method's label (PAYMENT_METHODS), else the stored code. */
function methodLabel(i18n: I18nService, method: string): string {
  const m = PAYMENT_METHODS.find((x) => x.value === method);
  return m ? i18n.l(m.label) : method;
}

/**
 * The shift report on screen (in «ملخص اليوم» while the user has a shift today, docs/ACCOUNTING.md §5): the shift, its
 * cash, the close (counted, difference and its reason, the handover), the totals by method, every line (pending
 * expenses marked; voided ones struck through).
 */
@Component({
  selector: 'ecms-pos-shift-report',
  imports: [TuiIcon, TranslocoDirective, ShiftCashView, ...I18N_PIPES],
  template: `
    <div class="rep" *transloco="let t; read: 'pos.shiftReport'" [attr.data-testid]="TID.pos.shift.report">
      @let r = report();
      <p class="meta">
        <bdi dir="ltr" class="num strong">{{ r.shift.shiftNo }}</bdi>
        <span aria-hidden="true">·</span><bdi>{{ r.shift.drawerName }}</bdi>
        <span aria-hidden="true">·</span><bdi>{{ r.shift.userName }}</bdi>
        <span aria-hidden="true">·</span>
        <span class="state" [attr.data-state]="r.shift.state">{{ t(r.shift.state === 'open' ? 'open' : 'closedState') }}</span>
      </p>
      <p class="meta">{{ t('openedAt') }}: {{ r.shift.openedAt | appDate: 'datetime' }}
        @if (r.shift.closedAt) { · {{ t('closedAt') }}: {{ r.shift.closedAt | appDate: 'datetime' }} }</p>

      <div class="grid">
        <section>
          <h3>{{ t('cash') }}</h3>
          <ecms-pos-shift-cash [cash]="r.cash" />
          @if (r.shift.state === 'closed') {
            <dl class="close">
              <div><dt>{{ t('counted') }}</dt><dd>{{ r.shift.counted | money }}</dd></div>
              <div [class.bad]="(r.shift.variance ?? 0) < 0" [class.warn]="(r.shift.variance ?? 0) > 0">
                <dt>{{ t('variance') }}</dt><dd>{{ r.shift.variance | money }}</dd>
              </div>
              @if (r.shift.varianceReason) { <div><dt>{{ t('reason') }}</dt><dd class="text"><bdi>{{ r.shift.varianceReason }}</bdi></dd></div> }
              @if (r.shift.handover) { <div><dt>{{ t('handover') }}</dt><dd>{{ r.shift.handover | money }}</dd></div> }
            </dl>
          }
        </section>
        @if (r.methods.length) {
          <section>
            <h3>{{ t('byMethod') }}</h3>
            <table>
              <thead><tr><th>{{ t('method') }}</th><th class="end">{{ t('collected') }}</th><th class="end">{{ t('refunded') }}</th><th class="end">{{ t('net') }}</th></tr></thead>
              <tbody>
                @for (m of r.methods; track m.method) {
                  <tr><td>{{ method(m.method) }}</td><td class="end">{{ m.collected | money }}</td><td class="end">{{ m.refunded | money }}</td><td class="end strong">{{ m.net | money }}</td></tr>
                }
              </tbody>
            </table>
          </section>
        }
      </div>

      <h3>{{ t('lines') }}</h3>
      @if (r.lines.length) {
        <div class="lines-wrap">
          <table>
            <thead><tr><th>{{ t('no') }}</th><th>{{ t('label') }}</th><th>{{ t('kindCol') }}</th><th>{{ t('time') }}</th><th class="end">{{ t('amount') }}</th></tr></thead>
            <tbody>
              @for (l of r.lines; track l.kind + l.id) {
                <tr [class.void]="l.state === 'void'" [attr.data-testid]="TID.pos.shift.reportLine(l.kind, l.id)">
                  <td><bdi dir="ltr" class="num">{{ l.no }}</bdi></td>
                  <td><bdi class="trunc">{{ l.label ?? '—' }}</bdi></td>
                  <td>
                    {{ t('kind.' + l.kind) }}@if (l.kind === 'payment' || l.kind === 'refund' || l.kind === 'walk_in' || l.kind === 'walk_in_return') { · {{ method(l.method) }} }
                    @if (l.state === 'pending') { <span class="tag warn"><tui-icon icon="@tui.hourglass" />{{ t('pendingTag') }}</span> }
                    @if (l.state === 'void') { <span class="tag bad">{{ t('void') }}</span> }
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
    </div>
  `,
  styles: `
    :host { display: block; }
    .rep { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .meta { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-text-2); }
    .state { padding: 0 8px; border-radius: var(--ecms-radius-pill); background: var(--ecms-muted-bg); }
    .state[data-state='open'] { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: var(--ecms-space-4); }
    h3 { font: var(--ecms-font-subheading); margin: 0 0 var(--ecms-space-2); }
    .close { margin: var(--ecms-space-2) 0 0; display: grid; gap: 2px; }
    .close div { display: flex; justify-content: space-between; gap: var(--ecms-space-3); padding: 4px 0; }
    .close dt { color: var(--ecms-text-2); }
    .close dd { margin: 0; font-weight: 600; }
    .close dd.text { font-weight: 400; text-align: end; }
    .close .bad dd { color: var(--ecms-bad); }
    .close .warn dd { color: var(--ecms-warn); }
    .lines-wrap { max-block-size: 40dvh; overflow: auto; border-radius: var(--ecms-radius-m); }
    table { inline-size: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
    th { text-align: start; font: var(--ecms-font-label); color: var(--ecms-text-2); padding: 8px; border-block-end: 1px solid var(--ecms-border-strong);
      position: sticky; inset-block-start: 0; background: var(--ecms-overlay); }
    td { padding: 8px; border-block-end: 1px solid var(--ecms-border); }
    .end { text-align: end; white-space: nowrap; }
    .strong { font-weight: 600; }
    tr.void td { color: var(--ecms-text-3); }
    tr.void .strong { text-decoration: line-through; }
    .tag { display: inline-flex; align-items: center; gap: 4px; margin-inline-start: 6px; padding: 0 6px; border-radius: var(--ecms-radius-pill); font-size: 12px; }
    .tag.warn { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    .tag.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .empty { margin: 0; color: var(--ecms-text-2); }
    @media (max-width: 599.98px) { th:nth-child(4), td:nth-child(4) { display: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShiftReportView {
  private readonly i18n = inject(I18nService);
  readonly report = input.required<ShiftReport>();
  protected readonly TID = TID;

  protected method(m: string): string {
    return methodLabel(this.i18n, m);
  }

  protected signed(l: ShiftLine): number {
    return signedLine(l);
  }
}

/**
 * The shift report on paper (printed by PosPrinter in the page's print-only slot after «إغلاق الوردية» or from «ملخص
 * اليوم»): thermal-friendly like the closing slip — pure black on white, one column on a roll.
 */
@Component({
  selector: 'ecms-pos-shift-slip',
  imports: [TranslocoDirective, ...I18N_PIPES],
  template: `
    <article class="slip" tuiTheme="light" [attr.data-paper]="paper()" *transloco="let t; read: 'pos.shiftReport'">
      @let r = report();
      <header class="head">
        <h1 class="center" dir="auto">{{ centerName() }}</h1>
        <h2 class="title">{{ t('title') }}</h2>
      </header>
      <dl class="rows">
        <div><dt>{{ t('shift') }}</dt><dd><bdi dir="ltr">{{ r.shift.shiftNo }}</bdi></dd></div>
        <div><dt>{{ t('drawer') }}</dt><dd><bdi>{{ r.shift.drawerName }}</bdi></dd></div>
        <div><dt>{{ t('cashier') }}</dt><dd><bdi>{{ r.shift.userName }}</bdi></dd></div>
        <div><dt>{{ t('openedAt') }}</dt><dd>{{ r.shift.openedAt | appDate: 'datetime' }}</dd></div>
        @if (r.shift.closedAt) { <div><dt>{{ t('closedAt') }}</dt><dd>{{ r.shift.closedAt | appDate: 'datetime' }}</dd></div> }
        <div><dt>{{ t('printedAt') }}</dt><dd>{{ r.generatedAt | appDate: 'datetime' }}</dd></div>
      </dl>
      <section class="block">
        <h3>{{ t('cash') }}</h3>
        <dl class="rows">
          @for (x of rows(); track x.key) { <div><dt>{{ t('rows.' + x.key) }}</dt><dd>{{ x.value | money }}</dd></div> }
        </dl>
      </section>
      <section class="total">
        <dl class="rows">
          <div class="strong"><dt>{{ t('expected') }}</dt><dd>{{ r.cash.expected | money }}</dd></div>
          @if (r.cash.pendingExpenses) { <div><dt>{{ t('pending') }}</dt><dd>{{ -r.cash.pendingExpenses | money }}</dd></div> }
          @if (r.shift.state === 'closed') {
            <div class="strong"><dt>{{ t('counted') }}</dt><dd>{{ r.shift.counted | money }}</dd></div>
            <div class="net"><dt>{{ t('variance') }}</dt><dd>{{ r.shift.variance | money }}</dd></div>
            @if (r.shift.handover) { <div><dt>{{ t('handover') }}</dt><dd>{{ r.shift.handover | money }}</dd></div> }
          }
        </dl>
        @if (r.shift.varianceReason) { <p class="note">{{ t('reason') }}: <bdi>{{ r.shift.varianceReason }}</bdi></p> }
      </section>
      @if (r.methods.length) {
        <section class="block">
          <h3>{{ t('byMethod') }}</h3>
          <dl class="rows">
            @for (m of r.methods; track m.method) { <div><dt>{{ method(m.method) }}</dt><dd>{{ m.net | money }}</dd></div> }
          </dl>
        </section>
      }
      @if (r.lines.length) {
        <section class="block">
          <h3>{{ t('lines') }}</h3>
          <ol class="lines">
            @for (l of r.lines; track l.kind + l.id) {
              <li [class.void]="l.state === 'void'">
                <div class="line-top"><bdi dir="ltr" class="no">{{ l.no }}</bdi><span class="amt">{{ signed(l) | money }}</span></div>
                <div class="line-sub">
                  <bdi class="who">{{ l.label ?? '—' }}</bdi>
                  <span>{{ l.createdAt | appDate: 'time' }} · {{ t('kind.' + l.kind) }}@if (l.state === 'pending') { · {{ t('pendingTag') }} }@if (l.state === 'void') { · {{ t('void') }} }</span>
                </div>
              </li>
            }
          </ol>
        </section>
      }
      <div class="sign"><span>{{ t('signCashier') }}</span><span class="line"></span></div>
      <div class="sign"><span>{{ t('signReceiver') }}</span><span class="line"></span></div>
    </article>
  `,
  styles: `
    :host { display: block; }
    .slip { inline-size: 100%; max-inline-size: 120mm; margin-inline: auto; padding: 4mm; background: #fff; font-size: 11.5px; line-height: 1.45;
      font-variant-numeric: tabular-nums; &, * { color: #000 !important; } }
    .slip[data-paper='80mm'] { inline-size: 72mm; padding-inline: 0; }
    .slip[data-paper='58mm'] { inline-size: 48mm; padding-inline: 0; font-size: 10.5px; }
    .head { text-align: center; padding-block-end: 2mm; border-block-end: 1.5px solid #000; }
    .center { margin: 0; font-size: 1.35em; font-weight: 700; line-height: 1.3; }
    .title { margin: 1mm 0 0; font-size: 1.15em; font-weight: 700; }
    h3 { margin: 0 0 1mm; font-size: 1em; font-weight: 700; }
    .rows { margin: 1.5mm 0; display: grid; gap: 1px; }
    .rows div { display: flex; justify-content: space-between; align-items: baseline; gap: 2mm; }
    .rows dd { margin: 0; font-weight: 600; text-align: end; white-space: nowrap; }
    .strong dt, .strong dd { font-weight: 700; }
    .block { padding-block: 2mm; border-block-start: 1px solid #000; }
    .total { padding: 2mm; border: 1.5px solid #000; margin-block: 2mm; }
    .net { font-size: 1.3em; dt, dd { font-weight: 700; } }
    .note { margin: 1mm 0 0; font-size: 0.92em; }
    .lines { list-style: none; margin: 0; padding: 0; }
    .lines li { padding-block: 1mm; border-block-end: 1px dashed #000; break-inside: avoid; }
    .lines li:last-child { border-block-end: 0; }
    .lines li.void .amt { text-decoration: line-through; }
    .line-top { display: flex; justify-content: space-between; gap: 2mm; font-weight: 700; }
    .line-sub { display: flex; flex-direction: column; font-size: 0.92em; }
    .who { overflow-wrap: anywhere; }
    .sign { display: flex; align-items: flex-end; gap: 2mm; margin-block-start: 6mm; }
    .sign:last-child { padding-block-end: 4mm; }
    .sign .line { flex: 1; block-size: 1.2em; border-block-end: 1px solid #000; }
    .head, .total, .sign { break-inside: avoid; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShiftSlip {
  private readonly i18n = inject(I18nService);
  readonly report = input.required<ShiftReport>();
  readonly paper = input.required<ReceiptPaper>();
  readonly centerName = input('');
  readonly rows = computed(() => cashRows(this.report().cash).map((r) => ({ key: r.key, value: r.sign * r.amount })));

  protected method(m: string): string {
    return methodLabel(this.i18n, m);
  }

  protected signed(l: ShiftLine): number {
    return signedLine(l);
  }
}
