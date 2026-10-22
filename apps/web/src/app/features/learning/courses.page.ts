import { ChangeDetectionStrategy, Component, DestroyRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLabel, TuiLoader, TuiTextfield, TuiInput } from '@taiga-ui/core';
import { TuiSegmented } from '@taiga-ui/kit';
import { LRN_TID, type LrnCourseDto, type LrnCourseRow, type LrnCourseStatus } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { EmptyState } from '../../shared/ui/empty-state';
import { StatusBadge } from '../../shared/ui/status-badge';
import { LearningApi } from './learning-api';
import { learningAccess } from './learning-access';
import { COURSE_STATUS_OPTIONS } from './learning-labels';
import { LEARNING_EDIT_SCOPES } from './learning.scope';
import { NewCourseDialog, type NewCourseData } from './new-course.dialog';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

const STATUSES: (LrnCourseStatus | 'all')[] = ['all', 'draft', 'published', 'archived'];

/**
 * OWNER: L-W2. /learning/courses «المقررات» (docs/PHASE9-LMS-PLAN.md §9.1): the courses as cards (status, teacher,
 * lessons, learners, last update), filtered by status and a search; «مقرر جديد». A teacher-limited user sees and creates
 * their own courses only (the API scopes them; the dialog offers no teacher then).
 */
