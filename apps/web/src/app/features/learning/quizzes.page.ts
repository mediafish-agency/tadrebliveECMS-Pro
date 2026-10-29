import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSegmented } from '@taiga-ui/kit';
import { LRN_TID, type LrnQuizRow, type QuizStatus } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { StatusBadge } from '../../shared/ui/status-badge';
import { LearningApi } from './learning-api';
import { learningAccess } from './learning-access';
import { QUIZ_STATUS_OPTIONS } from './learning-labels';
import { LEARNING_SCOPE } from './learning.scope';
import { LRN_Q2_TID } from './quiz2-tids';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

const STATUSES: (QuizStatus | 'all')[] = ['all', 'draft', 'published', 'closed'];

/**
 * OWNER: L-W2. /learning/quizzes «الاختبارات الإلكترونية» (§9.1): the quizzes (a course's, or on their own) with their
 * status, items, attempts and publication; «اختبار جديد» opens the quiz builder (authors). A grader (quiz:grade) reads the
 * list and reaches each quiz's attempts.
 */
@Component({
  selector: 'ecms-learning-quizzes-page',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiLoader, TuiSegmented, AppDatePipe, StatusBadge],
  providers: [LEARNING_SCOPE],
  styles: [LRN_FORM_STYLES, `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .bar { display: flex; flex-wrap: wrap; gap: var(--ecms-space-3); align-items: center; justify-content: space-between; }
    .bar .lrn-scroll { min-inline-size: 0; }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    li { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-4); align-items: center; }
    li a.title { flex: 1 1 220px; min-inline-size: 0; font-weight: 500; color: var(--ecms-text); text-decoration: none; overflow-wrap: anywhere; }
    li a.title:hover { text-decoration: underline; }
    .meta { font: var(--ecms-font-caption); color: var(--ecms-text-2); display: flex; flex-wrap: wrap; gap: 4px var(--ecms-space-3); }
  `],
  template: `
    <div class="card bar" [attr.data-testid]="TID.quiz.list">
      <div class="lrn-scroll">
        <tui-segmented size="s" class="lrn-seg wide" [activeItemIndex]="statusIndex()" (activeItemIndexChange)="status.set(statuses[$event]!)" [attr.aria-label]="'learning.quizzes.status' | transloco">
          @for (s of statuses; track s) { <button type="button">{{ 'learning.quizzes.statuses.' + s | transloco }}</button> }
        </tui-segmented>
      </div>
      <!-- L-T: the grading queue (answered essays waiting for a grader) -->
      <a tuiButton size="m" appearance="secondary" iconStart="@tui.clipboard-check" routerLink="/learning/grading" [attr.data-testid]="Q2.quiz.gradingLink">{{ 'learning.grading.link' | transloco }}</a>
      @if (access().teach) {
        <button tuiButton type="button" size="m" appearance="accent" iconStart="@tui.plus" [loading]="creating()" (click)="create()" [attr.data-testid]="TID.quiz.create">
          {{ 'learning.quizzes.new' | transloco }}
        </button>
      }
    </div>
    @if (rows() === null) {
      <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
    } @else if (!rows()!.length) {
      <div class="card"><p class="hint">{{ 'learning.quizzes.empty' | transloco }}</p></div>
    } @else {
      <ul [attr.aria-label]="'learning.nav.quizzes' | transloco">
        @for (q of rows(); track q.id) {
          <li class="card" [attr.data-testid]="TID.quiz.row">
            <a class="title" [routerLink]="['/learning/quizzes', q.id]">{{ i18n.l(q.title) }}</a>
            <ecms-status-badge [value]="q.status" [options]="statusOptions" />
            <span class="meta">
              <span>{{ 'learning.quizzes.items' | transloco: { n: q.items } }}</span>
              <span>{{ 'learning.quizzes.attempts' | transloco: { n: q.attempts } }}</span>
              @if (q.publishedAt) { <span>{{ 'learning.quizzes.published' | transloco: { date: (q.publishedAt | appDate) } }}</span> }
              @if (q.teacher) { <span>{{ q.teacher.name }}</span> }
            </span>
            <a tuiButton size="s" appearance="flat" iconStart="@tui.users" [routerLink]="['/learning/quizzes', q.id, 'attempts']" [attr.data-testid]="TID.quiz.attemptsLink">{{ 'learning.quizzes.attemptsLink' | transloco }}</a>
          </li>
        }
      </ul>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningQuizzesPage {
  protected readonly TID = LRN_TID;
  protected readonly Q2 = LRN_Q2_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  protected readonly access = computed(() => learningAccess(this.auth.user()));
  protected readonly statuses = STATUSES;
  protected readonly statusOptions = QUIZ_STATUS_OPTIONS;
  protected readonly status = signal<QuizStatus | 'all'>('all');
  protected readonly statusIndex = computed(() => STATUSES.indexOf(this.status()));
  protected readonly rows = signal<LrnQuizRow[] | null>(null);
  protected readonly creating = signal(false);

  constructor() {
    effect(() => {
      const s = this.status();
      untracked(() => {
        this.rows.set(null);
        this.api.quizzes({ status: s === 'all' ? null : s }).then((r) => this.rows.set(r), (e) => { this.rows.set([]); this.toast.error(e); });
      });
    });
  }

  protected async create(): Promise<void> {
    this.creating.set(true);
    try {
      const q = await this.api.createQuiz({ title: { ar: this.i18n.t('learning.quizzes.untitled'), en: '' } });
      await this.router.navigate(['/learning/quizzes', q.id]);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.creating.set(false);
    }
  }
}
