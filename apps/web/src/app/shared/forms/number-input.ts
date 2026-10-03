import { Directive, ElementRef, forwardRef, inject, input } from '@angular/core';
import { NG_VALUE_ACCESSOR, type ControlValueAccessor } from '@angular/forms';
import { toLatinDigits } from '@ecms/shared';

/**
 * <input matInput ecmsNumber [integer]="true"> — number | null model, accepts Arabic-Indic digits and separators
 * (type=number inputs reject ٠-٩ on most mobile keyboards).
 */
@Directive({
  selector: 'input[ecmsNumber]',
  host: { inputmode: 'decimal', autocomplete: 'off', dir: 'ltr', '(input)': 'onInput()', '(blur)': 'onTouched()' },
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => NumberInput), multi: true }],
})
export class NumberInput implements ControlValueAccessor {
  readonly integer = input(false);
  private el = inject<ElementRef<HTMLInputElement>>(ElementRef);
  private onChange: (v: number | null) => void = () => {};
  protected onTouched: () => void = () => {};

  writeValue(v: unknown): void {
    this.el.nativeElement.value = v === null || v === undefined || v === '' ? '' : String(v);
  }
  registerOnChange(fn: (v: number | null) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(d: boolean): void {
    this.el.nativeElement.disabled = d;
  }

  protected onInput(): void {
    const el = this.el.nativeElement;
    let s = toLatinDigits(el.value).replace(/,/g, '').replace(this.integer() ? /[^\d-]/g : /[^\d.-]/g, '');
    s = s.replace(/(?!^)-/g, '');
    const dot = s.indexOf('.');
    if (dot >= 0) s = s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, '');
    if (s !== el.value) el.value = s;
    const n = s === '' || s === '-' || s === '.' ? null : Number(s);
    this.onChange(n === null || Number.isNaN(n) ? null : n);
  }
}
