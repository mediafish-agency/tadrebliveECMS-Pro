import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { TID, type PortalAttendanceResponse, type PortalAttendanceRow, type PortalAttendanceStatus } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { PortalProblem } from '../ui/portal-problem';
import { SectionLoad } from './section-load';
import { SECTION_STYLES } from './section-styles';

/** The colour of an attendance status (an absence made up in another group counts as attended). */
export const ATTENDANCE_TONE: Readonly<Record<PortalAttendanceStatus, string>> = {
  present: 'ok', covered: 'ok', late: 'warn', excused: 'info', absent: 'bad',
};

/**
 * OWNER: W6 (Phase 4). «الحضور»: the attendance history, newest first, PORTAL_LIMITS.attendancePageSize rows a page
 * («عرض المزيد» appends the next page). Each row: the day, the time, the group and subject, the status with its colour,
 * «في مجموعة أخرى» for a visit to another group's session.
 */
@Component({
  selector: 'ecms-portal-attendance-tab',
  imports: [TranslocoDirective, TuiButton, TuiButtonLoading, TuiIcon, TuiSkeleton, PortalProblem, ...I18N_PIPES],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.portal.section('attendance')">
      @switch (load.state()) {
        @case ('loading') {
          <div class="box rows" aria-busy="true">@for (i of [0, 1, 2, 3]; track i) { <span class="sk sk-row" [tuiSkeleton]="true"></span> }</div>
        }
        @case ('failed') { <div class="box"><ecms-portal-problem [problem]="load.problem()" (retry)="reload()" /></div> }
        @default {
          <div class="panel-head" [attr.data-testid]="TID.portal.panelHead">
            <h2>{{ t('portal.tabs.attendance') }}</h2>
            <span class="count">{{ t('portal.attendance.total', { n: (total() | num) }) }}</span>
          </div>
          @if (rows().length) {
            <ul class="box rows" role="list" [attr.data-testid]="TID.portal.rows">
              @for (r of rows(); track $index) {
                <li class="row">
                  <div class="row-main">
                    <span class="row-title">{{ r.date | appDate: 'weekday' }}</span>
                    <span class="row-sub">
                      <bdi>{{ r.startTime | appDate: 'time' }}</bdi>
                      <span>{{ r.group }}</span>
                      @if (r.subject) { <span>{{ r.subject }}</span> }
                      @if (r.lessonNo !== null) { <span>{{ t('portal.fields.lessonNo', { n: (r.lessonNo | num) }) }}</span> }
                    </span>
                  </div>
                  <div class="row-end">
                    <span class="chip" [class]="'tone-' + tone(r.status)" [attr.data-status]="r.status" [attr.data-testid]="TID.portal.chip">{{ t('portal.status.' + r.status) }}</span>
                    @if (r.otherGroup) { <span class="tag">{{ t('portal.attendance.otherGroup') }}</span> }
                  </div>
                </li>
              }
            </ul>
            @if (rows().length < total()) {
              <div class="more">
                <button tuiButton type="button" appearance="secondary" size="m" [loading]="moreBusy()" (click)="more()" [attr.data-testid]="TID.portal.more">{{ t('portal.more') }}</button>
              </div>
            }
            @if (moreFailed()) { <p class="count" role="alert">{{ t('portal.errors.generic') }}</p> }
          } @else {
            <div class="box empty"><tui-icon icon="@tui.clipboard-check" /><strong>{{ t('portal.attendance.empty') }}</strong></div>
          }
        }
      }
    </div>
  `,
  styles: [SECTION_STYLES],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalAttendanceTab {
  protected readonly TID = TID;
  private api = inject(PortalApi);
  private i18n = inject(I18nService);
  readonly studentId = input.required<number>();

  protected readonly load = new SectionLoad<PortalAttendanceResponse>();
  private readonly extra = signal<PortalAttendanceRow[]>([]);
  private readonly page = signal(1);
  protected readonly moreBusy = signal(false);
  protected readonly moreFailed = signal(false);
  protected readonly rows = computed(() => [...(this.load.data()?.rows ?? []), ...this.extra()]);
  protected readonly total = computed(() => this.load.data()?.total ?? 0);

  constructor() {
    effect(() => {
      const id = this.studentId();
      this.i18n.lang();
      untracked(() => this.fetch(id));
    });
  }

  protected tone(s: PortalAttendanceStatus): string {
    return ATTENDANCE_TONE[s] ?? 'muted';
  }

  protected reload(): void {
    this.fetch(this.studentId());
  }

  private fetch(id: number): void {
    this.extra.set([]);
    this.page.set(1);
    this.moreFailed.set(false);
    void this.load.run(() => this.api.attendance(id, 1));
  }

  protected async more(): Promise<void> {
    if (this.moreBusy()) return;
    const id = this.studentId();
    const next = this.page() + 1;
    this.moreBusy.set(true);
    this.moreFailed.set(false);
    try {
      const r = await this.api.attendance(id, next);
      if (id !== this.studentId()) return;
      this.extra.update((rows) => [...rows, ...r.rows]);
      this.page.set(next);
    } catch {
      this.moreFailed.set(true);
    } finally {
      this.moreBusy.set(false);
    }
  }
}
