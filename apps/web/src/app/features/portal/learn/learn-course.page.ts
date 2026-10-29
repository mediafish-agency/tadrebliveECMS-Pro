import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiAccordion, TuiProgress, TuiSkeleton } from '@taiga-ui/kit';
import { LEARN_TID, type LearnCourseView, type LearnLessonItem } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LrnContent } from '../../../shared/learning-content';
import { LearnApi } from './learn-api';
import { LearnLoad } from './learn-load';
import { LEARN_KIND_ICONS, firstOpenLesson, minutesOf } from './learn-model';
import { LEARN_STYLES, LearnBack, LearnProblemView, lockText } from './learn-ui';
import { UserAvatar } from '../../../shared/ui/user-avatar';

/**
 * OWNER: L-W3. /portal/learn/s/:id/c/:courseId — the course: its head (cover, teacher, progress), the next step
 * («ابدأ التعلّم» / «تابع التعلّم»), the units as an accordion (the one holding the next lesson open) with each lesson's
 * kind, length and state (✓ done, ▶ open, 🔒 with why: the opening date, the lesson before, a session).
 */
@Component({
  selector: 'ecms-learn-course',
  imports: [RouterLink, TranslocoDirective, TuiAccordion, TuiButton, TuiIcon, TuiProgress, TuiSkeleton, LrnContent, LearnBack, LearnProblemView, UserAvatar, ...I18N_PIPES],
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.course.page">
      <ecms-learn-back [link]="['/portal/learn/s', studentId()]" [label]="t('portal.learn.myCourses')" />
      @switch (load.state()) {
        @case ('loading') {
          <div aria-busy="true" [attr.aria-label]="t('portal.loading')" class="page">
            <span class="sk sk-title" [tuiSkeleton]="true"></span><span class="sk sk-card" [tuiSkeleton]="true"></span>
          </div>
        }
        @case ('failed') {
          <ecms-learn-problem [problem]="load.problem()" [back]="['/portal/learn/s', studentId()]" (retry)="reload()" />
        }
        @default {
          @if (load.data(); as v) {
            <header class="card hero" [attr.data-testid]="TID.course.hero">
              @if (v.course.coverUrl) { <img class="cover" [src]="v.course.coverUrl" alt="" /> }
              <div class="hero-main">
                <h1>{{ v.course.title | l }}</h1>
                @if (v.course.teacherName) {
                  <p class="muted teacher"><ecms-user-avatar size="s" [name]="v.course.teacherName | l" [src]="v.course.teacherAvatar" />{{ v.course.teacherName | l }}</p>
                }
                @if (v.course.summary | l; as s) { <p class="summary">{{ s }}</p> }
                <div class="progress">
                  <label for="learn-course-progress" class="small">{{ t('portal.learn.progress', { n: (v.progressPct | num: 0 : 'percent') }) }}</label>
                  <progress id="learn-course-progress" tuiProgressBar size="s" max="100" [value]="v.progressPct"></progress>
                </div>
                @if (next(); as n) {
                  <a tuiButton appearance="accent" size="m" class="next" iconStart="@tui.play" [routerLink]="['/portal/learn/s', studentId(), 'l', n]" [attr.data-testid]="TID.course.next">
                    {{ t(v.progressPct > 0 ? 'portal.learn.continue' : 'portal.learn.start') }}</a>
                } @else if (v.progressPct >= 100) {
                  <p class="note ok"><tui-icon icon="@tui.circle-check" />{{ t('portal.learn.courseDone') }}</p>
                }
              </div>
            </header>

            @if (v.course.description) {
              <div class="card"><ecms-lrn-content [doc]="v.course.description" [docMedia]="v.docMedia" /></div>
            }

            <h2 class="section">{{ t('portal.learn.outline') }}</h2>
            @if (v.units.length) {
              <tui-accordion class="units" [closeOthers]="false">
                @for (u of v.units; track u.id) {
                  <button type="button" [tuiAccordion]="u.id === openUnit()" class="unit-head" [attr.data-testid]="TID.course.unit">
                    <span class="unit-title">{{ u.title | l }}</span>
                    <span class="muted small">{{ t('portal.learn.unitDone', { done: (doneIn(u.lessons) | num), n: (u.lessons.length | num) }) }}</span>
                  </button>
                  <tui-expand>
                    <ul class="lessons" role="list">
                      @for (l of u.lessons; track l.id) {
                        <li [attr.data-state]="l.state" [attr.data-lesson]="l.id">
                          @if (l.state === 'locked') {
                            <div class="lesson locked">
                              <span class="kind" aria-hidden="true"><tui-icon icon="@tui.lock" /></span>
                              <span class="lesson-main">
                                <span class="lesson-title">{{ l.title | l }}</span>
                                <span class="muted small">{{ lockOf(l) }}</span>
                              </span>
                            </div>
                          } @else {
                            <a class="lesson" [routerLink]="['/portal/learn/s', studentId(), 'l', l.id]">
                              <span class="kind" aria-hidden="true"><tui-icon [icon]="icons[l.kind]" /></span>
                              <span class="lesson-main">
                                <span class="lesson-title">{{ l.title | l }}</span>
                                <span class="muted small">
                                  {{ t('portal.learn.kind.' + l.kind) }}
                                  @if (minutes(l.durationSec); as m) { · {{ t('portal.learn.minutes', { n: (m | num) }) }} }
                                  @if (l.freePreview) { · {{ t('portal.learn.freePreview') }} }
                                </span>
                              </span>
                              @if (l.state === 'done') {
                                <span class="pill ok"><tui-icon icon="@tui.check" aria-hidden="true" />{{ t('portal.learn.done') }}</span>
                              } @else {
                                <tui-icon class="go" icon="@tui.chevron-right" aria-hidden="true" />
                              }
                            </a>
                          }
                        </li>
                      }
                    </ul>
                  </tui-expand>
                }
              </tui-accordion>
            } @else {
              <div class="card"><p class="muted">{{ t('portal.learn.noLessons') }}</p></div>
            }
          }
        }
      }
    </section>
  `,
  styles: `
    ${LEARN_STYLES}
    .hero { display: flex; flex-direction: column; gap: 16px; }
    .cover { inline-size: 100%; max-block-size: 220px; object-fit: cover; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .hero-main { display: flex; flex-direction: column; gap: 8px; min-inline-size: 0; }
    .hero h1 { margin: 0; font: var(--ecms-font-title); overflow-wrap: anywhere; }
    .hero p { margin: 0; }
    .hero .muted { display: inline-flex; align-items: center; gap: 6px; tui-icon { font-size: 16px; } }
    .summary { line-height: 1.7; }
    .progress { display: flex; flex-direction: column; gap: 6px; margin-block-start: 4px; }
    .progress progress { color: var(--portal-primary, var(--ecms-ink)); }
    .next { align-self: stretch; border-radius: var(--portal-btn-radius, var(--ecms-radius-m)); }
    @media (min-width: 600px) {
      .hero { flex-direction: row; align-items: flex-start; }
      .cover { inline-size: 240px; flex: none; }
      .next { align-self: flex-start; }
    }
    .units { display: block; }
    .unit-head { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; text-align: start; }
    .unit-title { font-weight: 600; overflow-wrap: anywhere; }
    .lessons { list-style: none; margin: 0; padding: 0; }
    .lessons li + li { border-block-start: 1px solid var(--ecms-border); }
    .lesson { display: flex; align-items: center; gap: 12px; min-block-size: 56px; padding: 8px 4px; color: inherit; text-decoration: none; border-radius: var(--ecms-radius-m); }
    a.lesson:hover { background: var(--ecms-surface-2); }
    a.lesson:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .kind { display: grid; place-items: center; flex: none; inline-size: 36px; block-size: 36px; border-radius: 50%; background: var(--ecms-surface-2);
      color: var(--ecms-text-2); tui-icon { font-size: 18px; } }
    [data-state='done'] .kind { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .lesson-main { flex: 1 1 auto; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .lesson-title { font-weight: 500; overflow-wrap: anywhere; }
    .locked .lesson-title { color: var(--ecms-text-2); }
    .go { flex: none; font-size: 20px; color: var(--ecms-text-3); transform: scaleX(var(--tui-inline, 1)); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnCoursePage {
  protected readonly TID = LEARN_TID;
  protected readonly icons = LEARN_KIND_ICONS;
  protected readonly minutes = minutesOf;
  private readonly api = inject(LearnApi);
  private readonly i18n = inject(I18nService);

  readonly id = input.required<string>();
  readonly courseId = input.required<string>();
  protected readonly studentId = computed(() => Number(this.id()));
  protected readonly load = new LearnLoad<LearnCourseView>();
  protected readonly next = computed(() => {
    const v = this.load.data();
    return v ? (v.nextLessonId ?? firstOpenLesson(v.units)) : null;
  });
  /** the unit holding the next lesson (else the first) opens by itself */
  protected readonly openUnit = computed(() => {
    const v = this.load.data();
    const n = this.next();
    return v?.units.find((u) => u.lessons.some((l) => l.id === n))?.id ?? v?.units[0]?.id ?? null;
  });

  constructor() {
    effect(() => {
      const id = this.studentId();
      const c = Number(this.courseId());
      this.i18n.lang();
      untracked(() => void this.load.run(() => this.api.course(id, c)));
    });
  }

  protected reload(): void {
    void this.load.run(() => this.api.course(this.studentId(), Number(this.courseId())));
  }

  protected doneIn(lessons: LearnLessonItem[]): number {
    return lessons.filter((l) => l.state === 'done').length;
  }

  protected lockOf(l: LearnLessonItem): string {
    return lockText(this.i18n, l);
  }
}
