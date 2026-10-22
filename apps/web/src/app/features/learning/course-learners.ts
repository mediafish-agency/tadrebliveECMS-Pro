import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiChevron, TuiProgress, TuiSelect } from '@taiga-ui/kit';
import { LRN_ACCESS_KIND_LABELS, LRN_ACCESS_KINDS, LRN_TID, type LrnCourseAnalyticsDto, type LrnCourseLearnersResponse, type LrnLearnerSource } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { LearningApi } from './learning-api';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

const PAGE = 50;

/** OWNER: L-W2. The course builder's «المتعلمون» (ecms_course_learners today: progress, last activity, where access comes from). */
@Component({
  selector: 'ecms-learning-course-learners',
  imports: [FormsModule, RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiChevron, TuiDataList, TuiDropdown, TuiInput, TuiLabel, TuiLoader, TuiProgress, TuiSelect, TuiTextfield, AppDatePipe],
  styles: [LRN_FORM_STYLES, `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .bar { display: flex; flex-wrap: wrap; gap: var(--ecms-space-3); align-items: center; }
    .bar > * { flex: 1 1 200px; min-inline-size: 0; }
    .prog { display: flex; align-items: center; gap: var(--ecms-space-2); min-inline-size: 120px; }
    .prog progress { flex: 1; }
    .pager { display: flex; justify-content: space-between; align-items: center; gap: var(--ecms-space-2); }
    .sources { display: flex; flex-wrap: wrap; gap: 4px; }
    .who { display: flex; flex-direction: column; align-items: flex-start; min-inline-size: 140px; }
    .pages { display: flex; gap: var(--ecms-space-2); }
  `],
  template: `
    <div class="card bar">
      <tui-textfield iconStart="@tui.search">
        <label tuiLabel for="lrn-learners-q">{{ 'learning.learners.search' | transloco }}</label>
        <input tuiInput id="lrn-learners-q" type="search" [ngModel]="q()" (ngModelChange)="q.set($event); page.set(1)" />
      </tui-textfield>
      <tui-textfield tuiChevron [stringify]="sourceLabel">
        <label tuiLabel for="lrn-learners-source">{{ 'learning.learners.source' | transloco }}</label>
        <input tuiSelect id="lrn-learners-source" [ngModel]="source()" (ngModelChange)="source.set($event); page.set(1)" />
        <tui-data-list *tuiDropdown>
          <button tuiOption type="button" [value]="''">{{ 'learning.learners.allSources' | transloco }}</button>
          @for (s of sources; track s) { <button tuiOption type="button" [value]="s">{{ sourceLabel(s) }}</button> }
        </tui-data-list>
      </tui-textfield>
    </div>
    @if (!data()) {
      <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
    } @else if (!data()!.rows.length) {
      <div class="card"><p class="hint">{{ 'learning.learners.empty' | transloco }}</p></div>
    } @else {
      <div class="card flush table-wrap" [attr.data-testid]="TID.course.learners" tabindex="0" role="region" [attr.aria-label]="'learning.course.tabs.learners' | transloco">
        <table class="simple">
          <thead><tr>
            <th scope="col">{{ 'learning.learners.student' | transloco }}</th>
            <th scope="col">{{ 'learning.learners.group' | transloco }}</th>
            <th scope="col">{{ 'learning.learners.source' | transloco }}</th>
            <th scope="col">{{ 'learning.learners.progress' | transloco }}</th>
            <th scope="col">{{ 'learning.learners.last' | transloco }}</th>
          </tr></thead>
          <tbody>
            @for (r of data()!.rows; track r.studentId) {
              <tr>
                <td><span class="who"><a [routerLink]="['/m/student', r.studentId]">{{ r.name }}</a><bdi dir="ltr" class="small muted">{{ r.code }}</bdi></span></td>
                <td>{{ r.group ?? '—' }}</td>
                <td><span class="sources">@for (s of r.sources; track s) { <span tuiBadge appearance="neutral" size="s">{{ sourceLabel(s) }}</span> }</span></td>
                <td><span class="prog"><progress tuiProgressBar size="s" max="100" [value]="r.progressPct" [attr.aria-label]="'learning.learners.progress' | transloco"></progress><span>{{ r.progressPct }}%</span></span></td>
                <td>{{ r.lastActivityAt ? (r.lastActivityAt | appDate: 'datetime') : '—' }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <div class="pager">
        <span class="hint">{{ 'learning.learners.total' | transloco: { n: data()!.total } }}</span>
        <span class="pages">
          <button tuiButton type="button" size="s" appearance="secondary" [disabled]="page() <= 1" (click)="page.set(page() - 1)">{{ 'common.back' | transloco }}</button>
          <button tuiButton type="button" size="s" appearance="secondary" [disabled]="page() * pageSize >= data()!.total" (click)="page.set(page() + 1)">{{ 'common.next' | transloco }}</button>
        </span>
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CourseLearners {
  readonly courseId = input.required<number>();
  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  protected readonly sources: LrnLearnerSource[] = [...LRN_ACCESS_KINDS, 'grant'];
  protected readonly pageSize = PAGE;
  protected readonly q = signal('');
  protected readonly source = signal<LrnLearnerSource | ''>('');
  protected readonly page = signal(1);
  protected readonly data = signal<LrnCourseLearnersResponse | null>(null);
  private timer: ReturnType<typeof setTimeout> | null = null;

  protected readonly sourceLabel = (s: LrnLearnerSource | ''): string =>
    s ? this.i18n.l(LRN_ACCESS_KIND_LABELS[s as keyof typeof LRN_ACCESS_KIND_LABELS]) : this.i18n.t('learning.learners.allSources');

  constructor() {
    effect(() => {
      const args = { id: this.courseId(), q: this.q().trim(), source: this.source(), page: this.page() };
      untracked(() => {
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.api.learners(args.id, { q: args.q || null, source: args.source || null, page: args.page }).then((d) => this.data.set(d), () => this.data.set({ rows: [], total: 0, page: 1 }));
        }, args.q ? 250 : 0);
      });
    });
    inject(DestroyRef).onDestroy(() => this.timer && clearTimeout(this.timer));
  }
}

/** OWNER: L-W2. The course builder's «التحليلات»: completion per lesson, average watch share, quiz averages. */
@Component({
  selector: 'ecms-learning-course-analytics',
  imports: [TranslocoPipe, TuiLoader],
  styles: [LRN_FORM_STYLES],
  template: `
    @if (!data()) {
      <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
    } @else {
      <section class="card stack">
        <p>{{ 'learning.analytics.learners' | transloco: { n: data()!.learners } }}</p>
        <div class="table-wrap" tabindex="0" role="region" [attr.aria-label]="'learning.analytics.lessons' | transloco">
          <table class="simple">
            <caption class="sr-only">{{ 'learning.analytics.lessons' | transloco }}</caption>
            <thead><tr>
              <th scope="col">{{ 'learning.analytics.lesson' | transloco }}</th>
              <th scope="col">{{ 'learning.analytics.started' | transloco }}</th>
              <th scope="col">{{ 'learning.analytics.completed' | transloco }}</th>
              <th scope="col">{{ 'learning.analytics.rate' | transloco }}</th>
            </tr></thead>
            <tbody>
              @for (l of data()!.lessons; track l.lessonId) {
                <tr>
                  <td>{{ i18n.l(l.title) }}</td>
                  <td class="num">{{ l.started }}</td>
                  <td class="num">{{ l.completed }}</td>
                  <td class="num">{{ data()!.learners ? ((l.completed * 100) / data()!.learners).toFixed(0) + '%' : '—' }}</td>
                </tr>
              } @empty { <tr><td colspan="4" class="hint">{{ 'learning.analytics.none' | transloco }}</td></tr> }
            </tbody>
          </table>
        </div>
        @if (data()!.quizzes.length) {
          <div class="table-wrap" tabindex="0" role="region" [attr.aria-label]="'learning.analytics.quizzes' | transloco">
            <table class="simple">
              <caption class="sr-only">{{ 'learning.analytics.quizzes' | transloco }}</caption>
              <thead><tr>
                <th scope="col">{{ 'learning.analytics.quiz' | transloco }}</th>
                <th scope="col">{{ 'learning.analytics.attempts' | transloco }}</th>
                <th scope="col">{{ 'learning.analytics.average' | transloco }}</th>
              </tr></thead>
              <tbody>
                @for (q of data()!.quizzes; track q.quizId) {
                  <tr><td>{{ i18n.l(q.title) }}</td><td class="num">{{ q.attempts }}</td><td class="num">{{ q.avgPct === null ? '—' : q.avgPct.toFixed(0) + '%' }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        }
      </section>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CourseAnalytics {
  readonly courseId = input.required<number>();
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  protected readonly data = signal<LrnCourseAnalyticsDto | null>(null);
  constructor() {
    effect(() => {
      const id = this.courseId();
      untracked(() => this.api.analytics(id).then((d) => this.data.set(d), () => this.data.set({ learners: 0, lessons: [], quizzes: [] })));
    });
  }
}
