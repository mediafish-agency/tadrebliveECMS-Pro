import { ChangeDetectionStrategy, Component, Injector, type OnInit, afterNextRender, computed, inject, input, signal } from '@angular/core';
import type { ControlValueAccessor } from '@angular/forms';
import { TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EngineText } from '../i18n/engine-text';
import { ControlBridge } from '../forms/control-bridge';
import { errorText } from '../forms/errors';
import { PERIOD_LABELS, commitTime12, parseTime12, periodOf, stepTime, to12, type DayPeriod } from '@ecms/client/format/time12';
import { time24Validator } from '../forms/validators';

const PERIODS: readonly DayPeriod[] = ['am', 'pm'];
/** characters typed into the field as they are: digits of any script and the separators */
const TYPED_KEY = /^[\p{Nd}:.٫ ]$/u;
const MODIFIER_KEYS = new Set(['Alt', 'AltGraph', 'Control', 'Meta', 'Shift']);

/**
 * Time of day on the 12-hour clock: a plain LTR text field and a ص | م (AM | PM) toggle inside one Taiga textfield.
 *   <ecms-time-input formControlName="start" label="من" [testId]="TID.schedule.start(i)" />
 * Value: 'HH:mm' (24h) | null; text that is not a time goes on as typed, so the `time` validator flags it.
 *
 * PARSE ON COMMIT. While the field has the focus its text stays exactly as typed (no mask, no caret moves). Leaving it,
 * Enter, an Alt shortcut (Alt+S saves the form), or pressing the toggle (a/p and ص/م keys too) reads the text with
 * `parseTime12` (rules in docs/DESIGN.md) and shows the canonical «hh:mm» + the toggle; text that is not a time stays as
 * typed under the `time` error (`errors.time`). `fill()`, paste and typing take that same path. ↑/↓ step a valid time by `step` minutes.
 * `testId` lands on the native <input>: e2e `fill('16:00')` + blur stores '16:00'.
 */
