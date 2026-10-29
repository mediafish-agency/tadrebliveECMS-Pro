import { ChangeDetectionStrategy, Component, effect, inject, input, untracked } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TID, type InvOrderStatus, type PortalBooksResponse } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { PortalProblem } from '../ui/portal-problem';
import { SectionLoad } from './section-load';
import { SECTION_STYLES } from './section-styles';

/** The tone of an order's status chip (a ready order is the news: «جاهز للاستلام من المركز»). */
export const BOOK_STATUS_TONE: Readonly<Record<InvOrderStatus, string>> = {
  awaiting_stock: 'info',
  ready: 'ok',
  delivered: 'muted',
  shipping: 'info',
  return_pending: 'warn',
  returned: 'muted',
  cancelled: 'muted',
};

/**
 * «كتبي» (inventory.ts PortalBooksResponse): the student's book orders — names, quantities, free or not, where each order
 * stands — and the free copies handed over. Prices and totals only when the center shows money (the API leaves them out
 * otherwise); never an address, a phone or a staff name.
 */
@Component({
  selector: 'ecms-portal-books-tab',
  imports: [TranslocoDirective, TuiIcon, TuiSkeleton, PortalProblem, ...I18N_PIPES],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.portal.section('books')">
      @switch (load.state()) {
        @case ('loading') {
          <div class="box rows" aria-busy="true">@for (i of [0, 1]; track i) { <span class="sk sk-row" [tuiSkeleton]="true"></span> }</div>
        }
        @case ('failed') { <div class="box"><ecms-portal-problem [problem]="load.problem()" (retry)="reload()" /></div> }
        @default {
          @let d = load.data();
          <div class="panel-head"><h2>{{ t('portal.tabs.books') }}</h2></div>
          @if (d && (d.orders.length || d.given.length)) {
            @if (d.orders.length) {
              <h3 class="sub-head">{{ t('portal.books.orders') }}</h3>
              <ul class="box rows" role="list" [attr.data-testid]="TID.portal.bookOrders">
                @for (o of d.orders; track o.orderNo) {
                  <li class="row order" [attr.data-testid]="TID.portal.bookOrder(o.orderNo)">
                    <div class="row-main">
                      <span class="row-title"><bdi dir="ltr">{{ o.orderNo }}</bdi> · {{ o.date | appDate }}</span>
                      @for (l of o.lines; track $index) {
                        <span class="row-sub">
                          <bdi>{{ l.name }}</bdi> · {{ t('portal.books.qty', { n: (l.qty | num) }) }}
                          @if (l.free) { · {{ t('portal.books.free') }} } @else if (l.price !== undefined) { · {{ l.price | money }} }
                        </span>
                      }
                      @if (o.amount !== undefined && o.amount > 0) { <span class="row-sub strong">{{ t('portal.books.total') }}: {{ o.amount | money }}</span> }
                    </div>
                    <div class="row-end"><span class="chip" [class]="'tone-' + tone(o.status)" [attr.data-status]="o.status">{{ t('portal.books.status.' + o.status) }}</span></div>
                  </li>
                }
              </ul>
            }
            @if (d.given.length) {
              <h3 class="sub-head">{{ t('portal.books.given') }}</h3>
              <ul class="box rows" role="list">
                @for (g of d.given; track $index; let i = $index) {
                  <li class="row" [attr.data-testid]="TID.portal.bookGiven(i)">
                    <div class="row-main"><span class="row-title"><bdi>{{ g.name }}</bdi></span><span class="row-sub">{{ g.date | appDate }}</span></div>
                    <div class="row-end"><span class="chip tone-ok">{{ t('portal.books.free') }}</span></div>
                  </li>
                }
              </ul>
            }
          } @else {
            <div class="box empty"><tui-icon icon="@tui.book-marked" /><strong>{{ t('portal.books.empty') }}</strong></div>
          }
        }
      }
    </div>
  `,
  styles: [SECTION_STYLES, `
    .sub-head { margin: var(--ecms-space-3) 0 var(--ecms-space-1); font-size: 14px; color: var(--ecms-text-2); }
    .order .row-sub { display: block; }
    .strong { font-weight: 600; color: var(--ecms-text-1); }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalBooksTab {
  protected readonly TID = TID;
  private api = inject(PortalApi);
  private i18n = inject(I18nService);
  readonly studentId = input.required<number>();
  protected readonly load = new SectionLoad<PortalBooksResponse>();

  constructor() {
    effect(() => {
      const id = this.studentId();
      this.i18n.lang();
      untracked(() => void this.load.run(() => this.api.books(id)));
    });
  }

  protected reload(): void {
    void this.load.run(() => this.api.books(this.studentId()));
  }

  protected tone(s: InvOrderStatus): string {
    return BOOK_STATUS_TONE[s] ?? 'info';
  }
}
