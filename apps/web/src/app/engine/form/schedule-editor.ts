import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { NG_VALUE_ACCESSOR, type ControlValueAccessor } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, WEEKDAYS_EG_ORDER, WEEKDAY_LABELS, type ScheduleSlot } from '@ecms/shared';
import { LabelPipe } from '../../core/i18n/pipes';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** json widget 'schedule': weekly slots (day Sat→Fri + start/end HH:mm). Value: ScheduleSlot[]. */
@Component({
  selector: 'ecms-schedule-editor',
  imports: [MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, TranslocoDirective, LabelPipe],
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: ScheduleEditor, multi: true }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    .head { display: flex; align-items: center; gap: 8px; margin-block-end: 6px; color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-label-large); }
    .row { display: grid; grid-template-columns: minmax(120px, 1.3fr) 1fr 1fr auto; gap: 8px; align-items: center; margin-block-end: 6px; }
    mat-form-field { inline-size: 100%; }
    input[type='time'] { direction: ltr; }
    .empty { color: var(--mat-sys-on-surface-variant); margin-block: 4px 8px; }
    .bad { color: var(--mat-sys-error); font-size: 12px; grid-column: 1 / -1; margin-block-start: -4px; }
    @media (max-width: 599.98px) { .row { grid-template-columns: 1fr 1fr auto; } .row .day { grid-column: 1 / -1; } }
  `,
  template: `
    <ng-container *transloco="let t">
      @if (label()) { <div class="head">{{ label() }}</div> }
      @for (s of slots(); track $index; let i = $index) {
        <div class="row">
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="day">
            <mat-label>{{ t('engine.schedule.day') }}</mat-label>
            <mat-select [value]="s.day" [disabled]="disabled()" (selectionChange)="update(i, { day: $event.value })" [attr.data-testid]="TID.schedule.day(i)">
              @for (d of days; track d) { <mat-option [value]="d">{{ dayLabel(d) | l }}</mat-option> }
            </mat-select>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ t('engine.schedule.start') }}</mat-label>
            <input matInput type="time" [value]="s.start" [disabled]="disabled()" (change)="update(i, { start: timeOf($event) })" [attr.data-testid]="TID.schedule.start(i)" />
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ t('engine.schedule.end') }}</mat-label>
            <input matInput type="time" [value]="s.end" [disabled]="disabled()" (change)="update(i, { end: timeOf($event) })" [attr.data-testid]="TID.schedule.end(i)" />
          </mat-form-field>
          <button mat-icon-button type="button" [disabled]="disabled()" [attr.aria-label]="t('engine.schedule.remove')" (click)="remove(i)" [attr.data-testid]="TID.schedule.remove(i)">
            <mat-icon>delete</mat-icon>
          </button>
          @if (invalid(s)) { <span class="bad" role="alert">{{ t('engine.schedule.invalid') }}</span> }
        </div>
      } @empty {
        <p class="empty">{{ t('engine.schedule.empty') }}</p>
      }
      @if (!disabled()) {
        <button mat-stroked-button type="button" (click)="add()" [attr.data-testid]="TID.schedule.add"><mat-icon>add</mat-icon>{{ t('engine.schedule.add') }}</button>
      }
    </ng-container>
  `,
})
export class ScheduleEditor implements ControlValueAccessor {
  protected readonly TID = TID;
  readonly label = input('');
  protected readonly days = WEEKDAYS_EG_ORDER;
  protected readonly slots = signal<ScheduleSlot[]>([]);
  protected readonly disabled = signal(false);
  private onChange: (v: ScheduleSlot[]) => void = () => {};
  private onTouched: () => void = () => {};

  protected dayLabel(d: number) {
    return WEEKDAY_LABELS[d]!;
  }

  protected invalid(s: ScheduleSlot): boolean {
    return !TIME_RE.test(s.start) || !TIME_RE.test(s.end) || s.end <= s.start;
  }

  writeValue(v: unknown): void {
    this.slots.set(Array.isArray(v) ? (v as ScheduleSlot[]).map((s) => ({ ...s, start: String(s.start ?? '').slice(0, 5), end: String(s.end ?? '').slice(0, 5) })) : []);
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

  protected timeOf(e: Event): string {
    return (e.target as HTMLInputElement).value.slice(0, 5);
  }

  protected add(): void {
    const last = this.slots().at(-1);
    const next: ScheduleSlot = last
      ? { day: WEEKDAYS_EG_ORDER[(WEEKDAYS_EG_ORDER.indexOf(last.day as (typeof WEEKDAYS_EG_ORDER)[number]) + 2) % 7]!, start: last.start, end: last.end }
      : { day: 6, start: '16:00', end: '17:30' };
    this.emit([...this.slots(), next]);
  }

  protected update(i: number, patch: Partial<ScheduleSlot>): void {
    this.emit(this.slots().map((s, j) => (j === i ? { ...s, ...patch } : s)));
  }

  protected remove(i: number): void {
    this.emit(this.slots().filter((_, j) => j !== i));
  }

  private emit(v: ScheduleSlot[]): void {
    this.slots.set(v);
    this.onChange(v);
    this.onTouched();
  }
}
