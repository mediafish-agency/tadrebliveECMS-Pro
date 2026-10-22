import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { TuiButton, TuiCalendar, TuiCheckbox, TuiDataList, TuiDropdown, TuiIcon, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiChip, TuiInputDate, TuiInputNumber, TuiSelect } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID, cairoToday, studentPlanModel, type EnrollRequest, type EnrollResponse, type L, type M2O, type SelectionOption } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs, dialogContext } from '../../core/ui/dialogs';
import { RecordPicker, recordDisplay, type PickedRecord } from '../students/record-picker';
import { GroupsApi } from './groups-api';

export interface EnrollStudentsData {
  groupId: number;
  groupName?: string | null;
  defaultPlan?: M2O | null;
  seatsLeft?: number | null;
}

/** Opens «تسجيل طلاب»; resolves true when at least one student was enrolled / wait-listed. `label` is the translated title. */
export async function openEnrollStudents(dialogs: EcmsDialogs, label: string, data: EnrollStudentsData): Promise<boolean> {
  return (await dialogs.open<boolean, EnrollStudentsData>(EnrollStudentsDialog, { data, label, size: 'l' })) === true;
}

type DiscountType = NonNullable<EnrollRequest['discountType']>;
const DISCOUNT_TYPES: SelectionOption[] = studentPlanModel.fields['discountType']?.options ?? [];
const DISCOUNT_REASONS: SelectionOption[] = studentPlanModel.fields['discountReason']?.options ?? [];
/** «no reason» option value (Taiga selects reopen on empty values) */
const NO_REASON = '__none__';

interface ResultLine { name: string; message: L }

/** «تسجيل طلاب»: pick several students, optional plan override / discount / start date → POST /api/groups/:id/enroll. */
@Component({
  selector: 'ecms-enroll-students-dialog',
  imports: [
    ReactiveFormsModule, TuiButton, TuiButtonLoading, TuiCalendar, TuiCheckbox, TuiChevron, TuiChip, TuiDataList, TuiDropdown, TuiIcon,
    TuiInputDate, TuiInputNumber, TuiLabel, TuiNotification, TuiSelect, TuiTextfield, TranslocoDirective, RecordPicker, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('groups', 'payments')],
  templateUrl: './enroll-students.dialog.html',
  styleUrl: './enroll-students.dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EnrollStudentsDialog {
  protected readonly ctx = dialogContext<EnrollStudentsData, boolean>();
  protected readonly data = this.ctx.data;
  private groups = inject(GroupsApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly discountTypes = DISCOUNT_TYPES;
  protected readonly discountReasons = DISCOUNT_REASONS;
  protected readonly NO_REASON = NO_REASON;

  readonly students = signal<PickedRecord[]>([]);
  readonly plan = signal<PickedRecord | null>(null);
  readonly busy = signal(false);
  readonly result = signal<EnrollResponse | null>(null);

  readonly form = new FormGroup({
    /** 'YYYY-MM-DD' (Taiga InputDate keeps ISO strings through the app-wide transformer) */
    startDate: new FormControl<string | null>(cairoToday()),
    discountType: new FormControl<DiscountType>('none', { nonNullable: true }),
    discountValue: new FormControl<number | null>(null),
    discountReason: new FormControl<string>(NO_REASON, { nonNullable: true }),
    waitlist: new FormControl(false, { nonNullable: true }),
  });
  readonly discountType = toSignal(this.form.controls.discountType.valueChanges, { initialValue: 'none' as DiscountType });

  readonly overCapacity = computed(() => {
    const left = this.data.seatsLeft;
    return left != null && this.students().length > left;
  });
  readonly errorLines = computed<ResultLine[]>(() => (this.result()?.errors ?? []).map((e) => ({ name: this.nameOf(e.studentId), message: e.message })));
  readonly warningLines = computed<ResultLine[]>(() => (this.result()?.warnings ?? []).map((e) => ({ name: this.nameOf(e.studentId), message: e.message })));

  protected readonly optionLabel = computed(() => {
    this.i18n.lang();
    return (list: SelectionOption[]) => (v: string | null): string => {
      if (!v || v === NO_REASON) return v === NO_REASON ? '—' : '';
      const o = list.find((x) => x.value === v);
      return o ? this.i18n.l(o.label) : v;
    };
  });
  protected readonly discountTypeName = computed(() => this.optionLabel()(DISCOUNT_TYPES));
  protected readonly discountReasonName = computed(() => this.optionLabel()(DISCOUNT_REASONS));
  protected readonly discountPostfix = computed(() => (this.discountType() === 'percent' ? ' %' : this.i18n.lang() === 'ar' ? ' ج.م' : ' EGP'));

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
    const reason = v.discountReason === NO_REASON ? null : v.discountReason;
    const req: EnrollRequest = {
      studentIds: this.students().map((s) => s.id),
      startDate: v.startDate ?? undefined,
      waitlist: v.waitlist,
      discountType: discount ? v.discountType : 'none',
      ...(discount ? { discountValue: Number(v.discountValue), discountReason: reason } : {}),
      ...(this.plan() ? { planId: this.plan()!.id } : {}),
    };
    this.busy.set(true);
    this.groups.enroll(this.data.groupId, req).subscribe({
      next: (r) => {
        this.busy.set(false);
        const done = r.enrolled.length + r.waitlisted.length;
        if (!r.errors.length && !r.warnings.length) {
          this.toast.success(this.i18n.t('groups.enroll.success', { n: done }));
          this.ctx.close(done > 0);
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
    this.ctx.close(!!r && r.enrolled.length + r.waitlisted.length > 0);
  }

  /** names of every student picked in this dialog (successful ones leave the chip list) */
  private readonly knownNames = new Map<number, string>();
  private nameOf(id: number): string {
    return this.knownNames.get(id) ?? `#${id}`;
  }
}
