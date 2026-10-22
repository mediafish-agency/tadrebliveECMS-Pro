import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiTextarea } from '@taiga-ui/kit';
import { QUIZ_LIMITS, docPreview, lrnDocFormulas, lrnDocMediaIds, type AnyQuestionResponse, type AttemptItemView, type LrnDoc, type LrnDocMedia } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LrnContent } from '../../../shared/learning-content';
import {
  CHOICE_LETTERS, CLOZE_BLANK_MAX, blankOf, clozeBlanks, currentOrder, essayBytes, essayProblem, essayText, isAnswered, moveItem, numericOf, pairOf, setBlank,
  setNumeric, setPair, textOf, textToEssayDoc,
} from './learn-model';
import { LEARN_P3_TID } from './learn-p3-tids';
import { LEARN_STYLES } from './learn-ui';

/**
 * OWNER: L-T (Phase 9b quiz2). The takers of the P3 question types inside the quiz taker (learn-attempt.page.ts;
 * docs/PHASE9-LMS-PLAN.md §8.2, §9.2). Each one draws an item's answer and emits the whole new response (`changed`);
 * the page keeps it, marks the item changed and saves it with the others (learn-model.ts responseToSend: an empty one is
 * sent as null). Choices and prompts are named BY PLACE (c1 = the first shown, p1 = the first prompt), as the API serves
 * them. Large tap targets (≥ 44 px), RTL first, every box labelled, numbers and formulas in LTR islands. Documents are
 * drawn with LrnContent only (the portal never loads the editor: learning-bundle.spec.ts).
 */
const P3_STYLES = `
  ${LEARN_STYLES}
  .p3 { display: flex; flex-direction: column; gap: 10px; }
  .hint { display: block; margin: 0; color: var(--ecms-text-2); font-size: 13px; line-height: 1.7; }
  .row { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
  @media (min-width: 480px) { .row.two { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); } }
  input { font-size: 16px; }
  :host-context([dir='rtl']) [tuiInput][dir='ltr'] { text-align: end; }
  .blanks { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
  @media (min-width: 600px) { .blanks { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  .prompt { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 8px 10px; padding: 10px 12px;
    border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface); }
  .prompt .sel-wrap { grid-column: 1 / -1; }
  @media (min-width: 600px) { .prompt { grid-template-columns: auto minmax(0, 1fr) minmax(140px, 40%); } .prompt .sel-wrap { grid-column: auto; } }
  .no { display: inline-grid; place-items: center; min-inline-size: 28px; block-size: 28px; padding-inline: 4px; box-sizing: border-box; border-radius: 999px;
    background: var(--ecms-surface-2); font-weight: 700; font-size: 14px; }
  .sel { inline-size: 100%; min-block-size: 44px; padding-block: 8px; padding-inline: 12px; box-sizing: border-box; font: inherit; font-size: 16px;
    color: var(--ecms-text); background: var(--ecms-surface); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); cursor: pointer; }
  .sel:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
  .sel:disabled { opacity: .6; cursor: default; }
  .sub-title { margin: 4px 0 0; font-weight: 700; color: var(--ecms-text-2); }
  .opt { display: flex; align-items: center; gap: 10px; min-block-size: 44px; padding: 6px 12px; box-sizing: border-box;
    border: 1px dashed var(--ecms-border); border-radius: var(--ecms-radius-m); }
  .letter { flex: none; font-weight: 700; min-inline-size: 1.4em; text-align: center; }
  .doc { flex: 1 1 auto; min-inline-size: 0; }
  .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`;

/**
 * ordering: the items in the response's order (or as shown while unanswered), each with «لأعلى» / «لأسفل» buttons
 * (labelled, keyboard-usable; the focus follows the moved item). Any move sets the response; while unanswered,
 * «اعتماد هذا الترتيب» sets it to the order shown. The API takes only the whole list (a partial order is refused).
 */
