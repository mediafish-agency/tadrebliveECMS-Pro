import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { FormControl, FormGroup, NG_VALUE_ACCESSOR, ReactiveFormsModule, type ControlValueAccessor } from '@angular/forms';
import type { TuiStringHandler } from '@taiga-ui/cdk';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiSelect } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, WEEKDAYS_EG_ORDER, WEEKDAY_LABELS, type ScheduleSlot } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { useLatinDigits } from '../../shared/forms/latin-digits';
import { nextRowId, normalizeSchedule, reconcileRows, type ScheduleRow } from '../../shared/forms/schedule-slots';
import { TimeInput } from '../../shared/ui/time-input';
import { LabelFor } from './label-for';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

type SlotForm = FormGroup<{ day: FormControl<number>; start: FormControl<string | null>; end: FormControl<string | null> }>;
/** one editable row: a stable id (for @for), its form (UI state) + the original slot (keeps extra keys such as roomId) */
interface SlotRow extends ScheduleRow { form: SlotForm }

/** json widget 'schedule': weekly slots (day Sat→Fri + start/end 'HH:mm', typed on the 12h ecms-time-input). Value: ScheduleSlot[]. */
@Component({
  selector: 'ecms-schedule-editor',
  imports: [ReactiveFormsModule, TranslocoDirective, TimeInput, TuiButton, TuiChevron, TuiDataList, TuiDropdown, TuiIcon, TuiLabel, LabelFor, TuiSelect, TuiTextfield],
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: ScheduleEditor, multi: true }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    .head { display: flex; align-items: center; gap: 8px; margin-block-end: var(--ecms-space-2); color: var(--ecms-text-2); font-size: 13px; }
    .head tui-icon { font-size: 18px; }
    .rows { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .row { display: grid; grid-template-columns: minmax(130px, 1.3fr) minmax(250px, 2fr) auto; gap: var(--ecms-space-2); align-items: center; }
    .times { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-2); }
    .empty {
      margin: 0 0 var(--ecms-space-2); padding: var(--ecms-space-3) var(--ecms-space-4); border-radius: var(--ecms-radius-m);
      border: 1px dashed var(--ecms-border-strong); color: var(--ecms-text-2); text-align: center;
    }
    .bad { grid-column: 1 / -1; margin-block-start: -4px; color: var(--ecms-bad); font-size: 12px; }
    .add { margin-block-start: var(--ecms-space-3); }
    @media (max-width: 599.98px) {
      /* day · delete on the first line, the two times share the full width below */
      .row { grid-template-columns: minmax(0, 1fr) auto; }
      .times { grid-column: 1 / -1; grid-row: 2; }
    }
  `,
  template: `
    <ng-container *transloco="let t">
      @if (label()) { <div class="head"><tui-icon icon="@tui.calendar-days" aria-hidden="true" />{{ label() }}</div> }
      <div class="rows">
        @for (row of rows(); track row.id; let i = $index) {
          <div class="row" [formGroup]="row.form">
            <tui-textfield tuiChevron class="day" [stringify]="dayLabel">
              <label tuiLabel>{{ t('engine.schedule.day') }}</label>
              <input tuiSelect formControlName="day" [attr.data-testid]="TID.schedule.day(i)" />
              <tui-data-list *tuiDropdown>
                @for (d of days; track d) { <button tuiOption type="button" [value]="d">{{ dayLabel(d) }}</button> }
              </tui-data-list>
            </tui-textfield>
            <div class="times">
              <ecms-time-input formControlName="start" [label]="t('engine.schedule.start')" [showError]="false" [testId]="TID.schedule.start(i)" />
              <ecms-time-input formControlName="end" [label]="t('engine.schedule.end')" [showError]="false" [testId]="TID.schedule.end(i)" />
            </div>
            <button tuiIconButton type="button" appearance="flat" iconStart="@tui.trash-2" [disabled]="disabled()"
              [attr.data-testid]="TID.schedule.remove(i)" (click)="remove(i)">{{ t('engine.schedule.remove') }}</button>
            @if (invalid(i); as why) { <span class="bad" role="alert">{{ t(why === 'time' ? 'engine.errors.time' : 'engine.schedule.invalid') }}</span> }
          </div>
        } @empty {
          <p class="empty">{{ t('engine.schedule.empty') }}</p>
        }
      </div>
      @if (!disabled()) {
        <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.plus" class="add" [attr.data-testid]="TID.schedule.add" (click)="add()">
          {{ t('engine.schedule.add') }}
        </button>
      }
    </ng-container>
  `,
})
export class ScheduleEditor implements ControlValueAccessor {
  protected readonly TID = TID;
  readonly label = input('');
  private i18n = inject(I18nService);
  protected readonly days = WEEKDAYS_EG_ORDER;
  /** editable rows (Taiga controls) — the CVA value is derived from them */
  protected readonly rows = signal<SlotRow[]>([]);
  protected readonly slots = signal<ScheduleSlot[]>([]);
  protected readonly disabled = signal(false);
  private onChange: (v: ScheduleSlot[]) => void = () => {};
  private onTouched: () => void = () => {};

  protected readonly dayLabel: TuiStringHandler<number> = (d) => (d === null || d === undefined ? '' : this.i18n.l(WEEKDAY_LABELS[d]));

  constructor() {
    useLatinDigits();
  }

  /** what is wrong with row i: a time that is not one («12:60» typed), an end not after the start, or nothing */
  protected invalid(i: number): 'time' | 'order' | null {
    const s = this.slots()[i];
    if (!s) return null;
    if (!TIME_RE.test(s.start) || !TIME_RE.test(s.end)) return 'time';
    return s.end <= s.start ? 'order' : null;
  }

  writeValue(v: unknown): void {
    const list = normalizeSchedule(v);
    // the form writes the saved record back after every save: unchanged slots keep their rows (DOM, focus)
    this.rows.set(reconcileRows(this.rows(), this.current(), list, (s) => this.makeRow(s)));
    this.slots.set(this.current());
  }
  registerOnChange(fn: (v: ScheduleSlot[]) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(d: boolean): void {
    this.disabled.set(d);
    for (const { form } of this.rows()) {
      if (d) form.disable({ emitEvent: false });
      else form.enable({ emitEvent: false });
    }
  }

  protected add(): void {
    const last = this.slots().at(-1);
    const next: ScheduleSlot = last
      ? { day: WEEKDAYS_EG_ORDER[(WEEKDAYS_EG_ORDER.indexOf(last.day as (typeof WEEKDAYS_EG_ORDER)[number]) + 2) % 7]!, start: last.start, end: last.end }
      : { day: 6, start: '16:00', end: '17:30' };
    this.rows.update((rows) => [...rows, this.makeRow(next)]);
    this.emit();
  }

  protected remove(i: number): void {
    this.rows.update((rows) => rows.filter((_, k) => k !== i));
    this.emit();
  }

  private makeRow(base: ScheduleSlot): SlotRow {
    const form: SlotForm = new FormGroup({
      day: new FormControl(base.day, { nonNullable: true }),
      start: new FormControl<string | null>(base.start || null),
      end: new FormControl<string | null>(base.end || null),
    });
    if (this.disabled()) form.disable({ emitEvent: false });
    // the group lives exactly as long as its row, so the subscription needs no teardown
    form.valueChanges.subscribe(() => this.emit());
    return { id: nextRowId(), form, base };
  }

  private current(): ScheduleSlot[] {
    return this.rows().map(({ form, base }) => {
      const r = form.getRawValue();
      return { ...base, day: r.day ?? base.day, start: r.start ?? '', end: r.end ?? '' };
    });
  }

  private emit(): void {
    const v = this.current();
    this.slots.set(v);
    this.onChange(v);
    this.onTouched();
  }
}
