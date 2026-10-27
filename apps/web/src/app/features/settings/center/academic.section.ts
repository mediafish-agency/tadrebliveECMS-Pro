import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiCalendar, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiInputDate, TuiInputNumber, TuiSelect } from '@taiga-ui/kit';
import { POS_LIMITS, WEEKDAYS_EG_ORDER, WEEKDAY_LABELS, type CenterSettings } from '@ecms/shared';
import { formState } from '../../../core/forms/form-state';
import { isoToDay } from '../../../core/ui/taiga.providers';
import { CheckChips } from '../../../core/ui/check-chips';
import { CenterSectionBase } from './center-section.base';
import { SettingsSection } from './settings-section';

const SESSION_LENGTHS = [45, 60, 90, 120, 150, 180] as const;
const WEEK_STARTS = [6, 0, 1] as const;
const isoDate = (v: string | null | undefined): string | null => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

const buildForm = (fb: NonNullableFormBuilder) =>
  fb.group({
    /** 'YYYY-MM-DD' (the global tuiInputDate transformer keeps form values as ISO strings) */
    academicYearStart: fb.control<string | null>(null),
    academicYearEnd: fb.control<string | null>(null),
    workingDays: fb.control<number[]>([6, 0, 1, 2, 3, 4]),
    weekStart: [6],
    defaultSessionMinutes: [120, [Validators.required, Validators.min(15), Validators.max(600)]],
    lateAfterMin: fb.control<number | null>(10, [Validators.required, Validators.min(0), Validators.max(120)]),
    /** «الحضور الذاتي»: minutes before a session starts the kiosk accepts a student's card (0–180) */
    selfCheckinBeforeMin: fb.control<number | null>(POS_LIMITS.selfCheckinBeforeDefault, [
      Validators.required, Validators.min(0), Validators.max(POS_LIMITS.selfCheckinBeforeMax),
    ]),
    sessionHorizonDays: fb.control<number | null>(28, [Validators.required, Validators.min(7), Validators.max(120)]),
    studentCodePrefix: ['', [Validators.maxLength(10)]],
  });
type AcademicForm = ReturnType<typeof buildForm>;

