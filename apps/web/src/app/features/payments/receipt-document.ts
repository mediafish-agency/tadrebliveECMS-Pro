import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { PAYMENT_METHODS, TID, type PublicReceiptData, type ReceiptData, type ReceiptLine, type ReceiptPaper } from '@ecms/shared';
import { AppDatePipe, I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { amountToArabicWords } from './amount-words';
import { lineExtras, receiptTitleKey } from './receipt-format';
import { receiptQr } from './receipt-qr';

/**
 * The printed receipt itself (presentational): A5 or a thermal roll (80 / 58 mm). Used by the staff page
 * (/print/receipt/:id, ReceiptData: shows the cashier) and the public one (/r/:token, PublicReceiptData).
 * Thermal: pure black, solid rules, bold amounts, grayscale images. The QR opens the receipt online.
 */
@Component({
  selector: 'ecms-receipt-document',
  imports: [TranslocoDirective, ...I18N_PIPES],
  providers: [AppDatePipe],
  templateUrl: './receipt-document.html',
  styleUrl: './receipt-document.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.thermal]': 'thermal()', '[class.online]': 'online()' },
})
export class ReceiptDocument {
  private datePipe = inject(AppDatePipe);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;

  readonly data = input.required<PublicReceiptData | ReceiptData>();
  readonly paper = input.required<ReceiptPaper>();
  /** the public page: the signature line and the QR (pointing at this very page) show on paper only */
  readonly online = input(false);

  protected readonly thermal = computed(() => this.paper() !== 'a5');
  protected readonly isVoid = computed(() => this.data().payment.state === 'void');
  protected readonly titleKey = computed(() => receiptTitleKey(this.data().payment.method));
  protected readonly words = computed(() => amountToArabicWords(this.data().payment.amount));
  protected readonly qr = computed(() => receiptQr(this.data().publicUrl));
  protected readonly receivedBy = computed(() => {
    const d = this.data();
    return 'receivedBy' in d ? d.receivedBy : null;
  });
  protected readonly method = computed(() => {
    const m = this.data().payment.method;
    const opt = PAYMENT_METHODS.find((o) => o.value === m);
    return opt ? this.i18n.l(opt.label) : m;
  });
  protected readonly centerName = computed(() => {
    const c = this.data().center;
    return this.i18n.lang() === 'en' && c.nameEn ? c.nameEn : c.nameAr;
  });
  /** a logo that fails to load is dropped (it never leaves a broken-image box on the paper) */
  protected readonly logo = linkedSignal(() => this.data().center.logoUrl);

  /** group / period of a line, minus what its description already says */
  protected extras(line: ReceiptLine): string {
    const p = line.periodMonth;
    const month = p ? this.datePipe.transform(p.length === 7 ? `${p}-01` : p, 'month') : '';
    return lineExtras(line, month);
  }
}
