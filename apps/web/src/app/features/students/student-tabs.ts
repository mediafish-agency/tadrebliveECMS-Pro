import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TuiButton, TuiIcon, TuiNotification } from '@taiga-ui/core';
import { TuiTabs } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { EFFECTIVE_ATTENDANCE_STATUS, TID, studentModel, type Domain, type FormSection } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { FieldWidget } from '../../engine/form/field';
import { FormStore } from '../../engine/form/form-store';
import { ListView } from '../../engine/list/list-view';
import { openEnrollInGroup } from './enroll-in-group.dialog';
import type { EffectiveStatus } from './student-form.state';
import { LmsStatusService } from '../lms/lms-status.service';
import { StudentLmsPanel } from '../lms/student-lms-panel';
import { StudentMarksPanel } from '../marks/student-marks-panel';
import { StudentBilling } from './student-billing';
import { STUDENT_TABS, StudentFormState, type StudentTab } from './student-form.state';

const GUARDIAN_FIELDS = new Set(['guardianName', 'guardianPhone', 'guardianRelation']);

const TAB_ICONS: Record<StudentTab, string> = {
  basic: '@tui.id-card',
  guardian: '@tui.contact-round',
  groups: '@tui.users',
  attendance: '@tui.clipboard-check',
  marks: '@tui.graduation-cap',
  billing: '@tui.banknote',
  lms: '@tui.monitor-play',
};

/** Student form body: البيانات الأساسية · ولي الأمر · المجموعات · الحضور · الدرجات · خطة الدفع والمدفوعات (relation tabs only once saved). */
@Component({
  selector: 'ecms-student-tabs',
  imports: [TuiButton, TuiIcon, TuiNotification, TuiTabs, TranslocoDirective, FieldWidget, ListView, StudentBilling, StudentLmsPanel, StudentMarksPanel, ...I18N_PIPES],
  templateUrl: './student-tabs.html',
  styleUrl: './student-tabs.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentTabs {
  protected state = inject(StudentFormState);
  private store = inject(FormStore);
  private dialogs = inject(EcmsDialogs);
  private i18n = inject(I18nService);
  private lms = inject(LmsStatusService);
  protected readonly TID = TID;
  protected readonly attendanceStatuses = EFFECTIVE_ATTENDANCE_STATUS;
  protected readonly icons = TAB_ICONS;

  private readonly sections = computed<FormSection[]>(() => this.store.meta()?.form ?? studentModel.form ?? []);
  /** all sections except the guardian one */
  protected readonly basicSections = computed(() => this.sections().filter((s) => !s.fields.some((f) => GUARDIAN_FIELDS.has(f))));
  protected readonly guardianFields = computed(() => this.sections().flatMap((s) => s.fields.filter((f) => GUARDIAN_FIELDS.has(f))));

  protected readonly saved = computed(() => this.state.studentId() !== null);
  /** «المنصة»: lms:sync (never teacher-limited) while the LMS integration is enabled */
  protected readonly showLms = computed(() => this.lms.canSync() && this.lms.enabled());
  protected readonly tabs = computed<readonly StudentTab[]>(() =>
    this.saved()
      ? STUDENT_TABS.filter((t) => (t !== 'lms' || this.showLms()) && (t !== 'billing' || this.state.canReadAccount()))
      : STUDENT_TABS.slice(0, 2),
  );
  protected readonly studentName = computed(() => {
    const n = this.store.record()?.['nameAr'];
    return typeof n === 'string' ? n : null;
  });
  protected readonly tabIndex = computed(() => Math.max(0, this.tabs().indexOf(this.state.tab())));
  /** the tab actually shown (falls back to «البيانات الأساسية» when the stored tab is not available yet) */
  protected readonly current = computed(() => this.tabs()[this.tabIndex()] ?? 'basic');

  protected readonly enrollmentDomain = this.state.enrollmentDomain;
  protected readonly attendanceDomain = computed<Domain | null>(() => this.state.enrollmentDomain());

  protected count(status: string): number {
    return this.state.attendanceCounts()?.[status as EffectiveStatus] ?? 0;
  }

  protected onTab(index: number) {
    const tab = this.tabs()[index];
    if (tab) this.state.tab.set(tab);
  }

  addToGroup() {
    const id = this.state.studentId();
    if (!id) return;
    const name = this.store.record()?.['nameAr'];
    void openEnrollInGroup(this.dialogs, this.i18n.t('students.enroll.title'), {
      studentId: id,
      studentName: typeof name === 'string' ? name : null,
    }).then((ok) => {
      if (!ok) return;
      this.state.refresh();
      void this.store.reload();
    });
  }
}
