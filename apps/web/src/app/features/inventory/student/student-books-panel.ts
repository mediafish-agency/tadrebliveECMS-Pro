import { ChangeDetectionStrategy, Component, DestroyRef, Injector, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiNotification } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { INV_ORDER_STATUS_OPTIONS, TID, canSellBooks, type InvOrderDto } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { InventoryApi } from '../inventory-api';
import { PreOrderDialog, type PreOrderData } from './preorder.dialog';

/**
 * The student page's «الكتب» tab (form extension `books`; inventory.ts StudentBooks): the free copies the student is due
 * (handed over at the reception, «شاشة الاستقبال»), the ones already given, and every book order — each opens the order
 * page (deliver, cancel, «إرجاع» → «استرداد»). «طلب جديد» (book:sell) is a pre-order. Never a teacher-limited user.
 */
@Component({
  selector: 'ecms-student-books-panel',
  imports: [RouterLink, TranslocoDirective, TuiButton, TuiIcon, TuiNotification, TuiSkeleton, StatusBadge, ...I18N_PIPES],
  providers: [provideTranslocoScope('inventory')],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.inv.studentPanel">
      <div class="toolbar">
        <h3 class="pane-title">{{ t('inventory.student.title') }}</h3>
        <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.refresh-cw" (click)="reload()" [disabled]="res.isLoading()">
          {{ t('inventory.common.refresh') }}
        </button>
        @if (canSell()) {
          <button tuiButton type="button" appearance="primary" size="s" iconStart="@tui.plus" (click)="newOrder()" [attr.data-testid]="TID.inv.preorderNew">
            {{ t('inventory.student.newOrder') }}
          </button>
        }
      </div>

      @if (res.isLoading() && !data()) {
        <span class="sk" [tuiSkeleton]="true">—</span>
      } @else if (res.error() && !data()) {
        <div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('inventory.common.loadFailed') }}</div>
      } @else if (data(); as d) {
        @if (d.free.length) {
          <section class="block">
            <h4>{{ t('inventory.student.due') }}</h4>
            <p class="hint">{{ t('inventory.student.dueHint') }}</p>
            <ul class="chips" role="list">
              @for (f of d.free; track f.itemId) {
                <li class="chip" [attr.data-testid]="TID.inv.studentFree(f.itemId)">
                  <tui-icon icon="@tui.gift" /><bdi>{{ f.name }}</bdi>@if (f.groupName) { <small><bdi>{{ f.groupName }}</bdi></small> }
                </li>
              }
            </ul>
          </section>
        }
        <section class="block">
          <h4>{{ t('inventory.student.orders') }}</h4>
          @if (d.orders.length) {
            <ul class="orders" role="list">
              @for (o of d.orders; track o.id) {
                <li>
                  <a class="order" [routerLink]="['/m/inv-order', o.id]" [attr.data-testid]="TID.inv.studentOrder(o.id)">
                    <div class="o-main">
                      <span class="o-title"><bdi dir="ltr" class="num">{{ o.orderNo }}</bdi> · {{ o.createdAt | appDate }}</span>
                      <span class="o-sub">
                        @for (l of o.lines; track l.id; let last = $last) {
                          <bdi>{{ l.name }}</bdi> × {{ l.qty | num }}@if (l.free) { ({{ t('inventory.common.free') }}) }@if (l.returnedQty) { · {{ t('inventory.student.returned', { n: (l.returnedQty | num) }) }} }@if (!last) {، }
                        }
                      </span>
                    </div>
                    <div class="o-end">
                      <ecms-status-badge [value]="o.status" [options]="statusOptions" />
                      @if (o.total > 0) { <span class="num">{{ o.total | money }}</span> }
                    </div>
                  </a>
                </li>
              }
            </ul>
          } @else {
            <p class="hint">{{ t('inventory.student.noOrders') }}</p>
          }
        </section>
        @if (d.given.length) {
          <section class="block">
            <h4>{{ t('inventory.student.given') }}</h4>
            <ul class="given" role="list">
              @for (g of d.given; track g.id) {
                <li><bdi>{{ g.name }}</bdi> · {{ g.givenAt | appDate }}@if (g.orderNo) { · <bdi dir="ltr" class="num">{{ g.orderNo }}</bdi> }</li>
              }
            </ul>
          </section>
        }
      }
    </div>
  `,
  styles: `
    .panel { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .toolbar { display: flex; align-items: center; gap: var(--ecms-space-2); }
    .pane-title { margin: 0; flex: 1; }
    .block h4 { margin: 0 0 var(--ecms-space-2); font: var(--ecms-font-label); }
    .hint { margin: 0 0 var(--ecms-space-2); color: var(--ecms-text-2); font-size: 13px; }
    .chips { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-ok-bg); color: var(--ecms-text); small { color: var(--ecms-text-2); } }
    .orders, .given { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .order { display: flex; align-items: center; gap: var(--ecms-space-3); padding: 10px 12px; border: 1px solid var(--ecms-border);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface); color: inherit; text-decoration: none;
      &:hover, &:focus-visible { border-color: var(--ecms-signal); } }
    .o-main { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .o-title { font-weight: 600; }
    .o-sub { font-size: 13px; color: var(--ecms-text-2); }
    .o-end { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
    .given li { font-size: 14px; }
    .sk { display: block; block-size: 120px; border-radius: var(--ecms-radius-l); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentBooksPanel {
  private api = inject(InventoryApi);
  private auth = inject(AuthService);
  private dialogs = inject(EcmsDialogs);
  private i18n = inject(I18nService);
  private toast = inject(Toast);
  private router = inject(Router);
  private injector = inject(Injector);
  private destroyRef = inject(DestroyRef);
  protected readonly TID = TID;
  protected readonly statusOptions = INV_ORDER_STATUS_OPTIONS;

  /** the student's id (the form extension passes the record's numeric id) */
  readonly recordId = input.required<number>();
  private readonly version = signal(0);
  readonly canSell = computed(() => canSellBooks(this.auth.user()));

  protected readonly res = rxResource({
    params: () => ({ id: Number(this.recordId()), v: this.version(), lang: this.i18n.lang() }),
    stream: ({ params }) => this.api.studentBooks(params.id),
  });
  readonly data = computed(() => (this.res.hasValue() ? this.res.value() : null));

  reload(): void {
    this.version.update((v) => v + 1);
  }

  async newOrder(): Promise<void> {
    const order = await this.dialogs.open<InvOrderDto | undefined, PreOrderData>(PreOrderDialog, {
      data: { studentId: Number(this.recordId()), free: this.data()?.free ?? [] },
      label: this.i18n.t('inventory.student.newOrder'), size: 'l', injector: this.injector, destroyRef: this.destroyRef,
    });
    if (!order) return;
    this.toast.success(this.i18n.t(order.status === 'ready' ? 'inventory.student.orderReady' : 'inventory.student.orderWaiting', { no: order.orderNo }));
    void this.router.navigate(['/m/inv-order', order.id]);
  }
}
