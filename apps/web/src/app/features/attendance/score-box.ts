import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, input, output, signal, untracked, viewChild } from '@angular/core';
import { formatScore, toHundredths } from '@ecms/shared';
import { NumPipe } from '../../core/i18n/pipes';
import { parseNumberText } from '../../shared/forms/number-text';

/**
 * One compact score box of the attendance sheet («تسميع» / «واجب»): a text input that takes Arabic-Indic digits
 * (parseNumberText), with its maximum as a «/ 10» suffix. While it has the focus the typed text is left alone (no
 * reformatting under the cursor); the value from outside (a save, a status change) shows once it is left. Enter and
 * the down arrow ask for the same box on the next row, the up arrow for the previous one (`move`); the row's
 * status shortcuts (1-4) never see keys typed here.
 */
@Component({
  selector: 'ecms-score-box',
  imports: [NumPipe],
  template: `
    <label class="box" [class.bad]="invalid() || !!rejected()" [class.off]="disabled()" [attr.title]="rejected() || null">
      <span class="lbl">{{ label() }}</span>
      <span class="sb-field" dir="ltr">
        <input #el type="text" inputmode="decimal" autocomplete="off" enterkeyhint="next" maxlength="7"
               [value]="text()" [disabled]="disabled()" [attr.aria-label]="ariaLabel()" [attr.aria-invalid]="invalid() || !!rejected()"
               [attr.data-testid]="testId()" (input)="onInput()" (focus)="onFocus()" (blur)="onBlur()" (keydown)="onKey($event)" />
        <span class="max num" aria-hidden="true">/ {{ max() | num }}</span>
      </span>
    </label>
  `,
  styles: `
    :host { display: block; min-inline-size: 0; }
    .box {
      display: flex; flex-wrap: nowrap; align-items: center; gap: 6px; min-block-size: 48px; padding-inline: 10px 8px;
      border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border-strong); background: var(--ecms-surface); cursor: text;
      transition: border-color var(--ecms-dur) var(--ecms-ease), box-shadow var(--ecms-dur) var(--ecms-ease);
      &:focus-within { border-color: var(--ecms-ink); box-shadow: 0 0 0 3px var(--ecms-ink-soft); }
      &.bad { border-color: var(--ecms-bad); background: var(--ecms-bad-bg); }
      &.off { opacity: .55; cursor: default; background: var(--ecms-surface-2); }
    }
    .lbl { flex: none; font-size: 12px; font-weight: 600; color: var(--ecms-text-2); white-space: nowrap; }
    /* «8.5 / 10» reads left to right in both languages */
    .sb-field { flex: 1 1 auto; display: flex; flex-wrap: nowrap; align-items: center; justify-content: flex-end; gap: 3px; min-inline-size: 0; }
    input {
      flex: 0 1 2.9em; inline-size: 2.9em; min-inline-size: 1.8em; block-size: auto; padding: 0; border: 0; outline: 0; background: transparent; color: var(--ecms-text);
      text-align: end; font: inherit; font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums;
    }
    input:disabled { color: var(--ecms-text-3); }
    .max { flex: none; font-size: 13px; color: var(--ecms-text-3); white-space: nowrap; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScoreBox {
  readonly value = input<number | null>(null);
  readonly max = input.required<number>();
  readonly label = input.required<string>();
  readonly ariaLabel = input<string>('');
  readonly disabled = input(false);
  /** why the server refused the last score (shown as the box's title; the box is red) */
  readonly rejected = input<string | null>(null);
  readonly testId = input<string | null>(null);

  readonly scoreChange = output<number | null>();
  /** +1: the same box on the next row (Enter, ↓); -1: on the previous one (↑) */
  readonly move = output<1 | -1>();

  private readonly el = viewChild.required<ElementRef<HTMLInputElement>>('el');
  protected readonly text = signal('');
  private readonly focused = signal(false);
  /** the value typed here (null while empty / unfinished) */
  private readonly typed = signal<number | null>(null);

  /** below 0 or over the maximum (the server would refuse it): red before the save */
  protected readonly invalid = computed(() => {
    const v = this.focused() ? this.typed() : this.value();
    return v !== null && (v < 0 || toHundredths(v) > toHundredths(this.max()));
  });

  constructor() {
    // the value from outside shows unless the box is being typed in
    effect(() => {
      const v = this.value();
      untracked(() => {
        if (!this.focused()) this.text.set(formatScore(v));
        this.typed.set(v);
      });
    });
  }

  /** Focus the box and select its text (keyboard navigation between rows). */
  focus(): void {
    const el = this.el().nativeElement;
    el.focus({ preventScroll: false });
    el.select();
  }

  protected onFocus(): void {
    this.focused.set(true);
  }

  protected onInput(): void {
    const el = this.el().nativeElement;
    const { text, value } = parseNumberText(el.value);
    if (text !== el.value) el.value = text;
    this.typed.set(value);
    this.scoreChange.emit(value);
  }

  protected onBlur(): void {
    this.focused.set(false);
    const shown = formatScore(this.value());
    this.el().nativeElement.value = shown;
    this.text.set(shown);
  }

  protected onKey(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = e.key === 'Enter' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    // keys typed here never reach the row's shortcuts (1-4, arrows)
    e.stopPropagation();
    if (!step) return;
    e.preventDefault();
    this.move.emit(step);
  }
}
