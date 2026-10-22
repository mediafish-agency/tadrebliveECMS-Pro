import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { LEARN_TID, type AnyQuestionAnswer, type AnyQuestionResponse, type AnyQuestionType, type AttemptReview } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LrnContent } from '../../../shared/learning-content';
import { LearnApi } from './learn-api';
import { LearnLoad } from './learn-load';
import { CHOICE_LETTERS, isAnswered, isP3Type, isPicked } from './learn-model';
import { LearnP3Review } from './learn-p3-review';
import { LEARN_P3_TID } from './learn-p3-tids';
import { LEARN_STYLES, LearnBack, LearnProblemView } from './learn-ui';

type ReviewItem = AttemptReview['items'][number];

/**
 * OWNER: L-W3. /portal/learn/s/:id/a/:attemptId/review — an attempt as the quiz's review mode allows (the API decides;
 * this page draws what it gets): `none` nothing but that it was submitted; `score` the score; `answers_after_submit`
 * each question with the learner's answer marked right or wrong; `full_after_close` once the quiz closed, also the
 * right answers and the explanations (before that, the score only).
 * L-T (Phase 9b quiz2): a P3 item draws its answer (and, in the full review, its key) with learn-p3-review.ts; an essay
 * says «بانتظار التصحيح» until graded; a graded item shows «درجة المدرس: 4 من 5» and the grader's note.
 */
