import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, input, viewChild, signal } from '@angular/core';
import type { ControlValueAccessor } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInput, MatInputModule } from '@angular/material/input';
import { formatEgPhone, normalizeEgMobile, normalizeEgPhone, toLatinDigits } from '@ecms/shared';
import { EngineText } from '../i18n/engine-text';
import { ControlBridge } from '../forms/control-bridge';
import { errorText } from '../forms/errors';
import { egMobileValidator, egPhoneValidator } from '../forms/validators';
import { useSymbolIcons } from './icons';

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

/**
 * Egyptian phone input. Model value: E.164 (`+201012345678`) when valid, the partial local digits while
 * incomplete (so the validator can flag it), or null when empty. Always LTR.
 *   <ecms-phone-input formControlName="phone" label="الموبايل" [allowLandline]="false" />
 */
@Component({
  selector: 'ecms-phone-input',
  imports: [MatFormFieldModule, MatInputModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ecms-control' },
  styles: `
    :host { display: block; }
    mat-form-field { inline-size: 100%; }
    input { direction: ltr; text-align: start; font-variant-numeric: tabular-nums; letter-spacing: .02em; }
    :host-context([dir='rtl']) input { text-align: end; }
  `,
  template: `
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      @if (label()) { <mat-label>{{ label() }}</mat-label> }
      <mat-icon matIconPrefix aria-hidden="true">call</mat-icon>
      <input matInput type="tel" inputmode="tel" dir="ltr" autocomplete="tel"
        [value]="display()" [disabled]="bridge.disabled()" [required]="required()" [placeholder]="placeholder()"
        [errorStateMatcher]="bridge.matcher" [attr.data-testid]="testId()" [attr.aria-label]="label() || placeholder()"
        (input)="onInput($event)" (blur)="onBlur()" />
      @if (hint()) { <mat-hint>{{ hint() }}</mat-hint> }
      <mat-error>{{ error() }}</mat-error>
    </mat-form-field>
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
  private readonly matInput = viewChild(MatInput);
  private copy = inject(EngineText);
  protected readonly display = signal('');
  protected readonly error = computed(() => errorText(this.bridge.errors(), this.copy));
  private onChange: (v: string | null) => void = () => {};
  private onTouched: () => void = () => {};

  constructor() {
    useSymbolIcons();
  }

  ngOnInit(): void {
    this.bridge.watch(() => [this.matInput()]);
    this.bridge.init([this.allowLandline() ? egPhoneValidator : egMobileValidator]);
  }

  writeValue(v: unknown): void {
    this.display.set(v ? formatEgPhone(String(v)) : '');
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
    const el = e.target as HTMLInputElement;
    const atEnd = el.selectionStart === el.value.length;
    const digits = phoneDigits(el.value);
    const shown = formatPartialPhone(digits);
    el.value = shown;
    if (atEnd) el.setSelectionRange(shown.length, shown.length);
    this.display.set(shown);
    const normalized = this.allowLandline() ? normalizeEgPhone(digits) : normalizeEgMobile(digits);
    this.onChange(normalized ?? (digits || null));
  }

  protected onBlur(): void {
    this.onTouched();
  }
}
