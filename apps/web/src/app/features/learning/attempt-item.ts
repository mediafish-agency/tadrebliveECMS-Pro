import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiTextarea } from '@taiga-ui/kit';
import {
  ANSWER_LETTERS, MANUAL_QUESTION_TYPES, lrnDocBlanks,
  type AnyQuestionAnswer, type AnyQuestionResponse, type LrnAttemptDetailDto, type LrnDoc, type LrnDocMedia,
} from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { LrnContent } from '../../shared/learning-content/lrn-content';
import { LRN_Q2_TID } from './quiz2-tids';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

export type AttemptItem = LrnAttemptDetailDto['items'][number];

/** A grade a grader saves for one item. */
export interface ItemGrade {
  itemNo: number;
  manualScore: number | null;
  feedback: string | null;
}

const num = (n: number): string => String(Math.round(n * 1e6) / 1e6);

/** numeric's key in words: «9.8 ± 0.1» / «3 ± 5%», «أو» between them (the units apart: numericUnits). */
export function numericKeyText(a: AnyQuestionAnswer, or: string): string {
  if (!('numeric' in a)) return '';
  return a.numeric.map((k) => (k.tolerance > 0 ? `${num(k.value)} ± ${k.mode === 'rel' ? `${num(k.tolerance * 100)}%` : num(k.tolerance)}` : num(k.value))).join(or);
}

/** numeric's accepted units («م/ث²، m/s²»), '' without. */
export const numericUnits = (a: AnyQuestionAnswer): string => ('numeric' in a && a.unit?.accepted.length ? a.unit.accepted.join('، ') : '');

/**
 * OWNER: L-T (Phase 9b quiz2). One item of an attempt as the grader sees it (the staff's detail: stored ids, the key
 * the item was scored against): the stem, the student's answer against the key for every type — choices, true / false,
 * a number with its unit, a short answer, each blank, each prompt's pair, the order, an essay — the verdict and the
 * points; and the grade form: an essay always, any other item on request («تعديل الدرجة»), 0 … the item's points, a
 * note for the student, who graded and when.
 */
