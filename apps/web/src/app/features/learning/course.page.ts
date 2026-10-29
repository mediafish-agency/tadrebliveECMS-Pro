import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading, TuiTabs } from '@taiga-ui/kit';
import { LRN_TID, type LrnCourseDto, type LrnPublishCheck } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../core/ui/page-header';
import { LrnEditorMedia } from '../../shared/learning-editor/lrn-editor-media';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import { StatusBadge } from '../../shared/ui/status-badge';
import { CourseAccess } from './course-access';
import { CourseAnalytics, CourseLearners } from './course-learners';
import { CourseOutline } from './course-outline';
import { CourseSettings } from './course-settings';
import { LearningApi } from './learning-api';
import { learningAccess, type LeavableLearningPage } from './learning-access';
import { COURSE_STATUS_OPTIONS } from './learning-labels';
import { LEARNING_EDIT_SCOPES } from './learning.scope';
import { publishCheckText } from './publish-checks';
import { LrnBackLink } from './ui/back-link';

type Tab = 'content' | 'settings' | 'access' | 'learners' | 'analytics';
const TABS: Tab[] = ['content', 'settings', 'access', 'learners', 'analytics'];

/**
 * OWNER: L-W2. /learning/courses/:id — the course builder (docs/PHASE9-LMS-PLAN.md §9.1): «المحتوى» (the outline),
 * «الإعدادات», «الإتاحة» (the rules and the matching count), «المتعلمون», «التحليلات»; «نشر» lists what blocks it (the
 * publish checks, each a link to its lesson) and «إلغاء النشر». Unsaved settings or access rules hold the leave guard.
 */
