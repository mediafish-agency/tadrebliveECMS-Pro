import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiNotification } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { TID, type Domain } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { CopyButton } from '../../core/ui/copy-button';
import { ListView } from '../../engine/list/list-view';
import { MarksApi } from './marks-api';
import { ResultsView } from './results-view';

/**
 * Student page tab «الدرجات»: the student's results (the same cards as the public page; a teacher sees their own groups
 * only), the exam results list (exam-result:read) and the private link panel — show / copy / open with result:send,
 * «إنشاء رابط جديد» (the old link stops working) with student:update for users who are not teacher-limited.
 */
@Component({
  selector: 'ecms-student-marks-panel',
  imports: [TranslocoDirective, TuiButton, TuiButtonLoading, TuiIcon, TuiNotification, TuiSkeleton, CopyButton, ListView, ResultsView, ...I18N_PIPES],
  providers: [provideTranslocoScope('marks')],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.marks.student.tab">
      <div class="toolbar">
        <h3 class="pane-title">{{ t('marks.tabTitle') }}</h3>
        <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.refresh-cw" (click)="reload()" [disabled]="res.isLoading()">
          {{ t('marks.refresh') }}
        </button>
      </div>

      @if (link(); as url) {
        <section class="link" [attr.aria-label]="t('marks.link.title')">
          <tui-icon icon="@tui.link" class="link-ico" />
          <div class="link-body">
            <strong>{{ t('marks.link.title') }}</strong>
            <small>{{ t('marks.link.hint') }}</small>
            <bdi dir="ltr" class="url" [attr.data-testid]="TID.marks.student.link">{{ url }}</bdi>
          </div>
          <div class="link-actions">
            <ecms-copy-button [value]="url" [testId]="TID.marks.student.copy" />
            <a tuiIconButton appearance="flat" size="xs" iconStart="@tui.external-link" [href]="url" target="_blank" rel="noopener noreferrer"
               [attr.data-testid]="TID.marks.student.open">{{ t('marks.link.open') }}</a>
            @if (data()?.canRegenerate) {
              <button tuiButton type="button" appearance="secondary" size="xs" iconStart="@tui.rotate-ccw" [loading]="regenerating()"
                      (click)="regenerate()" [attr.data-testid]="TID.marks.student.regenerate">{{ t('marks.link.regenerate') }}</button>
            }
          </div>
        </section>
      }

      @if (res.isLoading() && !data()) {
        <span class="sk" [tuiSkeleton]="true">—</span>
      } @else if (res.error() && !data()) {
        <div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('marks.loadFailed') }}</div>
      } @else if (data(); as d) {
        <p class="period">
          <tui-icon icon="@tui.calendar-range" />
          {{ t(d.period.academicYear ? 'marks.periodYear' : 'marks.periodRecent', { from: (d.period.from | appDate), to: (d.period.to | appDate) }) }}
        </p>
        <ecms-results-view [subjects]="d.subjects" ids="student" />
      }

      @if (canReadExams()) {
        <h3 class="pane-title exams-title">{{ t('marks.examResults') }}</h3>
        <div [attr.data-testid]="TID.marks.student.exams">
          <ecms-list-view model="exam-result" [embedded]="true" [domain]="examDomain()" [createAction]="false"
                          [columns]="['examId', 'examDate', 'subjectId', 'score', 'maxScore', 'absent', 'percent', 'rating', 'published']" />
        </div>
      }
    </div>
  `,
  styles: `
    .panel { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .toolbar { display: flex; align-items: center; gap: var(--ecms-space-2); }
    .pane-title { margin: 0; flex: 1; }
    .exams-title { margin-block-start: var(--ecms-space-3); }
    .link {
      display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4);
      border-radius: var(--ecms-radius-l); background: var(--ecms-surface); border: 1px solid var(--ecms-border);
    }
    .link-ico { font-size: 22px; color: var(--ecms-text-2); }
    .link-body { flex: 1 1 16rem; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px;
      small { color: var(--ecms-text-3); font: var(--ecms-font-caption); } }
    .url { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: var(--ecms-text-2); }
    .link-actions { display: flex; align-items: center; gap: var(--ecms-space-1); }
    .period { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ecms-text-2); font-size: 13px; tui-icon { font-size: 16px; } }
    .sk { display: block; block-size: 160px; border-radius: var(--ecms-radius-l); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentMarksPanel {
  private api = inject(MarksApi);
  private auth = inject(AuthService);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;

  readonly studentId = input.required<number>();
  private readonly version = signal(0);
  readonly regenerating = signal(false);
  /** the link after «إنشاء رابط جديد» (until the next load) */
  private readonly freshLink = signal<string | null>(null);

  protected readonly res = rxResource({
    params: () => ({ id: this.studentId(), v: this.version(), lang: this.i18n.lang() }),
    stream: ({ params }) => this.api.studentResults(params.id),
  });
  readonly data = computed(() => (this.res.hasValue() ? this.res.value() : null));
  readonly link = computed(() => this.freshLink() ?? this.data()?.resultsUrl ?? null);
  readonly canReadExams = computed(() => this.auth.can('exam-result:read'));
  readonly examDomain = computed<Domain>(() => ['studentId', '=', this.studentId()]);

  reload() {
    this.freshLink.set(null);
    this.version.update((v) => v + 1);
  }

  async regenerate() {
    const ok = await this.confirm.ask({
      title: this.i18n.t('marks.link.regenerateTitle'),
      message: this.i18n.t('marks.link.regenerateBody'),
      confirmText: this.i18n.t('marks.link.regenerate'),
      danger: true,
      icon: 'rotate-ccw',
    });
    if (!ok) return;
    this.regenerating.set(true);
    try {
      const r = await firstValueFrom(this.api.regenerateLink(this.studentId()));
      this.freshLink.set(r.resultsUrl);
      this.toast.success(this.i18n.t('marks.link.regenerated'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.regenerating.set(false);
    }
  }
}
