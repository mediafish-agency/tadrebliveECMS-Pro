import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiNotification } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { INV_MOVE_KIND_OPTIONS, TID, canManageStock, type InvMoveRow } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { InventoryApi } from '../inventory-api';
import { AdjustDialog, type AdjustData } from './adjust.dialog';

/**
 * The item page's «المخزون» (the inv-item form extension `stock`, inventory.ts ItemStockCard): on hand, reserved by ready
 * pre-orders, available, the reorder level (and the low flag), the moving-average cost and the stock's value (only for
 * report:finance — the API sends null otherwise), the last moves with their document (order / goods receipt / count),
 * «تسوية» (stock:manage) and «طباعة الملصقات» (a new tab: /print/labels, like the student card). A ledger that does
 * not add up (Σ moves ≠ on hand) is said, never hidden.
 */
@Component({
  selector: 'ecms-inv-item-stock-panel',
  imports: [RouterLink, TranslocoDirective, TuiButton, TuiIcon, TuiNotification, TuiSkeleton, ...I18N_PIPES],
  providers: [provideTranslocoScope('inventory')],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.inv.stockPanel">
      <div class="toolbar">
        <h3 class="pane-title">{{ t('inventory.stock.title') }}</h3>
        <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.refresh-cw" (click)="reload()" [disabled]="res.isLoading()">
          {{ t('inventory.common.refresh') }}
        </button>
        <a tuiButton appearance="secondary" size="s" iconStart="@tui.tag" [href]="labelsHref()" target="_blank" rel="noopener"
           [attr.data-testid]="TID.inv.printLabels">{{ t('inventory.stock.printLabels') }}</a>
        @if (canAdjust()) {
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.sliders-horizontal" [disabled]="!card()"
                  (click)="adjust()" [attr.data-testid]="TID.inv.adjust">{{ t('inventory.stock.adjust') }}</button>
        }
      </div>

      @if (res.isLoading() && !card()) {
        <span class="sk" [tuiSkeleton]="true">—</span>
      } @else if (res.error() && !card()) {
        <div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('inventory.common.loadFailed') }}</div>
      } @else if (card(); as c) {
        @if (!c.balanced) {
          <div tuiNotification appearance="warning" size="s" icon="@tui.triangle-alert" [attr.data-testid]="TID.inv.stockUnbalanced">
            {{ t('inventory.stock.unbalanced') }}
          </div>
        }
        <dl class="figures">
          <div><dt>{{ t('inventory.stock.onHand') }}</dt><dd class="num" [attr.data-testid]="TID.inv.onHand">{{ c.onHand | num }}</dd></div>
          <div><dt>{{ t('inventory.stock.reserved') }}</dt><dd class="num" [attr.data-testid]="TID.inv.reserved">{{ c.reserved | num }}</dd></div>
          <div [class.bad]="c.available <= 0"><dt>{{ t('inventory.stock.available') }}</dt><dd class="num" [attr.data-testid]="TID.inv.available">{{ c.available | num }}</dd></div>
          <div><dt>{{ t('inventory.stock.reorderLevel') }}</dt><dd class="num" [attr.data-testid]="TID.inv.reorderLevel">{{ c.reorderLevel | num }}</dd></div>
          @if (c.avgCost !== null) { <div><dt>{{ t('inventory.stock.avgCost') }}</dt><dd>{{ c.avgCost | money }}</dd></div> }
          @if (c.value !== null) { <div><dt>{{ t('inventory.stock.value') }}</dt><dd>{{ c.value | money }}</dd></div> }
        </dl>
        @if (c.low) {
          <p class="low" [attr.data-testid]="TID.inv.stockLow"><tui-icon icon="@tui.package-minus" />{{ t('inventory.stock.low') }}</p>
        }

        <h4 class="moves-title">{{ t('inventory.stock.moves') }}</h4>
        @if (c.moves.length) {
          <div class="table-wrap">
            <table class="moves">
              <thead>
                <tr>
                  <th>{{ t('inventory.moves.at') }}</th><th>{{ t('inventory.moves.kind') }}</th><th class="n">{{ t('inventory.moves.qty') }}</th>
                  @if (c.avgCost !== null) { <th class="n">{{ t('inventory.moves.unitCost') }}</th> }
                  <th>{{ t('inventory.moves.ref') }}</th><th>{{ t('inventory.moves.by') }}</th><th>{{ t('inventory.moves.note') }}</th>
                </tr>
              </thead>
              <tbody>
                @for (m of c.moves; track m.id) {
                  <tr [attr.data-testid]="TID.inv.move(m.id)">
                    <td class="nowrap">{{ m.at | appDate: 'datetime' }}</td>
                    <td>{{ kindLabel(m) }}</td>
                    <td class="n num" [class.in]="m.qty > 0" [class.out]="m.qty < 0"><bdi dir="ltr">{{ m.qty > 0 ? '+' : '' }}{{ m.qty | num }}</bdi></td>
                    @if (c.avgCost !== null) { <td class="n">{{ m.unitCost === null ? '—' : (m.unitCost | money) }}</td> }
                    <td>
                      @if (m.orderId) {
                        <a [routerLink]="['/m/inv-order', m.orderId]"><bdi dir="ltr">{{ m.ref }}</bdi></a>
                      } @else if (m.ref) {
                        <bdi dir="ltr">{{ m.ref }}</bdi>
                      } @else { — }
                    </td>
                    <td><bdi>{{ m.by ?? '—' }}</bdi></td>
                    <td class="note"><bdi>{{ m.note ?? '' }}</bdi></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <p class="muted">{{ t('inventory.stock.noMoves') }}</p>
        }
      }
    </div>
  `,
  styles: `
    .panel { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .pane-title { margin: 0; flex: 1; }
    .sk { display: block; block-size: 140px; border-radius: var(--ecms-radius-l); }
    .figures { display: grid; grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: var(--ecms-space-2); margin: 0; }
    .figures div { padding: var(--ecms-space-2) var(--ecms-space-3); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface); display: flex; flex-direction: column; gap: 2px; }
    .figures dt { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .figures dd { margin: 0; font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .figures .bad dd { color: var(--ecms-bad); }
    .low { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ecms-warn); font-weight: 600; tui-icon { font-size: 18px; } }
    .moves-title { margin: var(--ecms-space-2) 0 0; font: var(--ecms-font-label); }
    .table-wrap { overflow-x: auto; }
    .moves { inline-size: 100%; border-collapse: collapse; font-size: 13px; }
    .moves th, .moves td { padding: 6px 8px; border-block-end: 1px solid var(--ecms-border); text-align: start; vertical-align: top; }
    .moves th { font: var(--ecms-font-caption); color: var(--ecms-text-2); white-space: nowrap; }
    .moves .n { text-align: end; }
    .moves .in { color: var(--ecms-ok); }
    .moves .out { color: var(--ecms-bad); }
    .nowrap { white-space: nowrap; }
    .note { color: var(--ecms-text-2); }
    .muted { margin: 0; color: var(--ecms-text-2); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ItemStockPanel {
  private api = inject(InventoryApi);
  private auth = inject(AuthService);
  private dialogs = inject(EcmsDialogs);
  private destroyRef = inject(DestroyRef);
  private i18n = inject(I18nService);
  protected readonly TID = TID;

  /** the item's id (passed by the engine's form extension slot) */
  readonly recordId = input.required<number>();
  private readonly version = signal(0);

  protected readonly res = rxResource({
    params: () => ({ id: this.recordId(), v: this.version(), lang: this.i18n.lang() }),
    stream: ({ params }) => this.api.itemCard(params.id),
  });
  readonly card = computed(() => (this.res.hasValue() ? this.res.value() : null));
  readonly canAdjust = computed(() => canManageStock(this.auth.user()));
  protected readonly labelsHref = computed(() => `/print/labels?ids=${this.recordId()}&copies=1`);

  private readonly kinds = new Map(INV_MOVE_KIND_OPTIONS.map((o) => [o.value, o.label]));

  protected kindLabel(m: InvMoveRow): string {
    const l = this.kinds.get(m.kind);
    return l ? this.i18n.l(l) : m.kind;
  }

  reload() {
    this.version.update((v) => v + 1);
  }

  async adjust() {
    const c = this.card();
    if (!c) return;
    const done = await this.dialogs.open<unknown, AdjustData>(AdjustDialog, {
      data: { itemId: this.recordId(), onHand: c.onHand }, size: 's', closable: false, destroyRef: this.destroyRef,
    });
    if (done) this.reload();
  }
}
