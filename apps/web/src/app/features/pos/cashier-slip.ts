import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { PAYMENT_METHODS, type CashierLine, type CashierSummary, type ReceiptPaper } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';

/**
 * The «ملخص اليوم» closing slip (presentational, printed by PosPrinter in the page's print-only slot): the center, the
 * user and the day, the totals by method, the counts (walk-in book sales and free copies handed over too), the receipt
 * range, then every line. Thermal-friendly like the
 * receipt: pure black on white, solid rules, bold amounts, one column on a roll (72 / 48 mm of print band).
 */
@Component({
  selector: 'ecms-cashier-slip',
  imports: [TranslocoDirective, ...I18N_PIPES],
  template: `
    <article class="slip" tuiTheme="light" [attr.data-paper]="paper()" *transloco="let t; read: 'pos.summary'">
      @let d = data();
      <header class="head">
        <h1 class="center" dir="auto">{{ centerName() }}</h1>
        <h2 class="title">{{ t('title') }}</h2>
      </header>
      <dl class="rows">
        <div><dt>{{ t('date') }}</dt><dd>{{ d.date | appDate }}</dd></div>
        <div><dt>{{ t('cashier') }}</dt><dd><bdi>{{ d.cashier.name }}</bdi></dd></div>
        <div><dt>{{ t('printedAt') }}</dt><dd>{{ d.generatedAt | appDate: 'datetime' }}</dd></div>
        @if (d.firstReceiptNo) {
          <div><dt>{{ t('receipts') }}</dt><dd><bdi dir="ltr">{{ d.firstReceiptNo }}@if (d.lastReceiptNo && d.lastReceiptNo !== d.firstReceiptNo) { – {{ d.lastReceiptNo }} }</bdi></dd></div>
        }
      </dl>

      <section class="block">
        <h3>{{ t('byMethod') }}</h3>
        @for (m of d.methods; track m.method) {
          <div class="method">
            <strong>{{ methodLabel(m.method) }}</strong>
            <dl class="rows">
              <div><dt>{{ t('collected') }} ({{ m.payments | num }})</dt><dd>{{ m.collected | money }}</dd></div>
              @if (m.refunds) { <div><dt>{{ t('refunded') }} ({{ m.refunds | num }})</dt><dd>{{ m.refunded | money }}</dd></div> }
              <div class="strong"><dt>{{ t('net') }}</dt><dd>{{ m.net | money }}</dd></div>
            </dl>
          </div>
        } @empty {
          <p class="muted">{{ t('empty') }}</p>
        }
      </section>

      <section class="total">
        <dl class="rows">
          <div><dt>{{ t('collected') }} ({{ d.payments | num }})</dt><dd>{{ d.collected | money }}</dd></div>
          <div><dt>{{ t('refunded') }} ({{ d.refunds | num }})</dt><dd>{{ d.refunded | money }}</dd></div>
          <div class="net"><dt>{{ t('net') }}</dt><dd>{{ d.net | money }}</dd></div>
        </dl>
        @if (d.voided) { <p class="note">{{ t('voided', { n: (d.voided | num) }) }} · {{ d.voidedAmount | money }}</p> }
        @if (d.backdated) { <p class="note">{{ t('backdatedCount', { n: (d.backdated | num) }) }}</p> }
        @if (d.walkIns) { <p class="note">{{ t('walkIns', { n: (d.walkIns | num) }) }} · {{ d.walkInNet | money }}</p> }
        @if (d.handovers) { <p class="note">{{ t('handovers', { n: (d.handovers | num) }) }}</p> }
      </section>

      @if (d.lines.length) {
        <section class="block">
          <h3>{{ t('lines') }}</h3>
          <ol class="lines">
            @for (l of d.lines; track l.kind + l.id) {
              <li [class.void]="!l.counted">
                <div class="line-top">
                  <bdi dir="ltr" class="no">{{ l.no }}</bdi>
                  <span class="amt">{{ signed(l) | money }}</span>
                </div>
                <div class="line-sub">
                  <bdi class="who">{{ l.studentName ?? t('kind.walk_in') }}</bdi>
                  <span>{{ l.createdAt | appDate: 'time' }} · {{ methodLabel(l.method) }}@if (l.kind !== 'payment') { · {{ t('kind.' + l.kind) }} }@if (l.state === 'void') { · {{ t('void') }} }@if (l.backdated) { · {{ t('backdated') }} }</span>
                </div>
              </li>
            }
          </ol>
        </section>
      }

      <div class="sign"><span>{{ t('signature') }}</span><span class="line"></span></div>
    </article>
  `,
  styles: `
    :host { display: block; }
    .slip {
      inline-size: 100%; max-inline-size: 120mm; margin-inline: auto; padding: 4mm;
      background: #fff; font-size: 11.5px; line-height: 1.45; font-variant-numeric: tabular-nums;
      &, * { color: #000 !important; }
    }
    .slip[data-paper='80mm'] { inline-size: 72mm; padding-inline: 0; }
    .slip[data-paper='58mm'] { inline-size: 48mm; padding-inline: 0; font-size: 10.5px; }
    .head { text-align: center; padding-block-end: 2mm; border-block-end: 1.5px solid #000; }
    .center { margin: 0; font-size: 1.35em; font-weight: 700; line-height: 1.3; }
    .title { margin: 1mm 0 0; font-size: 1.15em; font-weight: 700; }
    h3 { margin: 0 0 1mm; font-size: 1em; font-weight: 700; }
    .rows { margin: 1.5mm 0; display: grid; gap: 1px; }
    .rows div { display: flex; justify-content: space-between; align-items: baseline; gap: 2mm; }
    .rows dt { min-inline-size: 0; }
    .rows dd { margin: 0; font-weight: 600; text-align: end; white-space: nowrap; }
    .strong dd, .strong dt { font-weight: 700; }
    .block { padding-block: 2mm; border-block-start: 1px solid #000; }
    .method { padding-block: 1mm; }
    .method + .method { border-block-start: 1px dashed #000; }
    .total { padding: 2mm; border: 1.5px solid #000; margin-block: 2mm; }
    .net { font-size: 1.3em; dt, dd { font-weight: 700; } }
    .note { margin: 1mm 0 0; font-size: 0.92em; }
    .muted { margin: 0; }
    .lines { list-style: none; margin: 0; padding: 0; }
    .lines li { padding-block: 1mm; border-block-end: 1px dashed #000; break-inside: avoid; }
    .lines li:last-child { border-block-end: 0; }
    .lines li.void .amt { text-decoration: line-through; }
    .line-top { display: flex; justify-content: space-between; gap: 2mm; font-weight: 700; }
    .line-sub { display: flex; flex-direction: column; font-size: 0.92em; }
    .who { overflow-wrap: anywhere; }
    .sign { display: flex; align-items: flex-end; gap: 2mm; margin-block-start: 6mm; padding-block-end: 4mm; }
    .sign .line { flex: 1; block-size: 1.2em; border-block-end: 1px solid #000; }
    .head, .total, .sign { break-inside: avoid; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CashierSlip {
  private i18n = inject(I18nService);
  readonly data = input.required<CashierSummary>();
  readonly paper = input.required<ReceiptPaper>();
  readonly centerName = input('');

  private readonly methods = computed(() => new Map(PAYMENT_METHODS.map((m) => [m.value, m.label])));

  protected methodLabel(method: string): string {
    const l = this.methods().get(method);
    return l ? this.i18n.l(l) : method;
  }

  /** a refund and a walk-in's cash back read as money out */
  protected signed(l: CashierLine): number {
    return l.kind === 'refund' || l.kind === 'walk_in_return' ? -l.amount : l.amount;
  }
}
