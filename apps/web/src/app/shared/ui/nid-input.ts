import { ChangeDetectionStrategy, Component, type OnInit, computed, inject, input, viewChild, output, signal } from '@angular/core';
import type { ControlValueAccessor } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInput, MatInputModule } from '@angular/material/input';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { parseNationalId, toLatinDigits, type NationalIdInfo } from '@ecms/shared';
import { AppDatePipe } from '../../core/i18n/pipes';
import { EngineText } from '../i18n/engine-text';
import { ControlBridge } from '../forms/control-bridge';
import { errorText } from '../forms/errors';
import { egNidValidator } from '../forms/validators';
import { useSymbolIcons } from './icons';

/**
 * Egyptian national ID (14 digits). Value: the digit string | null. Emits (parsed) with birthdate/gender/governorate
 * whenever the user completes a valid ID — forms use it to auto-fill empty fields.
 */
@Component({
  selector: 'ecms-nid-input',
  imports: [MatFormFieldModule, MatInputModule, MatIconModule, TranslocoPipe, AppDatePipe],
  providers: [provideTranslocoScope('engine')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    mat-form-field { inline-size: 100%; }
    input { direction: ltr; font-variant-numeric: tabular-nums; letter-spacing: .06em; }
    :host-context([dir='rtl']) input { text-align: end; }
    .ok { color: var(--mat-sys-primary); }
  `,
  template: `
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      @if (label()) { <mat-label>{{ label() }}</mat-label> }
      <mat-icon matIconPrefix aria-hidden="true">badge</mat-icon>
      <input matInput inputmode="numeric" dir="ltr" maxlength="14" autocomplete="off"
        [value]="display()" [disabled]="bridge.disabled()" [required]="required()" placeholder="2XXXXXXXXXXXXX"
        [errorStateMatcher]="bridge.matcher" [attr.data-testid]="testId()" [attr.aria-label]="label()"
        (input)="onInput($event)" (blur)="onTouched()" />
      @if (info(); as i) {
        <mat-hint class="ok">
          {{ 'engine.nid.born' | transloco }} {{ i.birthdate | appDate }} · {{ (i.gender === 'male' ? 'engine.nid.male' : 'engine.nid.female') | transloco }}
        </mat-hint>
      }
      <mat-error>{{ error() }}</mat-error>
    </mat-form-field>
  `,
})
export class NidInput implements ControlValueAccessor, OnInit {
  readonly label = input('');
  readonly required = input(false);
  readonly testId = input<string | null>(null);
  readonly parsed = output<NationalIdInfo>();

  protected readonly bridge = new ControlBridge(this);
  private readonly matInput = viewChild(MatInput);
  private copy = inject(EngineText);
  protected readonly display = signal('');
  protected readonly info = computed(() => parseNationalId(this.display()));
  protected readonly error = computed(() => errorText(this.bridge.errors(), this.copy));
  private onChange: (v: string | null) => void = () => {};
  protected onTouched: () => void = () => {};

  constructor() {
    useSymbolIcons();
  }

  ngOnInit(): void {
    this.bridge.watch(() => [this.matInput()]);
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
    const el = e.target as HTMLInputElement;
    const digits = toLatinDigits(el.value).replace(/\D/g, '').slice(0, 14);
    el.value = digits;
    this.display.set(digits);
    this.onChange(digits || null);
    const info = parseNationalId(digits);
    if (info) this.parsed.emit(info);
  }
}
