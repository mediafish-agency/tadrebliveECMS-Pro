import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TuiButton } from '@taiga-ui/core';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID, type Domain } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { ListView } from '../../engine/list/list-view';
import { openExamCreate } from './exam-create.dialog';

/**
 * The group page's «الاختبارات» tab: «اختبار جديد» (exam:create, open groups only) and the group's exams (embedded list,
 * newest first). A new exam opens its sheet, where the scores are entered.
 */
@Component({
  selector: 'ecms-group-exams',
  imports: [TuiButton, TranslocoDirective, ListView],
  providers: [provideTranslocoScope('marks')],
  template: `
    <div class="wrap" *transloco="let t" [attr.data-testid]="TID.exam.groupTab">
      @if (canCreate()) {
        <div class="bar">
          <p class="hint">{{ t('marks.exam.tabHint') }}</p>
          <button tuiButton type="button" appearance="accent" size="m" iconStart="@tui.file-plus" (click)="create()" [attr.data-testid]="TID.exam.create">
            {{ t('marks.exam.new') }}
          </button>
        </div>
      }
      <ecms-list-view model="exam" [embedded]="true" [domain]="domain()" [refresh]="version()" [createAction]="false"
        [columns]="['title', 'examDate', 'maxScore', 'published', 'resultsCount', 'avgPercent']" />
    </div>
  `,
  styles: `
    :host { display: block; }
    .wrap { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--ecms-space-2) var(--ecms-space-4); }
    .hint { margin: 0; flex: 1 1 260px; color: var(--ecms-text-2); font: var(--tui-typography-body-s); }
    @media (max-width: 599.98px) { .bar button { inline-size: 100%; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GroupExams {
  readonly groupId = input.required<number>();
  readonly groupName = input<string | null>(null);
  /** the group is closed (or archived): no new exam */
  readonly closed = input(false);

  private auth = inject(AuthService);
  private dialogs = inject(EcmsDialogs);
  private i18n = inject(I18nService);
  private router = inject(Router);
  protected readonly TID = TID;
  protected readonly version = signal(0);
  protected readonly domain = computed<Domain>(() => ['groupId', '=', this.groupId()]);
  protected readonly canCreate = computed(() => this.auth.can('exam:create') && !this.closed());

  async create() {
    const r = await openExamCreate(this.dialogs, this.i18n.t('marks.exam.dialog.title'), { groupId: this.groupId(), groupName: this.groupName() });
    if (!r) return;
    this.version.update((v) => v + 1);
    const mine = r.exams.find((e) => e.groupId === this.groupId()) ?? r.exams[0];
    if (mine) void this.router.navigate(['/m/exam', mine.id]);
  }
}
