import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiDialog, TuiIcon } from '@taiga-ui/core';
import { TuiProgress, TuiSkeleton } from '@taiga-ui/kit';
import { LEARN_TID, type LearnCoursesResponse } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LearnApi } from './learn-api';
import { LearnLoad } from './learn-load';
import { learnStarted, minutesOf } from './learn-model';
import { LearnPin } from './learn-pin';
import { LearnState } from './learn-state';
import { LEARN_STYLES, LearnBack, LearnProblemView } from './learn-ui';
import { UserAvatar } from '../../../shared/ui/user-avatar';

/**
 * OWNER: L-W3. /portal/learn/s/:id «مقرراتي» (docs/PHASE9-LMS-PLAN.md §9.2): «تابع من حيث توقفت» (the last lesson), the
 * courses this student studies with their progress, the quizzes open now or soon, then the courses the center shows but
 * this student does not have («غير متاح لك: استفسر من المركز»). A center-issued code changes its PIN here.
 */
@Component({
  selector: 'ecms-learn-courses',
  imports: [RouterLink, TranslocoDirective, TuiButton, TuiDialog, TuiIcon, TuiProgress, TuiSkeleton, LearnBack, LearnPin, LearnProblemView, UserAvatar, ...I18N_PIPES],
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.courses.page">
      @if (back(); as b) { <ecms-learn-back [link]="b.link" [label]="t(b.label)" /> }
      <header class="head top">
        <div>
          <h1>{{ t('portal.learn.myCourses') }}</h1>
          @if (learner(); as l) { <p class="sub">{{ l.name }}</p> }
        </div>
        @if (state.me()?.codeIdentity) {
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.key-round" (click)="pinOpen.set(true)" [attr.data-testid]="TID.courses.pin">
            {{ t('portal.learn.pin.title') }}</button>
        }
      </header>

      @switch (load.state()) {
        @case ('loading') {
          <div class="grid" aria-busy="true" [attr.aria-label]="t('portal.loading')">
            @for (i of [0, 1]; track i) { <span class="sk sk-card" [tuiSkeleton]="true"></span> }
          </div>
        }
        @case ('failed') {
          <ecms-learn-problem [problem]="load.problem()" (retry)="reload()" />
        }
        @default {
          @if (load.data(); as d) {
            @if (d.resume; as r) {
              <a class="card resume" [routerLink]="['/portal/learn/s', studentId(), 'l', r.lessonId]" [attr.data-testid]="TID.courses.resume">
                <span class="resume-ico" aria-hidden="true"><tui-icon icon="@tui.play" /></span>
                <span class="resume-text">
                  <span class="muted small">{{ t(started() ? 'portal.learn.resume' : 'portal.learn.resumeStart') }}</span>
                  <span class="resume-title">{{ r.title | l }}</span>
                </span>
                <tui-icon class="go" icon="@tui.chevron-right" aria-hidden="true" />
              </a>
            }

            @if (d.mine.length) {
              <ul class="grid" role="list" [attr.aria-label]="t('portal.learn.myCourses')">
                @for (c of d.mine; track c.id) {
                  <li>
                    <a class="card course" [routerLink]="['/portal/learn/s', studentId(), 'c', c.id]" [attr.data-testid]="TID.course.card" [attr.data-course]="c.id">
                      @if (c.coverUrl) { <img class="cover" [src]="c.coverUrl" alt="" loading="lazy" /> }
                      <span class="course-main">
                        <span class="course-title">{{ c.title | l }}</span>
                        @if (c.teacherName) { <span class="muted small teacher"><ecms-user-avatar size="xs" [name]="c.teacherName | l" [src]="c.teacherAvatar" />{{ c.teacherName | l }}</span> }
                        <span class="muted small">
                          {{ t('portal.learn.lessons', { n: (c.lessons | num) }) }}
                          @if (minutes(c.durationSec); as m) { · {{ t('portal.learn.minutes', { n: (m | num) }) }} }
                        </span>
                      </span>
                      <span class="ring">
                        <tui-progress-circle size="s" [max]="100" [value]="c.progressPct" aria-hidden="true" />
                        <span class="pct num">{{ c.progressPct | num: 0 : 'percent' }}</span>
                        <span class="sr-only">{{ t('portal.learn.progress', { n: (c.progressPct | num: 0 : 'percent') }) }}</span>
                      </span>
                    </a>
                  </li>
                }
              </ul>
            } @else {
              <div class="card empty">
                <span class="ico" aria-hidden="true"><tui-icon icon="@tui.book-open" /></span>
                <strong>{{ t('portal.learn.noCourses') }}</strong>
                <p class="muted">{{ t('portal.learn.noCoursesHint') }}</p>
              </div>
            }

            @if (d.upcomingQuizzes.length) {
              <h2 class="section">{{ t('portal.learn.quizzes') }}</h2>
              <ul class="card rows" role="list">
                @for (q of d.upcomingQuizzes; track q.quizId) {
                  <li>
                    <a class="row" [routerLink]="['/portal/learn/s', studentId(), 'q', q.quizId]" [attr.data-testid]="TID.courses.upcoming">
                      <tui-icon icon="@tui.list-checks" aria-hidden="true" />
                      <span class="row-main">
                        <span class="row-title">{{ q.title | l }}</span>
                        @if (q.availableUntil) { <span class="muted small">{{ t('portal.learn.until', { date: (q.availableUntil | appDate: 'datetime') }) }}</span> }
                      </span>
                      <tui-icon class="go" icon="@tui.chevron-right" aria-hidden="true" />
                    </a>
                  </li>
                }
              </ul>
            }

            @if (d.locked.length) {
              <h2 class="section">{{ t('portal.learn.lockedCourses') }}</h2>
              <ul class="grid" role="list" [attr.aria-label]="t('portal.learn.lockedCourses')">
                @for (c of d.locked; track c.id) {
                  <li class="card course locked" [attr.data-testid]="TID.courses.locked">
                    <span class="lock-ico" aria-hidden="true"><tui-icon icon="@tui.lock" /></span>
                    <span class="course-main">
                      <span class="course-title">{{ c.title | l }}</span>
                      @if (c.teacherName) { <span class="muted small teacher"><ecms-user-avatar size="xs" [name]="c.teacherName | l" [src]="c.teacherAvatar" />{{ c.teacherName | l }}</span> }
                      <span class="muted small">{{ t('portal.learn.lockedHint') }}</span>
                    </span>
                  </li>
                }
              </ul>
            }
          }
        }
      }

      <ng-template [tuiDialog]="pinOpen()" (tuiDialogChange)="pinOpen.set($event)" [tuiDialogOptions]="{ label: t('portal.learn.pin.title'), size: 's' }">
        <ecms-learn-pin (closed)="pinOpen.set(false)" />
      </ng-template>
    </section>
  `,
  styles: `
    ${LEARN_STYLES}
    .top { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px 16px; }
    .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
    @media (min-width: 640px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .resume { display: flex; align-items: center; gap: 12px; text-decoration: none;
      background: var(--portal-primary-tint, var(--ecms-surface)); color: var(--portal-primary-on-tint, var(--ecms-text)); }
    .resume .muted, .resume .go { color: inherit; }
    .resume-ico { display: grid; place-items: center; flex: none; inline-size: 44px; block-size: 44px; border-radius: 50%;
      background: var(--portal-primary, var(--ecms-ink)); color: var(--portal-on-primary, var(--ecms-on-ink)); tui-icon { font-size: 20px; } }
    .resume-text { flex: 1 1 auto; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .resume-title { font-weight: 600; overflow-wrap: anywhere; }
    .course { display: flex; align-items: center; gap: 12px; color: inherit; text-decoration: none; block-size: 100%; min-block-size: 88px; }
    a.course:hover, .resume:hover, .row:hover { box-shadow: var(--portal-card-shadow-hover, var(--ecms-elevation-2)); }
    a.course:focus-visible, .resume:focus-visible, .row:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .cover { flex: none; inline-size: 72px; block-size: 72px; object-fit: cover; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .course-main { flex: 1 1 auto; min-inline-size: 0; display: flex; flex-direction: column; gap: 4px; }
    .teacher { display: inline-flex; align-items: center; gap: 6px; }
    .course-title { font-weight: 600; font-size: 16px; overflow-wrap: anywhere; }
    .ring { position: relative; flex: none; display: grid; place-items: center; }
    .pct { position: absolute; font-size: 11px; font-weight: 600; }
    .locked { background: var(--ecms-surface-2); box-shadow: none; }
    .lock-ico { display: grid; place-items: center; flex: none; inline-size: 44px; block-size: 44px; border-radius: 50%; background: var(--ecms-surface); color: var(--ecms-text-2); }
    .rows { list-style: none; margin: 0; padding: 4px 8px; }
    .row { display: flex; align-items: center; gap: 12px; min-block-size: 56px; padding: 8px; color: inherit; text-decoration: none; border-radius: var(--ecms-radius-m); }
    li + li .row { border-block-start: 1px solid var(--ecms-border); }
    .row-main { flex: 1 1 auto; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .row-title { font-weight: 600; overflow-wrap: anywhere; }
    .go { flex: none; font-size: 20px; color: var(--ecms-text-3); transform: scaleX(var(--tui-inline, 1)); }
    .empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 28px 16px; text-align: center; }
    .empty p { margin: 0; max-inline-size: 44ch; line-height: 1.7; }
    .ico { display: grid; place-items: center; inline-size: 56px; block-size: 56px; border-radius: 18px; background: var(--ecms-surface-2); color: var(--ecms-text-2);
      tui-icon { font-size: 26px; } }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnCoursesPage {
  protected readonly TID = LEARN_TID;
  protected readonly state = inject(LearnState);
  private readonly api = inject(LearnApi);
  private readonly i18n = inject(I18nService);

  /** route param `:id` */
  readonly id = input.required<string>();
  protected readonly studentId = computed(() => Number(this.id()));
  protected readonly learner = computed(() => this.state.learner(this.studentId()));
  protected readonly load = new LearnLoad<LearnCoursesResponse>();
  protected readonly pinOpen = signal(false);
  protected readonly minutes = minutesOf;
  /** any progress at all: «تابع من حيث توقفت»; a lesson only opened (0 % everywhere): «ابدأ التعلّم» */
  protected readonly started = computed(() => learnStarted(this.load.data()));
  /** the way back: the picker (several students), else the portal's home (someone it follows), else none */
  protected readonly back = computed<{ link: string; label: string } | null>(() => {
    const me = this.state.me();
    if ((me?.learners.length ?? 0) > 1) return { link: '/portal/learn', label: 'portal.learn.title' };
    if ((me?.followed ?? 0) > 0) return { link: '/portal', label: 'portal.home.title' };
    return null;
  });

  constructor() {
    effect(() => {
      const id = this.studentId();
      this.i18n.lang();
      untracked(() => void this.load.run(() => this.api.courses(id)));
    });
  }

  protected reload(): void {
    void this.load.run(() => this.api.courses(this.studentId()));
  }
}
