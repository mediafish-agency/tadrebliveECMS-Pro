import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { TuiButton, TuiCalendar, TuiDropdown, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiInputDate, TuiSegmented } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import type { ModelDef } from '@ecms/shared';
import { LabelPipe } from '../../core/i18n/pipes';
import { dialogContext } from '../../core/ui/dialogs';

export interface MassEditData {
  meta: ModelDef;
  /** the model's bulk-editable fields (`bulkEditFields`), date fields only for now */
  fields: string[];
  count: number;
}

export interface MassEditResult {
  field: string;
  /** 'YYYY-MM-DD' (tuiInputDate's app-wide transformer keeps form values ISO) */
  value: string;
}

/** «تعديل جماعي»: one bulk-editable field of the model and its new value for every selected record. */
@Component({
  selector: 'ecms-mass-edit-dialog',
  imports: [ReactiveFormsModule, TranslocoDirective, LabelPipe, TuiButton, TuiCalendar, TuiDropdown, TuiLabel, TuiTextfield, TuiInputDate, TuiSegmented],
  providers: [provideTranslocoScope('engine')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; }
    .lead { margin: 0; color: var(--ecms-text-2); }
    .actions { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
  `,
  template: `
    <ng-container *transloco="let t">
      <p class="lead">{{ t('engine.list.massEditLead', { n: ctx.data.count }) }}</p>
      @if (ctx.data.fields.length > 1) {
        <tui-segmented size="s">
          @for (f of ctx.data.fields; track f) {
            <button type="button" (click)="field.set(f)">{{ ctx.data.meta.fields[f]!.label | l }}</button>
          }
        </tui-segmented>
      }
      <tui-textfield>
        <label tuiLabel>{{ t('engine.list.massEditValue', { field: (ctx.data.meta.fields[field()]!.label | l) }) }}</label>
        <input tuiInputDate [formControl]="value" data-testid="mass-edit-value" />
        <tui-calendar *tuiDropdown />
      </tui-textfield>
      <div class="actions">
        <button tuiButton type="button" appearance="secondary" size="m" (click)="ctx.dismiss()">{{ t('common.cancel') }}</button>
        <button tuiButton type="button" size="m" [disabled]="!ready()" (click)="apply()" data-testid="mass-edit-apply">{{ t('engine.list.massEditApply') }}</button>
      </div>
    </ng-container>
  `,
})
export class MassEditDialog {
  protected readonly ctx = dialogContext<MassEditData, MassEditResult>();
  protected readonly field = signal(this.ctx.data.fields[0]!);
  protected readonly value = new FormControl<string | null>(null);
  private readonly valueSet = signal(false);
  protected readonly ready = computed(() => this.valueSet() && !!this.field());

  constructor() {
    this.value.valueChanges.subscribe((v) => this.valueSet.set(!!v));
  }

  protected apply(): void {
    const v = this.value.value;
    if (!v) return;
    this.ctx.close({ field: this.field(), value: v });
  }
}
