import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatChipsModule } from '@angular/material/chips';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoPipe } from '@jsverse/transloco';
import { WEEKDAYS_EG_ORDER, WEEKDAY_LABELS, type CenterSettings } from '@ecms/shared';
import { toDate, toDateString } from '../../../core/forms/date-string';
import { formState } from '../../../core/forms/form-state';
import { CenterSectionBase } from './center-section.base';
import { SettingsSection } from './settings-section';

const SESSION_LENGTHS = [45, 60, 90, 120, 150, 180] as const;
const WEEK_STARTS = [6, 0, 1] as const;

const buildForm = (fb: NonNullableFormBuilder) =>
  fb.group({
    academicYearStart: fb.control<Date | null>(null),
    academicYearEnd: fb.control<Date | null>(null),
    workingDays: fb.control<number[]>([6, 0, 1, 2, 3, 4]),
    weekStart: [6],
    defaultSessionMinutes: [120, [Validators.required, Validators.min(15), Validators.max(600)]],
    lateAfterMin: [10, [Validators.required, Validators.min(0), Validators.max(120)]],
    sessionHorizonDays: [28, [Validators.required, Validators.min(7), Validators.max(120)]],
    studentCodePrefix: ['', [Validators.maxLength(10)]],
  });
type AcademicForm = ReturnType<typeof buildForm>;

@Component({
  selector: 'ecms-academic-section',
  imports: [
    ReactiveFormsModule, MatChipsModule, MatDatepickerModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule,
    TranslocoPipe, SettingsSection,
  ],
  template: `
    <ecms-settings-section icon="calendar_month" [title]="'settings.center.sections.academic' | transloco"
                           [hint]="'settings.center.hints.academic' | transloco"
                           [dirty]="state.dirty()" [saving]="store.saving()" (save)="save()" (discard)="discard()">
      <form class="form-grid" [formGroup]="form" (ngSubmit)="save()">
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.academicYearStart' | transloco }}</mat-label>
          <input matInput [matDatepicker]="startPicker" formControlName="academicYearStart" />
          <mat-datepicker-toggle matIconSuffix [for]="startPicker" />
          <mat-datepicker #startPicker />
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.academicYearEnd' | transloco }}</mat-label>
          <input matInput [matDatepicker]="endPicker" formControlName="academicYearEnd" [min]="form.controls.academicYearStart.value" />
          <mat-datepicker-toggle matIconSuffix [for]="endPicker" />
          <mat-datepicker #endPicker />
        </mat-form-field>

        <div class="span-2 field-block">
          <span class="field-label">{{ 'settings.center.workingDays' | transloco }}</span>
          <mat-chip-listbox formControlName="workingDays" multiple [attr.aria-label]="'settings.center.workingDays' | transloco">
            @for (d of weekdays; track d) { <mat-chip-option [value]="d">{{ dayLabel(d) }}</mat-chip-option> }
          </mat-chip-listbox>
        </div>

        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.weekStart' | transloco }}</mat-label>
          <mat-select formControlName="weekStart">
            @for (d of weekStarts; track d) { <mat-option [value]="d">{{ dayLabel(d) }}</mat-option> }
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.defaultSessionMinutes' | transloco }}</mat-label>
          <mat-select formControlName="defaultSessionMinutes">
            @for (m of lengths; track m) { <mat-option [value]="m">{{ m }} {{ 'settings.center.minutes' | transloco }}</mat-option> }
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.lateAfterMin' | transloco }}</mat-label>
          <input matInput type="number" formControlName="lateAfterMin" min="0" max="120" class="num" />
          <span matTextSuffix>{{ 'settings.center.minutes' | transloco }}</span>
          <mat-hint>{{ 'settings.center.lateAfterMinHint' | transloco }}</mat-hint>
          @if (form.controls.lateAfterMin.invalid) { <mat-error>{{ 'errors.validation' | transloco }}</mat-error> }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.sessionHorizonDays' | transloco }}</mat-label>
          <input matInput type="number" formControlName="sessionHorizonDays" min="7" max="120" class="num" />
          <span matTextSuffix>{{ 'settings.center.days' | transloco }}</span>
          <mat-hint>{{ 'settings.center.sessionHorizonDaysHint' | transloco }}</mat-hint>
          @if (form.controls.sessionHorizonDays.invalid) { <mat-error>{{ 'errors.validation' | transloco }}</mat-error> }
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'settings.center.studentCodePrefix' | transloco }}</mat-label>
          <input matInput formControlName="studentCodePrefix" dir="ltr" class="ltr" maxlength="10" />
        </mat-form-field>
      </form>
    </ecms-settings-section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AcademicSection extends CenterSectionBase<AcademicForm> {
  readonly weekdays = WEEKDAYS_EG_ORDER;
  readonly weekStarts = WEEK_STARTS;
  readonly lengths = SESSION_LENGTHS;
  readonly form = buildForm(inject(NonNullableFormBuilder));
  readonly state = formState(this.form);

  dayLabel(d: number): string {
    return this.i18n.l(WEEKDAY_LABELS[d]);
  }

  protected fromSettings(s: CenterSettings) {
    return {
      academicYearStart: toDate(s.academicYearStart),
      academicYearEnd: toDate(s.academicYearEnd),
      workingDays: [...(s.workingDays ?? [6, 0, 1, 2, 3, 4])],
      weekStart: s.weekStart ?? 6,
      defaultSessionMinutes: s.defaultSessionMinutes ?? 120,
      lateAfterMin: s.lateAfterMin ?? 10,
      sessionHorizonDays: s.sessionHorizonDays ?? 28,
      studentCodePrefix: s.studentCodePrefix ?? '',
    };
  }

  protected toPatch(v: ReturnType<AcademicForm['getRawValue']>): Partial<CenterSettings> {
    return {
      academicYearStart: toDateString(v.academicYearStart),
      academicYearEnd: toDateString(v.academicYearEnd),
      workingDays: WEEKDAYS_EG_ORDER.filter((d) => v.workingDays.includes(d)),
      weekStart: Number(v.weekStart),
      defaultSessionMinutes: Number(v.defaultSessionMinutes),
      lateAfterMin: Number(v.lateAfterMin),
      sessionHorizonDays: Number(v.sessionHorizonDays),
      studentCodePrefix: v.studentCodePrefix.trim(),
    };
  }
}
