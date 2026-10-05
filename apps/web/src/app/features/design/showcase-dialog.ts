import { ChangeDetectionStrategy, Component } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { TuiButton, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiInputNumber } from '@taiga-ui/kit';
import { dialogContext } from '../../core/ui/dialogs';

@Component({
  selector: 'ecms-showcase-dialog',
  imports: [ReactiveFormsModule, TuiButton, TuiLabel, TuiTextfield, TuiInputNumber],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `.actions { display: flex; justify-content: flex-end; gap: 8px; margin-block-start: 20px; } p { color: var(--ecms-text-2); margin: 0 0 12px; }`,
  template: `
    <p>الطالب: <b>{{ ctx.data.name }}</b></p>
    <tui-textfield>
      <label tuiLabel>المبلغ</label>
      <input tuiInputNumber [formControl]="amount" [min]="0" postfix=" ج.م" />
    </tui-textfield>
    <div class="actions">
      <button tuiButton appearance="secondary" type="button" (click)="ctx.dismiss()">إلغاء</button>
      <button tuiButton appearance="accent" type="button" (click)="ctx.close('تم تحصيل ' + amount.value + ' ج.م')">تحصيل</button>
    </div>
  `,
})
export class ShowcaseDialog {
  protected readonly ctx = dialogContext<{ name: string }, string>();
  protected readonly amount = new FormControl<number | null>(350);
}
