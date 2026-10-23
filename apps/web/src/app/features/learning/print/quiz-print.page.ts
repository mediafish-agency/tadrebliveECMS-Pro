import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiSegmented, TuiSwitch } from '@taiga-ui/kit';
import { FormsModule } from '@angular/forms';
import { LRN_TID, lrnDocBlanks, type LrnPrintQuizDto } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LrnContent } from '../../../shared/learning-content/lrn-content';
import { LearningQuizApi } from '../quiz-api';
import { LRN_Q2_TID } from '../quiz2-tids';
import { LEARNING_SCOPE } from '../learning.scope';
import { LRN_FORM_STYLES } from '../ui/lrn-styles';

/**
 * OWNER: L-W2 (P1) · L-T / Q2 (Phase 9b quiz2: the P3 types on paper and the bubble sheet `sheet=1`).
 * /print/learning/quiz/:id?form=A|B&key=1&sheet=1 — an online quiz on paper (docs/PHASE9-LMS-PLAN.md §8.8): the
 * center, the title, the instructions, the time and the points, blanks for the student's name and date, the questions
 * in form A or B's order (the API shuffles with PRINT_FORM_SEEDS; pinned choices stay), each with its points and
 * lettered choices (أ ب ج د / A B C D), formulas by the same renderer as the screens; with «مفتاح الإجابة» a last
 * page of the answer letters. Never prints by itself.
 */
