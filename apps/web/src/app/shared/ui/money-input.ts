import { ChangeDetectionStrategy, Component, DestroyRef, type OnInit, computed, effect, inject, input } from '@angular/core';
import { FormControl, ReactiveFormsModule, type ControlValueAccessor } from '@angular/forms';
import { TuiError, TuiLabel, TuiNumberFormat, TuiTextfield, type TuiNumberFormatSettings } from '@taiga-ui/core';
import { TuiInputNumber } from '@taiga-ui/kit';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EngineText } from '../i18n/engine-text';
import { ControlBridge } from '../forms/control-bridge';
import { errorText } from '../forms/errors';
import { useLatinDigits } from '../forms/latin-digits';

/** Whole pounds or piasters: 1,250 · 1,250.5 · 1,250.75 */
export const MONEY_FORMAT: Partial<TuiNumberFormatSettings> = { maximumFractionDigits: 2 };

/**
 * Amount in EGP on Taiga UI (tuiInputNumber, postfix " ج.م" / " EGP", tabular digits, Arabic digits accepted).
 * Value: number | null.   <ecms-money-input formControlName="fee" label="الاشتراك الشهري" />
 */
@Component({
  selector: 'ecms-money-input',
  imports: [ReactiveFormsModule, TuiError, TuiInputNumber, TuiLabel, TuiNumberFormat, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    input { font-variant-numeric: tabular-nums; }
    .req { color: var(--ecms-text-3); margin-inline-start: 2px; }
    .hint { display: block; margin-block-start: 4px; color: var(--ecms-text-3); font-size: 12px; }
  `,
  template: `
    <tui-textfield [invalid]="bridge.invalid()">
      @if (label()) { <label tuiLabel>{{ label() }}@if (required()) {<span class="req" aria-hidden="true">*</span>}</label> }
      <input tuiInputNumber [formControl]="inner" [min]="min()" [postfix]="postfix()" [tuiNumberFormat]="format"
        placeholder="0" autocomplete="off" [attr.data-testid]="testId()" [attr.aria-label]="label()" (blur)="onTouched()" />
    </tui-textfield>
    @if (hint() && !bridge.showError()) { <small class="hint">{{ hint() }}</small> }
    <tui-error [error]="bridge.showError() ? error() : null" />
  `,
})
export class MoneyInput implements ControlValueAccessor, OnInit {
  readonly label = input('');
  readonly hint = input<string | null>(null);
  readonly required = input(false);
  readonly testId = input<string | null>(null);
  /** smallest accepted amount (0 = no negative amounts) */
  readonly min = input<number>(0);

  protected readonly bridge = new ControlBridge(this);
  private i18n = inject(I18nService);
  private copy = inject(EngineText);
  protected readonly format = MONEY_FORMAT;
  protected readonly inner = new FormControl<number | null>(null);
  protected readonly postfix = computed(() => (this.i18n.lang() === 'ar' ? ' ج.م' : ' EGP'));
  protected readonly error = computed(() => errorText(this.bridge.errors(), this.copy));
  private onChange: (v: number | null) => void = () => {};
  protected onTouched: () => void = () => {};

  constructor() {
    useLatinDigits();
    const sub = this.inner.valueChanges.subscribe((v) => this.onChange(v ?? null));
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());
    effect(() => (this.bridge.disabled() ? this.inner.disable({ emitEvent: false }) : this.inner.enable({ emitEvent: false })));
  }

  ngOnInit(): void {
    this.bridge.init();
  }

  writeValue(v: unknown): void {
    const n = v === null || v === undefined || v === '' ? null : Number(v);
    this.inner.setValue(n === null || Number.isNaN(n) ? null : n, { emitEvent: false });
  }
  registerOnChange(fn: (v: number | null) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(d: boolean): void {
    this.bridge.disabled.set(d);
  }
}
