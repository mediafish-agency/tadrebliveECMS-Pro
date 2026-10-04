import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, input, output, signal } from '@angular/core';
import type { ControlValueAccessor } from '@angular/forms';
import { MaskitoDirective } from '@maskito/angular';
import type { MaskitoOptions } from '@maskito/core';
import { TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { parseNationalId, toLatinDigits, type NationalIdInfo } from '@ecms/shared';
import { AppDatePipe } from '../../core/i18n/pipes';
import { EngineText } from '../i18n/engine-text';
import { ControlBridge } from '../forms/control-bridge';
import { errorText } from '../forms/errors';
import { useLatinDigits } from '../forms/latin-digits';
import { egNidValidator } from '../forms/validators';

/** 14 digits, nothing else (Arabic-Indic digits are converted before the mask sees them). */
export const EG_NID_MASK: MaskitoOptions = { mask: /^\d{0,14}$/ };

/**
 * Egyptian national ID (14 digits) on Taiga UI. Value: the digit string | null. Emits (parsed) with
 * birthdate/gender/governorate whenever the user completes a valid ID — forms use it to auto-fill empty fields.
 */
@Component({
  selector: 'ecms-nid-input',
  imports: [MaskitoDirective, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield, TranslocoPipe, AppDatePipe],
  providers: [provideTranslocoScope('engine')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    input { font-variant-numeric: tabular-nums; letter-spacing: .06em; }
    /* LTR digits inside an RTL Taiga textfield: Taiga pads the input by ITS direction, so swap the sides (icon stays clear) */
    :host-context([dir='rtl']) [tuiInput][dir='ltr'] { text-align: end; padding-inline-start: var(--t-space-end); padding-inline-end: calc(var(--t-start) + var(--t-padding)); }
    .req { color: var(--ecms-text-3); margin-inline-start: 2px; }
    .ok { display: flex; align-items: center; gap: 4px; margin-block-start: 4px; color: var(--ecms-ok); font-size: 12px; }
    .ok tui-icon { font-size: 16px; }
  `,
  template: `
    <tui-textfield iconStart="@tui.id-card" [invalid]="bridge.invalid()">
      @if (label()) { <label tuiLabel>{{ label() }}@if (required()) {<span class="req" aria-hidden="true">*</span>}</label> }
      <input tuiInput inputmode="numeric" dir="ltr" autocomplete="off" [maskito]="mask"
        [value]="display()" [disabled]="bridge.disabled()" [required]="required()" placeholder="2XXXXXXXXXXXXX"
        [attr.data-testid]="testId()" [attr.aria-label]="label()"
        (input)="onInput($event)" (blur)="onTouched()" />
    </tui-textfield>
    @if (info(); as i) {
      @if (!bridge.showError()) {
        <small class="ok" role="status">
          <tui-icon icon="@tui.badge-check" aria-hidden="true" />
          {{ 'engine.nid.born' | transloco }} <bdi>{{ i.birthdate | appDate }}</bdi> · {{ (i.gender === 'male' ? 'engine.nid.male' : 'engine.nid.female') | transloco }}
        </small>
      }
    }
    <tui-error [error]="bridge.showError() ? error() : null" />
  `,
})
export class NidInput implements ControlValueAccessor, OnInit {
  readonly label = input('');
  readonly required = input(false);
  readonly testId = input<string | null>(null);
  readonly parsed = output<NationalIdInfo>();

  protected readonly bridge = new ControlBridge(this);
  private copy = inject(EngineText);
  protected readonly mask = EG_NID_MASK;
  protected readonly display = signal('');
  protected readonly info = computed(() => parseNationalId(this.display()));
  protected readonly error = computed(() => errorText(this.bridge.errors(), this.copy));
  private onChange: (v: string | null) => void = () => {};
  protected onTouched: () => void = () => {};

  constructor() {
    useLatinDigits();
  }

  ngOnInit(): void {
    this.bridge.init([egNidValidator]);
  }

  writeValue(v: unknown): void {
    this.display.set(v ? toLatinDigits(String(v)).replace(/\D/g, '').slice(0, 14) : '');
  }
  registerOnChange(fn: (v: string | null) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(d: boolean): void {
    this.bridge.disabled.set(d);
  }

  protected onInput(e: Event): void {
    const digits = toLatinDigits((e.target as HTMLInputElement).value).replace(/\D/g, '').slice(0, 14);
    this.display.set(digits);
    this.onChange(digits || null);
    const info = parseNationalId(digits);
    if (info) this.parsed.emit(info);
  }
}
