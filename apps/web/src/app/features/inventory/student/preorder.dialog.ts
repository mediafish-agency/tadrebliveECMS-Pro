import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TuiButton, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { INV_LIMITS, TID, classifyScan, round2, type InvOrderDto, type PosBookItem, type PosFreeCopy } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { dialogContext } from '../../../core/ui/dialogs';
import { InventoryApi } from '../inventory-api';

export interface PreOrderData {
  studentId: number;
  /** the free copies the student may take (StudentBooks.free): a line of one of them may be free */
  free: readonly PosFreeCopy[];
}

interface Line {
  item: PosBookItem;
  qty: number;
  free: boolean;
}

/**
 * «طلب جديد» on the student page: a pre-order (POST API.inventory.orders) — items found by name, code or a scanned
 * barcode, a quantity each, a due free copy as one free line. Its stock is reserved at once when there is enough
 * («جاهز للاستلام»), else it waits for a goods receipt (the guardians get «طلبك جاهز للاستلام» then). No money now: the
 * paid lines are charged and paid at «تسليم». Closes with the order.
 */
@Component({
  selector: 'ecms-inv-preorder-dialog',
  imports: [TranslocoDirective, TuiButton, TuiButtonLoading, TuiInput, TuiLabel, TuiTextfield, ...I18N_PIPES],
  providers: [provideTranslocoScope('inventory')],
  template: `
    <ng-container *transloco="let t">
      <div class="body" [attr.data-testid]="TID.inv.preorderDialog">
        <p class="hint">{{ t('inventory.student.preorderHint') }}</p>
        <form class="scan" (submit)="$event.preventDefault(); find()">
          <tui-textfield class="grow" iconStart="@tui.search">
            <label tuiLabel>{{ t('inventory.student.search') }}</label>
            <input tuiInput autocomplete="off" dir="auto" [value]="query()" (input)="query.set($any($event.target).value)"
                   [attr.data-testid]="TID.inv.preorderSearch" />
          </tui-textfield>
          <button tuiButton type="submit" appearance="secondary" size="m" [loading]="searching()">{{ t('inventory.common.search') }}</button>
        </form>
        @if (results().length) {
          <ul class="results" role="listbox">
            @for (r of results(); track r.id) {
              <li>
                <button type="button" class="result" role="option" (click)="add(r)" [attr.data-testid]="TID.inv.preorderResult(r.id)">
                  <bdi class="strong">{{ r.name }}</bdi>
                  <span class="sub">{{ r.price | money }} · {{ t('inventory.stock.available') }}: {{ r.available | num }}</span>
                </button>
              </li>
            }
          </ul>
        } @else if (notFound()) {
          <p class="msg">{{ t('inventory.student.notFound') }}</p>
        }

        @if (lines().length) {
          <table class="lines">
            <thead><tr><th>{{ t('inventory.common.item') }}</th><th>{{ t('inventory.student.qty') }}</th><th>{{ t('inventory.common.free') }}</th><th></th></tr></thead>
            <tbody>
              @for (l of lines(); track l.item.id; let i = $index) {
                <tr [attr.data-testid]="TID.inv.preorderLine(l.item.id)">
                  <td><bdi>{{ l.item.name }}</bdi><br /><small>{{ l.free ? t('inventory.common.free') : (l.item.price | money) }}</small></td>
                  <td>
                    <input class="cell" inputmode="numeric" dir="ltr" maxlength="3" [value]="l.qty" [disabled]="l.free" [attr.aria-label]="t('inventory.student.qty')"
                           (input)="setQty(i, $any($event.target).value)" [attr.data-testid]="TID.inv.preorderQty(l.item.id)" />
                  </td>
                  <td>
                    @if (isDue(l.item.id)) {
                      <input type="checkbox" [checked]="l.free" (change)="setFree(i, $any($event.target).checked)" [attr.aria-label]="t('inventory.common.free')"
                             [attr.data-testid]="TID.inv.preorderFree(l.item.id)" />
                    }
                  </td>
                  <td><button tuiIconButton type="button" appearance="flat" size="xs" iconStart="@tui.x" (click)="remove(i)">{{ t('inventory.common.remove') }}</button></td>
                </tr>
              }
            </tbody>
          </table>
          <p class="total">{{ t('inventory.student.total') }}: {{ total() | money }}</p>
        }
        <tui-textfield>
          <label tuiLabel>{{ t('inventory.student.note') }}</label>
          <input tuiInput autocomplete="off" [attr.maxlength]="noteMax" [value]="note()" (input)="note.set($any($event.target).value)"
                 [attr.data-testid]="TID.inv.preorderNote" />
        </tui-textfield>
        <div class="actions">
          <button tuiButton type="button" appearance="secondary" size="m" (click)="close()" [disabled]="busy()">{{ t('common.back') }}</button>
          <button tuiButton type="button" appearance="primary" size="m" iconStart="@tui.shopping-bag" [disabled]="!lines().length" [loading]="busy()"
                  (click)="save()" [attr.data-testid]="TID.inv.preorderSave">{{ t('inventory.student.preorderSave') }}</button>
        </div>
      </div>
    </ng-container>
  `,
  styles: `
    .body { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .hint, .msg { margin: 0; color: var(--ecms-text-2); font-size: 13px; line-height: 1.6; }
    .scan { display: flex; align-items: flex-end; gap: var(--ecms-space-2); }
    .grow { flex: 1; }
    .results { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; max-block-size: 14rem; overflow: auto; }
    .result { inline-size: 100%; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 8px 12px; text-align: start;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface); color: inherit; font: inherit; cursor: pointer;
      &:hover, &:focus-visible { border-color: var(--ecms-signal); } }
    .strong { font-weight: 600; }
    .sub, small { font-size: 12px; color: var(--ecms-text-2); }
    .lines { inline-size: 100%; border-collapse: collapse; font-size: 14px; }
    .lines th, .lines td { padding: 6px 8px; border-block-end: 1px solid var(--ecms-border); text-align: start; vertical-align: middle; }
    .lines th { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .cell { inline-size: 4.5rem; block-size: 36px; padding-inline: 8px; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface); color: var(--ecms-text); font: inherit; }
    .total { margin: 0; font-weight: 600; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PreOrderDialog {
  private readonly ctx = dialogContext<PreOrderData, InvOrderDto | undefined>();
  protected readonly data = this.ctx.data;
  private api = inject(InventoryApi);
  private toast = inject(Toast);
  protected readonly TID = TID;
  protected readonly noteMax = INV_LIMITS.noteMax;

  readonly query = signal('');
  readonly searching = signal(false);
  readonly notFound = signal(false);
  readonly results = signal<readonly PosBookItem[]>([]);
  readonly lines = signal<readonly Line[]>([]);
  readonly note = signal('');
  readonly busy = signal(false);
  readonly total = computed(() => round2(this.lines().reduce((s, l) => s + (l.free ? 0 : l.qty * l.item.price), 0)));

  protected isDue(itemId: number): boolean {
    return this.data.free.some((f) => f.itemId === itemId);
  }

  find(): void {
    const q = this.query().trim();
    if (!q) return;
    const scan = classifyScan(q);
    this.searching.set(true);
    this.api.catalog(scan.kind === 'item' ? { barcode: scan.code } : { q }).subscribe({
      next: (list) => {
        this.searching.set(false);
        this.notFound.set(!list.length);
        if (scan.kind === 'item' && list.length === 1) {
          this.add(list[0]!);
          this.results.set([]);
        } else {
          this.results.set(list);
        }
      },
      error: (e) => {
        this.searching.set(false);
        this.toast.error(e);
      },
    });
  }

  /** a due free copy comes in as its free line; another click on it adds a paid line */
  add(item: PosBookItem): void {
    const free = this.isDue(item.id) && !this.lines().some((l) => l.item.id === item.id && l.free);
    const paid = this.lines().findIndex((l) => l.item.id === item.id && !l.free);
    if (!free && paid >= 0) {
      this.setQty(paid, String(this.lines()[paid]!.qty + 1));
      return;
    }
    this.lines.update((ls) => [...ls, { item, qty: 1, free }]);
  }

  setQty(i: number, text: string): void {
    const n = Math.min(INV_LIMITS.qtyMax, Math.max(1, Number.parseInt(text, 10) || 1));
    this.lines.update((ls) => ls.map((l, j) => (j === i ? { ...l, qty: l.free ? 1 : n } : l)));
  }

  setFree(i: number, free: boolean): void {
    this.lines.update((ls) => ls.map((l, j) => (j === i ? { ...l, free, qty: free ? 1 : l.qty } : l)));
  }

  remove(i: number): void {
    this.lines.update((ls) => ls.filter((_, j) => j !== i));
  }

  save(): void {
    const lines = this.lines();
    if (!lines.length || this.busy()) return;
    this.busy.set(true);
    this.ctx.busy(true);
    this.api.preOrder({
      studentId: this.data.studentId, lines: lines.map((l) => ({ itemId: l.item.id, qty: l.qty, free: l.free })), note: this.note().trim() || null,
    }).subscribe({
      next: (o) => {
        this.busy.set(false);
        this.ctx.busy(false);
        this.ctx.close(o);
      },
      error: (e) => {
        this.busy.set(false);
        this.ctx.busy(false);
        this.toast.error(e);
      },
    });
  }

  close(): void {
    if (!this.busy()) this.ctx.close(undefined);
  }
}
