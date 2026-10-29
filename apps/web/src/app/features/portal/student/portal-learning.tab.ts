import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiProgress, TuiSkeleton } from '@taiga-ui/kit';
import { LEARN_TID, TID as APP_TID, type LearnSummary } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LearnApi } from '../learn/learn-api';
import { LearnLoad } from '../learn/learn-load';
import { LearnNotice } from '../learn/learn-notice';
import { LearnState } from '../learn/learn-state';
import { LearnProblemView } from '../learn/learn-ui';
import { SECTION_STYLES } from './section-styles';

/**
 * OWNER: L-W3. The guardian's «التعلّم» tab of /portal/s/:id (?tab=learning; docs/PHASE9-LMS-PLAN.md §9.2): the
 * student's courses with their progress and last activity, and the quiz results (score, date) — never a lesson's
 * content (LEARN_PATHS.student(id).summary, the FOLLOW scope). «إشعار خصوصية التعلّم» first, here too, until accepted.
 * The «المنصة التعليمية» tab stays for the external learning platform.
 */
@Component({
  selector: 'ecms-portal-learning-tab',
  imports: [TranslocoDirective, TuiIcon, TuiProgress, TuiSkeleton, LearnNotice, LearnProblemView, ...I18N_PIPES],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.guardianTab">
      @if (state.noticeRequired()) {
        <ecms-learn-notice [level]="2" (declined)="toOverview()" />
      } @else if (state.state() === 'failed' && !state.me()) {
        <ecms-learn-problem [problem]="state.problem()" (retry)="state.load(true)" />
      } @else {
        @switch (load.state()) {
          @case ('loading') {
            <div class="box rows" aria-busy="true">@for (i of [0, 1]; track i) { <span class="sk sk-row" [tuiSkeleton]="true"></span> }</div>
          }
          @case ('failed') { <ecms-learn-problem [problem]="load.problem()" (retry)="reload()" /> }
          @default {
            @if (load.data(); as s) {
              <div class="panel-head" [attr.data-testid]="PTID.panelHead"><h2>{{ t('portal.learn.guardian.courses') }}</h2>
                <span class="count">{{ t('portal.learn.guardian.coursesCount', { n: (s.courses.length | num) }) }}</span></div>
              @if (s.courses.length) {
                <ul class="box rows" role="list">
                  @for (c of s.courses; track c.courseId) {
                    <li class="row course" [attr.data-testid]="TID.guardian.course">
                      <div class="row-main">
                        <span class="row-title">{{ c.title | l }}</span>
                        <span class="row-sub">
                          <span>{{ t('portal.learn.guardian.lessonsDone', { done: (c.completedLessons | num), n: (c.lessons | num) }) }}</span>
                          @if (c.lastActivityAt) { <span>{{ t('portal.learn.guardian.last', { date: (c.lastActivityAt | appDate) }) }}</span> }
                          @else { <span>{{ t('portal.learn.guardian.notStarted') }}</span> }
                        </span>
                        <progress tuiProgressBar size="xs" max="100" [value]="c.progressPct" [attr.aria-label]="t('portal.learn.progress', { n: (c.progressPct | num: 0 : 'percent') })"></progress>
                      </div>
                      <div class="row-end"><span class="num pct">{{ c.progressPct | num: 0 : 'percent' }}</span></div>
                    </li>
                  }
                </ul>
              } @else {
                <div class="box empty"><tui-icon icon="@tui.book-open" /><strong>{{ t('portal.learn.guardian.noCourses') }}</strong></div>
              }

              <div class="panel-head" [attr.data-testid]="PTID.panelHead"><h2>{{ t('portal.learn.guardian.quizzes') }}</h2></div>
              @if (s.quizzes.length) {
                <ul class="box rows" role="list">
                  @for (q of s.quizzes; track q.quizId + '-' + q.submittedAt) {
                    <li class="row" [attr.data-testid]="TID.guardian.quiz">
                      <div class="row-main">
                        <span class="row-title">{{ q.title | l }}</span>
                        <span class="row-sub"><span>{{ q.submittedAt | appDate: 'datetime' }}</span></span>
                      </div>
                      <div class="row-end">
                        @if (q.score !== undefined && q.maxScore !== undefined) {
                          <span class="chip plain tone-info num">{{ t('portal.learn.quiz.score', { score: (q.score | num), max: (q.maxScore | num) }) }}</span>
                        } @else {
                          <span class="chip plain tone-muted">{{ t('portal.learn.guardian.submitted') }}</span>
                        }
                      </div>
                    </li>
                  }
                </ul>
              } @else {
                <div class="box empty"><tui-icon icon="@tui.list-checks" /><strong>{{ t('portal.learn.guardian.noQuizzes') }}</strong></div>
              }
            }
          }
        }
      }
    </div>
  `,
  styles: [SECTION_STYLES, `
    .course .row-main { gap: 4px; }
    .course progress { inline-size: 100%; max-inline-size: 320px; margin-block-start: 4px; color: var(--portal-primary, var(--ecms-ink)); }
    .pct { font-weight: 700; }
    .row-title { white-space: normal; overflow-wrap: anywhere; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalLearningTab {
  protected readonly TID = LEARN_TID;
  /** the portal's shared tab ids («الجولة الإرشادية»: the tab's heading rows) */
  protected readonly PTID = APP_TID.portal;
  protected readonly state = inject(LearnState);
  private readonly api = inject(LearnApi);
  private readonly i18n = inject(I18nService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly studentId = input.required<number>();
  protected readonly load = new LearnLoad<LearnSummary>();
  /** the summary is asked for once the addendum is accepted */
  private readonly ready = computed(() => !!this.state.me() && !this.state.noticeRequired());

  constructor() {
    effect(() => {
      this.i18n.lang();
      untracked(() => void this.state.load());
    });
    effect(() => {
      const id = this.studentId();
      this.i18n.lang();
      if (!this.ready()) return;
      untracked(() => void this.load.run(() => this.api.summary(id)));
    });
  }

  protected reload(): void {
    void this.load.run(() => this.api.summary(this.studentId()));
  }

  /** «ليس الآن» on the notice: back to the overview tab */
  protected toOverview(): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }
}
