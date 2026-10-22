import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { PAYMENT_METHODS, TID, type ReceiptPaper, type RefundVoucherData, type RefundVoucherLine } from '@ecms/shared';
import { AppDatePipe, I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { amountToArabicWords } from './amount-words';
import { lineExtras, voucherSign } from './receipt-format';

/**
 * The printed refund voucher («إيصال استرداد», presentational): the receipt's sibling, on the same papers (A5 / 80 / 58 mm)
 * with the same stylesheet (receipt-document.scss), logo and «Powered by». «صُرف إلى» the student; the lines come from the
 * refund's stored breakdown (+ from the credit, + a cancelled charge, − dues settled, − deduction, − kept as credit);
 * «توقيع المستلم»; no QR (a voucher has no public link). A cancelled refund shows the banner and the stamp.
 */
@Component({
  selector: 'ecms-refund-voucher-document',
  imports: [TranslocoDirective, ...I18N_PIPES],
  providers: [AppDatePipe],
  templateUrl: './refund-voucher-document.html',
  styleUrl: './receipt-document.scss',
  // on top of the receipt's sheet: the signature takes the row (no QR), the signs, the reason row
  styles: `
    .closing .signature { max-inline-size: none; }
    .lines .sign { display: inline-block; min-inline-size: 0.9em; text-align: center; }
    .lines tr.minus .amount { font-weight: 500; }
    .meta.reason { margin-block: 0 var(--ecms-space-2); }
    .receipt .void-reason { margin: 4px 0 0; text-align: center; font-size: 0.9em; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.thermal]': 'thermal()' },
})
export class RefundVoucherDocument {
  private datePipe = inject(AppDatePipe);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;

  readonly data = input.required<RefundVoucherData>();
  readonly paper = input.required<ReceiptPaper>();

  protected readonly thermal = computed(() => this.paper() !== 'a5');
  protected readonly isVoid = computed(() => this.data().refund.state === 'void');
  protected readonly words = computed(() => amountToArabicWords(this.data().refund.amount));
  protected readonly method = computed(() => {
    const m = this.data().refund.method;
    const opt = PAYMENT_METHODS.find((o) => o.value === m);
    return opt ? this.i18n.l(opt.label) : m;
  });
  protected readonly centerName = computed(() => {
    const c = this.data().center;
    return this.i18n.lang() === 'en' && c.nameEn ? c.nameEn : c.nameAr;
  });
  /** a logo that fails to load is dropped (never a broken-image box on the paper) */
  protected readonly logo = linkedSignal(() => this.data().center.logoUrl);

  protected readonly sign = voucherSign;
  /** «، » in Arabic, «, » in English */
  protected readonly sep = computed(() => (this.i18n.lang() === 'ar' ? '، ' : ', '));

  /** group / period of a line, minus what its description already says */
  protected extras(line: RefundVoucherLine): string {
    const p = line.periodMonth;
    const month = p ? this.datePipe.transform(p.length === 7 ? `${p}-01` : p, 'month') : '';
    return lineExtras(line, month);
  }
}
