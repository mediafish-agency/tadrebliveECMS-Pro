import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, Injector, booleanAttribute, computed, effect, inject, input, signal } from '@angular/core';
import { TuiButton } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID, type CashDocKind, type CashVoucherData } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageTitle } from '../../../core/layout/page-title.service';
import { EmptyState } from '../../../shared/ui/empty-state';
import { PAPER_LABEL } from '../../payments/receipt-format';
import { printWhenReady, removePageStyle, syncPageStyle } from '../../payments/receipt-print';
import { AccountingApi } from '../accounting-api';
import { CashVoucherDocument } from './cash-voucher-document';

const KINDS: readonly CashDocKind[] = ['expense', 'income', 'transfer'];

/**
 * /print/acc-voucher/:kind/:id (staff, no shell; the API checks the recorder, acc:read or expense:approve): «إذن صرف» /
 * «إذن قبض» / «إذن تحويل» on the center's paper (A5 / 80 mm / 58 mm), fetched again when the language changes. Prints
 * itself once the fonts and images are ready (?autoprint=0 to skip), like the receipts.
 */
@Component({
  selector: 'ecms-acc-voucher-page',
  imports: [TuiButton, TuiSkeleton, TranslocoDirective, EmptyState, CashVoucherDocument],
  providers: [provideTranslocoScope('accounting', 'payments')],
  template: `
    <ng-container *transloco="let t">
      <nav class="toolbar no-print" [attr.aria-label]="t('accounting.voucher.toolbar')">
        <button tuiButton type="button" appearance="accent" iconStart="@tui.printer" (click)="print()" [disabled]="!data()" [attr.data-testid]="TID.acc.voucherPrint">
          {{ t('accounting.common.print') }}
        </button>
        <button tuiButton type="button" appearance="secondary" iconStart="@tui.languages" (click)="i18n.toggle()">
          {{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}
        </button>
        @if (data()) { <span class="paper-hint">{{ t('accounting.voucher.paper') }} <bdi dir="ltr">{{ paperLabel() }}</bdi></span> }
      </nav>
      @if (data(); as d) {
        <ecms-acc-voucher-document class="enter" [data]="d" [paper]="paper()" />
      } @else if (error()) {
        <div class="receipt-state" tuiTheme="light"><ecms-empty-state icon="receipt-text" [title]="t('accounting.voucher.notFound')" message="" /></div>
      } @else {
        <div class="receipt-state skeleton" tuiTheme="light" aria-busy="true">
          <span class="sk sk-title" [tuiSkeleton]="true">—</span>
          <span class="sk sk-line" [tuiSkeleton]="true">—</span>
          <span class="sk sk-block" [tuiSkeleton]="true">—</span>
        </div>
      }
    </ng-container>
  `,
  styleUrl: '../../payments/receipt.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CashVoucherPage {
  private api = inject(AccountingApi);
  private toast = inject(Toast);
  private doc = inject(DOCUMENT);
  private injector = inject(Injector);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private pageTitle = inject(PageTitle);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;

  /** route params */
  readonly kind = input.required<string>();
  readonly id = input.required<string>();
  /** ?autoprint=0 disables the automatic print dialog */
  readonly autoprint = input(true, {
    transform: (v: unknown) => (v === undefined || v === null || v === '' ? true : v !== '0' && booleanAttribute(v)),
  });

  readonly data = signal<CashVoucherData | null>(null);
  readonly error = signal(false);
  private printed = false;
  readonly paper = computed(() => (this.data()?.center.receiptPaper ?? 'a5') as 'a5' | '80mm' | '58mm');
  protected readonly paperLabel = computed(() => PAPER_LABEL[this.paper()]);

  constructor() {
    effect((onCleanup) => {
      const id = Number(this.id());
      const kind = this.kind() as CashDocKind;
      this.i18n.lang();
      if (!Number.isFinite(id) || id <= 0 || !KINDS.includes(kind)) {
        this.error.set(true);
        return;
      }
      const sub = this.api.voucher(kind, id).subscribe({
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
      this.pageTitle.set(d ? d.no : this.i18n.t('accounting.voucher.pageTitle'));
    });
    effect(() => {
      if (!this.data() || this.printed || !this.autoprint()) return;
      this.printed = true;
      void printWhenReady(this.injector, () => this.host.nativeElement.querySelector('ecms-acc-voucher-document'), { document: true });
    });
  }

  print() {
    void printWhenReady(this.injector, () => this.host.nativeElement.querySelector('ecms-acc-voucher-document'), { document: true });
  }
}
