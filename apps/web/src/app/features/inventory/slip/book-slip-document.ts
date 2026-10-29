import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { PAYMENT_METHODS, TID, type BookSlipData, type ReceiptPaper } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';

/**
 * The printed paper of an order without a student receipt (presentational; inventory.ts BookSlipData): the hand-over
 * slip «إيصال تسليم» (free copies), the walk-in sale «إيصال بيع» WS-… and its return «إيصال مرتجع». Printed by the POS's
 * printer in the page's print-only slot, and by /print/book-slip/:orderId. Thermal-friendly like the receipt: black on
 * white, solid rules, one column on a roll (72 / 48 mm of print band). Needs the `inventory` translation scope.
 */
@Component({
  selector: 'ecms-book-slip-document',
  imports: [TranslocoDirective, ...I18N_PIPES],
  template: `
    <article class="slip" tuiTheme="light" [attr.data-paper]="paper()" [attr.data-testid]="TID.inv.slip" *transloco="let t; read: 'inventory.slip'">
      @let d = data();
      <header class="head">
        @if (d.center.logoUrl) { <img class="logo" [src]="d.center.logoUrl" alt="" /> }
        <h1 class="center" dir="auto">{{ i18n.lang() === 'en' && d.center.nameEn ? d.center.nameEn : d.center.nameAr }}</h1>
        @if (d.center.phone) { <p class="contact"><bdi dir="ltr">{{ d.center.phone }}</bdi></p> }
        <h2 class="title">{{ t('title.' + d.kind) }}</h2>
      </header>
      <dl class="rows">
        <div><dt>{{ t('no') }}</dt><dd><bdi dir="ltr">{{ d.no }}</bdi></dd></div>
        @if (d.no !== d.orderNo) { <div><dt>{{ t('orderNo') }}</dt><dd><bdi dir="ltr">{{ d.orderNo }}</bdi></dd></div> }
        <div><dt>{{ t('at') }}</dt><dd>{{ d.at | appDate: 'datetime' }}</dd></div>
        @if (d.student) {
          <div><dt>{{ t('student') }}</dt><dd><bdi>{{ d.student.name }}</bdi> · <bdi dir="ltr">{{ d.student.code }}</bdi></dd></div>
        } @else if (d.buyer?.name || d.buyer?.phone) {
          <div><dt>{{ t('buyer') }}</dt><dd>@if (d.buyer?.name) { <bdi>{{ d.buyer?.name }}</bdi> }@if (d.buyer?.phone) { · <bdi dir="ltr">{{ d.buyer?.phone }}</bdi> }</dd></div>
        }
      </dl>
      <table class="lines">
        <thead><tr><th>{{ t('item') }}</th><th class="n">{{ t('qty') }}</th><th class="n">{{ t('amount') }}</th></tr></thead>
        <tbody>
          @for (l of d.lines; track $index) {
            <tr>
              <td><bdi>{{ l.name }}</bdi>@if (l.free) { <small class="free">{{ t('free') }}</small> }</td>
              <td class="n">{{ l.qty | num }}</td>
              <td class="n">{{ l.free ? t('free') : (l.amount | money) }}</td>
            </tr>
          }
        </tbody>
      </table>
      @if (d.kind !== 'handover') {
        <dl class="rows total">
          <div><dt>{{ t(d.kind === 'walk_in_return' ? 'refunded' : 'total') }}</dt><dd>{{ d.total | money }}</dd></div>
          @if (d.method) { <div><dt>{{ t('method') }}</dt><dd>{{ methodLabel(d.method) }}</dd></div> }
        </dl>
      }
      @if (d.by) { <p class="by">{{ t('by') }}: <bdi>{{ d.by }}</bdi></p> }
      @if (d.kind === 'handover') { <div class="sign"><span>{{ t('received') }}</span><span class="line"></span></div> }
      @if (d.center.footer) { <p class="footer" dir="auto">{{ d.center.footer }}</p> }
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
    .logo { max-block-size: 14mm; max-inline-size: 40mm; object-fit: contain; }
    .center { margin: 0; font-size: 1.35em; font-weight: 700; line-height: 1.3; }
    .contact { margin: 0; }
    .title { margin: 1mm 0 0; font-size: 1.15em; font-weight: 700; }
    .rows { margin: 1.5mm 0; display: grid; gap: 1px; }
    .rows div { display: flex; justify-content: space-between; align-items: baseline; gap: 2mm; }
    .rows dd { margin: 0; font-weight: 600; text-align: end; }
    .lines { inline-size: 100%; border-collapse: collapse; margin-block: 2mm; }
    .lines th, .lines td { padding: 1mm 0.5mm; border-block-end: 1px dashed #000; text-align: start; vertical-align: top; }
    .lines th { border-block-end: 1px solid #000; font-weight: 700; }
    .lines .n { text-align: end; white-space: nowrap; }
    .free { display: inline-block; margin-inline-start: 1mm; font-weight: 700; }
    .total { padding: 2mm; border: 1.5px solid #000; font-size: 1.15em; dt, dd { font-weight: 700; } }
    .by, .footer { margin: 1.5mm 0 0; font-size: 0.92em; }
    .footer { text-align: center; }
    .sign { display: flex; align-items: flex-end; gap: 2mm; margin-block-start: 6mm; padding-block-end: 4mm; }
    .sign .line { flex: 1; block-size: 1.2em; border-block-end: 1px solid #000; }
    .head, .total, .sign { break-inside: avoid; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BookSlipDocument {
  protected readonly i18n = inject(I18nService);
  protected readonly TID = TID;
  readonly data = input.required<BookSlipData>();
  readonly paper = input.required<ReceiptPaper>();

  private readonly methods = computed(() => new Map(PAYMENT_METHODS.map((m) => [m.value, m.label])));

  protected methodLabel(method: string): string {
    const l = this.methods().get(method);
    return l ? this.i18n.l(l) : method;
  }
}
