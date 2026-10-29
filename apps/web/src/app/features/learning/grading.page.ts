import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiBadge } from '@taiga-ui/kit';
import type { LrnGradingQueueRow } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { PageHeader } from '../../core/ui/page-header';
import { LEARNING_SCOPE } from './learning.scope';
import { LearningQuizApi } from './quiz-api';
import { LRN_Q2_TID } from './quiz2-tids';
import { LrnBackLink } from './ui/back-link';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

/**
 * OWNER: L-T (Phase 9b quiz2). /learning/grading (?quizId) «التصحيح» (quiz:grade; a teacher-limited grader's own
 * quizzes): the attempts waiting for a grader — an answered essay without a score — oldest submission first, with how
 * many answers wait; each opens the attempt in «المحاولات والتصحيح», where every item is graded one by one.
 */
@Component({
  selector: 'ecms-learning-grading-page',
  imports: [RouterLink, TranslocoPipe, TuiBadge, TuiIcon, TuiLoader, AppDatePipe, PageHeader, LrnBackLink],
  providers: [LEARNING_SCOPE],
  styles: [LRN_FORM_STYLES, `
    ul.rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .row { display: flex; flex-wrap: wrap; gap: 4px var(--ecms-space-3); align-items: center; text-decoration: none; color: inherit; }
    .row:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .row .name { flex: 1 1 180px; font-weight: 600; }
    .meta { font: var(--ecms-font-caption); color: var(--ecms-text-2); display: flex; flex-wrap: wrap; gap: 4px var(--ecms-space-3); }
  `],
  template: `
    <div class="page enter" [attr.data-testid]="Q2.grading.page">
      <ecms-lrn-back [link]="quizId ? ['/learning/quizzes', quizId] : ['/learning/quizzes']" [label]="(quizId ? 'learning.attempts.back' : 'learning.quiz.back') | transloco" />
      <ecms-page-header [title]="'learning.grading.title' | transloco" [pinnable]="false" />
      <p class="hint" [attr.data-testid]="Q2.grading.hint">{{ 'learning.grading.hint' | transloco }}</p>
      @if (rows() === null) {
        <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
      } @else if (!rows()!.length) {
        <div class="card" [attr.data-testid]="Q2.grading.empty"><p class="hint"><tui-icon icon="@tui.circle-check" /> {{ 'learning.grading.empty' | transloco }}</p></div>
      } @else {
        <ul class="rows" [attr.aria-label]="'learning.grading.title' | transloco">
          @for (r of rows(); track r.attemptId) {
            <li>
              <a class="card row" [routerLink]="['/learning/quizzes', r.quizId, 'attempts']" [queryParams]="{ attempt: r.attemptId }" [attr.data-testid]="Q2.grading.row">
                <span class="name">{{ r.student.name }} <bdi dir="ltr" class="hint">{{ r.student.code }}</bdi></span>
                <span tuiBadge size="s" appearance="info">{{ 'learning.grading.pending' | transloco: { n: r.pending } }}</span>
                <span class="meta">
                  <span dir="auto">{{ i18n.l(r.quizTitle) }}</span>
                  @if (r.submittedAt) { <span>{{ r.submittedAt | appDate: 'datetime' }}</span> }
                </span>
              </a>
            </li>
          }
        </ul>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningGradingPage {
  protected readonly Q2 = LRN_Q2_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningQuizApi);
  private readonly toast = inject(Toast);
  protected readonly quizId = Number(inject(ActivatedRoute).snapshot.queryParamMap.get('quizId')) || null;
  protected readonly rows = signal<LrnGradingQueueRow[] | null>(null);

  constructor() {
    this.api.gradingQueue(this.quizId).then((r) => this.rows.set(r), (e) => {
      this.rows.set([]);
      this.toast.error(e);
    });
  }
}