@Component({
  selector: 'ecms-academic-section',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiCalendar, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel, TuiTextfield, TuiChevron,
    TuiInputDate, TuiInputNumber, TuiSelect, CheckChips, SettingsSection,
  ],
  template: `
    <ecms-settings-section icon="calendar-days" [title]="'settings.center.sections.academic' | transloco"
                           [hint]="'settings.center.hints.academic' | transloco"
                           [dirty]="state.dirty()" [saving]="store.saving()" (save)="save()" (discard)="discard()">
      <form class="form-grid" [formGroup]="form" (ngSubmit)="save()">
        <div class="field" [attr.data-testid]="TID.settings.field('academicYearStart')">
          <tui-textfield>
            <label tuiLabel>{{ 'settings.center.academicYearStart' | transloco }}</label>
            <input tuiInputDate formControlName="academicYearStart" />
            <tui-calendar *tuiDropdown />
          </tui-textfield>
        </div>
        <div class="field">
          <tui-textfield>
            <label tuiLabel>{{ 'settings.center.academicYearEnd' | transloco }}</label>
            <input tuiInputDate formControlName="academicYearEnd" [min]="endMin()" />
            <tui-calendar *tuiDropdown />
          </tui-textfield>
        </div>

        <div class="field span-2">
          <span class="field-label">{{ 'settings.center.workingDays' | transloco }}</span>
          <ecms-check-chips formControlName="workingDays" [options]="dayOptions()" [label]="'settings.center.workingDays' | transloco"
                            testIdPrefix="working-day-" />
        </div>

        <div class="field">
          <tui-textfield tuiChevron [stringify]="dayLabel">
            <label tuiLabel>{{ 'settings.center.weekStart' | transloco }}</label>
            <input tuiSelect formControlName="weekStart" />
            <tui-data-list *tuiDropdown>
              @for (d of weekStarts; track d) { <button tuiOption type="button" [value]="d">{{ dayLabel(d) }}</button> }
            </tui-data-list>
          </tui-textfield>
        </div>
        <div class="field">
          <tui-textfield tuiChevron [stringify]="minutesLabel">
            <label tuiLabel>{{ 'settings.center.defaultSessionMinutes' | transloco }}</label>
            <input tuiSelect formControlName="defaultSessionMinutes" />
            <tui-data-list *tuiDropdown>
              @for (m of lengths; track m) { <button tuiOption type="button" [value]="m">{{ minutesLabel(m) }}</button> }
            </tui-data-list>
          </tui-textfield>
        </div>
        <div class="field" [attr.data-testid]="TID.settings.field('lateAfterMin')">
          <tui-textfield>
            <label tuiLabel>{{ 'settings.center.lateAfterMin' | transloco }}</label>
            <input tuiInputNumber formControlName="lateAfterMin" [min]="0" [max]="120" [postfix]="' ' + ('settings.center.minutes' | transloco)" />
          </tui-textfield>
          <tui-error formControlName="lateAfterMin" />
          <small class="field-hint">{{ 'settings.center.lateAfterMinHint' | transloco }}</small>
        </div>
        <div class="field" [attr.data-testid]="TID.settings.field('selfCheckinBeforeMin')">
          <tui-textfield>
            <label tuiLabel>{{ 'settings.center.selfCheckinBeforeMin' | transloco }}</label>
            <input tuiInputNumber formControlName="selfCheckinBeforeMin" [min]="0" [max]="selfCheckinMax"
                   [postfix]="' ' + ('settings.center.minutes' | transloco)" [attr.data-testid]="TID.settings.selfCheckinBefore" />
          </tui-textfield>
          <tui-error formControlName="selfCheckinBeforeMin" />
          <small class="field-hint">{{ 'settings.center.selfCheckinBeforeMinHint' | transloco }}</small>
        </div>
        <div class="field" [attr.data-testid]="TID.settings.field('sessionHorizonDays')">
          <tui-textfield>
            <label tuiLabel>{{ 'settings.center.sessionHorizonDays' | transloco }}</label>
            <input tuiInputNumber formControlName="sessionHorizonDays" [min]="7" [max]="120" [postfix]="' ' + ('settings.center.days' | transloco)" />
          </tui-textfield>
          <tui-error formControlName="sessionHorizonDays" />
          <small class="field-hint">{{ 'settings.center.sessionHorizonDaysHint' | transloco }}</small>
        </div>
        <div class="field">
          <tui-textfield>
            <label tuiLabel>{{ 'settings.center.studentCodePrefix' | transloco }}</label>
            <input tuiInput formControlName="studentCodePrefix" dir="ltr" class="ltr" maxlength="10" autocapitalize="characters" />
          </tui-textfield>
        </div>
      </form>
    </ecms-settings-section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AcademicSection extends CenterSectionBase<AcademicForm> {
  readonly weekStarts = WEEK_STARTS;
  readonly lengths = SESSION_LENGTHS;
  readonly selfCheckinMax = POS_LIMITS.selfCheckinBeforeMax;
  readonly form = buildForm(inject(NonNullableFormBuilder));
  readonly state = formState(this.form);
  private start = toSignal(this.form.controls.academicYearStart.valueChanges, { initialValue: null });
  /** the year cannot end before it starts */
  readonly endMin = computed(() => isoToDay(this.start()) ?? undefined);
  readonly dayOptions = computed(() => WEEKDAYS_EG_ORDER.map((d) => ({ value: d, label: this.dayLabel(d) })));

  readonly dayLabel = (d: number | null): string => (d === null || d === undefined ? '' : this.i18n.l(WEEKDAY_LABELS[d]));
  readonly minutesLabel = (m: number | null): string => (m ? `${m} ${this.i18n.t('settings.center.minutes')}` : '');

  protected fromSettings(s: CenterSettings) {
    return {
      academicYearStart: isoDate(s.academicYearStart),
      academicYearEnd: isoDate(s.academicYearEnd),
      workingDays: [...(s.workingDays ?? [6, 0, 1, 2, 3, 4])],
      weekStart: s.weekStart ?? 6,
      defaultSessionMinutes: s.defaultSessionMinutes ?? 120,
      lateAfterMin: s.lateAfterMin ?? 10,
      selfCheckinBeforeMin: s.selfCheckinBeforeMin ?? POS_LIMITS.selfCheckinBeforeDefault,
      sessionHorizonDays: s.sessionHorizonDays ?? 28,
      studentCodePrefix: s.studentCodePrefix ?? '',
    };
  }

  protected toPatch(v: ReturnType<AcademicForm['getRawValue']>): Partial<CenterSettings> {
    return {
      academicYearStart: isoDate(v.academicYearStart),
      academicYearEnd: isoDate(v.academicYearEnd),
      workingDays: WEEKDAYS_EG_ORDER.filter((d) => v.workingDays.includes(d)),
      weekStart: Number(v.weekStart),
      defaultSessionMinutes: Number(v.defaultSessionMinutes),
      lateAfterMin: Number(v.lateAfterMin),
      selfCheckinBeforeMin: Number(v.selfCheckinBeforeMin),
      sessionHorizonDays: Number(v.sessionHorizonDays),
      studentCodePrefix: v.studentCodePrefix.trim(),
    };
  }
}
