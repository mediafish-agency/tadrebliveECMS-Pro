import { ChangeDetectionStrategy, Component, Injector, type OnInit, afterNextRender, computed, inject, input, signal } from '@angular/core';
import type { ControlValueAccessor } from '@angular/forms';
import { MaskitoDirective } from '@maskito/angular';
import { TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiSegmented } from '@taiga-ui/kit';
import { toLatinDigits } from '@ecms/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { EngineText } from '../i18n/engine-text';
import { ControlBridge } from '../forms/control-bridge';
import { errorText } from '../forms/errors';
import { useLatinDigits } from '../forms/latin-digits';
import { time12MaskOptions } from '../forms/time12-mask';
import { PERIOD_LABELS, cairoHhmm, completeTime12, from12, periodOf, stepTime, to12, type DayPeriod } from '../forms/time12';
import { time24Validator } from '../forms/validators';

const PERIODS: readonly DayPeriod[] = ['am', 'pm'];

/**
 * Time of day on the 12-hour clock: an LTR «hh:mm» field (Maskito) and a compact ص | م (AM | PM) toggle inside one Taiga
 * textfield. Value: 'HH:mm' (24h) | null; half-typed text is passed on as typed so the validator flags it.
 *   <ecms-time-input formControlName="start" label="من" [testId]="TID.schedule.start(i)" />
 * Typing a 24h time («16:00», «16») or a written period («4:00 pm», «4 م») converts to 04:00 + م; ↑/↓ step the minutes by
 * `step` (5); a/p or ص/م set the period; Arabic-Indic digits are accepted. An empty field takes `defaultPeriod` (م: centers
 * teach in the afternoon and evening). `testId` lands on the native <input>, so e2e `fill('16:00')` works.
 */