@Component({
  selector: 'ecms-learning-course-page',
  imports: [
    RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiLoader, TuiTabs, PageHeader, StatusBadge, LrnBackLink,
    CourseOutline, CourseSettings, CourseAccess, CourseLearners, CourseAnalytics,
  ],
  providers: [LEARNING_EDIT_SCOPES, LrnEditorMedia],
  styles: `
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .bar .meta { margin-inline-end: auto; display: flex; flex-wrap: wrap; gap: var(--ecms-space-1) var(--ecms-space-3); color: var(--ecms-text-2); font: var(--ecms-font-label); }
    .tabs { max-inline-size: 100%; overflow-x: auto; }
    .checks { margin: 0; padding-inline-start: 1.2em; display: grid; gap: var(--ecms-space-1); }
    .danger[data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
  `,
  template: `
    <div class="page enter" [attr.data-testid]="TID.course.page">
      <ecms-lrn-back link="/learning/courses" [label]="'learning.course.back' | transloco" />
      @if (load() === 'loading') {
        <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
      } @else if (load() === 'failed') {
        <div class="notice bad" role="alert"><tui-icon icon="@tui.cloud-off" /><span>{{ 'learning.loadFailed' | transloco }}</span></div>
      } @else if (course(); as c) {
        <ecms-page-header [title]="i18n.l(c.title)" [pinnable]="false" />
        <div class="card bar">
          <span class="meta">
            <ecms-status-badge [value]="c.status" [options]="statusOptions" [attr.data-testid]="TID.course.status" />
            @if (c.teacher) { <span>{{ 'learning.courses.teacher' | transloco }}: {{ c.teacher.name }}</span> }
            <span>{{ 'learning.courses.lessons' | transloco }}: {{ c.publishedLessons }}/{{ c.lessons }}</span>
            <span>{{ 'learning.courses.learners' | transloco }}: {{ c.learners }}</span>
          </span>
          @if (c.status === 'published') {
            <button tuiButton type="button" size="s" appearance="secondary-destructive" class="danger" [loading]="publishing()" (click)="unpublish()"
                    [attr.data-testid]="TID.course.unpublish">{{ 'learning.course.unpublish' | transloco }}</button>
          } @else {
            <button tuiButton type="button" size="s" appearance="accent" iconStart="@tui.send" [loading]="publishing()" (click)="publish()"
                    [attr.data-testid]="TID.course.publish">{{ 'learning.course.publish' | transloco }}</button>
          }
        </div>
        @if (checks().length) {
          <div class="notice warn" role="alert" [attr.data-testid]="TID.course.checks">
            <tui-icon icon="@tui.circle-alert" />
            <div><strong>{{ 'learning.publish.blocked' | transloco }}</strong>
              <ul class="checks">
                @for (c of checks(); track $index) {
                  <li>@if (c.target.kind === 'lesson') { <a [routerLink]="['/learning/lessons', c.target.id]">{{ text(c) }}</a> } @else { {{ text(c) }} }</li>
                }
              </ul>
            </div>
          </div>
        }
        <div class="tabs">
          <tui-tabs class="tabs-wrap" [activeItemIndex]="tabIndex()" (activeItemIndexChange)="tab.set(tabs[$event]!)">
            @for (t of tabs; track t) {
              <button tuiTab type="button" [attr.data-testid]="TID.course.tabOf(t)">{{ 'learning.course.tabs.' + t | transloco }}</button>
            }
          </tui-tabs>
        </div>
        @switch (tab()) {
          @case ('content') { <ecms-learning-course-outline [course]="c" (changed)="course.set($event)" (reload)="reload()" /> }
          @case ('settings') { <ecms-learning-course-settings [course]="c" [teacherLimited]="access().teacherLimited" (changed)="course.set($event)" (stale)="reload()" /> }
          @case ('access') { <ecms-learning-course-access [course]="c" [money]="access().money" /> }
          @case ('learners') { <ecms-learning-course-learners [courseId]="c.id" /> }
          @case ('analytics') { <ecms-learning-course-analytics [courseId]="c.id" /> }
        }
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningCoursePage implements LeavableLearningPage {
  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly id = Number(inject(ActivatedRoute).snapshot.paramMap.get('id'));
  protected readonly tabs = TABS;
  protected readonly statusOptions = COURSE_STATUS_OPTIONS;
  protected readonly access = computed(() => learningAccess(this.auth.user()));
  protected readonly load = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly course = signal<LrnCourseDto | null>(null);
  protected readonly tab = signal<Tab>((inject(ActivatedRoute).snapshot.queryParamMap.get('tab') as Tab) ?? 'content');
  protected readonly tabIndex = computed(() => Math.max(0, TABS.indexOf(this.tab())));
  protected readonly publishing = signal(false);
  protected readonly checks = signal<LrnPublishCheck[]>([]);
  private readonly settingsTab = viewChild(CourseSettings);
  private readonly accessTab = viewChild(CourseAccess);

  constructor() {
    void this.reload();
  }

  async reload(): Promise<void> {
    try {
      this.course.set(await this.api.course(this.id));
      this.load.set('ready');
    } catch {
      if (!this.course()) this.load.set('failed');
    }
  }

  protected text(c: LrnPublishCheck): string {
    return publishCheckText(c, this.i18n);
  }

  protected async publish(): Promise<void> {
    this.publishing.set(true);
    this.checks.set([]);
    try {
      this.course.set(await this.api.publishCourse(this.id));
      this.toast.success(this.i18n.t('learning.course.published'));
    } catch (e) {
      const err = (e as { error?: { code?: string; details?: { checks?: LrnPublishCheck[] } } }).error;
      if (err?.code === 'learn_publish_blocked' && err.details?.checks) this.checks.set(err.details.checks);
      else this.toast.error(e);
    } finally {
      this.publishing.set(false);
    }
  }

  protected async unpublish(): Promise<void> {
    if (!(await this.confirm.ask({ title: this.i18n.t('learning.course.unpublishTitle'), message: this.i18n.t('learning.course.unpublishMessage'), danger: true }))) return;
    this.publishing.set(true);
    try {
      this.course.set(await this.api.unpublishCourse(this.id));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.publishing.set(false);
    }
  }

  async canLeave(): Promise<boolean> {
    const pending = (this.settingsTab()?.hasChanges() ?? false) || (this.accessTab()?.hasChanges() ?? false);
    if (!pending) return true;
    return this.confirm.ask({ title: this.i18n.t('learning.leave.title'), message: this.i18n.t('learning.leave.message'), confirmText: this.i18n.t('learning.leave.confirm'), danger: true });
  }

  protected goLesson(id: number): Promise<boolean> {
    return this.router.navigate(['/learning/lessons', id]);
  }
}
