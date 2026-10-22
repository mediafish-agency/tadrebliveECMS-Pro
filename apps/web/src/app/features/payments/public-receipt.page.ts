import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, Injector, computed, effect, inject, input, signal } from '@angular/core';
import type { HttpErrorResponse } from '@angular/common/http';
import { TuiButton } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { RECEIPT_TOKEN_RE, TID, type PublicReceiptData } from '@ecms/shared';
import { usePublicLinkMeta } from '../../core/http/public-link';
import { providePublicLinkIcons } from '../../core/http/public-link-icons';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageTitle } from '../../core/layout/page-title.service';
import { EmptyState } from '../../shared/ui/empty-state';
import { BillingApi } from './billing-api';
import { ReceiptDocument } from './receipt-document';
import { printWhenReady, removePageStyle, syncPageStyle } from './receipt-print';

type LoadState = 'loading' | 'ready' | 'not-found' | 'failed';

/**
 * /r/:token — the receipt behind the QR on a printed receipt, for anyone holding the link (a student, a guardian):
 * no sign-in, no app shell, no session restore (app.config.ts skips it on /r/), no notifications. Read-only; print and
 * language only (no automatic print). Never indexed (robots meta here, X-Robots-Tag on the API and at the proxy), and its
 * URL (the token) never leaves as a Referer (usePublicLinkMeta, providePublicLinkIcons).
 */
@Component({
  selector: 'ecms-public-receipt',
  imports: [TuiButton, TuiSkeleton, TranslocoDirective, EmptyState, ReceiptDocument],
  providers: [provideTranslocoScope('payments'), providePublicLinkIcons()],
  templateUrl: './public-receipt.page.html',
  styleUrl: './receipt.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PublicReceiptPage {
  private billing = inject(BillingApi);
  private doc = inject(DOCUMENT);
  private injector = inject(Injector);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private pageTitle = inject(PageTitle);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;

  /** route param */
  readonly token = input.required<string>();

  readonly data = signal<PublicReceiptData | null>(null);
  readonly state = signal<LoadState>('loading');
  private readonly attempt = signal(0);
  readonly paper = computed(() => this.data()?.center.receiptPaper ?? 'a5');

  constructor() {
    usePublicLinkMeta();
    inject(DestroyRef).onDestroy(() => {
      removePageStyle(this.doc);
      this.pageTitle.set('');
    });

    effect((onCleanup) => {
      const token = this.token();
      this.attempt();
      this.i18n.lang(); // the lines and the student's name come in the request's language
      // a link that cannot be a receipt's is not worth a request
      if (!RECEIPT_TOKEN_RE.test(token)) {
        this.state.set('not-found');
        return;
      }
      const sub = this.billing.publicReceipt(token).subscribe({
        next: (d) => {
          this.data.set(d);
          this.state.set('ready');
        },
        error: (e: HttpErrorResponse) => {
          if (this.data()) return; // a language switch that failed keeps the receipt on screen
          this.state.set(e.status === 404 ? 'not-found' : 'failed');
        },
      });
      onCleanup(() => sub.unsubscribe());
    });

    effect(() => syncPageStyle(this.doc, this.paper()));
    effect(() => {
      const d = this.data();
      const title = d ? this.i18n.t('payments.receipt.docTitle', { no: d.payment.receiptNo }) : this.i18n.t('payments.receipt.titlePublic');
      this.pageTitle.set(title);
    });
  }

  retry(): void {
    this.state.set('loading');
    this.attempt.update((n) => n + 1);
  }

  print(): void {
    void printWhenReady(this.injector, () => this.host.nativeElement.querySelector('ecms-receipt-document'));
  }
}
