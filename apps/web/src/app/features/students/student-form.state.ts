import { Injectable, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import type { AttendanceStatus, Domain } from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { BillingApi } from '../payments/billing-api';

export type StudentTab = 'basic' | 'guardian' | 'groups' | 'attendance' | 'billing';
export const STUDENT_TABS: readonly StudentTab[] = ['basic', 'guardian', 'groups', 'attendance', 'billing'];

/**
 * Shared state of one student form (provided by StudentForm): the saved id, the active tab and the related data
 * (attendance counts, billing account) used by the header stat buttons and the tabs. `refresh()` reloads it all.
 */
@Injectable()
export class StudentFormState {
  private api = inject(ModelApi);
  private billing = inject(BillingApi);

  readonly studentId = signal<number | null>(null);
  readonly tab = signal<StudentTab>('basic');
  /** bumped after enrollments / payments / plans change → embedded lists re-render */
  readonly version = signal(0);

  readonly attendance = rxResource({
    params: () => (this.studentId() ? { id: this.studentId()!, v: this.version() } : undefined),
    stream: ({ params }) =>
      this.api.readGroup('attendance', { domain: ['studentId', '=', params.id], groupBy: ['status'] }).pipe(
        map((r) => {
          const counts: Record<AttendanceStatus, number> = { present: 0, late: 0, excused: 0, absent: 0 };
          for (const g of r.groups) {
            const k = g.key[0] as AttendanceStatus;
            if (k in counts) counts[k] += g.count;
          }
          return counts;
        }),
      ),
  });

  readonly account = rxResource({
    params: () => (this.studentId() ? { id: this.studentId()!, v: this.version() } : undefined),
    stream: ({ params }) => this.billing.account(params.id),
  });

  readonly attendanceCounts = computed(() => (this.attendance.hasValue() ? this.attendance.value() : null));
  /** (present + late) / all marked, or null when there is no attendance yet */
  readonly attendanceRate = computed(() => {
    const c = this.attendanceCounts();
    if (!c) return null;
    const total = c.present + c.late + c.excused + c.absent;
    return total ? Math.round(((c.present + c.late) / total) * 100) : null;
  });
  readonly balance = computed(() => (this.account.hasValue() ? this.account.value().balance : null));

  readonly enrollmentDomain = computed<Domain | null>(() => (this.studentId() ? ['studentId', '=', this.studentId()!] : null));

  refresh() {
    this.version.update((v) => v + 1);
  }
}
