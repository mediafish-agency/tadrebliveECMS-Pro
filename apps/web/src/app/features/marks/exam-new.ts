import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TuiButton } from '@taiga-ui/core';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID, type Domain } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { PageHeader } from '../../core/ui/page-header';
import { EmptyState } from '../../shared/ui/empty-state';
import { m2o } from '../groups/groups-api';
import { RecordPicker, recordDisplay, type PickedRecord } from '../students/record-picker';
import { openExamCreate } from './exam-create.dialog';

/** Open groups only (archived ones are hidden by the engine's default): an exam is never added to a closed group. */
const OPEN_GROUPS: Domain = ['state', '!=', 'closed'];

/**
 * `/m/exam/new` — «اختبار جديد» from the exams list («+ جديد», CREATE_ROUTES): pick the group (the user's own groups
 * only for a teacher: the group record rule), then the same dialog as the group page's «اختبار جديد» (title, date,
 * maximum, and the copies in the equivalent groups); the new exam's sheet opens. Without exam:create the page says
 * where exams come from.
 */
@Component({
  selector: 'ecms-exam-new',
  imports: [RouterLink, TuiButton, TranslocoDirective, PageHeader, EmptyState, RecordPicker],
  providers: [provideTranslocoScope('marks')],
  host: { class: 'ecms-canvas' },
  template: `
    <ng-container *transloco="let t">
      @if (canCreate()) {
        <section class="page enter">
          <ecms-page-header [title]="t('marks.exam.new')" [pinnable]="false" />
          <div class="card">
            <p class="hint">{{ t('marks.exam.pick.hint') }}</p>
            <ecms-record-picker model="group" [domain]="domain" [fields]="fields" [label]="t('marks.exam.pick.group')"
              [subtitle]="subtitle" [testid]="TID.exam.newGroup" [(value)]="group" required />
            <footer class="actions">
              <a tuiButton appearance="secondary" routerLink="/m/exam">{{ t('common.cancel') }}</a>
              <button tuiButton type="button" appearance="accent" iconStart="@tui.file-plus" [disabled]="!group() || busy()"
                (click)="next()" [attr.data-testid]="TID.exam.newNext">{{ t('marks.exam.pick.next') }}</button>
            </footer>
          </div>
        </section>
      } @else {
        <ecms-empty-state icon="file-pen-line" [title]="t('marks.exam.fromGroupTitle')" [message]="t('marks.exam.fromGroupHint')">
          <a tuiButton appearance="secondary" iconStart="@tui.users" routerLink="/m/group">{{ t('marks.exam.toGroups') }}</a>
        </ecms-empty-state>
      }
    </ng-container>
  `,
  styles: `
    :host { display: block; }
    .card {
      display: flex; flex-direction: column; gap: var(--ecms-space-4); max-inline-size: 640px; padding: var(--ecms-space-5);
      border-radius: var(--ecms-radius-l); background: var(--ecms-surface); border: 1px solid var(--ecms-border);
    }
    .hint { margin: 0; color: var(--ecms-text-2); }
    .actions { display: flex; justify-content: flex-end; gap: var(--ecms-space-2); }
    ecms-empty-state { min-block-size: calc(100dvh - var(--ecms-topbar-h)); justify-content: center; }
    @media (max-width: 599.98px) {
      .card { padding: var(--ecms-space-4); }
      .actions { flex-direction: column-reverse; > * { inline-size: 100%; } }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExamNew {
  private auth = inject(AuthService);
  private dialogs = inject(EcmsDialogs);
  private i18n = inject(I18nService);
  private router = inject(Router);
  protected readonly TID = TID;
  protected readonly domain = OPEN_GROUPS;
  protected readonly fields = ['name', 'code', 'subjectId', 'teacherId', 'gradeId', 'state'];
  protected readonly canCreate = computed(() => this.auth.can('exam:create'));
  readonly group = signal<PickedRecord | null>(null);
  readonly busy = signal(false);

  /** subject · teacher · grade under each group in the picker */
  protected subtitle = (r: PickedRecord): string | null =>
    [m2o(r['subjectId'])?.display, m2o(r['teacherId'])?.display, m2o(r['gradeId'])?.display].filter(Boolean).join(' · ') || null;

  async next(): Promise<void> {
    const g = this.group();
    if (!g || this.busy()) return;
    this.busy.set(true);
    try {
      const r = await openExamCreate(this.dialogs, this.i18n.t('marks.exam.dialog.title'), { groupId: g.id, groupName: recordDisplay('group', g) });
      const mine = r?.exams.find((e) => e.groupId === g.id) ?? r?.exams[0];
      if (mine) void this.router.navigate(['/m/exam', mine.id]);
    } finally {
      this.busy.set(false);
    }
  }
}
