import { ChangeDetectionStrategy, Component, DestroyRef, type OnInit, computed, effect, inject, input } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, type ControlValueAccessor } from '@angular/forms';
import { TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TranslocoPipe } from '@jsverse/transloco';
import type { L } from '@ecms/shared';
import { ControlBridge } from '../../shared/forms/control-bridge';
import { errorText } from '../../shared/forms/errors';
import { EngineText } from '../../shared/i18n/engine-text';
import { LabelFor } from './label-for';

const textOf = (o: Record<string, unknown>, k: 'ar' | 'en'): string => (typeof o[k] === 'string' ? (o[k] as string) : '');

/**
 * json widget 'bilingual' (registry `widget: 'bilingual'`, @ecms/shared json-widgets.ts): an L `{ar, en}` edited as
 * Arabic and English side by side (stacked on phones). Value: {ar, en} (null is written as two empty texts); the
 * outer control's validators (validatorsFor: Arabic required, maxLen per language) decide the error shown.
 *   <ecms-bilingual-input [formControl]="c" label="اسم الباقة" [required]="true" [maxLen]="60" />
 * Tests type into `[data-testid=<testId>-ar]` / `-en`. Each input is named «<label> — بالعربية» for assistive technology (the
 * visible «بالعربية» label alone would not say which field).
 */
@Component({
  selector: 'ecms-bilingual-input',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiError, TuiInput, TuiLabel, LabelFor, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    .caption { display: block; margin-block-end: var(--ecms-space-2); color: var(--ecms-text-2); font-size: 13px; }
    .req { color: var(--ecms-text-3); margin-inline-start: 2px; }
    .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-2); }
    @media (max-width: 599.98px) { .pair { grid-template-columns: minmax(0, 1fr); } }
    /* the English input is LTR inside an RTL textfield: Taiga pads by the field's own direction, so swap the sides */
    :host-context([dir='rtl']) [tuiInput][dir='ltr'] {
      text-align: end;
      padding-inline-start: var(--t-space-end);
      padding-inline-end: calc(var(--t-start) + var(--t-padding));
    }
  `,
  template: `
    @if (label()) { <span class="caption">{{ label() }}@if (required()) {<span class="req" aria-hidden="true">*</span>}</span> }
    <div class="pair" [formGroup]="inner">
      <tui-textfield [invalid]="bridge.invalid()">
        <label tuiLabel>{{ 'engine.form.inArabic' | transloco }}</label>
        <input tuiInput formControlName="ar" dir="rtl" lang="ar" autocomplete="off" [attr.maxlength]="maxLen()"
          [attr.aria-label]="label() ? label() + ' — ' + ('engine.form.inArabic' | transloco) : null"
          [attr.data-testid]="testId() ? testId() + '-ar' : null" (blur)="onTouched()" />
      </tui-textfield>
      <tui-textfield>
        <label tuiLabel>{{ 'engine.form.inEnglish' | transloco }}</label>
        <input tuiInput formControlName="en" dir="ltr" lang="en" autocomplete="off" [attr.maxlength]="maxLen()"
          [attr.aria-label]="label() ? label() + ' — ' + ('engine.form.inEnglish' | transloco) : null"
          [attr.data-testid]="testId() ? testId() + '-en' : null" (blur)="onTouched()" />
      </tui-textfield>
    </div>
    <tui-error [error]="bridge.showError() ? error() : null" />
  `,
})
export class BilingualInput implements ControlValueAccessor, OnInit {
  readonly label = input('');
  readonly required = input(false);
  /** per language */
  readonly maxLen = input<number | null>(null);
  readonly testId = input<string | null>(null);

  protected readonly bridge = new ControlBridge(this);
  private copy = inject(EngineText);
  protected readonly inner = new FormGroup({ ar: new FormControl('', { nonNullable: true }), en: new FormControl('', { nonNullable: true }) });
  protected readonly error = computed(() => errorText(this.bridge.errors(), this.copy));
  private onChange: (v: L) => void = () => {};
  protected onTouched: () => void = () => {};

  constructor() {
    const sub = this.inner.valueChanges.subscribe(() => this.onChange(this.inner.getRawValue()));
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());
    effect(() => (this.bridge.disabled() ? this.inner.disable({ emitEvent: false }) : this.inner.enable({ emitEvent: false })));
  }

  ngOnInit(): void {
    this.bridge.init();
  }

  writeValue(v: unknown): void {
    const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    this.inner.setValue({ ar: textOf(o, 'ar'), en: textOf(o, 'en') }, { emitEvent: false });
  }
  registerOnChange(fn: (v: L) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(d: boolean): void {
    this.bridge.disabled.set(d);
  }
}
