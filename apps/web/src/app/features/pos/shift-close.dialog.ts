import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { TID, type ShiftCash, type ShiftDto, type ShiftReport } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { CashApi } from './cash-api';
import { amountOf, closeProblem, shiftVariance } from './cash-math';
import { ShiftCashView } from './shift-cash';

export interface ShiftCloseData {
  shift: ShiftDto;
}

/**
 * «إغلاق وردية الصندوق» (docs/ACCOUNTING.md §5): the shift's cash now (fetched when the dialog opens), the counted cash,
 * the live difference «زيادة» / «عجز» against the expected cash — pending expenses already out of it (a reason is required when it is
 * not zero), and an optional «تسليم للخزينة الرئيسية» (at most what was counted; the rest is the next float). Resolves
 * with the shift report (the page prints it).
 */
@Component({
  selector: 'ecms-pos-shift-close',
  imports: [TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield, TranslocoDirective, ShiftCashView, ...I18N_PIPES],
  providers: [provideTranslocoScope('pos')],
  template: `
    <div class="form" *transloco="let t; read: 'pos.shift'" [attr.data-testid]="TID.pos.shift.closeDialog">
      <p class="meta"><bdi dir="ltr" class="num">{{ ctx.data.shift.shiftNo }}</bdi> · <bdi>{{ ctx.data.shift.drawerName }}</bdi>
        · {{ ctx.data.shift.openedAt | appDate: 'datetime' }}</p>
      @if (cash(); as c) {
        <ecms-pos-shift-cash [cash]="c" />
        <tui-textfield>
          <label tuiLabel>{{ t('counted') }}</label>
          <input tuiInput dir="ltr" inputmode="decimal" autocomplete="off" [value]="countedText()" [attr.data-testid]="TID.pos.shift.counted"
                 (input)="countedText.set($any($event.target).value)" (keydown.enter)="$event.preventDefault()" />
        </tui-textfield>
        @if (variance(); as v) {
          <p class="variance" [attr.data-kind]="v > 0 ? 'over' : 'short'" role="status" [attr.data-testid]="TID.pos.shift.variance" [attr.data-value]="v">
            <tui-icon [icon]="v > 0 ? '@tui.trending-up' : '@tui.trending-down'" />{{ t(v > 0 ? 'over' : 'short') }}: {{ (v > 0 ? v : -v) | money }}
          </p>
        } @else if (variance() === 0) {
          <p class="variance" data-kind="ok" role="status" [attr.data-testid]="TID.pos.shift.variance" data-value="0"><tui-icon icon="@tui.circle-check" />{{ t('balanced') }}</p>
        }
        @if (variance()) {
          <tui-textfield>
            <label tuiLabel>{{ t('reason') }}</label>
            <input tuiInput autocomplete="off" [value]="reason()" [attr.data-testid]="TID.pos.shift.reason"
                   (input)="reason.set($any($event.target).value)" (keydown.enter)="$event.preventDefault()" />
          </tui-textfield>
        }
        <tui-textfield>
          <label tuiLabel>{{ t('handover') }}</label>
          <input tuiInput dir="ltr" inputmode="decimal" autocomplete="off" [value]="handoverText()" [attr.data-testid]="TID.pos.shift.handover"
                 (input)="handoverText.set($any($event.target).value)" (keydown.enter)="$event.preventDefault()" />
        </tui-textfield>
        <small class="sub">{{ t('handoverHint') }}</small>
        @if (problemText(); as p) { <p class="warn" role="alert">{{ p }}</p> }
      } @else {
        <div class="loading"><tui-loader size="m" /></div>
      }
      <div class="dialog-actions">
        <button tuiButton type="button" size="l" appearance="secondary" [disabled]="pending()" (click)="ctx.dismiss()">{{ t('cancel') }}</button>
        <button tuiButton type="button" size="l" appearance="primary" iconStart="@tui.lock" [loading]="pending()" [disabled]="!!problem() || !cash()"
                [attr.data-testid]="TID.pos.shift.closeConfirm" (click)="close()">{{ t('confirmClose') }}</button>
      </div>
    </div>
  `,
  styles: `
    .form { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .meta { margin: 0; color: var(--ecms-text-2); }
    .variance { margin: 0; display: flex; align-items: center; gap: 6px; font-weight: 700; font-size: 1.1em; }
    .variance[data-kind='short'] { color: var(--ecms-bad); }
    .variance[data-kind='over'] { color: var(--ecms-warn); }
    .variance[data-kind='ok'] { color: var(--ecms-ok); }
    .warn { margin: 0; color: var(--ecms-bad); }
    .sub { color: var(--ecms-text-3); margin-block-start: calc(var(--ecms-space-2) * -1); }
    .loading { display: grid; place-items: center; min-block-size: 160px; }
    .dialog-actions { display: flex; gap: var(--ecms-space-2); justify-content: flex-end; flex-wrap: wrap; margin-block-start: var(--ecms-space-2); }
    /* a phone: the buttons share the row, a long one («إغلاق الوردية وطباعة التقرير») wraps instead of being cut */
    @media (max-width: 599.98px) {
      .dialog-actions [tuiButton] { flex: 1 1 auto; white-space: normal; block-size: auto; min-block-size: var(--t-size); line-height: 1.2; text-align: center; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShiftCloseDialog {
  protected readonly ctx = dialogContext<ShiftCloseData, ShiftReport>();
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(Toast);
  private readonly api = inject(CashApi);
  protected readonly TID = TID;

  readonly cash = signal<ShiftCash | null>(null);
  readonly countedText = signal('');
  readonly reason = signal('');
  readonly handoverText = signal('');
  readonly pending = signal(false);

  readonly variance = computed<number | null>(() => {
    const c = this.cash();
    const counted = amountOf(this.countedText());
    return c && counted !== null ? shiftVariance(c, counted) : null;
  });
  readonly problem = computed(() => {
    const c = this.cash();
    return c ? closeProblem(c, this.countedText(), this.reason(), this.handoverText()) : 'counted';
  });
  /** the problem in words — once the cashier typed a counted amount (an empty box is not an error yet) */
  readonly problemText = computed(() => {
    const p = this.problem();
    if (!p || (p === 'counted' && this.countedText().trim() === '')) return null;
    return this.i18n.t(`pos.shift.${p === 'counted' ? 'countedRequired' : p === 'reason' ? 'reasonRequired' : 'handoverExceeds'}`);
  });

  constructor() {
    // the figures now (receipts may have come in since the header was drawn)
    firstValueFrom(this.api.currentShift()).then((cur) => {
      if (cur.shift?.id === this.ctx.data.shift.id && cur.cash) this.cash.set(cur.cash);
      else return firstValueFrom(this.api.shiftReport(this.ctx.data.shift.id)).then((r) => this.cash.set(r.cash));
      return undefined;
    }).catch((e) => this.toast.error(e));
  }

  async close(): Promise<void> {
    const counted = amountOf(this.countedText());
    if (this.problem() || counted === null || this.pending()) return;
    const handover = this.handoverText().trim() ? amountOf(this.handoverText()) : null;
    this.pending.set(true);
    this.ctx.busy(true);
    try {
      const report = await firstValueFrom(this.api.closeShift(this.ctx.data.shift.id, {
        counted, varianceReason: this.reason().trim() || null, handover,
      }));
      this.toast.success(this.i18n.t('pos.shift.closed', { no: report.shift.shiftNo }));
      this.ctx.close(report);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.pending.set(false);
      this.ctx.busy(false);
    }
  }
}
