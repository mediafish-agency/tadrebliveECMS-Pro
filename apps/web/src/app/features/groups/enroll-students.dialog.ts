import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatChipsModule } from '@angular/material/chips';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID, studentPlanModel, type EnrollRequest, type EnrollResponse, type L, type M2O, type SelectionOption } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { cairoTodayDate, toIsoDate } from '../payments/dates';
import { RecordPicker, recordDisplay, type PickedRecord } from '../students/record-picker';
import { GroupsApi } from './groups-api';

export interface EnrollStudentsData {
  groupId: number;
  groupName?: string | null;
  defaultPlan?: M2O | null;
  seatsLeft?: number | null;
}

export function openEnrollStudents(dialog: MatDialog, data: EnrollStudentsData) {
  return dialog.open<EnrollStudentsDialog, EnrollStudentsData, boolean>(EnrollStudentsDialog, { data, width: '720px', maxWidth: '96vw' });
}

type DiscountType = NonNullable<EnrollRequest['discountType']>;
const DISCOUNT_TYPES: SelectionOption[] = studentPlanModel.fields['discountType']?.options ?? [];
const DISCOUNT_REASONS: SelectionOption[] = studentPlanModel.fields['discountReason']?.options ?? [];

interface ResultLine { name: string; message: L }

/** «تسجيل طلاب»: pick several students, optional plan override / discount / start date → POST /api/groups/:id/enroll. */
@Component({
  selector: 'ecms-enroll-students-dialog',
  imports: [
    ReactiveFormsModule, MatButtonModule, MatCheckboxModule, MatChipsModule, MatDatepickerModule, MatDialogModule, MatFormFieldModule,
    MatIconModule, MatInputModule, MatProgressBarModule, MatSelectModule, TranslocoDirective, RecordPicker, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('groups', 'payments')],
  templateUrl: './enroll-students.dialog.html',
  styleUrl: './enroll-students.dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EnrollStudentsDialog {
  protected data = inject<EnrollStudentsData>(MAT_DIALOG_DATA);
  private ref = inject(MatDialogRef<EnrollStudentsDialog, boolean>);
  private groups = inject(GroupsApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly discountTypes = DISCOUNT_TYPES;
  protected readonly discountReasons = DISCOUNT_REASONS;

  readonly students = signal<PickedRecord[]>([]);
  readonly plan = signal<PickedRecord | null>(null);
  readonly busy = signal(false);
  readonly result = signal<EnrollResponse | null>(null);

  readonly form = new FormGroup({
    startDate: new FormControl<Date>(cairoTodayDate(), { nonNullable: true }),
    discountType: new FormControl<DiscountType>('none', { nonNullable: true }),
    discountValue: new FormControl<number | null>(null),
    discountReason: new FormControl<string | null>(null),
    waitlist: new FormControl(false, { nonNullable: true }),
  });
  readonly discountType = toSignal(this.form.controls.discountType.valueChanges, { initialValue: 'none' as DiscountType });

  readonly overCapacity = computed(() => {
    const left = this.data.seatsLeft;
    return left != null && this.students().length > left;
  });
  readonly errorLines = computed<ResultLine[]>(() => (this.result()?.errors ?? []).map((e) => ({ name: this.nameOf(e.studentId), message: e.message })));
  readonly warningLines = computed<ResultLine[]>(() => (this.result()?.warnings ?? []).map((e) => ({ name: this.nameOf(e.studentId), message: e.message })));

  protected studentSubtitle = (r: PickedRecord): string | null => {
    const parts = [r['code'], r['phone']].filter((x): x is string => typeof x === 'string' && !!x);
    const grade = r['gradeId'];
    if (grade && typeof grade === 'object' && 'display' in grade) parts.push(String((grade as M2O).display));
    return parts.join(' · ') || null;
  };
  protected alreadyPicked = (r: PickedRecord): boolean => this.students().some((s) => s.id === r.id);

  add(r: PickedRecord) {
    if (this.alreadyPicked(r)) return;
    this.knownNames.set(r.id, recordDisplay('student', r));
    this.students.update((list) => [...list, r]);
  }
  remove(id: number) {
    this.students.update((list) => list.filter((s) => s.id !== id));
  }
  protected display(r: PickedRecord) {
    return recordDisplay('student', r);
  }

  submit() {
    if (!this.students().length || this.busy()) return;
    const v = this.form.getRawValue();
    const discount = v.discountType !== 'none' && (v.discountValue ?? 0) > 0;
    const req: EnrollRequest = {
      studentIds: this.students().map((s) => s.id),
      startDate: toIsoDate(v.startDate) ?? undefined,
      waitlist: v.waitlist,
      discountType: discount ? v.discountType : 'none',
      ...(discount ? { discountValue: Number(v.discountValue), discountReason: v.discountReason } : {}),
      ...(this.plan() ? { planId: this.plan()!.id } : {}),
    };
    this.busy.set(true);
    this.groups.enroll(this.data.groupId, req).subscribe({
      next: (r) => {
        this.busy.set(false);
        const done = r.enrolled.length + r.waitlisted.length;
        if (!r.errors.length && !r.warnings.length) {
          this.toast.success(this.i18n.t('groups.enroll.success', { n: done }));
          this.ref.close(done > 0);
          return;
        }
        // keep only the students that failed so the user can fix and retry
        const failed = new Set(r.errors.map((e) => e.studentId));
        this.result.set(r);
        this.students.update((list) => list.filter((s) => failed.has(s.id)));
      },
      error: (e) => {
        this.busy.set(false);
        this.toast.error(e);
      },
    });
  }

  close() {
    const r = this.result();
    this.ref.close(!!r && r.enrolled.length + r.waitlisted.length > 0);
  }

  /** names of every student picked in this dialog (successful ones leave the chip list) */
  private readonly knownNames = new Map<number, string>();
  private nameOf(id: number): string {
    return this.knownNames.get(id) ?? `#${id}`;
  }
}
