import { ChangeDetectionStrategy, Component, computed, forwardRef, inject, signal } from '@angular/core';
import { type AbstractControl, type ControlValueAccessor, NG_VALIDATORS, NG_VALUE_ACCESSOR, type ValidationErrors, type Validator } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, WEEKDAYS_EG_ORDER, WEEKDAY_LABELS, type ScheduleSlot } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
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

/**
 * Weekly schedule editor for groups.schedule (json `[{day, start, end}]`). A ControlValueAccessor + Validator:
 *   <ecms-schedule-editor [formControl]="ctrl" />
 * Days are listed Saturday-first (Egyptian week), times are 24h 'HH:mm'.
 */
@Component({
  selector: 'ecms-schedule-editor',
  imports: [MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, TranslocoDirective, ...I18N_PIPES],
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => ScheduleEditor), multi: true },
    { provide: NG_VALIDATORS, useExisting: forwardRef(() => ScheduleEditor), multi: true },
  ],
  template: `
    <div class="editor" *transloco="let t">
      <div class="head">
        <span class="title">{{ t('groups.schedule.title') }}</span>
        @if (summary()) { <span class="summary">{{ summary() }}</span> }
      </div>
      @for (slot of slots(); track $index; let i = $index) {
        <div class="slot" [class.invalid]="badIndex() === i">
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="day">
            <mat-label>{{ t('groups.schedule.day') }}</mat-label>
            <mat-select [value]="slot.day" (selectionChange)="patch(i, { day: $event.value })" [disabled]="disabled()" [attr.data-testid]="TID.schedule.day(i)">
              @for (d of days; track d) { <mat-option [value]="d">{{ dayLabel(d) }}</mat-option> }
            </mat-select>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="time">
            <mat-label>{{ t('groups.schedule.from') }}</mat-label>
            <input matInput type="time" step="300" dir="ltr" [value]="slot.start" [disabled]="disabled()" [attr.data-testid]="TID.schedule.start(i)"
                   (change)="patch(i, { start: $any($event.target).value })" (blur)="touch()" />
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="time">
            <mat-label>{{ t('groups.schedule.to') }}</mat-label>
            <input matInput type="time" step="300" dir="ltr" [value]="slot.end" [disabled]="disabled()" [attr.data-testid]="TID.schedule.end(i)"
                   (change)="patch(i, { end: $any($event.target).value })" (blur)="touch()" />
          </mat-form-field>
          <span class="dur num">{{ duration(slot) }}</span>
          <button mat-icon-button type="button" (click)="remove(i)" [disabled]="disabled()" [attr.aria-label]="t('groups.schedule.remove')" [attr.data-testid]="TID.schedule.remove(i)">
            <mat-icon>delete_outline</mat-icon>
          </button>
        </div>
      } @empty {
        <p class="empty">{{ t('groups.schedule.empty') }}</p>
      }
      @if (errorKey(); as k) { <p class="error" role="alert">{{ t('groups.schedule.' + k) }}</p> }
      <button mat-stroked-button type="button" (click)="add()" [disabled]="disabled()" [attr.data-testid]="TID.schedule.add">
        <mat-icon>add</mat-icon>{{ t('groups.schedule.add') }}
      </button>
    </div>
  `,
  styles: `
    :host { display: block; }
    .editor { display: flex; flex-direction: column; gap: 8px; padding: 12px; border-radius: 12px; border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface); }
    .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; }
    .title { font-weight: 700; }
    .summary { color: var(--mat-sys-on-surface-variant); font-size: .875rem; }
    .slot { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 4px; border-radius: 10px; }
    .slot.invalid { background: color-mix(in srgb, var(--mat-sys-error) 8%, transparent); }
    .day { flex: 1 1 150px; }
    .time { flex: 0 1 130px; }
    .dur { min-inline-size: 64px; color: var(--mat-sys-on-surface-variant); font-size: .85rem; }
    .empty { margin: 0; color: var(--mat-sys-on-surface-variant); }
    .error { margin: 0; color: var(--mat-sys-error); font-size: .875rem; }
    button[mat-stroked-button] { align-self: flex-start; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScheduleEditor implements ControlValueAccessor, Validator {
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly days = WEEKDAYS_EG_ORDER;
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
  /** «السبت والتلات · 4:00 م – 6:00 م» */
  protected readonly summary = computed(() => {
    const s = [...this.slots()].sort((a, b) => egOrder(a.day) - egOrder(b.day) || a.start.localeCompare(b.start));
    return s.map((x) => `${this.dayLabel(x.day)} ${x.start}–${x.end}`).join(' · ');
  });

  protected dayLabel(d: number): string {
    const l = WEEKDAY_LABELS[d];
    return l ? this.i18n.l(l) : String(d);
  }

  protected duration(s: ScheduleSlot): string {
    if (!TIME_RE.test(s.start) || !TIME_RE.test(s.end)) return '';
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
    this.commit([...list, { day, start: last.start, end: last.end }]);
  }

  remove(i: number) {
    this.commit(this.slots().filter((_, k) => k !== i));
  }

  patch(i: number, change: Partial<ScheduleSlot>) {
    this.commit(this.slots().map((s, k) => (k === i ? { ...s, ...change } : s)));
  }

  touch() {
    this.onTouched();
  }

  private commit(next: ScheduleSlot[]) {
    this.slots.set(next);
    this.onChange(next);
    this.onTouched();
    this.onValidatorChange();
  }

  /* ControlValueAccessor */
  writeValue(v: unknown): void {
    this.slots.set(normalizeSchedule(v));
  }
  registerOnChange(fn: (v: ScheduleSlot[]) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(d: boolean): void {
    this.disabled.set(d);
  }

  /* Validator */
  validate(control: AbstractControl): ValidationErrors | null {
    return scheduleErrors(normalizeSchedule(control.value));
  }
  registerOnValidatorChange(fn: () => void): void {
    this.onValidatorChange = fn;
  }
}
