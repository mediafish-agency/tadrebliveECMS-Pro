import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, input, signal } from '@angular/core';
import type { ControlValueAccessor } from '@angular/forms';
import { MaskitoDirective } from '@maskito/angular';
import type { MaskitoMask, MaskitoOptions, MaskitoPreprocessor } from '@maskito/core';
import { TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { formatEgPhone, normalizeEgMobile, normalizeEgPhone, toLatinDigits } from '@ecms/shared';
import { EngineText } from '../i18n/engine-text';
import { ControlBridge } from '../forms/control-bridge';
import { errorText } from '../forms/errors';
import { useLatinDigits } from '../forms/latin-digits';
import { egMobileValidator, egPhoneValidator } from '../forms/validators';

/** Digits typed/pasted by the user → local Egyptian digits (accepts ٠-٩, +20…, 0020…, spaces/dashes). */
export function phoneDigits(raw: string): string {
  let s = toLatinDigits(raw).replace(/[^\d+]/g, '');
  if (s.startsWith('+20')) s = '0' + s.slice(3);
  else if (s.startsWith('0020')) s = '0' + s.slice(4);
  else if (/^20(1[0125]|[2-9])/.test(s) && s.length >= 11) s = '0' + s.slice(2);
  s = s.replace(/\+/g, '');
  if (/^1[0125]/.test(s)) s = '0' + s;
  return s.slice(0, 11);
}

/** Progressive display while typing: 010 1234 5678 / 02 2345 6789. */
export function formatPartialPhone(d: string): string {
  if (!d) return '';
  if (d.startsWith('01')) return [d.slice(0, 3), d.slice(3, 7), d.slice(7, 11)].filter(Boolean).join(' ');
  if (d.startsWith('02') || d.startsWith('03')) return [d.slice(0, 2), d.slice(2, 6), d.slice(6)].filter(Boolean).join(' ');
  return [d.slice(0, 3), d.slice(3, 6), d.slice(6)].filter(Boolean).join(' ');
}

const D = /\d/;
/** Egyptian mobile: 01[0125] + 8 digits, typed as "010 1234 5678" (same as the design showcase EG_MOBILE_MASK). */
export const EG_MOBILE_MASK_PATTERN: MaskitoMask = [/0/, /1/, /[0125]/, ' ', D, D, D, D, ' ', D, D, D, D];
/** Cairo / Alexandria landlines: 02 / 03 + up to 8 digits → "02 2345 6789". */
const EG_CAIRO_MASK: MaskitoMask = [/0/, /[23]/, ' ', D, D, D, D, ' ', D, D, D, D];
/** Other governorates: 0XX + 7 digits → "040 333 1234". */
const EG_AREA_MASK: MaskitoMask = [/0/, /[4-9]/, D, ' ', D, D, D, ' ', D, D, D, D];

/**
 * Full numbers pasted or autofilled (+20…, 0020…, 1XXXXXXXXX, Arabic digits) are normalized to the local form:
 * the whole value is re-typed from an empty field so the mask groups it again ("010 1234 5678").
 */
const normalizePaste: MaskitoPreprocessor = ({ elementState, data }, actionType) => {
  if (actionType !== 'insert') return { elementState, data };
  const clean = toLatinDigits(data).replace(/[^\d+]/g, '');
  if (clean.length <= 1 && !clean.includes('+')) return { elementState, data: clean };
  const [from, to] = elementState.selection;
  const digits = phoneDigits(elementState.value.slice(0, from) + clean + elementState.value.slice(to));
  return { elementState: { value: '', selection: [0, 0] }, data: digits };
};

export const EG_MOBILE_MASK: MaskitoOptions = { mask: EG_MOBILE_MASK_PATTERN, preprocessors: [normalizePaste] };
export const EG_PHONE_MASK: MaskitoOptions = {
  // Maskito evaluates the function with the value as it would be after the keystroke
  mask: ({ value }) => {
    const d = value.replace(/\D/g, '');
    if (/^0[23]/.test(d)) return EG_CAIRO_MASK;
    if (/^0[4-9]/.test(d)) return EG_AREA_MASK;
    return EG_MOBILE_MASK_PATTERN;
  },
  preprocessors: [normalizePaste],
};

/**
 * Egyptian phone input on Taiga UI (Maskito mask, LTR). Model value: E.164 (`+201012345678`) when valid, the
 * partial local digits while incomplete (so the validator can flag it), or null when empty.
 *   <ecms-phone-input formControlName="phone" label="رقم المحمول" [allowLandline]="false" />
 */
@Component({
  selector: 'ecms-phone-input',
  imports: [MaskitoDirective, TuiError, TuiInput, TuiLabel, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ecms-control' },
  styles: `
    :host { display: block; }
    input { font-variant-numeric: tabular-nums; letter-spacing: .02em; }
    /* LTR digits inside an RTL Taiga textfield: Taiga pads the input by ITS direction, so swap the sides (icon stays clear) */
    :host-context([dir='rtl']) [tuiInput][dir='ltr'] { text-align: end; padding-inline-start: var(--t-space-end); padding-inline-end: calc(var(--t-start) + var(--t-padding)); }
    .req { color: var(--ecms-text-3); margin-inline-start: 2px; }
    .hint { display: block; margin-block-start: 4px; color: var(--ecms-text-3); font-size: 12px; }
  `,
  template: `
    <tui-textfield [iconStart]="allowLandline() ? '@tui.phone' : '@tui.smartphone'" [invalid]="bridge.invalid()">
      @if (label()) { <label tuiLabel>{{ label() }}@if (required()) {<span class="req" aria-hidden="true">*</span>}</label> }
      <input tuiInput inputmode="tel" dir="ltr" autocomplete="tel" [maskito]="mask()"
        [value]="display()" [disabled]="bridge.disabled()" [required]="required()" [placeholder]="placeholder()"
        [attr.data-testid]="testId()" [attr.aria-label]="label() || placeholder()"
        (input)="onInput($event)" (blur)="onTouched()" />
    </tui-textfield>
    @if (hint() && !bridge.showError()) { <small class="hint">{{ hint() }}</small> }
    <tui-error [error]="bridge.showError() ? error() : null" />
  `,
})
export class PhoneInput implements ControlValueAccessor, OnInit {
  readonly allowLandline = input(false);
  readonly label = input('');
  readonly placeholder = input('01X XXXX XXXX');
  readonly hint = input<string | null>(null);
  readonly required = input(false);
  readonly testId = input<string | null>(null);

  protected readonly bridge = new ControlBridge(this);
  private copy = inject(EngineText);
  protected readonly display = signal('');
  protected readonly mask = computed(() => (this.allowLandline() ? EG_PHONE_MASK : EG_MOBILE_MASK));
  protected readonly error = computed(() => errorText(this.bridge.errors(), this.copy));
  private onChange: (v: string | null) => void = () => {};
  protected onTouched: () => void = () => {};

  constructor() {
    useLatinDigits();
  }

  ngOnInit(): void {
    this.bridge.init([this.allowLandline() ? egPhoneValidator : egMobileValidator]);
  }

  writeValue(v: unknown): void {
    // same grouping as the mask (formatEgPhone groups 03 numbers differently)
    this.display.set(v ? formatPartialPhone(phoneDigits(formatEgPhone(String(v)) || String(v))) : '');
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
    const value = (e.target as HTMLInputElement).value;
    this.display.set(value);
    const digits = phoneDigits(value);
    const normalized = this.allowLandline() ? normalizeEgPhone(digits) : normalizeEgMobile(digits);
    this.onChange(normalized ?? (digits || null));
  }
}