@Component({
  selector: 'ecms-lrn-attempt-item',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiInput, TuiLabel, TuiTextarea, TuiTextfield, AppDatePipe, LrnContent],
  styles: [LRN_FORM_STYLES, `
    :host { display: block; padding-block: var(--ecms-space-3); border-block-end: 1px solid var(--ecms-border); }
    :host(:last-child) { border-block-end: 0; }
    .q { display: flex; flex-wrap: wrap; gap: 4px var(--ecms-space-2); align-items: baseline; }
    .q > ecms-lrn-content { flex: 1 1 200px; min-inline-size: 0; }
    .verdict { margin-inline-start: auto; font: var(--ecms-font-label); }
    .verdict.ok { color: var(--ecms-ok); } .verdict.bad { color: var(--ecms-bad); } .verdict.wait { color: var(--ecms-warn); }
    .choices { list-style: none; margin: var(--ecms-space-2) 0 0; padding: 0; display: grid; gap: 4px; }
    .choices li { display: flex; gap: var(--ecms-space-2); align-items: flex-start; padding: 4px var(--ecms-space-2); border-radius: var(--ecms-radius-s); }
    .choices li.key { background: var(--ecms-ok-bg); }
    .choices li.chosen { outline: 2px solid var(--ecms-info); }
    .kv { margin: var(--ecms-space-2) 0 0; display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px var(--ecms-space-3); font: var(--ecms-font-label); }
    .kv dt { color: var(--ecms-text-2); }
    .kv dd { margin: 0; overflow-wrap: anywhere; }
    .essay { margin-block-start: var(--ecms-space-2); padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .grade { margin-block-start: var(--ecms-space-3); display: grid; grid-template-columns: minmax(0, 160px) minmax(0, 1fr); gap: var(--ecms-space-2); align-items: start; }
    .grade .actions { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); align-items: center; }
    @media (max-width: 599.98px) { .grade { grid-template-columns: minmax(0, 1fr); } }
  `],
  template: `
    @let it = item();
    <div [attr.data-testid]="Q2.attempts.item" [attr.data-type]="it.type" [attr.data-item]="it.itemNo">
      <div class="q">
        <strong>{{ it.itemNo }}.</strong>
        <ecms-lrn-content [doc]="it.stem" [docMedia]="docMedia()" [compact]="true" />
        <span class="verdict" [class.ok]="it.correct === true" [class.bad]="it.correct === false" [class.wait]="waiting()">
          {{ verdict() | transloco }} · <bdi dir="ltr">{{ it.manualScore ?? it.score }} / {{ it.points }}</bdi>
        </span>
      </div>
      @switch (it.type) {
        @case ('true_false') {
          <p class="hint">{{ 'learning.attempts.tf' | transloco: { answer: tfText(it.answer), response: tfResponse(it.response) } }}</p>
        }
        @case ('numeric') {
          <dl class="kv">
            <dt>{{ 'learning.attempts.p3.response' | transloco }}</dt><dd><bdi dir="ltr">{{ numberOf(it.response) }}</bdi>@if (unitOf(it.response); as u) { <bdi dir="auto">{{ u }}</bdi> }</dd>
            <dt>{{ 'learning.attempts.key' | transloco }}</dt><dd><bdi dir="ltr">{{ numericKey(it.answer) }}</bdi>
              @if (units(it.answer); as u) { · <bdi dir="auto">{{ u }}</bdi> }</dd>
          </dl>
        }
        @case ('short_text') {
          <dl class="kv">
            <dt>{{ 'learning.attempts.p3.response' | transloco }}</dt><dd dir="auto">{{ textOf(it.response) || ('learning.attempts.unanswered' | transloco) }}</dd>
            <dt>{{ 'learning.attempts.p3.accepted' | transloco }}</dt><dd dir="auto">{{ textsOf(it.answer) }}</dd>
          </dl>
        }
        @case ('cloze') {
          <dl class="kv">
            @for (b of blanks(); track b; let n = $index) {
              <dt>{{ 'learning.question.cloze.blank' | transloco: { n: n + 1 } }}</dt>
              <dd dir="auto">{{ blankOf(it.response, b) || '—' }} · <span class="hint">{{ 'learning.attempts.p3.accepted' | transloco }}: {{ blankKey(it.answer, b) }}</span></dd>
            }
          </dl>
        }
        @case ('matching') {
          <ul class="choices">
            @for (p of it.prompts ?? []; track p.id; let i = $index) {
              <li [class.key]="pairOf(it.response, p.id) === pairOf(it.answer, p.id)">
                <strong>{{ i + 1 }}.</strong><ecms-lrn-content [doc]="p.doc" [docMedia]="docMedia()" [compact]="true" />
                <span class="hint">→ {{ letterOf(pairOf(it.response, p.id)) }} · {{ 'learning.attempts.key' | transloco }}: {{ letterOf(pairOf(it.answer, p.id)) }}</span>
              </li>
            }
          </ul>
          <ul class="choices">
            @for (c of it.choices; track c.id; let i = $index) { <li><strong>{{ letter(i) }})</strong><ecms-lrn-content [doc]="c.doc" [docMedia]="docMedia()" [compact]="true" /></li> }
          </ul>
        }
        @case ('ordering') {
          <dl class="kv">
            <dt>{{ 'learning.attempts.p3.order' | transloco }}</dt><dd>{{ orderText(it.response) || ('learning.attempts.unanswered' | transloco) }}</dd>
            <dt>{{ 'learning.attempts.key' | transloco }}</dt><dd>{{ orderText(it.answer) }}</dd>
          </dl>
          <ul class="choices">
            @for (c of it.choices; track c.id; let i = $index) { <li><strong>{{ letter(i) }})</strong><ecms-lrn-content [doc]="c.doc" [docMedia]="docMedia()" [compact]="true" /></li> }
          </ul>
        }
        @case ('essay') {
          @if (essayDoc(it.response); as d) { <div class="essay"><ecms-lrn-content [doc]="d" [docMedia]="docMedia()" [compact]="true" /></div> }
          @else { <p class="hint">{{ 'learning.attempts.unanswered' | transloco }}</p> }
          @if (guideOf(it.answer); as g) {
            <details><summary class="hint">{{ 'learning.question.essay.guide' | transloco }}</summary><ecms-lrn-content [doc]="g" [docMedia]="docMedia()" [compact]="true" /></details>
          }
        }
        @default {
          <ul class="choices">
            @for (c of it.choices; track c.id; let i = $index) {
              <li [class.key]="isKey(it.answer, c.id)" [class.chosen]="chose(it.response, c.id)">
                <strong>{{ letter(i) }})</strong><ecms-lrn-content [doc]="c.doc" [docMedia]="docMedia()" [compact]="true" />
                @if (chose(it.response, c.id)) { <span class="sr-only">{{ 'learning.attempts.chosen' | transloco }}</span> }
                @if (isKey(it.answer, c.id)) { <span class="sr-only">{{ 'learning.attempts.key' | transloco }}</span> }
              </li>
            }
          </ul>
        }
      }
      @if (it.gradedAt) {
        <p class="hint">{{ 'learning.attempts.p3.gradedBy' | transloco: { name: it.gradedBy ?? '—' } }} · {{ it.gradedAt | appDate: 'datetime' }}</p>
      }
      @if (canGrade()) {
        @if (open()) {
          <div class="grade">
            <tui-textfield>
              <label tuiLabel [for]="'lrn-grade-' + it.itemNo">{{ 'learning.attempts.p3.score' | transloco: { max: it.points } }}</label>
              <input tuiInput [id]="'lrn-grade-' + it.itemNo" dir="ltr" inputmode="decimal" [ngModel]="score()" (ngModelChange)="score.set($event)" [attr.data-testid]="Q2.attempts.gradeScore" />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel [for]="'lrn-feedback-' + it.itemNo">{{ 'learning.attempts.p3.feedback' | transloco }}</label>
              <textarea tuiTextarea [id]="'lrn-feedback-' + it.itemNo" dir="auto" [min]="1" [max]="4" maxlength="1000" [ngModel]="feedback()" (ngModelChange)="feedback.set($event)"
                        [attr.data-testid]="Q2.attempts.gradeFeedback"></textarea>
            </tui-textfield>
            <div class="actions">
              <button tuiButton type="button" size="s" appearance="accent" [loading]="busy()" [disabled]="!valid()" (click)="save()" [attr.data-testid]="Q2.attempts.gradeSave">{{ 'learning.attempts.p3.saveGrade' | transloco }}</button>
              @if (it.manualScore !== null) {
                <button tuiButton type="button" size="s" appearance="flat" [disabled]="busy()" (click)="clear()">{{ 'learning.attempts.p3.clearGrade' | transloco }}</button>
              }
              @if (!manual()) { <button tuiButton type="button" size="s" appearance="flat" (click)="editing.set(false)">{{ 'common.cancel' | transloco }}</button> }
              @if (!valid()) { <small class="hint bad">{{ 'learning.attempts.p3.scoreRange' | transloco: { max: it.points } }}</small> }
            </div>
          </div>
        } @else {
          <button tuiButton type="button" size="xs" appearance="flat" iconStart="@tui.pencil" (click)="editing.set(true)">{{ 'learning.attempts.p3.editGrade' | transloco }}</button>
        }
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnAttemptItemView {
  protected readonly Q2 = LRN_Q2_TID;
  private readonly i18n = inject(I18nService);
  readonly item = input.required<AttemptItem>();
  readonly docMedia = input<LrnDocMedia | null>(null);
  /** the attempt is finalized (grading is possible) */
  readonly canGrade = input(false);
  readonly busy = input(false);
  readonly graded = output<ItemGrade>();

  protected readonly editing = signal(false);
  protected readonly score = signal('');
  protected readonly feedback = signal('');
  protected readonly manual = computed(() => (MANUAL_QUESTION_TYPES as readonly string[]).includes(this.item().type));
  protected readonly open = computed(() => this.manual() || this.editing());
  protected readonly waiting = computed(() => this.manual() && this.item().response !== null && this.item().manualScore === null);
  protected readonly blanks = computed(() => lrnDocBlanks(this.item().stem));
  protected readonly parsed = computed(() => {
    const t = String(this.score() ?? '').trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[٫,]/, '.');
    return t === '' ? null : Number(t);
  });
  protected readonly valid = computed(() => {
    const n = this.parsed();
    return n !== null && Number.isFinite(n) && n >= 0 && n <= this.item().points && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
  });
  protected readonly verdict = computed(() => {
    const it = this.item();
    if (this.waiting()) return 'learning.attempts.p3.waiting';
    if (it.manualScore !== null) return 'learning.attempts.p3.graded';
    return it.correct === null ? 'learning.attempts.unanswered' : it.correct ? 'learning.attempts.right' : 'learning.attempts.wrong';
  });

  constructor() {
    effect(() => {
      const it = this.item();
      this.score.set(it.manualScore === null ? '' : String(it.manualScore));
      this.feedback.set(it.feedback ?? '');
    });
  }

  protected save(): void {
    if (!this.valid()) return;
    this.graded.emit({ itemNo: this.item().itemNo, manualScore: this.parsed(), feedback: this.feedback().trim() || null });
    this.editing.set(false);
  }

  protected clear(): void {
    this.graded.emit({ itemNo: this.item().itemNo, manualScore: null, feedback: null });
  }

  protected letter(i: number): string {
    return ANSWER_LETTERS[this.i18n.lang()][i] ?? String(i + 1);
  }

  protected letterOf(choiceId: string | null): string {
    if (!choiceId) return '—';
    const i = this.item().choices.findIndex((c) => c.id === choiceId);
    return i < 0 ? '—' : this.letter(i);
  }

  protected isKey(a: AnyQuestionAnswer, id: string): boolean {
    return 'correct' in a && a.correct.includes(id);
  }

  protected chose(r: AnyQuestionResponse | null, id: string): boolean {
    return !!r && (('choice' in r && r.choice === id) || ('choices' in r && r.choices.includes(id)));
  }

  protected tfText(a: AnyQuestionAnswer): string {
    return 'value' in a ? this.i18n.t(a.value ? 'learning.question.true' : 'learning.question.false') : '—';
  }

  protected tfResponse(r: AnyQuestionResponse | null): string {
    return r && 'value' in r ? this.i18n.t(r.value ? 'learning.question.true' : 'learning.question.false') : this.i18n.t('learning.attempts.unanswered');
  }

  protected numberOf(r: AnyQuestionResponse | null): string {
    return r && 'number' in r ? r.number : '—';
  }

  protected unitOf(r: AnyQuestionResponse | null): string {
    return r && 'number' in r ? (r.unit ?? '') : '';
  }

  protected numericKey(a: AnyQuestionAnswer): string {
    return numericKeyText(a, this.i18n.lang() === 'ar' ? ' أو ' : ' or ');
  }

  protected readonly units = numericUnits;

  protected textOf(r: AnyQuestionResponse | null): string {
    return r && 'text' in r ? r.text : '';
  }

  protected textsOf(a: AnyQuestionAnswer): string {
    return 'texts' in a ? a.texts.join(' · ') : '';
  }

  protected blankOf(r: AnyQuestionResponse | null, id: string): string {
    return r && 'blanks' in r ? (r.blanks[id] ?? '') : '';
  }

  protected blankKey(a: AnyQuestionAnswer, id: string): string {
    return 'blanks' in a ? (a.blanks[id]?.texts ?? []).join(' · ') : '';
  }

  protected pairOf(x: AnyQuestionResponse | AnyQuestionAnswer | null, promptId: string): string | null {
    return x && 'pairs' in x ? (x.pairs[promptId] ?? null) : null;
  }

  protected orderText(x: AnyQuestionResponse | AnyQuestionAnswer | null): string {
    return x && 'order' in x ? x.order.map((id, i) => `${i + 1}. ${this.letterOf(id)}`).join('   ') : '';
  }

  protected essayDoc(r: AnyQuestionResponse | null): LrnDoc | null {
    return r && 'doc' in r ? r.doc : null;
  }

  protected guideOf(a: AnyQuestionAnswer): LrnDoc | null {
    return 'manual' in a ? a.guide : null;
  }
}
