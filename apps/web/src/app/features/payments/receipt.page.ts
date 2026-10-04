import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, booleanAttribute, computed, effect, inject, input, signal } from '@angular/core';
import { TuiButton } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { PAYMENT_METHODS, TID, type ReceiptData } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { AppDatePipe, I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { EmptyState } from '../../shared/ui/empty-state';
import { amountToArabicWords } from './amount-words';
import { BillingApi } from './billing-api';

const PAGE_STYLE_ID = 'ecms-receipt-page-size';

/**
 * /print/receipt/:id (no shell). Printable receipt: A5 or 80 mm thermal (center setting) via @page,
 * amount in figures and in Arabic words; prints automatically once fonts are ready (?autoprint=0 to skip).
 */
@Component({
  selector: 'ecms-receipt',
  imports: [TuiButton, TuiSkeleton, TranslocoDirective, EmptyState, ...I18N_PIPES],
  providers: [provideTranslocoScope('payments'), AppDatePipe],
  templateUrl: './receipt.page.html',
  styleUrl: './receipt.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReceiptPage {
  private billing = inject(BillingApi);
  private toast = inject(Toast);
  private doc = inject(DOCUMENT);
  private datePipe = inject(AppDatePipe);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;

  /** route param */
  readonly id = input.required<string>();
  /** query param: ?autoprint=0 disables the automatic print dialog */
  readonly autoprint = input(true, {
    transform: (v: unknown) => (v === undefined || v === null || v === '' ? true : v !== '0' && booleanAttribute(v)),
  });

  readonly data = signal<ReceiptData | null>(null);
  readonly error = signal(false);
  private printed = false;

  readonly paper = computed(() => this.data()?.center.receiptPaper ?? 'a5');
  readonly words = computed(() => amountToArabicWords(this.data()?.payment.amount));
  readonly method = computed(() => {
    const m = this.data()?.payment.method;
    const opt = PAYMENT_METHODS.find((o) => o.value === m);
    return opt ? this.i18n.l(opt.label) : (m ?? '');
  });
  readonly isVoid = computed(() => this.data()?.payment.state === 'void');
  readonly centerName = computed(() => {
    const c = this.data()?.center;
    if (!c) return '';
    return this.i18n.lang() === 'en' && c.nameEn ? c.nameEn : c.nameAr;
  });

  /** group / period of a line, minus what its description already says (the server often includes both) */
  protected lineExtras(line: ReceiptData['lines'][number]): string {
    const month = line.periodMonth ? this.datePipe.transform(line.periodMonth.length === 7 ? `${line.periodMonth}-01` : line.periodMonth, 'month') : '';
    return [line.groupName ?? '', month].filter((x) => x && !line.description.includes(x)).join(' · ');
  }

  constructor() {
    effect((onCleanup) => {
      const id = Number(this.id());
      if (!Number.isFinite(id) || id <= 0) {
        this.error.set(true);
        return;
      }
      const sub = this.billing.receipt(id).subscribe({
        next: (d) => this.data.set(d),
        error: (e) => {
          this.error.set(true);
          this.toast.error(e);
        },
      });
      onCleanup(() => sub.unsubscribe());
    });

    // @page size must be global CSS: inject one <style> and keep it in sync with the center's paper setting.
    effect(() => {
      const paper = this.paper();
      let el = this.doc.getElementById(PAGE_STYLE_ID) as HTMLStyleElement | null;
      if (!el) {
        el = this.doc.createElement('style');
        el.id = PAGE_STYLE_ID;
        this.doc.head.appendChild(el);
      }
      el.textContent = paper === '80mm' ? '@page { size: 80mm auto; margin: 3mm; }' : '@page { size: A5 portrait; margin: 10mm; }';
    });
    inject(DestroyRef).onDestroy(() => this.doc.getElementById(PAGE_STYLE_ID)?.remove());

    effect(() => {
      if (!this.data() || this.printed || !this.autoprint()) return;
      this.printed = true;
      void this.printWhenReady();
    });
  }

  private async printWhenReady() {
    try {
      await this.doc.fonts?.ready;
    } catch {
      /* fonts API unavailable — print anyway */
    }
    // one frame so the receipt is laid out with the loaded fonts
    requestAnimationFrame(() => this.print());
  }

  print() {
    this.doc.defaultView?.print();
  }
}
