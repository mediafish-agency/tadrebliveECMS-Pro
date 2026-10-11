import { Injectable, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { isTeacherLimited, userCan, type AttendanceStatus, type Domain, type PermUser } from '@ecms/shared';

/** an attendance row's effective status (the attendance model's effectiveStatus) */
export type EffectiveStatus = AttendanceStatus | 'covered';
import { ModelApi } from '../../core/api/model-api.service';
import { AuthService } from '../../core/auth/auth.service';
import { BillingApi } from '../payments/billing-api';

/**
 * GET API.billing.account answers any of these (billing.controller.ts assertCanAny); without one the student's account is
 * never asked for (no 403) and the «خطة الدفع والمدفوعات» tab is not shown. A teacher-limited user never reads it, whatever
 * their roles grant (teachers never see money: canSeeBalances), so the tab never shows for them.
 */
export const ACCOUNT_READ_PERMS = ['installment:read', 'payment:read', 'payment:collect', 'student-plan:read'] as const;

/** May read a student's billing account: one of ACCOUNT_READ_PERMS, never a teacher-limited user. */
export function canReadStudentAccount(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && ACCOUNT_READ_PERMS.some((p) => userCan(u, p));
}

export type StudentTab = 'basic' | 'guardian' | 'groups' | 'attendance' | 'marks' | 'billing' | 'lms';
/** A tab of the page: a built-in one, or a form extension's (`ext:<key>`, engine/form/form-extensions.ts; Phase 4 «البوابة»). */
export type StudentTabKey = StudentTab | `ext:${string}`;
/** `lms` («المنصة») shows only with lms:sync while the LMS integration is enabled (StudentTabs). */
export const STUDENT_TABS: readonly StudentTab[] = ['basic', 'guardian', 'groups', 'attendance', 'marks', 'billing', 'lms'];
export const isStudentTab = (v: unknown): v is StudentTab => typeof v === 'string' && (STUDENT_TABS as readonly string[]).includes(v);

/**
 * Shared state of one student form (provided by StudentForm): the saved id, the active tab and the related data
 * (attendance counts, billing account) used by the header stat buttons and the tabs. `refresh()` reloads it all.
 */
@Injectable()
export class StudentFormState {
  private api = inject(ModelApi);
  private billing = inject(BillingApi);
  private auth = inject(AuthService);

  readonly studentId = signal<number | null>(null);
  readonly tab = signal<StudentTabKey>('basic');
  /** bumped after enrollments / payments / plans change → embedded lists re-render */
  readonly version = signal(0);

  /**
   * The student's own-group attendance by effective status (an absence made up by attending the same lesson in another
   * group counts as «حضر في مجموعة أخرى»), and how many visits to other groups they made (not counted in the rate).
   */
  readonly attendance = rxResource({
    params: () => (this.studentId() ? { id: this.studentId()!, v: this.version() } : undefined),
    stream: ({ params }) =>
      this.api.readGroup('attendance', { domain: ['studentId', '=', params.id], groupBy: ['guest', 'effectiveStatus'] }).pipe(
        map((r) => {
          const counts: Record<EffectiveStatus, number> & { visits: number } = { present: 0, late: 0, excused: 0, absent: 0, covered: 0, visits: 0 };
          for (const g of r.groups) {
            const [guest, status] = g.key as [unknown, string];
            if (guest === true) counts.visits += g.count;
            else if (status in counts && status !== 'visits') counts[status as EffectiveStatus] += g.count;
          }
          return counts;
        }),
      ),
  });

  /** may read the student's billing account (ACCOUNT_READ_PERMS, never a teacher-limited user) */
  readonly canReadAccount = computed(() => canReadStudentAccount(this.auth.user()));

  readonly account = rxResource({
    params: () => (this.studentId() && this.canReadAccount() ? { id: this.studentId()!, v: this.version() } : undefined),
    stream: ({ params }) => this.billing.account(params.id),
  });

  readonly attendanceCounts = computed(() => (this.attendance.hasValue() ? this.attendance.value() : null));
  /** (present + late + covered) / all own-group marks, or null when there is no attendance yet; visits are not counted */
  readonly attendanceRate = computed(() => {
    const c = this.attendanceCounts();
    if (!c) return null;
    const total = c.present + c.late + c.excused + c.absent + c.covered;
    return total ? Math.round(((c.present + c.late + c.covered) / total) * 100) : null;
  });
  readonly balance = computed(() => (this.account.hasValue() ? this.account.value().balance : null));

  readonly enrollmentDomain = computed<Domain | null>(() => (this.studentId() ? ['studentId', '=', this.studentId()!] : null));

  refresh() {
    this.version.update((v) => v + 1);
  }
}
