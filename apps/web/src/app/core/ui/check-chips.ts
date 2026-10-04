import { ChangeDetectionStrategy, Component, forwardRef, input, signal } from '@angular/core';
import { type ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { TuiIcon } from '@taiga-ui/core';
import { TuiChip } from '@taiga-ui/kit';

export interface CheckChipOption<T> {
  value: T;
  label: string;
  /** data-testid of this option's checkbox (default: testIdPrefix + value) */
  testId?: string;
}

/**
 * Multi-select as toggle chips (Taiga chips over native checkboxes): working days, payment methods…
 * Reactive-forms control whose value is the array of checked values, kept in the options' order.
 *   <ecms-check-chips formControlName="workingDays" [options]="days()" [label]="…" testIdPrefix="day-" />
 */
@Component({
  selector: 'ecms-check-chips',
  imports: [TuiChip, TuiIcon],
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => CheckChips), multi: true }],
  host: { role: 'group', '[attr.aria-label]': 'label()' },
  template: `
    @for (o of options(); track o.value) {
      <label tuiChip [appearance]="has(o.value) ? 'primary' : 'neutral'" class="chip" [class.on]="has(o.value)">
        <input type="checkbox" class="native" [checked]="has(o.value)" [disabled]="disabled()"
               (change)="toggle(o.value, $any($event.target).checked)" (blur)="onTouched()"
               [attr.data-testid]="testId(o.value)" />
        <tui-icon [icon]="has(o.value) ? '@font.check' : '@font.add'" class="mark" />
        {{ o.label }}
      </label>
    }
  `,
  styles: `
    :host { display: flex; flex-wrap: wrap; gap: 8px; }
    .chip { position: relative; cursor: pointer; user-select: none; gap: 6px; padding-inline: 10px 14px; }
    .chip:has(.native:focus-visible) { outline: 2px solid var(--ecms-ink); outline-offset: 2px; }
    .chip:has(.native:disabled) { opacity: .5; cursor: default; }
    .native { position: absolute; inset: 0; margin: 0; opacity: 0; cursor: inherit; }
    .mark { font-size: 18px; }
    .chip:not(.on) .mark { color: var(--ecms-text-3); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CheckChips<T extends string | number = string> implements ControlValueAccessor {
  readonly options = input<readonly CheckChipOption<T>[]>([]);
  /** accessible name of the group */
  readonly label = input<string | null>(null);
  /** data-testid of each checkbox = prefix + value */
  readonly testIdPrefix = input<string | null>(null);

  protected readonly value = signal<readonly T[]>([]);
  protected readonly disabled = signal(false);
  private onChange: (v: T[]) => void = () => undefined;
  protected onTouched: () => void = () => undefined;

  protected testId(v: T): string | null {
    const own = this.options().find((o) => o.value === v)?.testId;
    if (own) return own;
    const prefix = this.testIdPrefix();
    return prefix ? `${prefix}${v}` : null;
  }

  has(v: T): boolean {
    return this.value().includes(v);
  }

  toggle(v: T, on: boolean) {
    const set = new Set(this.value());
    if (on) set.add(v);
    else set.delete(v);
    const next = this.options().map((o) => o.value).filter((x) => set.has(x));
    this.value.set(next);
    this.onChange(next);
    this.onTouched();
  }

  writeValue(v: readonly T[] | null): void {
    this.value.set(v ?? []);
  }
  registerOnChange(fn: (v: T[]) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(d: boolean): void {
    this.disabled.set(d);
  }
}