@Component({
  selector: 'ecms-learning-quiz-print',
  imports: [FormsModule, RouterLink, TranslocoPipe, TuiButton, TuiIcon, TuiLoader, TuiSegmented, TuiSwitch, LrnContent],
  providers: [LEARNING_SCOPE],
  styles: [LRN_FORM_STYLES, `
    :host { display: block; background: var(--ecms-canvas); min-block-size: 100dvh; }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-4); }
    .toolbar h1 { margin: 0; font: var(--ecms-font-title); flex: 1 1 200px; }
    .switch { display: inline-flex; align-items: center; gap: var(--ecms-space-2); font: var(--ecms-font-label); }
    .paper { max-inline-size: 210mm; margin: 0 auto var(--ecms-space-6); padding: 14mm 14mm; background: #fff; color: #000; box-sizing: border-box; }
    .head { display: flex; align-items: center; gap: 12px; border-block-end: 2px solid #000; padding-block-end: 8px; margin-block-end: 10px; }
    .head img { block-size: 48px; inline-size: auto; }
    .head h2 { margin: 0; font-size: 15pt; }
    .head .sub { margin: 0; font-size: 10pt; color: #333; }
    .head .form { margin-inline-start: auto; flex: none; white-space: nowrap; font-size: 14pt; font-weight: 700; border: 2px solid #000; padding: 2px 10px; border-radius: 6px; }
    .blanks { display: flex; flex-wrap: wrap; gap: 8px 24px; font-size: 11pt; margin-block-end: 10px; }
    .blanks span { flex: 1 1 220px; border-block-end: 1px dotted #000; padding-block-end: 4px; }
    ol.items { margin: 0; padding: 0; list-style: none; counter-reset: q; }
    .item { break-inside: avoid; padding-block: 8px; border-block-end: 1px solid #ddd; }
    .item .q { display: flex; gap: 8px; align-items: baseline; }
    .item .no { font-weight: 700; flex: none; }
    .item .pts { margin-inline-start: auto; font-size: 9pt; color: #333; flex: none; }
    .choices { list-style: none; margin: 4px 0 0; padding-inline-start: 22px; display: grid; gap: 4px; }
    .choices li { display: flex; gap: 8px; align-items: baseline; }
    .letter { font-weight: 700; flex: none; inline-size: 1.6em; }
    .choices.tf { display: flex; flex-wrap: wrap; gap: 4px 32px; }
    .choices.tf li { align-items: center; }
    .ring { flex: none; inline-size: 12px; block-size: 12px; border: 1.5px solid #000; border-radius: 50%; }
    .answer-line { margin: 8px 22px 0; block-size: 26px; border-block-end: 1px dotted #000; }
    .answer-box { margin: 8px 22px 0; block-size: 120px; border: 1px solid #000; border-radius: 4px; }
    .cloze-lines { list-style: none; margin: 6px 0 0; padding-inline-start: 22px; display: flex; flex-wrap: wrap; gap: 6px 24px; font-size: 11pt; }
    .cloze-lines li { min-inline-size: 160px; border-block-end: 1px dotted #000; }
    .match { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 4px 24px; margin: 4px 0 0; padding-inline-start: 22px; }
    .match ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
    .match li { display: flex; gap: 8px; align-items: baseline; }
    .box { flex: none; inline-size: 22px; block-size: 18px; border: 1px solid #000; }
    .sheet { break-before: page; }
    .sheet h2 { margin: 0 0 8px; font-size: 14pt; }
    .sheet .who { display: flex; flex-wrap: wrap; gap: 8px 24px; margin-block-end: 10px; font-size: 11pt; }
    .sheet .who span { flex: 1 1 200px; border-block-end: 1px dotted #000; }
    .bubbles { column-count: 2; column-gap: 24px; font-size: 11pt; }
    .bubbles .r { display: flex; align-items: center; gap: 6px; break-inside: avoid; padding-block: 3px; }
    .bubbles .n { inline-size: 2em; font-weight: 700; text-align: end; }
    .bubbles .b { display: inline-grid; place-items: center; inline-size: 20px; block-size: 20px; border: 1.5px solid #000; border-radius: 50%; font-size: 9pt; }
    .bubbles .w { font-size: 9pt; color: #333; }
    .key { break-before: page; }
    .key table { border-collapse: collapse; inline-size: 100%; font-size: 11pt; }
    .key th, .key td { border: 1px solid #000; padding: 4px 8px; text-align: center; }
    @media screen and (max-width: 599.98px) { .paper { padding: 20px 16px; } }
    @media print {
      :host { background: #fff; }
      .no-print { display: none !important; }
      .paper { padding: 0; margin: 0; max-inline-size: none; }
    }
  `],
  template: `
    <nav class="toolbar no-print" [attr.aria-label]="'learning.print.quizToolbar' | transloco">
      <h1>{{ 'learning.print.quizTitle' | transloco }}</h1>
      <tui-segmented size="s" [activeItemIndex]="form() === 'A' ? 0 : 1" (activeItemIndexChange)="setForm($event === 0 ? 'A' : 'B')" [attr.aria-label]="'learning.print.form' | transloco">
        <button type="button" [attr.data-testid]="LRN_TID.print.form + '-A'">{{ 'learning.print.formN' | transloco: { f: 'A' } }}</button>
        <button type="button" [attr.data-testid]="LRN_TID.print.form + '-B'">{{ 'learning.print.formN' | transloco: { f: 'B' } }}</button>
      </tui-segmented>
      <label class="switch">
        <input tuiSwitch type="checkbox" [ngModel]="withKey()" (ngModelChange)="setKey(!!$event)" [attr.data-testid]="LRN_TID.print.key" />
        {{ 'learning.print.answerKey' | transloco }}
      </label>
      <label class="switch">
        <input tuiSwitch type="checkbox" [ngModel]="withSheet()" (ngModelChange)="setSheet(!!$event)" [attr.data-testid]="Q2.quiz.printSheet" />
        {{ 'learning.print.bubbleSheet' | transloco }}
      </label>
      <button tuiButton type="button" appearance="accent" iconStart="@tui.printer" [disabled]="!dto()" (click)="print()">{{ 'common.print' | transloco }}</button>
      <a tuiButton appearance="flat" [routerLink]="['/learning/quizzes', id]">{{ 'learning.print.close' | transloco }}</a>
    </nav>
    @if (failed()) {
      <div class="notice bad" role="alert" style="max-inline-size: 720px; margin: auto"><tui-icon icon="@tui.cloud-off" /><span>{{ 'learning.loadFailed' | transloco }}</span></div>
    } @else if (!dto()) {
      <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
    } @else {
      <main class="paper" [attr.data-testid]="LRN_TID.quiz.print + '-paper'">
        <header class="head">
          @if (dto()!.center.logoUrl) { <img [src]="dto()!.center.logoUrl" alt="" /> }
          <div>
            <h2>{{ i18n.l(dto()!.quiz.title) }}</h2>
            <p class="sub">{{ i18n.l(dto()!.center.name) }}
              @if (dto()!.quiz.timeLimitSec) { · {{ 'learning.print.time' | transloco: { n: minutes() } }} }
              · {{ 'learning.print.total' | transloco: { n: dto()!.quiz.totalPoints } }}</p>
          </div>
          <span class="form" [attr.data-testid]="LRN_TID.print.formBadge">{{ 'learning.print.formN' | transloco: { f: dto()!.form } }}</span>
        </header>
        <div class="blanks"><span>{{ 'learning.print.studentName' | transloco }}:</span><span>{{ 'learning.print.date' | transloco }}:</span></div>
        @if (dto()!.quiz.instructions) { <ecms-lrn-content [doc]="dto()!.quiz.instructions" [docMedia]="dto()!.docMedia" [compact]="true" /> }
        <ol class="items">
          @for (it of dto()!.items; track it.no) {
            <li class="item" [attr.data-testid]="LRN_TID.print.item">
              <div class="q">
                <span class="no">{{ it.no }}.</span>
                <ecms-lrn-content [doc]="it.stem" [docMedia]="dto()!.docMedia" [compact]="true" />
                <span class="pts">{{ 'learning.print.points' | transloco: { n: it.points } }}</span>
              </div>
              @switch (it.type) {
                @case ('true_false') {
                  <!-- true / false: the two answers to circle (the API sends no choices for this type) -->
                  <ul class="choices tf">
                    <li><span class="ring" aria-hidden="true"></span>{{ 'learning.question.true' | transloco }}</li>
                    <li><span class="ring" aria-hidden="true"></span>{{ 'learning.question.false' | transloco }}</li>
                  </ul>
                }
                @case ('numeric') { <div class="answer-line"></div> }
                @case ('short_text') { <div class="answer-line"></div> }
                @case ('essay') { <div class="answer-box"></div> }
                @case ('cloze') {
                  <ul class="cloze-lines">@for (b of blanksOf(it.stem); track b; let n = $index) { <li>({{ n + 1 }})</li> }</ul>
                }
                @case ('matching') {
                  <div class="match">
                    <ul>@for (p of it.prompts ?? []; track p.letter) { <li><span class="box" aria-hidden="true"></span><span class="letter">{{ p.letter }}.</span><ecms-lrn-content [doc]="p.doc" [docMedia]="dto()!.docMedia" [compact]="true" /></li> }</ul>
                    <ul>@for (c of it.choices; track c.letter) { <li><span class="letter">{{ c.letter }})</span><ecms-lrn-content [doc]="c.doc" [docMedia]="dto()!.docMedia" [compact]="true" /></li> }</ul>
                  </div>
                }
                @case ('ordering') {
                  <ul class="choices">
                    @for (c of it.choices; track c.letter) { <li><span class="box" aria-hidden="true"></span><span class="letter">{{ c.letter }})</span><ecms-lrn-content [doc]="c.doc" [docMedia]="dto()!.docMedia" [compact]="true" /></li> }
                  </ul>
                }
                @default {
                  <ul class="choices">
                    @for (c of it.choices; track c.letter) {
                      <li><span class="letter">{{ c.letter }})</span><ecms-lrn-content [doc]="c.doc" [docMedia]="dto()!.docMedia" [compact]="true" /></li>
                    }
                  </ul>
                }
              }
            </li>
          }
        </ol>
        @if (dto()!.sheet; as sheet) {
          <section class="sheet" [attr.data-testid]="Q2.print.sheet">
            <h2>{{ 'learning.print.bubbleSheet' | transloco }} — {{ i18n.l(dto()!.quiz.title) }} — {{ 'learning.print.formN' | transloco: { f: dto()!.form } }}</h2>
            <div class="who"><span>{{ 'learning.print.studentName' | transloco }}:</span><span>{{ 'learning.print.studentCode' | transloco }}:</span></div>
            <p class="hint">{{ 'learning.print.bubbleHint' | transloco }}</p>
            <div class="bubbles">
              @for (r of sheet.rows; track r.no) {
                <div class="r" [attr.data-testid]="Q2.print.sheetRow">
                  <span class="n">{{ r.no }}</span>
                  @if (r.bubbles) {
                    @for (l of sheet.letters.slice(0, r.bubbles); track l) { <span class="b">{{ l }}</span> }
                  } @else { <span class="w">{{ 'learning.print.writeOnPaper' | transloco }}</span> }
                </div>
              }
            </div>
          </section>
        }
        @if (dto()!.answerKey; as key) {
          <section class="key" [attr.data-testid]="LRN_TID.print.keyPage">
            <h2>{{ 'learning.print.answerKey' | transloco }} — {{ 'learning.print.formN' | transloco: { f: dto()!.form } }}</h2>
            <table>
              <thead><tr><th scope="col">{{ 'learning.print.question' | transloco }}</th><th scope="col">{{ 'learning.print.answer' | transloco }}</th></tr></thead>
              <tbody>@for (k of key; track k.no) { <tr><td>{{ k.no }}</td><td>{{ k.letters.join('، ') }}</td></tr> }</tbody>
            </table>
          </section>
        }
      </main>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningQuizPrintPage {
  protected readonly LRN_TID = LRN_TID;
  protected readonly Q2 = LRN_Q2_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningQuizApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly id = Number(this.route.snapshot.paramMap.get('id'));
  protected readonly form = signal<'A' | 'B'>(this.route.snapshot.queryParamMap.get('form') === 'B' ? 'B' : 'A');
  protected readonly withKey = signal(this.route.snapshot.queryParamMap.get('key') === '1');
  protected readonly withSheet = signal(this.route.snapshot.queryParamMap.get('sheet') === '1');
  protected readonly blanksOf = lrnDocBlanks;
  protected readonly dto = signal<LrnPrintQuizDto | null>(null);
  protected readonly failed = signal(false);
  protected readonly minutes = computed(() => Math.round((this.dto()?.quiz.timeLimitSec ?? 0) / 60));

  constructor() {
    effect(() => {
      const form = this.form();
      const key = this.withKey();
      const sheet = this.withSheet();
      untracked(() => {
        this.dto.set(null);
        this.api.print(this.id, { form, key, sheet }).then((d) => this.dto.set(d), () => this.failed.set(true));
      });
    });
  }

  private query(): void {
    void this.router.navigate([], { queryParams: { form: this.form(), key: this.withKey() ? 1 : null, sheet: this.withSheet() ? 1 : null }, replaceUrl: true });
  }

  protected setForm(f: 'A' | 'B'): void {
    this.form.set(f);
    this.query();
  }

  protected setKey(on: boolean): void {
    this.withKey.set(on);
    this.query();
  }

  protected setSheet(on: boolean): void {
    this.withSheet.set(on);
    this.query();
  }

  protected print(): void {
    window.print();
  }
}
