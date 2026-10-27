import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSegmented } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { INV_LIMITS, TID, toLatinDigits, type ItemStockCard } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { InventoryApi } from '../inventory-api';

export interface AdjustData {
  itemId: number;
  /** shown under the title when known */
  itemName?: string;
  onHand: number;
}

const KINDS = ['adjust', 'write_off'] as const;
type AdjustKind = (typeof KINDS)[number];

/**
 * «تسوية المخزون» (stock:manage): a signed correction («تسوية»: نسخ وُجدت أو فُقدت) or damaged copies («إعدام تالف»:
 * always out), with a reason (3–300 characters) → POST API.inventory.adjust. The stock never goes below zero for an item
 * that does not allow it (409 inv_negative_stock, shown as the API says). Closes with the item's new stock card.
 */
@Component({
  selector: 'ecms-inv-adjust-dialog',
  imports: [ReactiveFormsModule, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInput, TuiLabel, TuiSegmented, TuiTextfield, TranslocoDirective, ...I18N_PIPES],
  providers: [provideTranslocoScope('inventory')],
  template: `
    <ng-container *transloco="let t">
      <div class="head" [attr.data-testid]="TID.inv.adjustDialog">
        <span class="ico" aria-hidden="true"><tui-icon icon="@tui.sliders-horizontal" /></span>
        <div>
          <h2>{{ t('inventory.adjust.title') }}</h2>
          <p class="sub">@if (data.itemName) { <bdi>{{ data.itemName }}</bdi> · }{{ t('inventory.stock.onHand') }}: <bdi dir="ltr" class="num">{{ data.onHand | num }}</bdi></p>
        </div>
      </div>
      <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
        <tui-segmented size="m" class="kinds" [activeItemIndex]="kinds.indexOf(kind())" (activeItemIndexChange)="kind.set(kinds[$event]!)"
                       [attr.data-testid]="TID.inv.adjustKind">
          @for (k of kinds; track k) {
            <button type="button" [attr.data-testid]="TID.inv.adjustKindOption(k)">{{ t('inventory.adjust.kind.' + k) }}</button>
          }
        </tui-segmented>
        <p class="kind-hint">{{ t('inventory.adjust.kindHint.' + kind()) }}</p>
        <tui-textfield>
          <label tuiLabel>{{ t(kind() === 'write_off' ? 'inventory.adjust.qtyOut' : 'inventory.adjust.qty') }}</label>
          <input tuiInput formControlName="qty" inputmode="numeric" dir="ltr" autocomplete="off" maxlength="7" [attr.data-testid]="TID.inv.adjustQty" />
        </tui-textfield>
        <tui-error [error]="qty.touched && qtyError() ? t('inventory.adjust.qtyHint.' + kind()) : null" />
        <tui-textfield>
          <label tuiLabel>{{ t('inventory.adjust.reason') }}</label>
          <input tuiInput formControlName="reason" autocomplete="off" [maxlength]="reasonMax" [attr.data-testid]="TID.inv.adjustReason" />
        </tui-textfield>
        <tui-error [error]="reason.touched && reason.invalid ? t('inventory.common.reasonHint') : null" />
        <div class="actions">
          <button tuiButton type="button" appearance="secondary" size="m" (click)="close()" [disabled]="busy()">{{ t('common.back') }}</button>
          <button tuiButton type="submit" appearance="primary" size="m" [loading]="busy()" [attr.data-testid]="TID.inv.adjustSave">
            {{ t('inventory.adjust.save') }}
          </button>
        </div>
      </form>
    </ng-container>
  `,
  styles: `
    .head { display: flex; align-items: center; gap: 12px; margin-block-end: 12px; }
    .ico { inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); display: grid; place-items: center; flex: none;
      background: var(--ecms-surface-2); color: var(--ecms-text-2); font-size: 20px; }
    h2 { font: var(--ecms-font-heading); font-size: 17px; margin: 0; }
    .sub { margin: 0; color: var(--ecms-text-2); font-size: 13px; }
    form { display: flex; flex-direction: column; gap: 8px; }
    .kinds { inline-size: 100%; }
    .kind-hint { margin: 0 0 4px; color: var(--ecms-text-2); font-size: 13px; line-height: 1.6; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-block-start: 12px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdjustDialog {
  private readonly ctx = dialogContext<AdjustData, ItemStockCard | undefined>();
  protected readonly data = this.ctx.data;
  private api = inject(InventoryApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly kinds = KINDS;
  protected readonly reasonMax = INV_LIMITS.reasonMax;
  readonly busy = signal(false);
  readonly kind = signal<AdjustKind>('adjust');
  readonly qty = new FormControl('', { nonNullable: true });
  readonly reason = new FormControl('', {
    nonNullable: true, validators: [Validators.required, Validators.minLength(INV_LIMITS.reasonMin), Validators.maxLength(INV_LIMITS.reasonMax)],
  });
  protected readonly form = new FormGroup({ qty: this.qty, reason: this.reason });

  /** the signed quantity: «تسوية» as typed (+ / −), «إعدام تالف» always out; null when not a whole number ≠ 0 */
  private signedQty(): number | null {
    const raw = toLatinDigits(this.qty.value.trim()).replace('−', '-');
    if (!/^[-+]?\d{1,6}$/.test(raw)) return null;
    const n = Number(raw);
    if (n === 0) return null;
    if (this.kind() === 'write_off') return n < 0 ? n : -n;
    return n;
  }

  protected qtyError(): boolean {
    return this.signedQty() === null;
  }

  submit(): void {
    this.qty.markAsTouched();
    this.reason.markAsTouched();
    const qty = this.signedQty();
    const reason = this.reason.value.trim();
    if (this.busy() || qty === null || reason.length < INV_LIMITS.reasonMin) return;
    this.busy.set(true);
    this.ctx.busy(true);
    this.api.adjust({ itemId: this.data.itemId, qty, kind: this.kind(), reason }).subscribe({
      next: (card) => {
        this.busy.set(false);
        this.ctx.busy(false);
        this.toast.success(this.i18n.t('inventory.adjust.done'));
        this.ctx.close(card);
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