@Component({
  selector: 'ecms-learn-review',
  imports: [TranslocoDirective, TuiIcon, TuiSkeleton, LrnContent, LearnBack, LearnP3Review, LearnProblemView, ...I18N_PIPES],
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.review.page" [attr.data-review]="load.data()?.review">
      <ecms-learn-back [link]="['/portal/learn/s', studentId()]" [label]="t('portal.learn.myCourses')" />
      @switch (load.state()) {
        @case ('loading') {
          <div class="page" aria-busy="true" [attr.aria-label]="t('portal.loading')">
            <span class="sk sk-title" [tuiSkeleton]="true"></span><span class="sk sk-card" [tuiSkeleton]="true"></span>
          </div>
        }
        @case ('failed') {
          <ecms-learn-problem [problem]="load.problem()" [back]="['/portal/learn/s', studentId()]" (retry)="reload()" />
        }
        @default {
          @if (load.data(); as r) {
            <header class="head">
              <h1>{{ t('portal.learn.review.title') }}</h1>
              @if (r.score !== undefined && r.maxScore !== undefined) {
                <p class="sub score" [attr.data-testid]="TID.review.score">{{ t('portal.learn.quiz.score', { score: (r.score | num), max: (r.maxScore | num) }) }}</p>
              }
            </header>
            @if (!r.items.length) {
              <p class="note info"><tui-icon icon="@tui.info" />{{ t('portal.learn.review.only.' + r.review) }}</p>
            }
            @for (it of r.items; track it.itemNo) {
              <article class="card item" [attr.data-testid]="TID.review.item" [attr.data-correct]="it.correct" [attr.data-type]="it.type">
                <header class="item-head">
                  <span class="qno">{{ t('portal.learn.attempt.question', { i: (it.itemNo | num), n: (r.items.length | num) }) }}</span>
                  @if (it.type === 'essay') {
                    @if (graded(it)) { <span class="pill info"><tui-icon icon="@tui.clipboard-check" aria-hidden="true" />{{ t('portal.learn.p3.graded') }}</span> }
                    @else if (hasAnswer(it)) {
                      <span class="pill warn" [attr.data-testid]="P3TID.review.pending"><tui-icon icon="@tui.hourglass" aria-hidden="true" />{{ t('portal.learn.p3.pending') }}</span>
                    } @else { <span class="pill">{{ t('portal.learn.review.unanswered') }}</span> }
                  } @else if (it.correct === true) { <span class="pill ok"><tui-icon icon="@tui.check" aria-hidden="true" />{{ t('portal.learn.review.right') }}</span> }
                  @else if (it.correct === false) { <span class="pill warn"><tui-icon icon="@tui.x" aria-hidden="true" />{{ t('portal.learn.review.wrong') }}</span> }
                  @else if (it.correct === null) { <span class="pill">{{ t('portal.learn.review.unanswered') }}</span> }
                </header>
                <ecms-lrn-content [doc]="it.stem" [docMedia]="r.docMedia" />
                @if (isP3(it.type)) {
                  <ecms-learn-p3-review [item]="it" [docMedia]="r.docMedia" />
                } @else {
                  <ul class="choices" role="list">
                    @if (it.type === 'true_false') {
                      @for (b of [true, false]; track b) {
                        <li class="choice" [class.mine]="mine(it.response, b)" [class.key]="isKey(it.answer, b)">
                          <span class="choice-text">{{ t(b ? 'portal.learn.attempt.true' : 'portal.learn.attempt.false') }}</span>
                          <span class="tags">
                            @if (mine(it.response, b)) { <span class="tag">{{ t('portal.learn.review.yourAnswer') }}</span> }
                            @if (isKey(it.answer, b)) { <span class="tag key-tag">{{ t('portal.learn.review.rightAnswer') }}</span> }
                          </span>
                        </li>
                      }
                    } @else {
                      @for (c of it.choices; track c.id; let i = $index) {
                        <li class="choice" [class.mine]="mine(it.response, c.id)" [class.key]="isKey(it.answer, c.id)">
                          <span class="letter" aria-hidden="true">{{ letter(i) }}</span>
                          <ecms-lrn-content class="choice-text" [doc]="c.doc" [docMedia]="r.docMedia" [compact]="true" />
                          <span class="tags">
                            @if (mine(it.response, c.id)) { <span class="tag">{{ t('portal.learn.review.yourAnswer') }}</span> }
                            @if (isKey(it.answer, c.id)) { <span class="tag key-tag">{{ t('portal.learn.review.rightAnswer') }}</span> }
                          </span>
                        </li>
                      }
                    }
                  </ul>
                }
                @if (graded(it)) {
                  <p class="grade" [attr.data-testid]="P3TID.review.grade">
                    <tui-icon icon="@tui.clipboard-check" aria-hidden="true" />
                    @if (pointsOf(it); as max) { {{ t('portal.learn.p3.grade', { score: (it.manualScore | num), max: (max | num) }) }} }
                    @else { {{ t('portal.learn.p3.gradeOnly', { score: (it.manualScore | num) }) }} }
                  </p>
                }
                @if (it.feedback) {
                  <section class="feedback" [attr.aria-labelledby]="'learn-r-' + it.itemNo + '-feedback'" [attr.data-testid]="P3TID.review.feedback">
                    <h2 class="small" [id]="'learn-r-' + it.itemNo + '-feedback'">{{ t('portal.learn.p3.feedback') }}</h2>
                    <p dir="auto">{{ it.feedback }}</p>
                  </section>
                }
                @if (it.explanation) {
                  <section class="explain" [attr.aria-label]="t('portal.learn.review.explanation')">
                    <h2 class="small">{{ t('portal.learn.review.explanation') }}</h2>
                    <ecms-lrn-content [doc]="it.explanation" [docMedia]="r.docMedia" [compact]="true" />
                  </section>
                }
              </article>
            }
          }
        }
      }
    </section>
  `,
  styles: `
    ${LEARN_STYLES}
    .score { font-size: 18px; font-weight: 700; color: var(--ecms-text); }
    .item { display: flex; flex-direction: column; gap: 12px; }
    .item-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
    .qno { font-weight: 700; color: var(--ecms-text-2); font-size: 14px; }
    .choices { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .choice { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; min-block-size: 48px; padding: 8px 14px; box-sizing: border-box;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .choice.mine { border-color: var(--ecms-text-2); }
    .choice.key { border-color: var(--ecms-ok); background: var(--ecms-ok-bg); }
    .letter { flex: none; font-weight: 700; min-inline-size: 1.2em; text-align: center; }
    .choice-text { flex: 1 1 160px; min-inline-size: 0; }
    .tags { display: flex; gap: 4px; flex-wrap: wrap; }
    .tag { padding: 0 8px; border-radius: 999px; font-size: 12px; font-weight: 600; line-height: 20px; background: var(--ecms-surface-2); color: var(--ecms-text); }
    .key-tag { background: var(--ecms-surface); color: var(--ecms-ok); }
    .explain { padding: 10px 12px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .explain h2 { margin: 0 0 4px; font-weight: 700; }
    .grade { display: flex; align-items: center; gap: 6px; margin: 0; font-weight: 700; color: var(--ecms-info); tui-icon { flex: none; font-size: 18px; } }
    .feedback { padding: 10px 12px; border-radius: var(--ecms-radius-m); background: var(--ecms-info-bg); color: var(--ecms-text); }
    .feedback h2 { margin: 0 0 4px; font-weight: 700; color: var(--ecms-info); }
    .feedback p { margin: 0; line-height: 1.7; white-space: pre-line; overflow-wrap: anywhere; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnReviewPage {
  protected readonly TID = LEARN_TID;
  protected readonly P3TID = LEARN_P3_TID;
  private readonly api = inject(LearnApi);
  private readonly i18n = inject(I18nService);

  readonly id = input.required<string>();
  readonly attemptIdParam = input.required<string>({ alias: 'attemptId' });
  protected readonly studentId = computed(() => Number(this.id()));
  protected readonly load = new LearnLoad<AttemptReview>();

  constructor() {
    effect(() => {
      const sid = this.studentId();
      const aid = Number(this.attemptIdParam());
      this.i18n.lang();
      untracked(() => void this.load.run(() => this.api.review(sid, aid)));
    });
  }

  protected reload(): void {
    void this.load.run(() => this.api.review(this.studentId(), Number(this.attemptIdParam())));
  }

  protected mine(r: AnyQuestionResponse | null, choice: string | boolean): boolean {
    return isPicked(r, choice);
  }

  protected isKey(a: AnyQuestionAnswer | undefined, choice: string | boolean): boolean {
    if (!a) return false;
    if ('value' in a) return a.value === choice;
    return 'correct' in a && typeof choice === 'string' && a.correct.includes(choice);
  }

  protected isP3(type: AnyQuestionType): boolean {
    return isP3Type(type);
  }

  protected hasAnswer(it: ReviewItem): boolean {
    return isAnswered(it.response);
  }

  /** A grader's score is there (any type may be graded by hand; an essay always is). */
  protected graded(it: ReviewItem): boolean {
    return typeof it.manualScore === 'number';
  }

  /**
   * The item's points, when the review carries them (AttemptReview does not yet: «درجة المدرس: 4» alone then; with
   * `points` on the item, «4 من 5»).
   */
  protected pointsOf(it: ReviewItem): number | null {
    const p = (it as ReviewItem & { points?: unknown }).points;
    return typeof p === 'number' && p > 0 ? p : null;
  }

  protected letter(i: number): string {
    return CHOICE_LETTERS[this.i18n.lang()][i] ?? String(i + 1);
  }
}
