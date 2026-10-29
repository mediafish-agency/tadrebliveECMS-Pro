import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { LEARN_TID, type QuizIntro } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LrnContent } from '../../../shared/learning-content';
import { errorCode, type PortalMessage } from '@ecms/client/portal/portal-errors';
import { PortalMessagePipe } from '../ui/portal-message.pipe';
import { LearnApi } from './learn-api';
import { learnMessage } from './learn-errors';
import { LearnLoad } from './learn-load';
import { minutesOf } from './learn-model';
import { LEARN_STYLES, LearnBack, LearnProblemView } from './learn-ui';

/**
 * OWNER: L-W3. /portal/learn/s/:id/q/:quizId — the quiz's intro: its rules in plain words («لديك 20 دقيقة»، «عدد
 * المحاولات: 1 من 2»، the window, what is shown after submitting), the instructions, the previous attempts (their score
 * and review when the quiz shows them), and «بدء الاختبار» / «متابعة المحاولة» — or why not (not open yet, closed, no
 * attempt left).
 */
@Component({
  selector: 'ecms-learn-quiz',
  imports: [
    RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiIcon, TuiSkeleton, LrnContent, LearnBack, LearnProblemView, PortalMessagePipe, ...I18N_PIPES,
  ],
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.quiz.intro">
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
          @if (load.data(); as q) {
            <header class="head">
              <h1>{{ q.title | l }}</h1>
              <p class="sub">{{ t('portal.learn.quiz.kind') }}</p>
            </header>

            <ul class="card rules" role="list" [attr.data-testid]="TID.quiz.rules">
              <li><tui-icon icon="@tui.list-ordered" aria-hidden="true" />{{ t('portal.learn.quiz.questions', { n: (q.questions | num) }) }}</li>
              <li><tui-icon icon="@tui.timer" aria-hidden="true" />
                @if (minutes(q.timeLimitSec); as m) { {{ t('portal.learn.quiz.time', { n: (m | num) }) }} } @else { {{ t('portal.learn.quiz.noTime') }} }
              </li>
              <li><tui-icon icon="@tui.repeat" aria-hidden="true" />{{ t('portal.learn.quiz.attempts', { used: (q.attemptsUsed | num), n: (q.attemptsAllowed | num) }) }}</li>
              @if (q.availableUntil) {
                <li><tui-icon icon="@tui.calendar-x" aria-hidden="true" />{{ t('portal.learn.quiz.until', { date: (q.availableUntil | appDate: 'datetime') }) }}</li>
              }
              @if (q.availableFrom && q.blocked === 'not_open') {
                <li><tui-icon icon="@tui.calendar-clock" aria-hidden="true" />{{ t('portal.learn.quiz.from', { date: (q.availableFrom | appDate: 'datetime') }) }}</li>
              }
              @if (q.onePerPage) {
                <li><tui-icon icon="@tui.square-stack" aria-hidden="true" />{{ t(q.allowBack ? 'portal.learn.quiz.onePerPage' : 'portal.learn.quiz.noBack') }}</li>
              }
              <li><tui-icon icon="@tui.eye" aria-hidden="true" />{{ t('portal.learn.quiz.review.' + q.review) }}</li>
            </ul>

            @if (q.instructions) {
              <section class="card" [attr.aria-label]="t('portal.learn.quiz.instructions')">
                <h2 class="section first">{{ t('portal.learn.quiz.instructions') }}</h2>
                <ecms-lrn-content [doc]="q.instructions" [docMedia]="q.docMedia" />
              </section>
            }

            @if (startError(); as err) {
              <p class="note bad" role="alert"><tui-icon icon="@tui.circle-alert" />{{ err | portalMessage }}</p>
            }
            @if (q.inProgress) {
              <button tuiButton type="button" appearance="accent" size="l" class="wide" iconStart="@tui.play" [loading]="starting()" (click)="start()"
                      [attr.data-testid]="TID.quiz.start" data-action="resume">{{ t('portal.learn.quiz.resume') }}</button>
            } @else if (q.blocked) {
              <p class="note info" [attr.data-testid]="TID.quiz.blocked" [attr.data-blocked]="q.blocked"><tui-icon icon="@tui.info" />{{ t('portal.learn.quiz.blocked.' + q.blocked) }}</p>
            } @else {
              @if (q.timeLimitSec) { <p class="muted small">{{ t('portal.learn.quiz.timerNote') }}</p> }
              <button tuiButton type="button" appearance="accent" size="l" class="wide" iconStart="@tui.play" [loading]="starting()" (click)="start()"
                      [attr.data-testid]="TID.quiz.start" data-action="start">{{ t('portal.learn.quiz.start') }}</button>
            }

            @if (q.previous.length) {
              <h2 class="section">{{ t('portal.learn.quiz.previous') }}</h2>
              <ul class="card rows" role="list">
                @for (a of q.previous; track a.attemptId) {
                  <li class="row" [attr.data-testid]="TID.quiz.previous">
                    <span class="row-main">
                      <span class="row-title">{{ t('portal.learn.quiz.attemptNo', { n: (a.attemptNo | num) }) }}</span>
                      <span class="muted small">
                        {{ t('portal.learn.quiz.status.' + a.status) }}
                        @if (a.submittedAt) { · {{ a.submittedAt | appDate: 'datetime' }} }
                      </span>
                    </span>
                    @if (a.score !== undefined && a.maxScore !== undefined) {
                      <span class="pill info num">{{ t('portal.learn.quiz.score', { score: (a.score | num), max: (a.maxScore | num) }) }}</span>
                    }
                    @if (a.reviewable) {
                      <a tuiButton appearance="flat" size="s" [routerLink]="['/portal/learn/s', studentId(), 'a', a.attemptId, 'review']">{{ t('portal.learn.quiz.openReview') }}</a>
                    }
                  </li>
                }
              </ul>
            }
          }
        }
      }
    </section>
  `,
  styles: `
    ${LEARN_STYLES}
    .rules { list-style: none; margin: 0; display: flex; flex-direction: column; gap: 10px; }
    .rules li { display: flex; align-items: flex-start; gap: 10px; line-height: 1.6; tui-icon { flex: none; font-size: 20px; color: var(--ecms-text-2); margin-block-start: 1px; } }
    .first { margin-block-start: 0; margin-block-end: 8px; }
    .rows { list-style: none; margin: 0; padding: 4px 16px; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 12px 0; }
    .row + .row { border-block-start: 1px solid var(--ecms-border); }
    .row-main { flex: 1 1 160px; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .row-title { font-weight: 600; }
    .wide { border-radius: var(--portal-btn-radius, var(--ecms-radius-m)); }
    @media (min-width: 600px) { .wide { inline-size: auto; align-self: flex-start; min-inline-size: 220px; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnQuizPage {
  protected readonly TID = LEARN_TID;
  protected readonly minutes = minutesOf;
  private readonly api = inject(LearnApi);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18nService);

  readonly id = input.required<string>();
  readonly quizId = input.required<string>();
  protected readonly studentId = computed(() => Number(this.id()));
  protected readonly load = new LearnLoad<QuizIntro>();
  protected readonly starting = signal(false);
  protected readonly startError = signal<PortalMessage | null>(null);

  constructor() {
    effect(() => {
      const id = this.studentId();
      const q = Number(this.quizId());
      this.i18n.lang();
      untracked(() => void this.load.run(() => this.api.quiz(id, q)));
    });
  }

  protected reload(): void {
    void this.load.run(() => this.api.quiz(this.studentId(), Number(this.quizId())), true);
  }

  /** «بدء الاختبار» / «متابعة المحاولة»: the attempt (new, or the one in progress), then its page. */
  protected async start(): Promise<void> {
    if (this.starting()) return;
    this.starting.set(true);
    this.startError.set(null);
    try {
      const a = await this.api.start(this.studentId(), Number(this.quizId()));
      await this.router.navigate(['/portal/learn/s', this.studentId(), 'a', a.attemptId]);
    } catch (e) {
      this.startError.set(learnMessage(e));
      // the quiz changed meanwhile (closed, not open, attempts used): its rules again
      if (['learn_quiz_closed', 'learn_quiz_not_open', 'learn_attempts_used'].includes(errorCode(e))) this.reload();
    } finally {
      this.starting.set(false);
    }
  }
}
