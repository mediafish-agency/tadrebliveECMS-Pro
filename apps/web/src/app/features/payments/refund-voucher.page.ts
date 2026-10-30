import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, Injector, booleanAttribute, computed, effect, inject, input, signal } from '@angular/core';
import { TuiButton } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID, type RefundVoucherData } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageTitle } from '../../core/layout/page-title.service';
import { EmptyState } from '../../shared/ui/empty-state';
import { BillingApi } from './billing-api';
import { PAPER_LABEL } from './receipt-format';
import { printWhenReady, removePageStyle, syncPageStyle } from './receipt-print';
import { RefundVoucherDocument } from './refund-voucher-document';

/**
 * /print/refund/:id (staff, no shell; payment:refund or refund:read): the «إيصال استرداد» on the center's paper
 * (A5 / 80 mm / 58 mm), fetched again when the language changes (the server writes the lines in it). Prints itself once
 * the fonts and images are ready (?autoprint=0 to skip), like the payment receipt.
 */
@Component({
  selector: 'ecms-refund-voucher',
  imports: [TuiButton, TuiSkeleton, TranslocoDirective, EmptyState, RefundVoucherDocument],
  providers: [provideTranslocoScope('payments')],
  template: `
    <ng-container *transloco="let t">
      <nav class="toolbar no-print" [attr.aria-label]="t('payments.receipt.toolbar')">
        <button tuiButton type="button" appearance="accent" iconStart="@tui.printer" (click)="print()" [disabled]="!data()"
                [attr.data-testid]="TID.payment.receiptPrint">
          {{ t('payments.receipt.print') }}
        </button>
        <button tuiButton type="button" appearance="secondary" iconStart="@tui.languages" (click)="i18n.toggle()">
          {{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}
        </button>
        @if (data()) {
          <span class="paper-hint">{{ t('payments.receipt.paper') }} <bdi dir="ltr">{{ paperLabel() }}</bdi></span>
        }
      </nav>

      @if (data(); as d) {
        <ecms-refund-voucher-document class="enter" [data]="d" [paper]="paper()" />
      } @else if (error()) {
        <div class="receipt-state" tuiTheme="light">
          <ecms-empty-state icon="receipt-text" [title]="t('payments.voucher.notFound')" message="" />
        </div>
      } @else {
        <div class="receipt-state skeleton" tuiTheme="light" aria-busy="true">
          <span class="sk sk-title" [tuiSkeleton]="true">—</span>
          <span class="sk sk-line" [tuiSkeleton]="true">—</span>
          <span class="sk sk-line short" [tuiSkeleton]="true">—</span>
          <span class="sk sk-block" [tuiSkeleton]="true">—</span>
        </div>
      }
    </ng-container>
  `,
  styleUrl: './receipt.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RefundVoucherPage {
  private billing = inject(BillingApi);
  private toast = inject(Toast);
  private doc = inject(DOCUMENT);
  private injector = inject(Injector);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private pageTitle = inject(PageTitle);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;

  /** route param */
  readonly id = input.required<string>();
  /** query param: ?autoprint=0 disables the automatic print dialog */
  readonly autoprint = input(true, {
    transform: (v: unknown) => (v === undefined || v === null || v === '' ? true : v !== '0' && booleanAttribute(v)),
  });

  readonly data = signal<RefundVoucherData | null>(null);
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
      const sub = this.billing.refundVoucher(id).subscribe({
        next: (d) => {
          this.error.set(false);
          this.data.set(d);
        },
        error: (e) => {
          if (this.data()) return; // a language switch that failed keeps the voucher on screen
          this.error.set(true);
          this.toast.error(e);
        },
      });
      onCleanup(() => sub.unsubscribe());
    });

    effect(() => syncPageStyle(this.doc, this.paper()));
    inject(DestroyRef).onDestroy(() => removePageStyle(this.doc));
    effect(() => {
      const d = this.data();
      this.pageTitle.set(d ? this.i18n.t('payments.voucher.docTitle', { no: d.refund.refundNo }) : this.i18n.t('payments.voucher.title'));
    });

    effect(() => {
      if (!this.data() || this.printed || !this.autoprint()) return;
      this.printed = true;
      void printWhenReady(this.injector, () => this.host.nativeElement.querySelector('ecms-refund-voucher-document'), { document: true });
    });
  }

  print() {
    void printWhenReady(this.injector, () => this.host.nativeElement.querySelector('ecms-refund-voucher-document'), { document: true });
  }
}
