import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { TID, type CurrentShift, type ShiftDto } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { CashApi } from './cash-api';
import { amountOf, floatGap, openProblem } from './cash-math';

export interface ShiftOpenData {
  current: CurrentShift;
}

/**
 * «فتح وردية الصندوق» (docs/ACCOUNTING.md §5): the drawer (one held by another cashier's open shift is shown, not
 * offered) and the cash in it now «رصيد البداية», prefilled with what the drawer should hold (its last close's counted −
 * handover, plus what was posted to it since). A different float is a «زيادة» / «عجز» with a required reason (posted as
 * over / short); cash added from the main treasury is «إيداع نقدية» after opening. Resolves with the opened shift.
 */
@Component({
  selector: 'ecms-pos-shift-open',
  imports: [TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiTextfield, TranslocoDirective, ...I18N_PIPES],
  providers: [provideTranslocoScope('pos')],
  template: `
    <div class="form" *transloco="let t; read: 'pos.shift'" [attr.data-testid]="TID.pos.shift.openDialog">
      <p class="hint">{{ t('openHint') }}</p>
      @if (!drawers().length) {
        <p class="warn" role="alert"><tui-icon icon="@tui.triangle-alert" />{{ t('noDrawer') }}</p>
      } @else {
        <fieldset class="drawers">
          <legend>{{ t('drawer') }}</legend>
          @for (d of drawers(); track d.id) {
            <button tuiButton type="button" size="l" class="drawer" [appearance]="d.id === drawerId() ? 'primary' : 'secondary'"
                    [attr.aria-pressed]="d.id === drawerId()" [disabled]="!!d.busyBy || pending()" [attr.data-testid]="TID.pos.shift.drawer(d.id)"
                    (click)="pick(d.id)">
              <span class="d-text">
                <bdi class="d-name">{{ i18n.l(d.name) }}</bdi>
                @if (d.busyBy) {
                  <small>{{ t('drawerBusy', { name: d.busyBy }) }}</small>
                } @else if (d.balance !== null) {
                  <small>{{ t('drawerBalance', { amount: (d.balance | money) }) }}</small>
                }
              </span>
            </button>
          }
        </fieldset>
        <p class="note" [attr.data-testid]="TID.pos.shift.floatExpected">{{ t('floatExpected', { amount: (balance() | money) }) }}</p>
        <tui-textfield>
          <label tuiLabel>{{ t('float') }}</label>
          <input tuiInput dir="ltr" inputmode="decimal" autocomplete="off" [value]="floatText()" [attr.data-testid]="TID.pos.shift.float"
                 (input)="floatText.set($any($event.target).value)" (keydown.enter)="$event.preventDefault(); open()" />
        </tui-textfield>
        @if (gap(); as g) {
          <p class="gap" [class.short]="g < 0" role="status" [attr.data-testid]="TID.pos.shift.floatGap">
            {{ g > 0 ? t('over') : t('short') }}: <bdi dir="ltr" class="num">{{ (g > 0 ? g : -g) | money }}</bdi>
          </p>
          <tui-textfield>
            <label tuiLabel>{{ t('floatReason') }}</label>
            <input tuiInput dir="auto" autocomplete="off" maxlength="300" [value]="reason()" [attr.data-testid]="TID.pos.shift.floatReason"
                   (input)="reason.set($any($event.target).value)" (keydown.enter)="$event.preventDefault()" />
          </tui-textfield>
          @if (problem() === 'reason') { <p class="warn" role="alert">{{ t('floatReasonRequired') }}</p> }
          <p class="note">{{ t('floatGapHint') }}</p>
        }
      }
      <div class="dialog-actions">
        <button tuiButton type="button" size="l" appearance="secondary" [disabled]="pending()" (click)="ctx.dismiss()">{{ t('cancel') }}</button>
        <button tuiButton type="button" size="l" appearance="primary" iconStart="@tui.lock-open" [loading]="pending()"
                [disabled]="!canOpen()" [attr.data-testid]="TID.pos.shift.openConfirm" (click)="open()">{{ t('confirmOpen') }}</button>
      </div>
    </div>
  `,
  styles: `
    .form { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .hint, .note { margin: 0; color: var(--ecms-text-2); }
    .gap { margin: 0; font-weight: 700; color: var(--ecms-ok); }
    .gap.short { color: var(--ecms-bad); }
    .warn { margin: 0; display: flex; gap: 6px; align-items: center; color: var(--ecms-warn); }
    .drawers { border: 0; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr)); gap: var(--ecms-space-2); }
    legend { font: var(--ecms-font-label); color: var(--ecms-text-2); margin-block-end: var(--ecms-space-2); }
    .drawer { block-size: auto; min-block-size: 3.5rem; justify-content: flex-start; text-align: start; }
    .d-text { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding-block: 6px; }
    .d-name { font-weight: 600; }
    small { font-size: 12px; opacity: .85; }
    .dialog-actions { display: flex; gap: var(--ecms-space-2); justify-content: flex-end; flex-wrap: wrap; margin-block-start: var(--ecms-space-2); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShiftOpenDialog {
  protected readonly ctx = dialogContext<ShiftOpenData, ShiftDto>();
  protected readonly i18n = inject(I18nService);
  private readonly toast = inject(Toast);
  private readonly api = inject(CashApi);
  protected readonly TID = TID;

  readonly drawers = computed(() => this.ctx.data.current.drawers);
  readonly drawerId = signal<number | null>(this.ctx.data.current.drawers.find((d) => !d.busyBy)?.id ?? null);
  readonly balance = computed(() => this.drawers().find((d) => d.id === this.drawerId())?.balance ?? 0);
  readonly floatText = signal(String(Math.max(0, this.ctx.data.current.drawers.find((d) => !d.busyBy)?.balance ?? 0)));
  readonly pending = signal(false);
  readonly float = computed(() => amountOf(this.floatText()));
  readonly reason = signal('');
  /** the float against what the drawer should hold: 0 = none */
  readonly gap = computed(() => {
    const f = this.float();
    return f === null ? 0 : floatGap(this.balance(), f);
  });
  readonly problem = computed(() => openProblem(this.balance(), this.floatText(), this.reason()));
  readonly canOpen = computed(() => this.drawerId() !== null && !this.problem() && !this.pending());

  pick(id: number): void {
    this.drawerId.set(id);
    this.floatText.set(String(Math.max(0, this.drawers().find((d) => d.id === id)?.balance ?? 0)));
    this.reason.set('');
  }

  async open(): Promise<void> {
    const drawerId = this.drawerId();
    const openingFloat = this.float();
    if (!this.canOpen() || drawerId === null || openingFloat === null) return;
    this.pending.set(true);
    this.ctx.busy(true);
    try {
      const floatReason = this.gap() !== 0 ? this.reason().trim() : null;
      const shift = await firstValueFrom(this.api.openShift({ drawerId, openingFloat, floatReason }));
      this.toast.success(this.i18n.t('pos.shift.opened', { no: shift.shiftNo }));
      this.ctx.close(shift);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.pending.set(false);
      this.ctx.busy(false);
    }
  }
}
