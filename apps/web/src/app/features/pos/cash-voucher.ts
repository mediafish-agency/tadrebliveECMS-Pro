import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import type { CashVoucherData, ReceiptPaper } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';

/** The voucher's title key: «إذن صرف» (an expense), «إذن قبض» (other income), «إذن إيداع / سحب / تحويل» (a CT- document). */
export function voucherTitleKey(v: Pick<CashVoucherData, 'kind' | 'direction'>): string {
  if (v.kind === 'expense') return 'expense';
  if (v.kind === 'income') return 'income';
  return v.direction ?? 'transfer';
}

/**
 * A cash document on paper (API.acc.voucher; printed by PosPrinter in the page's print-only slot, 80 / 58 mm or A5 like the
 * receipts): the center, the title, the number and date, the category / sides / party, the amount in a box, who recorded
 * (and approved) it, the shift, a pending / void stamp, and two signature lines.
 */
@Component({
  selector: 'ecms-pos-cash-voucher',
  imports: [TranslocoDirective, ...I18N_PIPES],
  template: `
    <article class="slip" tuiTheme="light" [attr.data-paper]="paper()" *transloco="let t; read: 'pos.voucher'">
      @let v = data();
      <header class="head">
        @if (v.center.logoUrl) { <img class="logo" [src]="v.center.logoUrl" alt="" /> }
        <h1 class="center" dir="auto">{{ v.center.nameAr }}</h1>
        @if (v.center.phone) { <p class="sub"><bdi dir="ltr">{{ v.center.phone }}</bdi></p> }
        <h2 class="title">{{ t(titleKey()) }}</h2>
        @if (v.state !== 'posted') { <p class="stamp">{{ t(v.state) }}</p> }
      </header>
      <dl class="rows">
        <div><dt>{{ t('no') }}</dt><dd><bdi dir="ltr">{{ v.no }}</bdi></dd></div>
        <div><dt>{{ t('date') }}</dt><dd>{{ v.date | appDate }}</dd></div>
        @if (v.category) { <div><dt>{{ t('category') }}</dt><dd><bdi>{{ v.category }}</bdi></dd></div> }
        @if (v.from) { <div><dt>{{ t('from') }}</dt><dd><bdi>{{ v.from }}</bdi></dd></div> }
        @if (v.to) { <div><dt>{{ t('to') }}</dt><dd><bdi>{{ v.to }}</bdi></dd></div> }
        @if (v.party) { <div><dt>{{ t(v.kind === 'expense' ? 'payee' : 'payer') }}</dt><dd><bdi>{{ v.party }}</bdi></dd></div> }
        @if (v.shiftNo) { <div><dt>{{ t('shift') }}</dt><dd><bdi dir="ltr">{{ v.shiftNo }}</bdi></dd></div> }
      </dl>
      <section class="total">
        <div class="amount"><span>{{ t('amount') }}</span><strong>{{ v.amount | money }}</strong></div>
      </section>
      @if (v.note) { <p class="note">{{ t('note') }}: <bdi>{{ v.note }}</bdi></p> }
      @if (v.voidReason) { <p class="note">{{ t('voidReason') }}: <bdi>{{ v.voidReason }}</bdi></p> }
      <dl class="rows small">
        @if (v.by) { <div><dt>{{ t('by') }}</dt><dd><bdi>{{ v.by }}</bdi></dd></div> }
        @if (v.approvedBy) { <div><dt>{{ t('approvedBy') }}</dt><dd><bdi>{{ v.approvedBy }}</bdi></dd></div> }
        <div><dt>{{ t('recordedAt') }}</dt><dd>{{ v.createdAt | appDate: 'datetime' }}</dd></div>
      </dl>
      <div class="sign"><span>{{ t(v.kind === 'income' ? 'signPayer' : 'signReceiver') }}</span><span class="line"></span></div>
      <div class="sign"><span>{{ t('signCashier') }}</span><span class="line"></span></div>
    </article>
  `,
  styles: `
    :host { display: block; }
    .slip { inline-size: 100%; max-inline-size: 140mm; margin-inline: auto; padding: 5mm; background: #fff; font-size: 12px; line-height: 1.45;
      font-variant-numeric: tabular-nums; &, * { color: #000 !important; } }
    .slip[data-paper='80mm'] { inline-size: 72mm; padding-inline: 0; font-size: 11.5px; }
    .slip[data-paper='58mm'] { inline-size: 48mm; padding-inline: 0; font-size: 10.5px; }
    .head { text-align: center; padding-block-end: 2mm; border-block-end: 1.5px solid #000; }
    .logo { max-block-size: 14mm; max-inline-size: 40mm; object-fit: contain; filter: grayscale(1); }
    .center { margin: 0; font-size: 1.35em; font-weight: 700; line-height: 1.3; }
    .sub { margin: 0; }
    .title { margin: 1.5mm 0 0; font-size: 1.2em; font-weight: 700; }
    .stamp { display: inline-block; margin: 1.5mm 0 0; padding: 0.5mm 3mm; border: 1.5px solid #000; font-weight: 700; }
    .rows { margin: 2mm 0; display: grid; gap: 1px; }
    .rows div { display: flex; justify-content: space-between; align-items: baseline; gap: 2mm; }
    .rows dd { margin: 0; font-weight: 600; text-align: end; overflow-wrap: anywhere; }
    .rows.small { font-size: 0.92em; }
    .total { padding: 2mm; border: 1.5px solid #000; margin-block: 2mm; }
    .amount { display: flex; justify-content: space-between; align-items: baseline; gap: 2mm; font-size: 1.35em; font-weight: 700; }
    .note { margin: 1mm 0; font-size: 0.95em; overflow-wrap: anywhere; }
    .sign { display: flex; align-items: flex-end; gap: 2mm; margin-block-start: 6mm; }
    .sign:last-child { padding-block-end: 4mm; }
    .sign .line { flex: 1; block-size: 1.2em; border-block-end: 1px solid #000; }
    .head, .total, .sign { break-inside: avoid; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CashVoucherDocument {
  readonly data = input.required<CashVoucherData>();
  readonly paper = input.required<ReceiptPaper>();
  readonly titleKey = computed(() => voucherTitleKey(this.data()));
}