@Component({
  selector: 'ecms-learn-p3-ordering',
  imports: [TranslocoDirective, TuiButton, TuiIcon, LrnContent, ...I18N_PIPES],
  template: `
    <div class="p3" *transloco="let t">
      <p class="hint" [id]="base() + '-order-hint'">{{ t('portal.learn.p3.orderHint') }}</p>
      <ol class="list" role="list" [attr.aria-describedby]="base() + '-order-hint'" [attr.data-testid]="TID.order">
        @for (cid of order(); track cid; let i = $index, first = $first, last = $last) {
          <li class="ord" [attr.data-testid]="TID.orderItem" [attr.data-choice]="cid">
            <span class="no num" aria-hidden="true">{{ i + 1 | num }}</span>
            <ecms-lrn-content class="doc" [attr.id]="base() + '-' + cid" [doc]="docOf(cid)" [docMedia]="docMedia()" [compact]="true" />
            <span class="moves">
              <button tuiIconButton type="button" appearance="secondary" size="m" iconStart="@tui.chevron-up" [attr.id]="base() + '-' + cid + '-up'"
                      [disabled]="disabled() || first" (click)="move(i, -1)" [attr.aria-describedby]="base() + '-' + cid" [attr.data-testid]="TID.orderUp">
                {{ t('portal.learn.p3.up') }}</button>
              <button tuiIconButton type="button" appearance="secondary" size="m" iconStart="@tui.chevron-down" [attr.id]="base() + '-' + cid + '-down'"
                      [disabled]="disabled() || last" (click)="move(i, 1)" [attr.aria-describedby]="base() + '-' + cid" [attr.data-testid]="TID.orderDown">
                {{ t('portal.learn.p3.down') }}</button>
            </span>
          </li>
        }
      </ol>
      @if (!answered()) {
        <p class="note info"><tui-icon icon="@tui.info" />{{ t('portal.learn.p3.orderUnset') }}</p>
        <div class="actions">
          <button tuiButton type="button" appearance="secondary" size="m" [disabled]="disabled()" (click)="accept()" [attr.data-testid]="TID.orderAccept">
            {{ t('portal.learn.p3.orderAccept') }}</button>
        </div>
      }
      <p class="sr-only" aria-live="polite">{{ said() }}</p>
    </div>
  `,
  styles: `
    ${P3_STYLES}
    .ord { display: flex; align-items: center; gap: 10px; min-block-size: 56px; padding: 6px 8px; padding-inline-start: 12px; box-sizing: border-box;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface); }
    .moves { flex: none; display: flex; gap: 6px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnP3Ordering {
  protected readonly TID = LEARN_P3_TID;
  private readonly i18n = inject(I18nService);

  readonly item = input.required<AttemptItemView>();
  readonly response = input<AnyQuestionResponse | null>(null);
  readonly docMedia = input<LrnDocMedia | null>(null);
  readonly disabled = input(false);
  readonly changed = output<AnyQuestionResponse | null>();

  protected readonly base = computed(() => `learn-q-${this.item().itemNo}`);
  private readonly places = computed(() => this.item().choices.map((c) => c.id));
  protected readonly order = computed(() => currentOrder(this.places(), this.response()));
  protected readonly answered = computed(() => isAnswered(this.response()));
  protected readonly said = signal('');

  protected docOf(cid: string): LrnDoc | null {
    return this.item().choices.find((c) => c.id === cid)?.doc ?? null;
  }

  protected move(index: number, step: -1 | 1): void {
    if (this.disabled()) return;
    const before = this.order();
    const next = moveItem(before, index, step);
    const cid = before[index];
    if (!cid || next.join() === before.join()) return;
    this.changed.emit({ order: next });
    const at = index + step;
    this.say(this.i18n.t('portal.learn.p3.moved', { n: this.digits(at + 1), total: this.digits(next.length) }));
    // the focus follows the item: the same button while it can still move that way, else the other one
    const canGoOn = step < 0 ? at > 0 : at < next.length - 1;
    const id = `${this.base()}-${cid}-${(canGoOn ? step : -step) < 0 ? 'up' : 'down'}`;
    setTimeout(() => document.getElementById(id)?.focus());
  }

  protected accept(): void {
    if (this.disabled()) return;
    const order = [...this.order()];
    this.changed.emit({ order });
    // the button goes away with the note: the focus moves to the list
    setTimeout(() => document.getElementById(`${this.base()}-${order[0]}-down`)?.focus());
  }

  private digits(n: number): string {
    return new Intl.NumberFormat(this.i18n.locale()).format(n);
  }

  /** The live region says it again even when the words repeat (a zero-width space tells it apart). */
  private say(text: string): void {
    this.said.set(this.said() === text ? `${text}\u200b` : text);
  }
}

/**
 * essay: a text box (math between `$…$`, `$$…$$` on its own), the size counted against QUIZ_LIMITS.essayMaxBytes and a
 * live preview of the document it makes (textToEssayDoc → LrnContent). A resume fills the box from the saved document
 * (essayText). A text over the limit (or with a formula the document cannot hold) is not sent: the last good one stays
 * saved and a note says why.
 */
@Component({
  selector: 'ecms-learn-p3-essay',
  imports: [FormsModule, TranslocoDirective, TuiIcon, TuiLabel, TuiTextarea, TuiTextfield, LrnContent, ...I18N_PIPES],
  template: `
    <div class="p3" *transloco="let t">
      <tui-textfield>
        <label tuiLabel [attr.for]="base() + '-essay'">{{ t('portal.learn.p3.essay') }}</label>
        <textarea tuiTextarea [id]="base() + '-essay'" dir="auto" [min]="6" [max]="16" [maxLength]="charsMax" spellcheck="true"
                  [ngModel]="text()" (ngModelChange)="write($event)" [disabled]="disabled()"
                  [attr.aria-describedby]="base() + '-essay-hint ' + base() + '-essay-size'" [attr.aria-invalid]="problem() ? 'true' : null"
                  [attr.data-testid]="TID.essay"></textarea>
      </tui-textfield>
      <small class="hint" [id]="base() + '-essay-hint'">{{ t('portal.learn.p3.essayHint') }} <bdi dir="ltr" class="code">$x^2$</bdi></small>
      <small class="hint size" [id]="base() + '-essay-size'" [class.over]="problem() === 'too_large'" [attr.data-testid]="TID.essayBytes"
             [attr.data-over]="problem() === 'too_large' ? 'true' : null">
        {{ t('portal.learn.p3.essaySize', { used: (kb() | num: 1), max: (maxKb | num) }) }}</small>
      @if (problem(); as p) {
        <p class="note warn" role="alert" [attr.data-testid]="TID.essayProblem" [attr.data-problem]="p">
          <tui-icon icon="@tui.triangle-alert" />{{ t(p === 'too_large' ? 'portal.learn.p3.essayTooLarge' : 'portal.learn.p3.essayInvalid') }}</p>
      }
      @if (doc(); as d) {
        <section class="preview" [attr.aria-labelledby]="base() + '-preview'" [attr.data-testid]="TID.essayPreview">
          <h3 class="small sub-title" [id]="base() + '-preview'">{{ t('portal.learn.p3.preview') }}</h3>
          <ecms-lrn-content [doc]="d" [compact]="true" />
        </section>
      }
    </div>
  `,
  styles: `
    ${P3_STYLES}
    textarea { font-size: 16px; line-height: 1.7; }
    .code { font-family: var(--ecms-font-mono, ui-monospace, monospace); }
    .size { font-variant-numeric: tabular-nums; }
    .size.over { color: var(--ecms-bad); font-weight: 600; }
    .preview { padding: 10px 12px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); min-inline-size: 0; overflow-wrap: anywhere; }
    .preview .sub-title { margin: 0 0 6px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnP3Essay {
  protected readonly TID = LEARN_P3_TID;
  /** each character takes a byte at least: a text longer than this is always over the limit */
  protected readonly charsMax = QUIZ_LIMITS.essayMaxBytes;
  protected readonly maxKb = QUIZ_LIMITS.essayMaxBytes / 1024;

  readonly item = input.required<AttemptItemView>();
  readonly response = input<AnyQuestionResponse | null>(null);
  readonly disabled = input(false);
  readonly changed = output<AnyQuestionResponse | null>();

  protected readonly base = computed(() => `learn-q-${this.item().itemNo}`);
  protected readonly text = signal('');
  protected readonly doc = computed(() => textToEssayDoc(this.text()));
  protected readonly kb = computed(() => Math.ceil((essayBytes(this.doc()) / 1024) * 10) / 10);
  protected readonly problem = computed(() => essayProblem(this.doc()));
  /** once the learner typed, the box is theirs (a saved response never overwrites it) — until the item itself changes */
  private typed = false;
  private shownItem: AttemptItemView | null = null;

  constructor() {
    effect(() => {
      const it = this.item();
      const r = this.response();
      if (it !== this.shownItem) {
        this.shownItem = it;
        this.typed = false;
      }
      if (this.typed) return;
      untracked(() => this.text.set(r && 'doc' in r ? essayText(r.doc) : ''));
    });
  }

  protected write(text: string): void {
    if (this.disabled()) return;
    this.typed = true;
    this.text.set(text ?? '');
    const d = this.doc();
    if (!d) this.changed.emit(null);
    else if (!essayProblem(d)) this.changed.emit({ doc: d });
  }
}

/** One P3 item's taker: numeric, short text, cloze and matching here; ordering and essay in their own components. */
@Component({
  selector: 'ecms-learn-p3-taker',
  imports: [FormsModule, TranslocoDirective, TuiInput, TuiLabel, TuiTextfield, LrnContent, ...I18N_PIPES, LearnP3Ordering, LearnP3Essay],
  template: `
    <div class="p3" *transloco="let t" [attr.data-testid]="TID.taker" [attr.data-type]="item().type">
      @switch (item().type) {
        @case ('numeric') {
          <div class="row" [class.two]="item().unitRequired">
            <tui-textfield>
              <label tuiLabel [attr.for]="base() + '-number'">{{ t('portal.learn.p3.number') }}</label>
              <input tuiInput [id]="base() + '-number'" dir="ltr" inputmode="decimal" autocomplete="off" spellcheck="false" [maxLength]="limits.numberTextMax"
                     [ngModel]="numeric().number" (ngModelChange)="emit(setNumeric({ number: $event }))" [disabled]="disabled()"
                     [attr.aria-describedby]="base() + '-number-hint'" [attr.data-testid]="TID.number" />
            </tui-textfield>
            @if (item().unitRequired) {
              <tui-textfield>
                <label tuiLabel [attr.for]="base() + '-unit'">{{ t('portal.learn.p3.unit') }}</label>
                <input tuiInput [id]="base() + '-unit'" dir="auto" autocomplete="off" spellcheck="false" [maxLength]="limits.unitMax"
                       [ngModel]="numeric().unit" (ngModelChange)="emit(setNumeric({ unit: $event }))" [disabled]="disabled()"
                       [attr.aria-describedby]="base() + '-unit-hint'" [attr.data-testid]="TID.unit" />
              </tui-textfield>
            }
          </div>
          <small class="hint" [id]="base() + '-number-hint'">{{ t('portal.learn.p3.numberHint') }}</small>
          @if (item().unitRequired) {
            <small class="hint" [id]="base() + '-unit-hint'" [attr.data-testid]="TID.unitHint">{{ t('portal.learn.p3.unitHint') }}</small>
          }
        }
        @case ('short_text') {
          <tui-textfield>
            <label tuiLabel [attr.for]="base() + '-text'">{{ t('portal.learn.p3.text') }}</label>
            <input tuiInput [id]="base() + '-text'" dir="auto" autocomplete="off" [maxLength]="limits.textMax"
                   [ngModel]="text()" (ngModelChange)="emit({ text: $event })" [disabled]="disabled()" [attr.data-testid]="TID.text" />
          </tui-textfield>
        }
        @case ('cloze') {
          <p class="hint">{{ t('portal.learn.p3.blanksHint') }}</p>
          <div class="blanks" role="group" [attr.aria-label]="t('portal.learn.p3.blanks')">
            @for (b of blanks(); track b.id) {
              <tui-textfield>
                <label tuiLabel [attr.for]="base() + '-' + b.id">{{ t('portal.learn.p3.blank', { n: (b.n | num) }) }}</label>
                <input tuiInput [id]="base() + '-' + b.id" dir="auto" autocomplete="off" [maxLength]="blankMax"
                       [ngModel]="blank(b.id)" (ngModelChange)="emit(setBlank(b.id, $event))" [disabled]="disabled()"
                       [attr.data-testid]="TID.blank" [attr.data-blank]="b.id" />
              </tui-textfield>
            }
          </div>
        }
        @case ('matching') {
          <p class="hint">{{ t('portal.learn.p3.matchHint') }}</p>
          <ol class="list" role="list">
            @for (p of item().prompts ?? []; track p.id; let i = $index) {
              <li class="prompt">
                <span class="no num" aria-hidden="true">{{ i + 1 | num }}</span>
                <ecms-lrn-content class="doc" [attr.id]="base() + '-' + p.id" [doc]="p.doc" [docMedia]="docMedia()" [compact]="true" />
                <span class="sel-wrap">
                  <label class="sr-only" [attr.for]="base() + '-' + p.id + '-pick'">{{ t('portal.learn.p3.pairFor', { n: (i + 1 | num) }) }}</label>
                  <select class="sel" [id]="base() + '-' + p.id + '-pick'" [attr.aria-describedby]="base() + '-' + p.id"
                          [ngModel]="pair(p.id)" (ngModelChange)="emit(setPair(p.id, $event))" [disabled]="disabled()"
                          [attr.data-testid]="TID.pair" [attr.data-prompt]="p.id">
                    <option value="">{{ t('portal.learn.p3.pick') }}</option>
                    @for (c of item().choices; track c.id; let k = $index) {
                      <option [value]="c.id">{{ optionText(k, c.doc) }}</option>
                    }
                  </select>
                </span>
              </li>
            }
          </ol>
          <h3 class="small sub-title" [id]="base() + '-options'">{{ t('portal.learn.p3.options') }}</h3>
          <ul class="list" role="list" [attr.aria-labelledby]="base() + '-options'">
            @for (c of item().choices; track c.id; let k = $index) {
              <li class="opt" [attr.data-testid]="TID.matchOption" [attr.data-choice]="c.id">
                <span class="letter">{{ letter(k) }}</span>
                <ecms-lrn-content class="doc" [doc]="c.doc" [docMedia]="docMedia()" [compact]="true" />
              </li>
            }
          </ul>
        }
        @case ('ordering') {
          <ecms-learn-p3-ordering [item]="item()" [response]="response()" [docMedia]="docMedia()" [disabled]="disabled()" (changed)="emit($event)" />
        }
        @case ('essay') {
          <ecms-learn-p3-essay [item]="item()" [response]="response()" [disabled]="disabled()" (changed)="emit($event)" />
        }
      }
    </div>
  `,
  styles: P3_STYLES,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnP3Taker {
  protected readonly TID = LEARN_P3_TID;
  protected readonly limits = QUIZ_LIMITS;
  protected readonly blankMax = CLOZE_BLANK_MAX;
  private readonly i18n = inject(I18nService);

  readonly item = input.required<AttemptItemView>();
  readonly response = input<AnyQuestionResponse | null>(null);
  readonly docMedia = input<LrnDocMedia | null>(null);
  readonly disabled = input(false);
  /** the item's whole new response (null clears it) */
  readonly changed = output<AnyQuestionResponse | null>();

  protected readonly base = computed(() => `learn-q-${this.item().itemNo}`);
  protected readonly numeric = computed(() => numericOf(this.response()));
  protected readonly text = computed(() => textOf(this.response()));
  protected readonly blanks = computed(() => clozeBlanks(this.item().stem));

  protected emit(r: AnyQuestionResponse | null): void {
    if (!this.disabled()) this.changed.emit(r);
  }

  protected setNumeric(patch: { number?: string; unit?: string }): AnyQuestionResponse {
    return setNumeric(this.response(), patch);
  }

  protected blank(id: string): string {
    return blankOf(this.response(), id);
  }

  protected setBlank(id: string, text: string): AnyQuestionResponse {
    return setBlank(this.response(), id, text);
  }

  protected pair(prompt: string): string {
    return pairOf(this.response(), prompt);
  }

  protected setPair(prompt: string, choice: string): AnyQuestionResponse {
    return setPair(this.response(), prompt, choice ?? '');
  }

  protected letter(i: number): string {
    return CHOICE_LETTERS[this.i18n.lang()][i] ?? String(i + 1);
  }

  /** An option in the select: its letter, and its words when it is plain text (a formula or a picture stays the letter). */
  protected optionText(i: number, doc: LrnDoc): string {
    const words = lrnDocFormulas(doc).length || lrnDocMediaIds(doc).length ? '' : docPreview(doc, 48);
    return words ? `${this.letter(i)} — ${words}` : this.letter(i);
  }
}
