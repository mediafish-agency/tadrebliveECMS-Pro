import { ChangeDetectionStrategy, Component, computed, forwardRef, inject, signal } from '@angular/core';
import {
  FormControl, FormGroup, ReactiveFormsModule, type AbstractControl, type ControlValueAccessor, NG_VALIDATORS, NG_VALUE_ACCESSOR,
  type ValidationErrors, type Validator,
} from '@angular/forms';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiInputTime, TuiSelect } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, WEEKDAYS_EG_ORDER, WEEKDAY_LABELS, type ScheduleSlot } from '@ecms/shared';
import { AppDatePipe, I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DEFAULT_SLOT: ScheduleSlot = { day: 6, start: '16:00', end: '18:00' };

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const egOrder = (d: number) => WEEKDAYS_EG_ORDER.indexOf(d as (typeof WEEKDAYS_EG_ORDER)[number]);

/** Sanitize whatever the API/JSON holds into ScheduleSlot[] (sorted Saturday-first, then by start time). */
export function normalizeSchedule(v: unknown): ScheduleSlot[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((s): s is ScheduleSlot => !!s && typeof s === 'object' && Number.isInteger((s as ScheduleSlot).day))
    .map((s) => ({ ...s, start: String(s.start ?? '').slice(0, 5), end: String(s.end ?? '').slice(0, 5) }));
}

/** Problems of a schedule: bad times, end ≤ start, overlapping slots on the same day. */
export function scheduleErrors(slots: ScheduleSlot[]): ValidationErrors | null {
  const errors: ValidationErrors = {};
  slots.forEach((s, i) => {
    if (!TIME_RE.test(s.start) || !TIME_RE.test(s.end)) errors['scheduleTime'] = i;
    else if (toMin(s.end) <= toMin(s.start)) errors['scheduleOrder'] = i;
  });
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i]!;
      const b = slots[j]!;
      if (a.day === b.day && TIME_RE.test(a.start) && TIME_RE.test(b.start) && toMin(a.start) < toMin(b.end) && toMin(b.start) < toMin(a.end)) {
        errors['scheduleOverlap'] = j;
      }
    }
  }
  return Object.keys(errors).length ? errors : null;
}

type SlotForm = FormGroup<{ day: FormControl<number>; start: FormControl<string | null>; end: FormControl<string | null> }>;
/** one editable row: a stable id (for @for), its form (UI state) + the original slot (keeps extra keys such as roomId) */
interface SlotRow { id: number; form: SlotForm; base: ScheduleSlot }
let nextRowId = 0;

const sameSlot = (a: ScheduleSlot, b: ScheduleSlot) => a.day === b.day && a.start === b.start && a.end === b.end;

/**
 * Weekly schedule editor for groups.schedule (json `[{day, start, end}]`). A ControlValueAccessor + Validator:
 *   <ecms-schedule-editor [formControl]="ctrl" />
 * Days are listed Saturday-first (Egyptian week), times are 24h 'HH:mm' (Taiga InputTime).
 */
