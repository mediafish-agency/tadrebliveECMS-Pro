import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, Injector, booleanAttribute, computed, effect, inject, input, signal } from '@angular/core';
import { TuiButton } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID, type BookSlipData } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageTitle } from '../../../core/layout/page-title.service';
import { EmptyState } from '../../../shared/ui/empty-state';
import { printWhenReady, removePageStyle, syncPageStyle } from '../../payments/receipt-print';
import { InventoryApi } from '../inventory-api';
import { BookSlipDocument } from './book-slip-document';

/**
 * /print/book-slip/:orderId (?cashSaleId= a walk-in return; staff, no shell; inv-order:read or book:sell): the hand-over
 * slip or the walk-in sale of an order on the center's paper, printed once the fonts and images are ready
 * (?autoprint=0 to skip) — the order page's «إعادة الطباعة» of an order without a student receipt.
 */
@Component({
  selector: 'ecms-book-slip-page',
  imports: [TuiButton, TuiSkeleton, TranslocoDirective, EmptyState, BookSlipDocument],
  providers: [provideTranslocoScope('inventory', 'payments')],
  template: `
    <ng-container *transloco="let t">
      <nav class="toolbar no-print" [attr.aria-label]="t('payments.receipt.toolbar')">
        <button tuiButton type="button" appearance="accent" iconStart="@tui.printer" (click)="print()" [disabled]="!data()"
                [attr.data-testid]="TID.inv.slipPrint">{{ t('payments.receipt.print') }}</button>
        <button tuiButton type="button" appearance="secondary" iconStart="@tui.languages" (click)="i18n.toggle()">
          {{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}
        </button>
      </nav>
      @if (data(); as d) {
        <ecms-book-slip-document class="enter" [data]="d" [paper]="d.center.paper" />
      } @else if (error()) {
        <div class="receipt-state" tuiTheme="light">
          <ecms-empty-state icon="receipt-text" [title]="t('inventory.slip.notFound')" message="" />
        </div>
      } @else {
        <div class="receipt-state skeleton" tuiTheme="light" aria-busy="true">
          <span class="sk sk-title" [tuiSkeleton]="true">—</span>
          <span class="sk sk-block" [tuiSkeleton]="true">—</span>
        </div>
      }
    </ng-container>
  `,
  styleUrl: '../../payments/receipt.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BookSlipPage {
  private api = inject(InventoryApi);
  private toast = inject(Toast);
  private doc = inject(DOCUMENT);
  private injector = inject(Injector);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private pageTitle = inject(PageTitle);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;

  /** route param */
  readonly orderId = input.required<string>();
  /** query param: a walk-in return's WS row */
  readonly cashSaleId = input<string | undefined>(undefined);
  readonly autoprint = input(true, {
    transform: (v: unknown) => (v === undefined || v === null || v === '' ? true : v !== '0' && booleanAttribute(v)),
  });

  readonly data = signal<BookSlipData | null>(null);
  readonly error = signal(false);
  private printed = false;
  private readonly paper = computed(() => this.data()?.center.paper ?? '80mm');

  constructor() {
    effect((onCleanup) => {
      const id = Number(this.orderId());
      const sale = Number(this.cashSaleId() ?? 0) || null;
      this.i18n.lang(); // the item names come in the request's language
      if (!Number.isFinite(id) || id <= 0) {
        this.error.set(true);
        return;
      }
      const sub = this.api.slip(id, sale).subscribe({
        next: (d) => {
          this.error.set(false);
          this.data.set(d);
        },
        error: (e) => {
          if (this.data()) return;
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
      this.pageTitle.set(d ? `${d.no}` : this.i18n.t('inventory.slip.title.handover'));
    });
    effect(() => {
      if (!this.data() || this.printed || !this.autoprint()) return;
      this.printed = true;
      void printWhenReady(this.injector, () => this.host.nativeElement.querySelector('ecms-book-slip-document'), { document: true });
    });
  }

  print() {
    void printWhenReady(this.injector, () => this.host.nativeElement.querySelector('ecms-book-slip-document'), { document: true });
  }
}
