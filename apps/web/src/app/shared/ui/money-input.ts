import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, input, viewChild, signal } from '@angular/core';
import type { ControlValueAccessor } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInput, MatInputModule } from '@angular/material/input';
import { parseMoney, toLatinDigits } from '@ecms/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { EngineText } from '../i18n/engine-text';
import { ControlBridge } from '../forms/control-bridge';
import { errorText } from '../forms/errors';

const grouping = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

/** Amount in EGP. Value: number | null. Accepts Arabic digits and separators; shows "ج.م" / "EGP" suffix. */
@Component({
  selector: 'ecms-money-input',
  imports: [MatFormFieldModule, MatInputModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    mat-form-field { inline-size: 100%; }
    input { direction: ltr; text-align: end; font-variant-numeric: tabular-nums; }
    .cur { color: var(--mat-sys-on-surface-variant); padding-inline: 4px; }
  `,
  template: `
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      @if (label()) { <mat-label>{{ label() }}</mat-label> }
      <input matInput inputmode="decimal" dir="ltr" autocomplete="off"
        [value]="display()" [disabled]="bridge.disabled()" [required]="required()" placeholder="0"
        [errorStateMatcher]="bridge.matcher" [attr.data-testid]="testId()" [attr.aria-label]="label()"
        (input)="onInput($event)" (blur)="onBlur()" />
      <span matTextSuffix class="cur">{{ currency() }}</span>
      @if (hint()) { <mat-hint>{{ hint() }}</mat-hint> }
      <mat-error>{{ error() }}</mat-error>
    </mat-form-field>
  `,
})
export class MoneyInput implements ControlValueAccessor, OnInit {
  readonly label = input('');
  readonly hint = input<string | null>(null);
  readonly required = input(false);
  readonly testId = input<string | null>(null);

  protected readonly bridge = new ControlBridge(this);
  private readonly matInput = viewChild(MatInput);
  private i18n = inject(I18nService);
  private copy = inject(EngineText);
  protected readonly display = signal('');
  protected readonly currency = computed(() => (this.i18n.lang() === 'ar' ? 'ج.م' : 'EGP'));
  protected readonly error = computed(() => errorText(this.bridge.errors(), this.copy));
  private value: number | null = null;
  private onChange: (v: number | null) => void = () => {};
  private onTouched: () => void = () => {};

  ngOnInit(): void {
    this.bridge.watch(() => [this.matInput()]);
    this.bridge.init();
  }

  writeValue(v: unknown): void {
    this.value = v === null || v === undefined || v === '' ? null : Number(v);
    this.display.set(this.value === null || Number.isNaN(this.value) ? '' : grouping.format(this.value));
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

  protected onInput(e: Event): void {
    const el = e.target as HTMLInputElement;
    // keep digits, one decimal point and grouping commas; Arabic digits/separators are converted
    let s = toLatinDigits(el.value).replace(/[^\d.,]/g, '');
    const dot = s.indexOf('.');
    if (dot >= 0) s = s.slice(0, dot + 1) + s.slice(dot + 1).replace(/[.,]/g, '').slice(0, 2);
    if (s !== el.value) el.value = s;
    this.display.set(s);
    this.value = parseMoney(s);
    this.onChange(this.value);
  }

  protected onBlur(): void {
    if (this.value !== null) this.display.set(grouping.format(this.value));
    this.onTouched();
  }
}
