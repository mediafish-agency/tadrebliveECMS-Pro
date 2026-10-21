import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { LEARN_TID, type AttemptReview, type QuestionAnswer, type QuestionResponse } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { LrnContent } from '../../../shared/learning-content';
import { LearnApi } from './learn-api';
import { LearnLoad } from './learn-load';
import { CHOICE_LETTERS, isPicked } from './learn-model';
import { LEARN_STYLES, LearnBack, LearnProblemView } from './learn-ui';

/**
 * OWNER: L-W3. /portal/learn/s/:id/a/:attemptId/review — an attempt as the quiz's review mode allows (the API decides;
 * this page draws what it gets): `none` nothing but that it was submitted; `score` the score; `answers_after_submit`
 * each question with the learner's answer marked right or wrong; `full_after_close` once the quiz closed, also the
 * right answers and the explanations (before that, the score only).
 */
@Component({
  selector: 'ecms-learn-review',
  imports: [TranslocoDirective, TuiIcon, TuiSkeleton, LrnContent, LearnBack, LearnProblemView, ...I18N_PIPES],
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
              <article class="card item" [attr.data-testid]="TID.review.item" [attr.data-correct]="it.correct">
                <header class="item-head">
                  <span class="qno">{{ t('portal.learn.attempt.question', { i: (it.itemNo | num), n: (r.items.length | num) }) }}</span>
                  @if (it.correct === true) { <span class="pill ok"><tui-icon icon="@tui.check" aria-hidden="true" />{{ t('portal.learn.review.right') }}</span> }
                  @else if (it.correct === false) { <span class="pill warn"><tui-icon icon="@tui.x" aria-hidden="true" />{{ t('portal.learn.review.wrong') }}</span> }
                  @else if (it.correct === null) { <span class="pill">{{ t('portal.learn.review.unanswered') }}</span> }
                </header>
                <ecms-lrn-content [doc]="it.stem" [docMedia]="r.docMedia" />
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
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnReviewPage {
  protected readonly TID = LEARN_TID;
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

  protected mine(r: QuestionResponse | null, choice: string | boolean): boolean {
    return isPicked(r, choice);
  }

  protected isKey(a: QuestionAnswer | undefined, choice: string | boolean): boolean {
    if (!a) return false;
    return 'value' in a ? a.value === choice : typeof choice === 'string' && a.correct.includes(choice);
  }

  protected letter(i: number): string {
    return CHOICE_LETTERS[this.i18n.lang()][i] ?? String(i + 1);
  }
}
