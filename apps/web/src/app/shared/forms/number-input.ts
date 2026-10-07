import { Directive, ElementRef, forwardRef, inject, input } from '@angular/core';
import { NG_VALUE_ACCESSOR, type ControlValueAccessor } from '@angular/forms';
import { parseNumberText } from './number-text';

/**
 * The pure parser lives in number-text.ts (no Angular imports, so plain unit specs can load it); re-exported here for
 * code that already imports the directive's module. Specs should import it from './number-text'.
 */
export { parseNumberText };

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
    const { text, value } = parseNumberText(el.value, this.integer());
    if (text !== el.value) el.value = text;
    this.onChange(value);
  }
}