@Component({
  selector: 'ecms-schedule-editor',
  imports: [
    ReactiveFormsModule, TuiButton, TuiChevron, TuiDataList, TuiDropdown, TuiIcon, TuiInputTime, TuiLabel, TuiSelect, TuiTextfield,
    TranslocoDirective, ...I18N_PIPES,
  ],
  providers: [
    AppDatePipe,
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => ScheduleEditor), multi: true },
    { provide: NG_VALIDATORS, useExisting: forwardRef(() => ScheduleEditor), multi: true },
  ],
  template: `
    <div class="editor" *transloco="let t">
      <div class="head">
        <span class="title"><tui-icon icon="@font.calendar_month" aria-hidden="true" />{{ t('groups.schedule.title') }}</span>
        @if (summary()) { <span class="summary">{{ summary() }}</span> }
      </div>
      @for (row of rows(); track row.id; let i = $index) {
        <div class="slot" [class.invalid]="badIndex() === i" [formGroup]="row.form">
          <tui-textfield tuiChevron class="day" [stringify]="dayName()">
            <label tuiLabel>{{ t('groups.schedule.day') }}</label>
            <input tuiSelect formControlName="day" [attr.data-testid]="TID.schedule.day(i)" />
            <tui-data-list *tuiDropdown>
              @for (d of days; track d) { <button tuiOption type="button" [value]="d">{{ dayLabel(d) }}</button> }
            </tui-data-list>
          </tui-textfield>
          <tui-textfield class="time">
            <label tuiLabel>{{ t('groups.schedule.from') }}</label>
            <input tuiInputTime formControlName="start" [attr.data-testid]="TID.schedule.start(i)" />
          </tui-textfield>
          <tui-textfield class="time">
            <label tuiLabel>{{ t('groups.schedule.to') }}</label>
            <input tuiInputTime formControlName="end" [attr.data-testid]="TID.schedule.end(i)" />
          </tui-textfield>
          <span class="dur num" [class.none]="!duration(slots()[i])">{{ duration(slots()[i]) || '—' }}</span>
          <button tuiIconButton appearance="secondary-destructive" size="s" type="button" iconStart="@font.delete" class="remove"
                  (click)="remove(i)" [disabled]="disabled()" [attr.data-testid]="TID.schedule.remove(i)">{{ t('groups.schedule.remove') }}</button>
        </div>
      } @empty {
        <div class="empty">
          <span class="empty-icon" aria-hidden="true"><tui-icon icon="@font.event_busy" /></span>
          <span>{{ t('groups.schedule.empty') }}</span>
        </div>
      }
      @if (errorKey(); as k) {
        <p class="error" role="alert"><tui-icon icon="@font.error" aria-hidden="true" />{{ t('groups.schedule.' + k) }}</p>
      }
      <button tuiButton appearance="secondary" size="s" type="button" iconStart="@font.add" class="add" (click)="add()" [disabled]="disabled()"
              [attr.data-testid]="TID.schedule.add">
        {{ t('groups.schedule.add') }}
      </button>
    </div>
  `,
  styles: `
    :host { display: block; }
    .editor {
      display: flex; flex-direction: column; gap: var(--ecms-space-3); padding: var(--ecms-space-4); border-radius: var(--ecms-radius-l);
      border: 1px solid var(--ecms-border); background: var(--ecms-surface);
    }
    .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--ecms-space-1) var(--ecms-space-3); }
    .title { display: inline-flex; align-items: center; gap: var(--ecms-space-2); font-weight: 600;
      tui-icon { font-size: 30px; color: var(--ecms-text-3); align-self: center; } }
    .summary { color: var(--ecms-text-2); font: var(--tui-typography-body-s); font-variant-numeric: tabular-nums; }
    .slot {
      display: grid; grid-template-columns: minmax(150px, 1.4fr) minmax(110px, 1fr) minmax(110px, 1fr) 72px auto; align-items: center;
      gap: var(--ecms-space-2); padding: var(--ecms-space-1); border-radius: var(--ecms-radius-m);
      transition: background var(--ecms-dur) var(--ecms-ease);
    }
    .slot.invalid { background: var(--ecms-bad-bg); box-shadow: inset calc(3px * var(--tui-inline, 1)) 0 0 var(--ecms-bad); }
    .dur { color: var(--ecms-text-2); font: var(--tui-typography-body-s); text-align: center; white-space: nowrap; }
    .dur.none { color: var(--ecms-text-3); }
    .empty { display: flex; align-items: center; gap: var(--ecms-space-3); color: var(--ecms-text-2); }
    .empty-icon { display: grid; place-items: center; inline-size: 36px; block-size: 36px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-ink-soft); color: var(--ecms-text-3); flex: none; tui-icon { font-size: 30px; } }
    .error { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ecms-bad); font: var(--tui-typography-body-s);
      tui-icon { font-size: 27px; } }
    .add { align-self: flex-start; }
    @media (max-width: 599.98px) {
      .editor { padding: var(--ecms-space-3); }
      .slot { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 64px; padding-block: var(--ecms-space-2);
        border-block-end: 1px dashed var(--ecms-border); border-radius: 0; }
      .day { grid-column: 1 / 3; }
      .dur { grid-column: 3; grid-row: 1; }
      .remove { grid-column: 3; grid-row: 2; justify-self: center; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScheduleEditor implements ControlValueAccessor, Validator {
  private i18n = inject(I18nService);
  private date = inject(AppDatePipe);
  protected readonly TID = TID;
  protected readonly days = WEEKDAYS_EG_ORDER;
  /** editable rows (Taiga controls) — the CVA value is derived from them */
  protected readonly rows = signal<SlotRow[]>([]);
  readonly slots = signal<ScheduleSlot[]>([]);
  readonly disabled = signal(false);
  private onChange: (v: ScheduleSlot[]) => void = () => undefined;
  private onTouched: () => void = () => undefined;
  private onValidatorChange: () => void = () => undefined;

  private readonly errors = computed(() => scheduleErrors(this.slots()));
  protected readonly errorKey = computed(() => {
    const e = this.errors();
    if (!e) return null;
    return e['scheduleTime'] !== undefined ? 'badTime' : e['scheduleOrder'] !== undefined ? 'badOrder' : 'overlap';
  });
  protected readonly badIndex = computed(() => {
    const e = this.errors();
    return e ? ((e['scheduleTime'] ?? e['scheduleOrder'] ?? e['scheduleOverlap']) as number) : -1;
  });
  /**
   * «السبت 4:00 م – 6:00 م · الثلاثاء 4:00 م – 6:00 م»: the same 12h clock (م/ص, am/pm) as the sessions list, the
   * dashboard timeline and the attendance cards (the time inputs themselves stay 24h for typing).
   */
  protected readonly summary = computed(() => {
    const s = [...this.slots()].filter((x) => TIME_RE.test(x.start) && TIME_RE.test(x.end));
    s.sort((a, b) => egOrder(a.day) - egOrder(b.day) || a.start.localeCompare(b.start));
    const time = (v: string) => this.date.transform(v, 'time');
    return s.map((x) => `${this.dayLabel(x.day)} ${time(x.start)} – ${time(x.end)}`).join(' · ');
  });
  protected readonly dayName = computed(() => {
    this.i18n.lang();
    return (d: number | null): string => (d === null || d === undefined ? '' : this.dayLabel(d));
  });

  protected dayLabel(d: number): string {
    const l = WEEKDAY_LABELS[d];
    return l ? this.i18n.l(l) : String(d);
  }

  protected duration(s: ScheduleSlot | undefined): string {
    if (!s || !TIME_RE.test(s.start) || !TIME_RE.test(s.end)) return '';
    const m = toMin(s.end) - toMin(s.start);
    if (m <= 0) return '';
    const h = Math.floor(m / 60);
    const r = m % 60;
    const ar = this.i18n.lang() === 'ar';
    return [h ? `${h}${ar ? ' س' : 'h'}` : '', r ? `${r}${ar ? ' د' : 'm'}` : ''].filter(Boolean).join(' ');
  }

  add() {
    const list = this.slots();
    const last = list.at(-1) ?? DEFAULT_SLOT;
    // next weekday not used yet, in Egyptian order (e.g. Sat → Sun …)
    const used = new Set(list.map((s) => s.day));
    const day = list.length ? (WEEKDAYS_EG_ORDER.find((d) => egOrder(d) > egOrder(last.day) && !used.has(d)) ?? last.day) : DEFAULT_SLOT.day;
    const start = TIME_RE.test(last.start) ? last.start : DEFAULT_SLOT.start;
    const end = TIME_RE.test(last.end) ? last.end : DEFAULT_SLOT.end;
    this.rows.update((rows) => [...rows, this.makeRow({ day, start, end })]);
    this.commit();
  }

  remove(i: number) {
    this.rows.update((rows) => rows.filter((_, k) => k !== i));
    this.commit();
  }

  private makeRow(base: ScheduleSlot): SlotRow {
    const form: SlotForm = new FormGroup({
      day: new FormControl(base.day, { nonNullable: true }),
      start: new FormControl<string | null>(base.start || null),
      end: new FormControl<string | null>(base.end || null),
    });
    if (this.disabled()) form.disable({ emitEvent: false });
    // the group lives exactly as long as its row, so the subscription needs no teardown
    form.valueChanges.subscribe(() => this.commit());
    return { id: nextRowId++, form, base };
  }

  private snapshot(): ScheduleSlot[] {
    return this.rows().map(({ form, base }) => {
      const v = form.getRawValue();
      return { ...base, day: v.day ?? base.day, start: v.start ?? '', end: v.end ?? '' };
    });
  }

  private commit() {
    const next = this.snapshot();
    this.slots.set(next);
    this.onChange(next);
    this.onTouched();
    this.onValidatorChange();
  }

  /* ControlValueAccessor */
  writeValue(v: unknown): void {
    const list = normalizeSchedule(v);
    const current = this.snapshot();
    // the form writes the saved record back after every save: keep the rows (DOM, focus) when the slots did not change
    if (list.length === current.length && list.every((s, i) => sameSlot(s, current[i]!))) {
      this.rows.update((rows) => rows.map((row, i) => ({ ...row, base: list[i]! })));
    } else {
      this.rows.set(list.map((s) => this.makeRow(s)));
    }
    this.slots.set(list);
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

  /* Validator */
  validate(control: AbstractControl): ValidationErrors | null {
    return scheduleErrors(normalizeSchedule(control.value));
  }
  registerOnValidatorChange(fn: () => void): void {
    this.onValidatorChange = fn;
  }
}
