import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TuiButton, TuiHint } from '@taiga-ui/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, type CurrentShift, type ShiftDto } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';

/**
 * The reception header's «وردية الصندوق» button (docs/ACCOUNTING.md §5): «لا توجد وردية مفتوحة» (accented when the
 * center requires a shift) → «فتح وردية»; the open shift's number over the cash expected now → «إغلاق الوردية».
 * `data-shift` = none | open | closed (today's shift closed: a new one may be opened; not `data-state`: Taiga's appearance owns it on a tuiButton).
 */
@Component({
  selector: 'ecms-pos-shift-chip',
  imports: [TuiButton, TuiHint, TranslocoDirective, ...I18N_PIPES],
  template: `
    <ng-container *transloco="let t; read: 'pos'">
      @let sh = open();
      <button tuiButton type="button" size="l" class="chip" [appearance]="sh ? 'secondary' : (now()?.requireShift ? 'accent' : 'outline')"
              [iconStart]="sh ? '@tui.vault' : '@tui.lock-open'" [attr.data-shift]="sh ? 'open' : (now()?.shift ? 'closed' : 'none')"
              [attr.data-testid]="TID.pos.shift.chip" [tuiHint]="sh ? t('shift.closeAction') : t('shift.openAction')" (click)="pressed.emit()">
        @if (sh) {
          <span class="text">
            <bdi dir="ltr" class="num">{{ sh.shiftNo }}</bdi>
            @if (now()?.cash; as c) { <small>{{ t('header.shiftExpected', { amount: (c.expected | money) }) }}</small> }
          </span>
        } @else {
          {{ t('header.shiftNone') }}
        }
      </button>
    </ng-container>
  `,
  styles: `
    :host { display: contents; }
    .chip { max-inline-size: 15rem; }
    .chip[data-shift='none'] { font-weight: 600; }
    .text { display: flex; flex-direction: column; align-items: flex-start; line-height: 1.2; min-inline-size: 0; }
    small { font-size: 12px; font-weight: 400; opacity: .85; white-space: nowrap; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PosShiftChip {
  readonly now = input<CurrentShift | null>(null);
  readonly open = input<ShiftDto | null>(null);
  readonly pressed = output<void>();
  protected readonly TID = TID;
}