@Component({
  selector: 'ecms-time-input',
  imports: [TuiError, TuiInput, TuiLabel, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ecms-control' },
  styles: `
    /* the field's own width picks the toggle: both segments, or (narrow, e.g. schedule rows on a phone) the active one */
    :host { display: block; min-inline-size: 0; container-type: inline-size; }
    input { font-variant-numeric: tabular-nums; letter-spacing: .02em; }
    /* LTR digits inside an RTL textfield sit on the label's side (the global rule in _taiga.scss swaps the paddings) */
    :host-context([dir='rtl']) input[dir='ltr'] { text-align: end; }

    /* ص | م: a 1.75rem track; each option's button is its touch target, the pill inside is what shows */
    .period {
      --seg: 1.75rem;
      display: flex; flex: none; align-items: center; align-self: center; block-size: var(--seg);
      margin-inline-end: -0.25rem; border-radius: var(--tui-radius-s); background: var(--tui-background-neutral-1);
      font: var(--tui-typography-ui-s); font-weight: 600;
    }
    .seg {
      appearance: none; margin: 0; padding: 0; border: 0; background: none; font: inherit; color: var(--tui-text-secondary);
      display: grid; place-items: center; flex: none; min-inline-size: var(--seg); block-size: var(--seg);
      cursor: pointer; -webkit-tap-highlight-color: transparent;
    }
    .seg:disabled { cursor: default; opacity: var(--tui-disabled-opacity); }
    .pill {
      display: grid; place-items: center; box-sizing: border-box; min-inline-size: var(--seg); block-size: var(--seg);
      padding-inline: .5rem; border-radius: var(--tui-radius-s); white-space: nowrap;
      transition: background var(--tui-duration, .3s) var(--tui-curve-productive-standard), color var(--tui-duration, .3s);
    }
    .seg[aria-checked='true'] .pill { background: var(--tui-background-accent-1); color: var(--tui-text-primary-on-accent-1); }
    .seg:focus-visible { outline: none; }
    .seg:focus-visible .pill { outline: .125rem solid var(--tui-border-focus); outline-offset: .0625rem; }
    @media (hover: hover) and (pointer: fine) {
      .seg:not([aria-checked='true']):not(:disabled):hover { color: var(--tui-text-primary); }
    }
    .period-ro { align-self: center; color: var(--ecms-text-2); font-weight: 600; }
    .req { color: var(--ecms-text-3); margin-inline-start: 2px; }
    .hint { display: block; margin-block-start: 4px; color: var(--ecms-text-3); font-size: 12px; }

    /* compact: only the active period shows (no track) and a tap flips it («4:00 [م]»); ص | م needs less room than AM | PM */
    @container (max-width: 169.98px) {
      :host-context([dir='ltr']) .seg:not([aria-checked='true']) { display: none; }
      :host-context([dir='ltr']) .period { background: none; }
    }
    @container (max-width: 129.98px) {
      .seg:not([aria-checked='true']) { display: none; }
      .period { background: none; }
    }
    /* phones: every option is a 44×44 touch target (taller than the track, centred on it); the pill keeps its size */
    @media (max-width: 599.98px) {
      .seg { min-inline-size: 2.75rem; block-size: 2.75rem; }
      .pill { padding-inline: .375rem; }
      @container (max-width: 199.98px) {
        :host-context([dir='ltr']) .seg:not([aria-checked='true']) { display: none; }
        :host-context([dir='ltr']) .period { background: none; }
      }
      @container (max-width: 159.98px) {
        .seg:not([aria-checked='true']) { display: none; }
        .period { background: none; }
      }
    }
  `,
  template: `
    <tui-textfield [invalid]="bridge.invalid()">
      @if (label()) { <label tuiLabel>{{ label() }}@if (required()) {<span class="req" aria-hidden="true">*</span>}</label> }
      <input tuiInput dir="ltr" inputmode="numeric" enterkeyhint="done" autocomplete="off" placeholder="--:--"
        [value]="text()" [disabled]="bridge.disabled()" [readOnly]="readonly()" [required]="required()"
        [attr.data-testid]="testId()" [attr.aria-label]="label() || null"
        (beforeinput)="onBeforeInput($event)" (input)="onInput($event)" (blur)="onBlur()" (keydown)="onKeydown($event)" />
      @if (readonly()) {
        <span class="period-ro">{{ labels()[period()].short }}</span>
      } @else {
        <!-- pointerdown stays here (Taiga would focus the input and open the phone keyboard); mousedown keeps the focus where it is -->
        <div class="period" role="radiogroup" [attr.aria-label]="groupLabel()"
          (pointerdown.stop)="0" (mousedown.prevent)="0" (keydown)="onPeriodKey($event)">
          @for (p of periods; track p) {
            <button type="button" class="seg" role="radio" [attr.aria-checked]="period() === p" [attr.aria-label]="labels()[p].long"
              [attr.tabindex]="period() === p ? 0 : -1" [attr.data-period]="p" [disabled]="bridge.disabled()"
              (click)="onPeriodClick(p, $event)"><span class="pill">{{ labels()[p].short }}</span></button>
          }
        </div>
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
  /** the field's text: as typed while focused, the canonical 'hh:mm' after a commit */
  protected readonly text = signal('');
  /** the period picked or read from the value; null = `defaultPeriod` */
  private readonly chosen = signal<DayPeriod | null>(null);
  protected readonly period = computed<DayPeriod>(() => this.chosen() ?? this.defaultPeriod());
  protected readonly labels = computed(() => PERIOD_LABELS[this.i18n.lang()]);
  /** «من: صباحًا أو مساءً» — the field's label first, so a screen reader knows which time the toggle belongs to */
  protected readonly groupLabel = computed(() => {
    const what = this.i18n.lang() === 'ar' ? 'صباحًا أو مساءً' : 'AM or PM';
    return this.label() ? `${this.label()}: ${what}` : what;
  });
  protected readonly error = computed(() => errorText(this.bridge.errors(), this.copy));
  /** the last value sent to (or received from) the form, so a commit that changes nothing does not dirty it */
  private last: string | null = null;
  private onChange: (v: string | null) => void = () => {};
  private onTouched: () => void = () => {};

  ngOnInit(): void {
    // detach: a custom-filter row keeps its control when the field changes from a time to, say, a name
    this.bridge.init([time24Validator], { detachOnDestroy: true });
  }

  writeValue(v: unknown): void {
    const raw = v === null || v === undefined ? '' : String(v).trim();
    const t = to12(raw);
    if (t) {
      this.text.set(t.text);
      this.chosen.set(t.period);
      this.last = parseTime12(t.text, t.period);
      return;
    }
    // empty → the default period; anything else is shown as is, so the error under the field makes sense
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

  /**
   * typing, paste, fill(): the text is kept exactly as it is (it is only rewritten to «hh:mm» on commit), but as soon as
   * it reads as a time the form gets the value — so the form is dirty and Save shows from the first keystroke.
   */
  protected onInput(e: Event): void {
    const text = (e.target as HTMLInputElement).value;
    this.text.set(text);
    const v = parseTime12(text, this.period());
    if (v) this.emit(v);
  }

  protected onBlur(): void {
    if (!this.readonly() && !this.bridge.disabled()) this.commit(this.period());
    this.onTouched();
  }

  protected onKeydown(e: KeyboardEvent): void {
    if (this.readonly() || this.bridge.disabled() || e.isComposing) return;
    if (e.key === 'Enter' || (e.altKey && !e.ctrlKey && !e.metaKey && !MODIFIER_KEYS.has(e.key))) {
      // before the form hears it: Enter submits, Alt+S saves (Alt+Shift alone switches the keyboard language: no commit)
      this.commit(this.period());
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const now = parseTime12(this.text(), this.period());
      if (now) this.apply(stepTime(now, e.key === 'ArrowUp' ? 1 : -1, this.step()));
    }
  }

  /**
   * One typed character that is not a digit or a separator is not typed: a/p and ص/م press the toggle («4» then «p» →
   * 4:00 م; the «m» of «pm» is dropped). `beforeinput`, not `keydown`: phone keyboards send no usable key. Paste, fill()
   * and longer insertions go in as they are (the commit reads a written «4:30 م»).
   */
  protected onBeforeInput(e: InputEvent): void {
    if (e.inputType !== 'insertText' || !e.data || e.isComposing || [...e.data].length !== 1 || TYPED_KEY.test(e.data)) return;
    e.preventDefault();
    const p = periodOf(e.data);
    if (p && !this.readonly() && !this.bridge.disabled()) this.commit(p);
  }

  /**
   * A segment picks its period; in the compact toggle (the other segment hidden) the active one flips it. Enter/Space on
   * the compact toggle hides the focused segment, so the focus moves to the one that shows up (a pointer click keeps the
   * focus where it was: mousedown is prevented).
   */
  protected onPeriodClick(p: DayPeriod, e: Event): void {
    if (this.readonly() || this.bridge.disabled()) return;
    const button = e.currentTarget as HTMLElement;
    const group = button.parentElement;
    const other: DayPeriod = p === 'am' ? 'pm' : 'am';
    const otherButton = group?.querySelector<HTMLElement>(`[data-period="${other}"]`);
    const compact = !!otherButton && otherButton.getClientRects().length === 0;
    const next = compact && p === this.period() ? other : p;
    const focused = button.ownerDocument.activeElement === button;
    this.commit(next);
    if (focused && next !== p) this.focusPeriod(group, next);
  }

  /** ← → ↑ ↓ inside the ص | م radio group switch the period (roving focus). */
  protected onPeriodKey(e: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    if (this.readonly() || this.bridge.disabled()) return;
    const next: DayPeriod = this.period() === 'am' ? 'pm' : 'am';
    this.commit(next);
    this.focusPeriod(e.currentTarget as HTMLElement, next);
  }

  /** after the render: the compact toggle only shows the active segment */
  private focusPeriod(group: HTMLElement | null, p: DayPeriod): void {
    afterNextRender(() => group?.querySelector<HTMLElement>(`[data-period="${p}"]`)?.focus(), { injector: this.injector });
  }

  /** THE commit (blur, Enter, Alt shortcuts, the toggle, a/p keys): read the text in `period`, show and store the result. */
  private commit(period: DayPeriod): void {
    const c = commitTime12(this.text(), period);
    this.text.set(c.text);
    if (c.period !== this.period()) this.chosen.set(c.period);
    this.emit(c.value);
  }

  /** ↑/↓: a new 'HH:mm' */
  private apply(v: string): void {
    const t = to12(v)!;
    this.text.set(t.text);
    this.chosen.set(t.period);
    this.emit(v);
  }

  private emit(v: string | null): void {
    if (v === this.last) return;
    this.last = v;
    this.onChange(v);
  }
}
