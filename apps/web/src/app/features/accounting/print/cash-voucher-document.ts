import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, type CashVoucherData, type ReceiptPaper } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { amountToArabicWords } from '../../payments/amount-words';

/**
 * The printed cash voucher of «الحسابات» (presentational): «إذن صرف» (an expense EX-…), «إذن قبض» (other income OI-…),
 * «إيداع نقدية» / «سحب نقدية» / «إذن تحويل» (CT-…) — the receipt's sibling on the same papers (A5 / 80 / 58 mm) with the
 * same stylesheet (receipt-document.scss): the center, the number and date, the category, from / to, the payee or payer,
 * the amount in figures and words, the note, who recorded and approved it, the shift; «توقيع المستلم». A pending expense
 * says it waits for approval; a void one shows the banner and the stamp.
 */
@Component({
  selector: 'ecms-acc-voucher-document',
  imports: [TranslocoDirective, ...I18N_PIPES],
  templateUrl: './cash-voucher-document.html',
  styleUrl: '../../payments/receipt-document.scss',
  styles: `
    .closing .signature { max-inline-size: none; }
    .receipt .void-reason { margin: 4px 0 0; text-align: center; font-size: 0.9em; }
    .pending-banner { margin: 0 0 var(--ecms-space-2); padding: 4px 8px; border: 1.5px dashed var(--ecms-charcoal); text-align: center; font-weight: 600; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.thermal]': 'thermal()' },
})
export class CashVoucherDocument {
  protected i18n = inject(I18nService);
  protected readonly TID = TID;

  readonly data = input.required<CashVoucherData>();
  readonly paper = input.required<ReceiptPaper>();

  protected readonly thermal = computed(() => this.paper() !== 'a5');
  protected readonly isVoid = computed(() => this.data().state === 'void');
  protected readonly words = computed(() => amountToArabicWords(this.data().amount));
  /** expense | income | in | out | transfer */
  protected readonly titleKey = computed(() => {
    const d = this.data();
    return d.kind === 'transfer' ? (d.direction ?? 'transfer') : d.kind;
  });
  protected readonly centerName = computed(() => {
    const c = this.data().center;
    return this.i18n.lang() === 'en' && c.nameEn ? c.nameEn : c.nameAr;
  });
  /** a logo that fails to load is dropped */
  protected readonly logo = linkedSignal(() => this.data().center.logoUrl);
}
