import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDataList, TuiDropdown, TuiIcon, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiInputDate, TuiSelect } from '@taiga-ui/kit';
import { INV_LIMITS, TID, cairoToday, canManageStock, canReadAccounts, canTransferCash, classifyScan, type GoodsReceiptResponse, type PosBookItem } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { isoToDay } from '../../../core/ui/taiga.providers';
import { EmptyState } from '../../../shared/ui/empty-state';
import { M2oAutocomplete } from '../../../shared/ui/m2o-autocomplete';
import { InventoryApi } from '../inventory-api';
import { AccountingApi } from '../../accounting/accounting-api';
import { addItem, lineValid, receiptLines, receiveTotals, type ReceiveLine } from './receive-lines';

/**
 * /books/receive «استلام بضاعة» (stock:manage): scan the copies (a scanner types the barcode and Enter: one scan, one copy)
 * or search by name / code, set each line's quantity and, optionally, its unit cost (the moving average is re-weighted
 * with it), the supplier, its invoice number, the date (today or earlier) and a note. Saving records the goods receipt
 * GR-… and fills the pre-orders that were waiting for these items, oldest first: the result lists them (their guardians
 * get «طلبك جاهز للاستلام»).
 */
@Component({
  selector: 'ecms-inv-receive-page',
  imports: [
    ReactiveFormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiCalendar, TuiChevron, TuiDataList, TuiDropdown, TuiIcon, TuiInput,
    TuiInputDate, TuiLabel, TuiNotification, TuiSelect, TuiTextfield, PageHeader, EmptyState, M2oAutocomplete, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('inventory', 'accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.inv.receive">
      <ecms-page-header [title]="t('inventory.receive.title')" [subtitle]="t('inventory.receive.subtitle')" />

      @if (!canReceive()) {
        <div class="card"><ecms-empty-state icon="ban" [title]="t('inventory.common.notAllowed')" [message]="t('inventory.common.notAllowedHint')" /></div>
      } @else if (done(); as d) {
        <div class="card done" role="status" [attr.data-testid]="TID.inv.receiveDone">
          <tui-icon icon="@tui.circle-check" class="done-ico" />
          <div class="done-text">
            <strong>{{ t('inventory.receive.done') }}</strong>
            <span>{{ t('inventory.receive.receiptNo') }}: <bdi dir="ltr" class="num">{{ d.receiptNo }}</bdi></span>
            @if (d.readyOrders.length) {
              <span>{{ t('inventory.receive.readyOrders', { n: (d.readyOrders.length | num) }) }}:
                @for (no of d.readyOrders; track no) { <bdi dir="ltr" class="num chip">{{ no }}</bdi> }
              </span>
            }
          </div>
          <div class="done-actions">
            <a tuiButton appearance="flat" size="s" iconStart="@tui.list" [routerLink]="['/m/inv-receipt', d.receiptId]">{{ t('inventory.receive.open') }}</a>
            <button tuiButton type="button" appearance="primary" size="s" iconStart="@tui.plus" (click)="reset()" [attr.data-testid]="TID.inv.receiveReset">
              {{ t('inventory.receive.again') }}
            </button>
          </div>
        </div>
      } @else {
        <div class="card">
          <form class="scan" (submit)="$event.preventDefault(); find()">
            <tui-textfield class="grow" iconStart="@tui.scan-line">
              <label tuiLabel>{{ t('inventory.receive.scan') }}</label>
              <input #scanBox tuiInput autocomplete="off" dir="auto" [value]="query()" (input)="query.set($any($event.target).value)"
                     [placeholder]="t('inventory.receive.scanHint')" [attr.data-testid]="TID.inv.receiveScan" />
            </tui-textfield>
            <button tuiButton type="submit" appearance="secondary" size="m" iconStart="@tui.search" [loading]="searching()">{{ t('inventory.common.search') }}</button>
          </form>
          @if (notFound()) { <p class="msg bad" role="status">{{ t('inventory.receive.notFound', { q: notFound() }) }}</p> }
          @if (results().length) {
            <ul class="results" role="listbox" [attr.aria-label]="t('inventory.receive.results')">
              @for (r of results(); track r.id) {
                <li>
                  <button type="button" class="result" role="option" (click)="pick(r)" [attr.data-testid]="TID.inv.receiveResult(r.id)">
                    <bdi class="r-name">{{ r.name }}</bdi>
                    <span class="r-sub"><bdi dir="ltr" class="num">{{ r.barcode }}</bdi> · {{ t('inventory.stock.available') }}: {{ r.available | num }}</span>
                  </button>
                </li>
              }
            </ul>
          }
        </div>

        <div class="card" [attr.data-testid]="TID.inv.receiveLines">
          <h3 class="card-title">{{ t('inventory.receive.lines') }}</h3>
          @if (lines().length) {
            <div class="table-wrap">
              <table class="lines">
                <thead>
                  <tr><th>{{ t('inventory.common.item') }}</th><th>{{ t('inventory.receive.qty') }}</th><th>{{ t('inventory.receive.cost') }}</th><th></th></tr>
                </thead>
                <tbody>
                  @for (l of lines(); track l.item.id; let i = $index) {
                    <tr [class.invalid]="!lineValid(l)" [attr.data-testid]="TID.inv.receiveLine(l.item.id)">
                      <td><bdi class="strong">{{ l.item.name }}</bdi><br /><small><bdi dir="ltr" class="num">{{ l.item.barcode }}</bdi></small></td>
                      <td>
                        <input class="cell" inputmode="numeric" dir="ltr" maxlength="6" [value]="l.qty" [attr.aria-label]="t('inventory.receive.qty')"
                               (input)="edit(i, { qty: $any($event.target).value })" [attr.data-testid]="TID.inv.receiveQty(l.item.id)" />
                      </td>
                      <td>
                        <input class="cell" inputmode="decimal" dir="ltr" maxlength="10" [value]="l.cost" [placeholder]="t('inventory.receive.costHint')"
                               [attr.aria-label]="t('inventory.receive.cost')" (input)="edit(i, { cost: $any($event.target).value })"
                               [attr.data-testid]="TID.inv.receiveCost(l.item.id)" />
                      </td>
                      <td>
                        <button tuiIconButton type="button" appearance="flat" size="xs" iconStart="@tui.x" (click)="remove(i)"
                                [attr.data-testid]="TID.inv.receiveRemove(l.item.id)">{{ t('inventory.common.remove') }}</button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <p class="totals">{{ t('inventory.receive.totals', { qty: (totals().qty | num) }) }}@if (totals().cost > 0) { · {{ totals().cost | money }} }</p>
          } @else {
            <p class="muted">{{ t('inventory.receive.empty') }}</p>
          }
        </div>

        <form class="card meta" [formGroup]="form" (ngSubmit)="save()">
          <ecms-m2o-autocomplete model="inv-supplier" formControlName="supplierId" [label]="t('inventory.receive.supplier')"
                                 [testId]="TID.inv.receiveSupplier" />
          <tui-textfield>
            <label tuiLabel>{{ t('inventory.receive.reference') }}</label>
            <input tuiInput formControlName="reference" autocomplete="off" maxlength="100" dir="auto" [attr.data-testid]="TID.inv.receiveReference" />
          </tui-textfield>
          <tui-textfield>
            <label tuiLabel>{{ t('inventory.receive.date') }}</label>
            <input tuiInputDate formControlName="receiptDate" [max]="today" [attr.data-testid]="TID.inv.receiveDate" />
            <tui-calendar *tuiDropdown />
          </tui-textfield>
          @if (canPay()) {
            <!-- «الحسابات» (docs/ACCOUNTING.md §7): paid at once from a treasury, else on account (the vendor's bill) -->
            <tui-textfield tuiChevron [stringify]="paidLabel">
              <label tuiLabel>{{ t('accounting.receive.paidFrom') }}</label>
              <input tuiSelect formControlName="paidFromId" [attr.data-testid]="TID.acc.receivePaidFrom" />
              <tui-data-list *tuiDropdown>
                <button tuiOption type="button" [value]="0">{{ t('accounting.receive.onAccount') }}</button>
                @for (tr of treasuries(); track tr.id) { <button tuiOption type="button" [value]="tr.id">{{ tr.name | l }}</button> }
              </tui-data-list>
            </tui-textfield>
          }
          <tui-textfield class="wide">
            <label tuiLabel>{{ t('inventory.receive.note') }}</label>
            <input tuiInput formControlName="note" autocomplete="off" [maxlength]="noteMax" [attr.data-testid]="TID.inv.receiveNote" />
          </tui-textfield>
          <div class="actions wide">
            <button tuiButton type="submit" appearance="accent" size="m" iconStart="@tui.package-plus" [disabled]="!request()" [loading]="saving()"
                    [attr.data-testid]="TID.inv.receiveSave">{{ t('inventory.receive.save') }}</button>
          </div>
        </form>
      }
    </section>
  `,
  styles: `
    .card { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .card-title { margin: 0; font: var(--ecms-font-label); }
    .scan { display: flex; align-items: flex-end; gap: var(--ecms-space-2); }
    .grow { flex: 1; }
    .msg { margin: 0; font-size: 13px; }
    .msg.bad { color: var(--ecms-bad); }
    .results { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; max-block-size: 18rem; overflow: auto; }
    .result { inline-size: 100%; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 8px 12px; text-align: start;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface); color: inherit; font: inherit; cursor: pointer;
      &:hover, &:focus-visible { border-color: var(--ecms-signal); } }
    .r-name { font-weight: 600; }
    .r-sub { font-size: 12px; color: var(--ecms-text-2); }
    .table-wrap { overflow-x: auto; }
    .lines { inline-size: 100%; border-collapse: collapse; font-size: 14px; }
    .lines th, .lines td { padding: 6px 8px; border-block-end: 1px solid var(--ecms-border); text-align: start; vertical-align: middle; }
    .lines th { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .lines tr.invalid .cell { border-color: var(--ecms-bad); }
    .lines small { color: var(--ecms-text-3); }
    .strong { font-weight: 600; }
    .cell { inline-size: 7rem; block-size: 36px; padding-inline: 8px; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface); color: var(--ecms-text); font: inherit; }
    .totals { margin: 0; font-weight: 600; }
    .muted { margin: 0; color: var(--ecms-text-2); }
    .meta { display: grid; grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); gap: var(--ecms-space-3); }
    .wide { grid-column: 1 / -1; }
    .actions { display: flex; justify-content: flex-end; }
    .done { flex-direction: row; flex-wrap: wrap; align-items: center; }
    .done-ico { font-size: 28px; color: var(--ecms-ok); }
    .done-text { flex: 1 1 18rem; display: flex; flex-direction: column; gap: 4px; }
    .done-actions { display: flex; gap: var(--ecms-space-2); }
    .chip { display: inline-block; margin-inline-start: 6px; padding: 0 6px; border-radius: var(--ecms-radius-s); background: var(--ecms-surface-2); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReceivePage {
  private api = inject(InventoryApi);
  private auth = inject(AuthService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly today = isoToDay(cairoToday());
  protected readonly noteMax = INV_LIMITS.noteMax;
  protected readonly lineValid = lineValid;

  private readonly scanBox = viewChild<ElementRef<HTMLInputElement>>('scanBox');
  readonly canReceive = computed(() => canManageStock(this.auth.user()));
  readonly query = signal('');
  readonly searching = signal(false);
  readonly results = signal<readonly PosBookItem[]>([]);
  readonly notFound = signal<string | null>(null);
  readonly lines = signal<readonly ReceiveLine[]>([]);
  readonly saving = signal(false);
  readonly done = signal<GoodsReceiptResponse | null>(null);

  /** «الحسابات»: who may say the receipt was paid from a treasury (acc:read or cash:transfer) and the treasuries */
  readonly canPay = computed(() => canReadAccounts(this.auth.user()) || canTransferCash(this.auth.user()));
  private readonly accApi = inject(AccountingApi);
  protected readonly optsRes = rxResource({ params: () => (this.canPay() ? true : undefined), stream: () => this.accApi.options() });
  readonly treasuries = computed(() => (this.optsRes.hasValue() ? this.optsRes.value().treasuries : []));
  protected readonly paidLabel = (id: number | null): string => {
    if (!id) return this.i18n.t('accounting.receive.onAccount');
    const tr = this.treasuries().find((x) => x.id === id);
    return tr ? this.i18n.l(tr.name) : '';
  };

  protected readonly form = new FormGroup({
    paidFromId: new FormControl<number>(0, { nonNullable: true }),
    supplierId: new FormControl<number | null>(null),
    reference: new FormControl('', { nonNullable: true }),
    receiptDate: new FormControl<string | null>(cairoToday()),
    note: new FormControl('', { nonNullable: true }),
  });
  readonly totals = computed(() => receiveTotals(this.lines()));
  readonly request = computed(() => receiptLines(this.lines()));

  /** Enter in the box or «بحث»: a barcode adds its item at once; any other text lists the matching items. */
  async find() {
    const q = this.query().trim();
    if (!q || this.searching()) return;
    this.searching.set(true);
    this.notFound.set(null);
    try {
      const scan = classifyScan(q);
      if (scan.kind === 'item') {
        const [hit] = await firstValueFrom(this.api.catalog({ barcode: scan.code }));
        if (hit) {
          this.pick(hit);
          return;
        }
      }
      const found = await firstValueFrom(this.api.catalog({ q }));
      this.results.set(found);
      if (!found.length) this.notFound.set(q);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.searching.set(false);
    }
  }

  pick(item: PosBookItem) {
    this.lines.update((ls) => addItem(ls, item));
    this.results.set([]);
    this.query.set('');
    this.scanBox()?.nativeElement.focus();
  }

  edit(i: number, patch: Partial<Pick<ReceiveLine, 'qty' | 'cost'>>) {
    this.lines.update((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  }

  remove(i: number) {
    this.lines.update((ls) => ls.filter((_, k) => k !== i));
  }

  async save() {
    const lines = this.request();
    if (!lines || this.saving()) return;
    const v = this.form.getRawValue();
    this.saving.set(true);
    try {
      const r = await firstValueFrom(this.api.receive({
        lines, supplierId: v.supplierId ?? null, reference: v.reference.trim() || null, receiptDate: v.receiptDate ?? undefined,
        note: v.note.trim() || null, ...(v.paidFromId ? { paidFromId: v.paidFromId } : {}),
      }));
      this.done.set(r);
      this.toast.success(this.i18n.t('inventory.receive.done'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.saving.set(false);
    }
  }

  reset() {
    this.done.set(null);
    this.lines.set([]);
    this.form.reset({ paidFromId: 0, supplierId: null, reference: '', receiptDate: cairoToday(), note: '' });
  }
}
