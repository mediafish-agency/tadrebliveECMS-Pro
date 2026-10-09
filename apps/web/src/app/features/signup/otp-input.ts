import { ChangeDetectionStrategy, Component, ElementRef, computed, input, model, output, signal, viewChild } from '@angular/core';
import { OTP_LIMITS, toLatinDigits } from '@ecms/shared';

/** Digits of a typed / pasted / autofilled code: Arabic-Indic and Persian digits read as 0–9, anything else dropped. */
export function otpDigits(raw: string, length: number = OTP_LIMITS.codeLength): string {
  return toLatinDigits(raw).replace(/\D/g, '').slice(0, length);
}

/** Whole seconds until `at` (epoch ms), never negative: the resend countdown. */
export const secondsUntil = (at: number, now: number): number => Math.max(0, Math.ceil((at - now) / 1000));

/**
 * «رمز التأكيد»: six boxes over ONE native input (`autocomplete="one-time-code"`, `inputmode="numeric"`), so the
 * phone's keyboard offers the code from the SMS, a paste fills every box and screen readers hear one field. The boxes
 * are drawn from the value (aria-hidden); the caret's box is outlined while the field has the focus. Always left to
 * right, in both languages. `completed` fires once the last digit is in.
 */
@Component({
  selector: 'ecms-otp-input',
  template: `
    <div class="otp" [class.invalid]="invalid()" [class.disabled]="disabled()" (click)="focus()">
      <input #field class="field" type="text" inputmode="numeric" autocomplete="one-time-code" dir="ltr" [attr.maxlength]="length"
             [attr.aria-label]="label()" [attr.aria-invalid]="invalid() || null" [attr.aria-describedby]="describedBy()"
             [attr.data-testid]="testId()" [disabled]="disabled()" [value]="value()" spellcheck="false"
             (input)="onInput($event)" (focus)="focused.set(true)" (blur)="focused.set(false)" />
      <div class="boxes" dir="ltr" aria-hidden="true">
        @for (i of slots; track i) {
          <span class="box" [class.filled]="i < value().length" [class.caret]="focused() && i === caretSlot()">{{ value()[i] ?? '' }}</span>
        }
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .otp { position: relative; inline-size: min(100%, 360px); }
    /* the real field covers the boxes: taps, paste and the OS autofill all go to it; its own text is invisible */
    .field {
      position: absolute; inset: 0; inline-size: 100%; block-size: 100%; margin: 0; padding: 0; border: 0; opacity: 0;
      font-size: 16px; /* no iOS zoom */ caret-color: transparent; cursor: text; z-index: 1;
    }
    .boxes { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: var(--ecms-space-2); }
    .box {
      display: grid; place-items: center; block-size: 56px; border-radius: var(--ecms-radius-m);
      border: 1px solid var(--tui-border-normal); background: var(--ecms-surface);
      font: 600 24px/1 var(--ecms-font); font-variant-numeric: tabular-nums; color: var(--ecms-text);
      transition: border-color var(--ecms-dur) var(--ecms-ease), box-shadow var(--ecms-dur) var(--ecms-ease);
    }
    .box.filled { border-color: var(--ecms-border-strong); }
    .box.caret { border-color: var(--ecms-ink); box-shadow: 0 0 0 1px var(--ecms-ink); }
    .otp:has(.field:focus-visible) .boxes { outline: 2px solid var(--ecms-focus); outline-offset: 4px; border-radius: var(--ecms-radius-m); }
    .invalid .box { border-color: var(--ecms-bad); }
    .disabled .box { opacity: .6; }
    @media (max-width: 359.98px) { .box { block-size: 48px; font-size: 20px; } }
    @media (prefers-reduced-motion: reduce) { .box { transition: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OtpInput {
  readonly value = model('');
  readonly label = input('');
  readonly invalid = input(false);
  readonly disabled = input(false);
  readonly testId = input<string | null>(null);
  readonly describedBy = input<string | null>(null);
  readonly completed = output<string>();

  protected readonly length = OTP_LIMITS.codeLength;
  protected readonly slots = Array.from({ length: OTP_LIMITS.codeLength }, (_, i) => i);
  protected readonly focused = signal(false);
  protected readonly caretSlot = computed(() => Math.min(this.value().length, this.length - 1));
  private field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  focus(): void {
    this.field().nativeElement.focus();
  }

  protected onInput(e: Event): void {
    const el = e.target as HTMLInputElement;
    const digits = otpDigits(el.value, this.length);
    if (el.value !== digits) el.value = digits;
    const before = this.value();
    this.value.set(digits);
    if (digits.length === this.length && digits !== before) this.completed.emit(digits);
  }
}
