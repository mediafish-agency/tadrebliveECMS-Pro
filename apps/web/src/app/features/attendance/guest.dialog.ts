import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal, type DestroyRef } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon, TuiLoader, TuiNotification } from '@taiga-ui/core';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import {
  ATTENDANCE_STATUS, TID, type Domain, type GuestCheckResponse, type GuestWarningCode, type M2O, type OverlapSession,
} from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs, dialogContext } from '../../core/ui/dialogs';
import { RecordPicker, type PickedRecord } from '../students/record-picker';
import { AttendanceApi } from '@ecms/client/attendance/attendance-api';

export interface GuestDialogData {
  sessionId: number;
  /** scan path: the student is already checked (no picker) */
  check?: GuestCheckResponse | null;
  /** students already on the sheet (disabled in the picker) */
  onSheet: ReadonlySet<number>;
}

/** Icon (Lucide) and tone of each guest warning. */
export const GUEST_WARNING_UI: Record<GuestWarningCode, { icon: string; tone: 'warn' | 'info' }> = {
  not_enrolled: { icon: '@tui.user-x', tone: 'info' },
  inactive_member: { icon: '@tui.circle-pause', tone: 'warn' },
  time_conflict: { icon: '@tui.clock-alert', tone: 'warn' },
  already_marked_elsewhere: { icon: '@tui.user-check', tone: 'warn' },
  lesson_already_attended: { icon: '@tui.book-check', tone: 'warn' },
  other_subject: { icon: '@tui.book-open', tone: 'info' },
  other_grade: { icon: '@tui.graduation-cap', tone: 'info' },
  parallel_session: { icon: '@tui.users', tone: 'info' },
};

/**
 * «إضافة طالب من مجموعة أخرى»: resolves with the confirmed guest check (or a member's check: just mark them), null when
 * cancelled — or when `destroyRef` (the page) is destroyed, which closes it. Without `check` it starts with a student
 * picker. `label` is the translated title.
 */
export function openGuestDialog(
  dialogs: EcmsDialogs, label: string, data: GuestDialogData, destroyRef?: DestroyRef,
): Promise<GuestCheckResponse | null> {
  return dialogs.open<GuestCheckResponse, GuestDialogData>(GuestDialog, { data, label, size: 'm', destroyRef });
}

const ACTIVE_STUDENTS: Domain = ['status', '=', 'active'];

/**
 * The guest check of one student, explained: each warning with its icon, an Egyptian-Arabic sentence and the sessions
 * behind it (12-hour times; a session in the user's scope links to its sheet, another teacher's group is «مجموعة أخرى»).
 * «تسجيله ضيفًا» confirms (the visit is free), «إلغاء» cancels.
 */
