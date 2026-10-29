import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, type ShiftCash } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { cashRows, countTarget } from './cash-math';

/**
 * A shift's cash (docs/ACCOUNTING.md §5): the float, every movement that is not zero (in +, out −), the expected cash,
 * the pending expenses (their cash left the drawer; posted once approved) and what the drawer should hold now. Shown by
 * «إغلاق الوردية» and the shift report.
 */
@Component({
  selector: 'ecms-pos-shift-cash',
  imports: [TranslocoDirective, ...I18N_PIPES],
  template: `
    <dl class="cash" *transloco="let t; read: 'pos.shift'">
      @for (r of rows(); track r.key) {
        <div [attr.data-testid]="TID.pos.shift.cashRow(r.key)">
          <dt>{{ t('rows.' + r.key) }}</dt>
          <dd [class.out]="r.sign < 0">{{ (r.sign * r.amount) | money }}</dd>
        </div>
      }
      <div class="total" [attr.data-testid]="TID.pos.shift.expected"><dt>{{ t('expected') }}</dt><dd>{{ cash().expected | money }}</dd></div>
      @if (cash().pendingExpenses) {
        <div class="pending" [attr.data-testid]="TID.pos.shift.pending"><dt>{{ t('pending') }}</dt><dd class="out">{{ -cash().pendingExpenses | money }}</dd></div>
        <div class="total" [attr.data-testid]="TID.pos.shift.target"><dt>{{ t('target') }}</dt><dd>{{ target() | money }}</dd></div>
      }
    </dl>
  `,
  styles: `
    :host { display: block; }
    .cash { margin: 0; display: grid; gap: 2px; font-variant-numeric: tabular-nums; }
    .cash div { display: flex; justify-content: space-between; align-items: baseline; gap: var(--ecms-space-3); padding: 4px 0; }
    dt { color: var(--ecms-text-2); }
    dd { margin: 0; font-weight: 600; white-space: nowrap; }
    dd.out { color: var(--ecms-bad); }
    .total { border-block-start: 1px solid var(--ecms-border-strong); padding-block-start: 6px !important; }
    .total dt, .total dd { color: var(--ecms-text); font-weight: 700; font-size: 1.05em; }
    .pending dt { color: var(--ecms-warn); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShiftCashView {
  readonly cash = input.required<ShiftCash>();
  protected readonly TID = TID;
  readonly rows = computed(() => cashRows(this.cash()));
  readonly target = computed(() => countTarget(this.cash()));
}
