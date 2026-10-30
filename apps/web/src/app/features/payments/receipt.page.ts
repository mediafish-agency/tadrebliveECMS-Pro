import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, Injector, booleanAttribute, computed, effect, inject, input, signal } from '@angular/core';
import { TuiButton } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID, type ReceiptData } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EmptyState } from '../../shared/ui/empty-state';
import { BillingApi } from './billing-api';
import { ReceiptDocument } from './receipt-document';
import { PAPER_LABEL } from './receipt-format';
import { printWhenReady, removePageStyle, syncPageStyle } from './receipt-print';

/**
 * /print/receipt/:id (staff, no shell). The printable receipt on the center's paper (A5 / 80 mm / 58 mm), fetched again
 * when the language changes (the server writes the lines in it). Prints itself once the fonts and images are ready
 * (?autoprint=0 to skip).
 */
@Component({
  selector: 'ecms-receipt',
  imports: [TuiButton, TuiSkeleton, TranslocoDirective, EmptyState, ReceiptDocument],
  providers: [provideTranslocoScope('payments')],
  templateUrl: './receipt.page.html',
  styleUrl: './receipt.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReceiptPage {
  private billing = inject(BillingApi);
  private toast = inject(Toast);
  private doc = inject(DOCUMENT);
  private injector = inject(Injector);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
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
  protected readonly paperLabel = computed(() => PAPER_LABEL[this.paper()]);

  constructor() {
    effect((onCleanup) => {
      const id = Number(this.id());
      this.i18n.lang(); // the lines and the student's name come in the request's language
      if (!Number.isFinite(id) || id <= 0) {
        this.error.set(true);
        return;
      }
      const sub = this.billing.receipt(id).subscribe({
        next: (d) => {
          this.error.set(false);
          this.data.set(d);
        },
        error: (e) => {
          this.error.set(true);
          this.toast.error(e);
        },
      });
      onCleanup(() => sub.unsubscribe());
    });

    effect(() => syncPageStyle(this.doc, this.paper()));
    inject(DestroyRef).onDestroy(() => removePageStyle(this.doc));

    effect(() => {
      if (!this.data() || this.printed || !this.autoprint()) return;
      this.printed = true;
      void printWhenReady(this.injector, () => this.host.nativeElement.querySelector('ecms-receipt-document'), { document: true });
    });
  }

  print() {
    void printWhenReady(this.injector, () => this.host.nativeElement.querySelector('ecms-receipt-document'), { document: true });
  }
}
