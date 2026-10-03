import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { TranslocoDirective } from '@jsverse/transloco';
import { ATTENDANCE_STATUS, TID, studentModel, type AttendanceStatus, type Domain, type FormSection } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { FieldWidget } from '../../engine/form/field';
import { FormStore } from '../../engine/form/form-store';
import { ListView } from '../../engine/list/list-view';
import { openEnrollInGroup } from './enroll-in-group.dialog';
import { StudentBilling } from './student-billing';
import { STUDENT_TABS, StudentFormState, type StudentTab } from './student-form.state';

const GUARDIAN_FIELDS = new Set(['guardianName', 'guardianPhone', 'guardianRelation']);

/** Student form body: البيانات الأساسية · ولي الأمر · المجموعات · الحضور · خطة الدفع والمدفوعات (relation tabs only once saved). */
@Component({
  selector: 'ecms-student-tabs',
  imports: [MatButtonModule, MatIconModule, MatTabsModule, TranslocoDirective, FieldWidget, ListView, StudentBilling, ...I18N_PIPES],
  templateUrl: './student-tabs.html',
  styleUrl: './student-tabs.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentTabs {
  protected state = inject(StudentFormState);
  private store = inject(FormStore);
  private dialog = inject(MatDialog);
  protected readonly TID = TID;
  protected readonly attendanceStatuses = ATTENDANCE_STATUS;

  private readonly sections = computed<FormSection[]>(() => this.store.meta()?.form ?? studentModel.form ?? []);
  /** all sections except the guardian one */
  protected readonly basicSections = computed(() => this.sections().filter((s) => !s.fields.some((f) => GUARDIAN_FIELDS.has(f))));
  protected readonly guardianFields = computed(() => this.sections().flatMap((s) => s.fields.filter((f) => GUARDIAN_FIELDS.has(f))));

  protected readonly saved = computed(() => this.state.studentId() !== null);
  protected readonly tabs = computed<readonly StudentTab[]>(() => (this.saved() ? STUDENT_TABS : STUDENT_TABS.slice(0, 2)));
  protected readonly tabIndex = computed(() => Math.max(0, this.tabs().indexOf(this.state.tab())));

  protected readonly enrollmentDomain = this.state.enrollmentDomain;
  protected readonly attendanceDomain = computed<Domain | null>(() => this.state.enrollmentDomain());

  protected count(status: string): number {
    return this.state.attendanceCounts()?.[status as AttendanceStatus] ?? 0;
  }

  protected onTab(index: number) {
    const tab = this.tabs()[index];
    if (tab) this.state.tab.set(tab);
  }

  addToGroup() {
    const id = this.state.studentId();
    if (!id) return;
    const name = this.store.record()?.['nameAr'];
    openEnrollInGroup(this.dialog, { studentId: id, studentName: typeof name === 'string' ? name : null })
      .afterClosed()
      .subscribe((ok) => {
        if (!ok) return;
        this.state.refresh();
        void this.store.reload();
      });
  }
}