@Component({
  selector: 'ecms-guest-dialog',
  imports: [NgTemplateOutlet, RouterLink, TuiButton, TuiIcon, TuiLoader, TuiNotification, TranslocoDirective, RecordPicker, ...I18N_PIPES],
  providers: [provideTranslocoScope('attendance')],
  template: `
    <div class="content" *transloco="let t" [attr.data-testid]="TID.attendance.guestDialog">
      @if (picking) {
        <ecms-record-picker model="student" [domain]="domain" [fields]="['nameAr', 'nameEn', 'code', 'gradeId']"
          [label]="t('attendance.guest.pick')" [placeholder]="t('attendance.guest.pickPlaceholder')" [hint]="t('attendance.guest.pickHint')"
          [subtitle]="subtitle" [optionDisabled]="onSheet" [testid]="TID.attendance.guestPicker" (picked)="pick($event)" required />
      }

      @if (loading()) {
        <div class="checking"><tui-loader size="s" /><span>{{ t('attendance.guest.checking') }}</span></div>
      }
      @if (error(); as e) {
        <div tuiNotification appearance="negative" size="m" icon="@tui.circle-alert" role="alert">{{ e }}</div>
      }

      @if (check(); as c) {
        <div class="who">
          <span class="avatar" aria-hidden="true">{{ initials(c.student.name) }}</span>
          <div class="who-names">
            <bdi class="trunc name">{{ c.student.name }}</bdi>
            <span class="sub"><bdi dir="ltr" class="num">{{ c.student.code }}</bdi>@if (c.student.grade) { · {{ c.student.grade }} }</span>
          </div>
        </div>

        <ul class="warnings" [attr.aria-label]="t('attendance.guest.warningsLabel')">
          @for (w of c.warnings; track w) {
            <li [class]="'warning ' + ui[w].tone" [attr.data-code]="w" [attr.data-testid]="TID.attendance.guestWarning(w)">
              <tui-icon [icon]="ui[w].icon" class="w-ico" />
              <div class="w-body">
                <strong>{{ w === 'inactive_member' ? t('attendance.guest.inactive.' + (c.enrollmentState ?? 'suspended')) : t('attendance.guest.w.' + w + '.title') }}</strong>
                @switch (w) {
                  @case ('other_subject') { <p>{{ t('attendance.guest.w.other_subject.detail', { subject: c.target.subject ?? '—' }) }}</p> }
                  @case ('other_grade') { <p>{{ t('attendance.guest.w.other_grade.detail', { grade: c.target.grade ?? '—', own: ownGrades() }) }}</p> }
                  @default { <p>{{ t('attendance.guest.w.' + w + '.detail') }}</p> }
                }
                @switch (w) {
                  @case ('time_conflict') {
                    <ul class="sessions">
                      @for (s of c.conflicts; track $index) {
                        <ng-container *ngTemplateOutlet="sess; context: { $implicit: s, tag: s.source === 'schedule' ? t('attendance.guest.fromSchedule') : null }" />
                      }
                    </ul>
                  }
                  @case ('already_marked_elsewhere') {
                    <ul class="sessions">
                      @for (s of c.markedElsewhere; track $index) {
                        <ng-container *ngTemplateOutlet="sess; context: { $implicit: s, tag: statusLabel(s.status) }" />
                      }
                    </ul>
                  }
                  @case ('lesson_already_attended') {
                    <ul class="sessions">
                      @for (s of c.lessonAttended; track $index) {
                        <ng-container *ngTemplateOutlet="sess; context: { $implicit: s, tag: (s.date | appDate: 'weekday') + ' · ' + statusLabel(s.status) }" />
                      }
                    </ul>
                  }
                  @case ('parallel_session') {
                    <ul class="sessions">
                      @for (s of c.parallelSessions; track $index) {
                        <ng-container *ngTemplateOutlet="sess; context: { $implicit: s, tag: parallelTag(s.sameTeacher, s.sameRoom) }" />
                      }
                    </ul>
                  }
                }
              </div>
            </li>
          }
        </ul>
        <!-- what the visit means for the student's own group (lesson numbers) -->
        @if (c.lesson; as l) {
          <p class="lesson-info" [attr.data-kind]="l.kind" [attr.data-testid]="TID.attendance.guestLesson">
            @switch (l.kind) {
              @case ('counts') {
                <tui-icon icon="@tui.circle-check" />
                <span>{{ t('attendance.guest.lesson.counts', { n: l.lessonNo, when: (l.session.date | appDate: 'weekday') }) }}</span>
                @if (l.session.sessionId) {
                  <a class="open" [routerLink]="['/attendance', l.session.sessionId]" (click)="ctx.dismiss()">{{ t('attendance.guest.openSheet') }}</a>
                }
              }
              @case ('pending') { <tui-icon icon="@tui.hash" /><span>{{ t('attendance.guest.lesson.pending', { n: l.lessonNo }) }}</span> }
              @case ('no_number') { <tui-icon icon="@tui.hash" /><span>{{ t('attendance.guest.lesson.no_number') }}</span> }
              @default { <tui-icon icon="@tui.info" /><span>{{ t('attendance.guest.lesson.not_equivalent') }}</span> }
            }
          </p>
        }
        <p class="free"><tui-icon icon="@tui.info" />{{ t('attendance.guest.free') }}</p>

        <ng-template #sess let-s let-tag="tag">
          <li class="sess">
            <bdi class="trunc g-name">{{ s.hidden ? t('attendance.guest.otherGroup') : s.groupName }}</bdi>
            <bdi class="num time">{{ s.startTime | appDate: 'time' }} – {{ s.endTime | appDate: 'time' }}</bdi>
            @if (tag) { <span class="s-tag">{{ tag }}</span> }
            @if (link(s); as id) {
              <a class="open" [routerLink]="['/attendance', id]" (click)="ctx.dismiss()">{{ t('attendance.guest.openSheet') }}</a>
            }
          </li>
        </ng-template>
      }

      <footer class="actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [attr.data-testid]="TID.attendance.guestCancel">
          {{ t('common.cancel') }}
        </button>
        <button tuiButton type="button" appearance="accent" iconStart="@tui.user-plus" [disabled]="!canConfirm()" (click)="confirm()"
                [attr.data-testid]="TID.attendance.guestConfirm">
          {{ t('attendance.guest.confirm') }}
        </button>
      </footer>
    </div>
  `,
  styles: `
    .content { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .checking { display: flex; align-items: center; gap: var(--ecms-space-2); color: var(--ecms-text-2); }
    .who { display: flex; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-2) var(--ecms-space-3);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); min-inline-size: 0; }
    .avatar { flex: none; display: grid; place-items: center; inline-size: 36px; block-size: 36px; border-radius: 50%;
      background: var(--ecms-ink); color: var(--ecms-on-ink); font-weight: 600; font-size: 13px; }
    .who-names { display: flex; flex-direction: column; min-inline-size: 0; }
    .name { font-weight: 600; }
    .sub { color: var(--ecms-text-2); font: var(--tui-typography-body-s); }
    .warnings { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .warning { --c: var(--ecms-info); --bg: var(--ecms-info-bg);
      display: flex; align-items: flex-start; gap: var(--ecms-space-3); padding: var(--ecms-space-2) var(--ecms-space-3);
      border-radius: var(--ecms-radius-m); background: var(--bg); }
    .warning.warn { --c: var(--ecms-warn); --bg: var(--ecms-warn-bg); }
    .w-ico { flex: none; font-size: 20px; color: var(--c); margin-block-start: 2px; }
    .w-body { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; flex: 1;
      strong { color: var(--ecms-text); font-weight: 600; }
      p { margin: 0; color: var(--ecms-text-2); font: var(--tui-typography-body-s); } }
    .sessions { list-style: none; margin: var(--ecms-space-1) 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
    .sess { display: flex; flex-wrap: wrap; align-items: center; gap: 2px var(--ecms-space-2); font: var(--tui-typography-body-s); min-inline-size: 0; }
    .g-name { font-weight: 600; color: var(--ecms-text); }
    .time { color: var(--ecms-text-2); font-variant-numeric: tabular-nums; }
    .s-tag { padding: 0 var(--ecms-space-2); border-radius: var(--ecms-radius-pill); background: var(--ecms-surface); color: var(--ecms-text-2); }
    .open { position: relative; color: var(--ecms-link); font-weight: 500; text-decoration: none; }
    .open:hover { text-decoration: underline; }
    .lesson-info { display: flex; flex-wrap: wrap; align-items: center; gap: 4px var(--ecms-space-2); margin: 0; padding: var(--ecms-space-2) var(--ecms-space-3);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); color: var(--ecms-text-2); font: var(--tui-typography-body-s);
      tui-icon { font-size: 16px; flex: none; }
      &[data-kind='counts'] { background: var(--ecms-ok-bg); color: var(--ecms-ok); font-weight: 500; } }
    .free { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-text-2); font: var(--tui-typography-body-s);
      tui-icon { font-size: 16px; color: var(--ecms-ok); } }
    .actions { display: flex; justify-content: flex-end; gap: var(--ecms-space-2); padding-block-start: var(--ecms-space-2); }
    @media (max-width: 599.98px) {
      .actions { flex-direction: column-reverse; button { inline-size: 100%; } }
      .open::after { content: ''; position: absolute; inset: 50% auto auto 50%; inline-size: max(100%, 44px); block-size: 44px; transform: translate(-50%, -50%); }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GuestDialog {
  protected readonly ctx = dialogContext<GuestDialogData, GuestCheckResponse>();
  private readonly data = this.ctx.data;
  private api = inject(AttendanceApi);
  private i18n = inject(I18nService);
  private toast = inject(Toast);
  protected readonly TID = TID;
  protected readonly ui = GUEST_WARNING_UI;
  protected readonly domain = ACTIVE_STUDENTS;
  protected readonly picking = !this.data.check;

  readonly check = signal<GuestCheckResponse | null>(this.data.check ?? null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly canConfirm = computed(() => !!this.check() && !this.loading() && !this.error());
  /** grades of the student's own groups (or the student's own grade), for other_grade */
  readonly ownGrades = computed(() => {
    const c = this.check();
    if (!c) return '';
    const grades = [...new Set(c.groups.map((g) => g.grade).filter((g): g is string => !!g))];
    const list = grades.length ? grades : c.student.grade ? [c.student.grade] : [];
    return list.length ? list.join(this.i18n.lang() === 'ar' ? '، ' : ', ') : '—';
  });
  private seq = 0;

  protected readonly onSheet = (r: PickedRecord): boolean => this.data.onSheet.has(r.id);
  protected readonly subtitle = (r: PickedRecord): string | null => {
    const grade = (r['gradeId'] as M2O | null | undefined)?.display ?? null;
    const on = this.data.onSheet.has(r.id) ? this.i18n.t('attendance.guest.onSheet') : null;
    return [grade, on].filter(Boolean).join(' · ') || null;
  };

  protected pick(r: PickedRecord) {
    const n = ++this.seq;
    this.check.set(null);
    this.error.set(null);
    this.loading.set(true);
    this.api.guestCheck(this.data.sessionId, { studentId: r.id }).subscribe({
      next: (c) => {
        if (n !== this.seq) return;
        this.loading.set(false);
        // a member of the group: nothing to confirm, the sheet just marks them
        if (c.memberState === 'member') this.ctx.close(c);
        else this.check.set(c);
      },
      error: (e) => {
        if (n !== this.seq) return;
        this.loading.set(false);
        this.error.set(this.toast.message(e));
      },
    });
  }

  protected confirm() {
    const c = this.check();
    if (c && this.canConfirm()) this.ctx.close(c);
  }

  /** the sheet of a session in the user's scope */
  protected link(s: OverlapSession): number | null {
    return !s.hidden && s.sessionId ? s.sessionId : null;
  }

  protected statusLabel(status: string): string {
    const o = ATTENDANCE_STATUS.find((x) => x.value === status);
    return o ? this.i18n.l(o.label) : status;
  }

  protected parallelTag(sameTeacher: boolean, sameRoom: boolean): string {
    const parts = [sameTeacher && this.i18n.t('attendance.guest.sameTeacher'), sameRoom && this.i18n.t('attendance.guest.sameRoom')];
    return parts.filter(Boolean).join(' · ');
  }

  protected initials(name: string): string {
    return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0)).join('');
  }
}