@Component({
  selector: 'ecms-time-input',
  imports: [MaskitoDirective, TuiError, TuiInput, TuiLabel, TuiSegmented, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ecms-control' },
  styles: `
    /* the field's own width picks the toggle: both segments, or (narrow, e.g. schedule rows on a phone) the active one */
    :host { display: block; min-inline-size: 0; container-type: inline-size; }
    input { font-variant-numeric: tabular-nums; letter-spacing: .02em; }
    /* LTR digits inside an RTL textfield sit on the label's side (the global rule in _taiga.scss swaps the paddings) */
    :host-context([dir='rtl']) input[dir='ltr'] { text-align: end; }
    .period {
      --t-height: 1.75rem; --t-padding: .5rem; --t-gap: 0;
      color: var(--tui-background-accent-1); /* the moving pill is currentColor: charcoal = checked */
      font: var(--tui-typography-ui-s); font-weight: 600; border-radius: var(--tui-radius-s);
      align-self: center; margin-inline-end: -0.25rem;
    }
    .period > button { min-inline-size: 1.75rem; color: var(--tui-text-secondary); }
    .period > button[aria-checked='true'] { color: var(--tui-text-primary-on-accent-1); }
    .period-ro { align-self: center; color: var(--ecms-text-2); font-weight: 600; }
    .req { color: var(--ecms-text-3); margin-inline-start: 2px; }
    .hint { display: block; margin-block-start: 4px; color: var(--ecms-text-3); font-size: 12px; }
    @media (max-width: 599.98px) {
      .period { --t-padding: .375rem; }
      .period > button { min-inline-size: 1.5rem; }
    }
    /* compact: only the active period shows and a tap flips it («4:00 [م]»); ص | م needs less room than AM | PM */
    @container (max-width: 169.98px) {
      :host-context([dir='ltr']) .period > button:not([aria-checked='true']) { display: none; }
    }
    @container (max-width: 129.98px) {
      .period > button:not([aria-checked='true']) { display: none; }
    }
  `,
  template: `
    <tui-textfield [invalid]="bridge.invalid()">
      @if (label()) { <label tuiLabel>{{ label() }}@if (required()) {<span class="req" aria-hidden="true">*</span>}</label> }
      <input tuiInput dir="ltr" inputmode="numeric" autocomplete="off" placeholder="--:--" [maskito]="mask"
        [value]="text()" [disabled]="bridge.disabled()" [readOnly]="readonly()" [required]="required()"
        [attr.data-testid]="testId()" [attr.aria-label]="label() || null"
        (input)="onInput($event)" (blur)="onBlur()" (keydown)="onKeydown($event)" />
      @if (readonly()) {
        <span class="period-ro">{{ labels()[period()].short }}</span>
      } @else {
        <!-- pointerdown stays here (Taiga would focus the input and open the phone keyboard); mousedown keeps the focus where it is -->
        <tui-segmented size="s" class="period" role="radiogroup" [attr.aria-label]="groupLabel()"
          [activeItemIndex]="period() === 'am' ? 0 : 1" [disabled]="bridge.disabled()"
          (pointerdown.stop)="0" (mousedown.prevent)="0" (keydown)="onPeriodKey($event)">
          @for (p of periods; track p) {
            <button type="button" role="radio" [attr.aria-checked]="period() === p" [attr.aria-label]="labels()[p].long"
              [attr.tabindex]="period() === p ? 0 : -1" [attr.data-period]="p" (click)="onPeriodClick(p, $event)">{{ labels()[p].short }}</button>
          }
        </tui-segmented>
      }
    </tui-textfield>
    @if (hint() && !bridge.showError()) { <small class="hint">{{ hint() }}</small> }
    @if (showError()) { <tui-error [error]="bridge.showError() ? error() : null" /> }
  `,
})
export class TimeInput implements ControlValueAccessor, OnInit {
  readonly label = input('');
  readonly hint = input<string | null>(null);
  readonly required = input(false);
  readonly readonly = input(false);
  readonly testId = input<string | null>(null);
  /** minutes per ↑/↓ press */
  readonly step = input(5);
  /** period of an empty field until the user picks one */
  readonly defaultPeriod = input<DayPeriod>('pm');
  /** false when the host shows its own message (schedule rows): the field still turns red */
  readonly showError = input(true);

  protected readonly bridge = new ControlBridge(this);
  private i18n = inject(I18nService);
  private copy = inject(EngineText);
  private injector = inject(Injector);
  protected readonly periods = PERIODS;
  /** what the field shows: 'hh:mm' (01–12), or the half-typed text */
  protected readonly text = signal('');
  /** the period picked or read from the value; null = `defaultPeriod` */
  private readonly chosen = signal<DayPeriod | null>(null);
  protected readonly period = computed<DayPeriod>(() => this.chosen() ?? this.defaultPeriod());
  protected readonly labels = computed(() => PERIOD_LABELS[this.i18n.lang()]);
  protected readonly groupLabel = computed(() => (this.i18n.lang() === 'ar' ? 'صباحًا أو مساءً' : 'AM or PM'));
  protected readonly error = computed(() => errorText(this.bridge.errors(), this.copy));
  /** Maskito: 12h 'hh:mm'; a 24h time or a written period sets the period (read back in onInput) */
  protected readonly mask = time12MaskOptions((p) => this.chosen.set(p));
  /** the last value sent to (or received from) the form, so unchanged edits are not re-emitted */
  private last: string | null = null;
  private onChange: (v: string | null) => void = () => {};
  private onTouched: () => void = () => {};

  constructor() {
    useLatinDigits();
  }

  ngOnInit(): void {
    this.bridge.init([time24Validator]);
  }

  writeValue(v: unknown): void {
    const raw = v === null || v === undefined ? '' : toLatinDigits(String(v)).trim();
    const t = to12(raw);
    if (t) {
      this.text.set(t.text);
      this.chosen.set(t.period);
      this.last = from12(t.text, t.period);
      return;
    }
    // empty → the default period; unreadable → shown as is, so the error under the field makes sense
    this.text.set(raw);
    if (!raw) this.chosen.set(null);
    this.last = raw || null;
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
    this.text.set((e.target as HTMLInputElement).value);
    this.emit();
  }

  protected onBlur(): void {
    const done = completeTime12(this.text());
    if (done !== this.text()) {
      this.text.set(done);
      this.emit();
    }
    this.onTouched();
  }

  protected onKeydown(e: KeyboardEvent): void {
    if (this.readonly() || this.bridge.disabled()) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const now = from12(completeTime12(this.text()), this.period());
      // an empty (or unreadable) field starts at the next step after the current time in Cairo
      const next = now === null ? stepTime(cairoHhmm(new Date()), 1, this.step()) : stepTime(now, e.key === 'ArrowUp' ? 1 : -1, this.step());
      const t = to12(next)!;
      this.text.set(t.text);
      this.chosen.set(t.period);
      this.emit();
      return;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing) {
      const p = periodOf(e.key);
      if (p) {
        e.preventDefault();
        this.choose(p);
      }
    }
  }

  /** A segment picks its period; in the compact toggle (the other segment hidden) the active one flips it. */
  protected onPeriodClick(p: DayPeriod, e: Event): void {
    const other: DayPeriod = p === 'am' ? 'pm' : 'am';
    const otherButton = (e.currentTarget as HTMLElement).parentElement?.querySelector(`[data-period="${other}"]`);
    const compact = !!otherButton && otherButton.getClientRects().length === 0;
    this.choose(compact && p === this.period() ? other : p);
  }

  /** ← → ↑ ↓ inside the ص | م radio group switch the period (roving focus). */
  protected onPeriodKey(e: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const next: DayPeriod = this.period() === 'am' ? 'pm' : 'am';
    this.choose(next);
    const group = e.currentTarget as HTMLElement;
    // after the render: the compact toggle only shows the active segment
    afterNextRender(() => group.querySelector<HTMLElement>(`[data-period="${next}"]`)?.focus(), { injector: this.injector });
  }

  protected choose(p: DayPeriod): void {
    if (this.readonly() || this.bridge.disabled()) return;
    this.chosen.set(p);
    this.emit();
  }

  private emit(): void {
    const text = this.text();
    // a complete time → 'HH:mm'; half-typed text goes on as typed, so the validator (and the form) see an invalid time
    const v = text ? (from12(text, this.period()) ?? toLatinDigits(text)) : null;
    if (v === this.last) return;
    this.last = v;
    this.onChange(v);
  }
}