@Component({
  selector: 'ecms-learning-courses-page',
  imports: [FormsModule, RouterLink, TranslocoPipe, TuiButton, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiSegmented, TuiTextfield, AppDatePipe, EmptyState, StatusBadge],
  providers: [LEARNING_EDIT_SCOPES],
  styles: [LRN_FORM_STYLES, `
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); }
    .bar .search { flex: 1 1 220px; min-inline-size: 0; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr)); gap: var(--ecms-space-4); margin: 0; padding: 0; list-style: none; }
    .course { display: flex; flex-direction: column; gap: var(--ecms-space-2); text-decoration: none; color: inherit; block-size: 100%; box-sizing: border-box; }
    .course:hover { box-shadow: var(--ecms-elevation-2); }
    .course:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .course h2 { margin: 0; font: var(--ecms-font-heading); overflow-wrap: anywhere; }
    .cover { aspect-ratio: 16 / 7; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); display: grid; place-items: center; color: var(--ecms-text-3); overflow: hidden; }
    .cover img { inline-size: 100%; block-size: 100%; object-fit: cover; }
    .cover tui-icon { font-size: 32px; }
    .meta { display: flex; flex-wrap: wrap; gap: var(--ecms-space-1) var(--ecms-space-3); font: var(--ecms-font-caption); color: var(--ecms-text-2); margin: 0; }
    .meta div { display: inline-flex; gap: 4px; }
    .meta dt { color: var(--ecms-text-3); }
    .meta dd { margin: 0; }
    .top { display: flex; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); }
  `],
  template: `
    <section class="stack" [attr.data-testid]="TID.courses.page">
      <div class="card bar">
        <tui-textfield class="search" iconStart="@tui.search">
          <label tuiLabel for="lrn-courses-q">{{ 'learning.courses.search' | transloco }}</label>
          <input tuiInput id="lrn-courses-q" type="search" [ngModel]="q()" (ngModelChange)="q.set($event)" [attr.data-testid]="TID.courses.search" />
        </tui-textfield>
        <div class="lrn-scroll">
          <tui-segmented size="s" class="lrn-seg wide" [activeItemIndex]="statusIndex()" (activeItemIndexChange)="status.set(statuses[$event]!)" [attr.aria-label]="'learning.courses.status' | transloco">
            @for (s of statuses; track s) { <button type="button" [attr.data-testid]="TID.courses.filterStatus + '-' + s">{{ 'learning.courses.statuses.' + s | transloco }}</button> }
          </tui-segmented>
        </div>
        <button tuiButton type="button" size="m" appearance="accent" iconStart="@tui.plus" (click)="create()" [attr.data-testid]="TID.courses.create">{{ 'learning.courses.new' | transloco }}</button>
      </div>

      @if (load() === 'loading') {
        <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
      } @else if (load() === 'failed') {
        <div class="notice bad" role="alert"><tui-icon icon="@tui.cloud-off" /><span>{{ 'learning.loadFailed' | transloco }}</span></div>
      } @else if (!rows().length) {
        <div class="card">
          <ecms-empty-state icon="book-open" [title]="(filtered() ? 'learning.courses.noMatch' : 'learning.courses.empty') | transloco" [message]="(filtered() ? '' : 'learning.courses.emptyHint') | transloco">
            @if (!filtered()) { <button tuiButton type="button" appearance="accent" iconStart="@tui.plus" (click)="create()">{{ 'learning.courses.new' | transloco }}</button> }
          </ecms-empty-state>
        </div>
      } @else {
        <ul class="grid" [attr.aria-label]="'learning.nav.courses' | transloco">
          @for (c of rows(); track c.id) {
            <li>
              <a class="card course" [routerLink]="['/learning/courses', c.id]" [attr.data-testid]="TID.courses.row">
                <div class="cover" aria-hidden="true">
                  @if (c.coverUrl) { <img [src]="c.coverUrl" alt="" loading="lazy" /> } @else { <tui-icon icon="@tui.book-open" /> }
                </div>
                <div class="top">
                  <h2>{{ i18n.l(c.title) }}</h2>
                  <ecms-status-badge [value]="c.status" [options]="statusOptions" />
                </div>
                <dl class="meta">
                  @if (c.teacher) { <div><dt>{{ 'learning.courses.teacher' | transloco }}:</dt><dd>{{ c.teacher.name }}</dd></div> }
                  <div><dt>{{ 'learning.courses.lessons' | transloco }}:</dt><dd>{{ c.publishedLessons }}/{{ c.lessons }}</dd></div>
                  <div><dt>{{ 'learning.courses.learners' | transloco }}:</dt><dd>{{ c.learners }}</dd></div>
                  <div><dt>{{ 'learning.courses.updated' | transloco }}:</dt><dd>{{ c.updatedAt | appDate }}</dd></div>
                </dl>
              </a>
            </li>
          }
        </ul>
      }
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningCoursesPage {
  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly auth = inject(AuthService);
  private readonly access = computed(() => learningAccess(this.auth.user()));
  protected readonly statuses = STATUSES;
  protected readonly statusOptions = COURSE_STATUS_OPTIONS;

  protected readonly status = signal<LrnCourseStatus | 'all'>('all');
  protected readonly statusIndex = computed(() => STATUSES.indexOf(this.status()));
  protected readonly q = signal('');
  protected readonly load = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly rows = signal<LrnCourseRow[]>([]);
  protected readonly filtered = computed(() => this.status() !== 'all' || !!this.q().trim());
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;

  constructor() {
    effect(() => {
      const status = this.status();
      const q = this.q().trim();
      untracked(() => {
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.fetch(status, q), q ? 250 : 0);
      });
    });
    inject(DestroyRef).onDestroy(() => this.timer && clearTimeout(this.timer));
  }

  private async fetch(status: LrnCourseStatus | 'all', q: string): Promise<void> {
    const run = ++this.seq;
    try {
      const rows = await this.api.courses({ status: status === 'all' ? null : status, q: q || null });
      if (run !== this.seq) return;
      this.rows.set(rows);
      this.load.set('ready');
    } catch {
      if (run === this.seq) this.load.set('failed');
    }
  }

  protected async create(): Promise<void> {
    const c = await this.dialogs.open<LrnCourseDto, NewCourseData>(NewCourseDialog, {
      data: { pickTeacher: !this.access().teacherLimited }, label: this.i18n.t('learning.courses.new'), size: 's', injector: this.injector,
    });
    if (c) await this.router.navigate(['/learning/courses', c.id]);
  }
}
