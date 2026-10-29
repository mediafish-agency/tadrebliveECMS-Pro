import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { TuiDay } from '@taiga-ui/cdk';
import { TuiButton, TuiCalendar, TuiDropdown, TuiHint } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID, addDays } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { dayToIso, isoToDay } from '../../core/ui/taiga.providers';
import { EmptyState } from '../../shared/ui/empty-state';
import { AttendanceApi } from '@ecms/client/attendance/attendance-api';
import { SessionCardView } from './session-card';
import { injectCairoClock, sessionPhase } from '@ecms/client/attendance/session-phase';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** /attendance?date=YYYY-MM-DD — the day's sessions as cards (قادمة / جارية الآن / انتهت), click → sheet. */
@Component({
  selector: 'ecms-attendance-day',
  imports: [TuiButton, TuiCalendar, TuiDropdown, TuiHint, TuiSkeleton, TranslocoDirective, SessionCardView, EmptyState, ...I18N_PIPES],
  providers: [provideTranslocoScope('attendance')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t">
      <header class="head">
        <div class="titles">
          <h1 class="signal-title">{{ t('attendance.day.title') }}</h1>
          <p class="date">
            <span>{{ date() | appDate: 'weekday' }}</span>
            @if (isToday()) { <span class="today-chip">{{ t('common.today') }}</span> }
          </p>
        </div>
        <nav class="nav" [attr.aria-label]="t('attendance.day.navLabel')" [attr.data-testid]="TID.attendance.dayNav">
          <button tuiIconButton type="button" appearance="secondary" iconStart="@tui.chevron-left" class="rtl-flip-icon"
                  [tuiHint]="t('attendance.day.prev')" (click)="go(-1)">{{ t('attendance.day.prev') }}</button>
          <button tuiButton type="button" appearance="secondary" (click)="today()" [disabled]="isToday()">{{ t('common.today') }}</button>
          <button tuiIconButton type="button" appearance="secondary" iconStart="@tui.chevron-right" class="rtl-flip-icon"
                  [tuiHint]="t('attendance.day.next')" (click)="go(1)">{{ t('attendance.day.next') }}</button>
          <button tuiIconButton type="button" appearance="secondary" iconStart="@tui.calendar-days"
                  [tuiHint]="t('attendance.day.pick')" [tuiDropdown]="calendar" [(tuiDropdownOpen)]="pickerOpen">{{ t('attendance.day.pick') }}</button>
          <ng-template #calendar>
            <tui-calendar [value]="day()" (dayClick)="pick($event)" />
          </ng-template>
        </nav>
      </header>

      @if (sessions.error()) {
        <div class="panel">
          <ecms-empty-state icon="cloud-off" [title]="t('attendance.day.loadError')" message="">
            <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="sessions.reload()">{{ t('attendance.retry') }}</button>
          </ecms-empty-state>
        </div>
      } @else if (sessions.isLoading() && !list().length) {
        <div class="grid" aria-busy="true">
          @for (i of [1, 2, 3]; track i) {
            <div class="sk-card">
              <span class="sk sk-chip" [tuiSkeleton]="true">—</span>
              <span class="sk sk-title" [tuiSkeleton]="true">—</span>
              <span class="sk sk-line" [tuiSkeleton]="true">—</span>
              <span class="sk sk-bar" [tuiSkeleton]="true">—</span>
            </div>
          }
        </div>
      } @else if (list().length) {
        <p class="summary">
          <span>{{ t('attendance.day.summary', { n: list().length }) }}</span>
          @if (liveCount()) { <span class="live"><span class="live-dot" aria-hidden="true"></span>{{ t('attendance.day.liveNow', { n: liveCount() }) }}</span> }
        </p>
        <div class="grid stagger" [attr.data-testid]="TID.attendance.daySessions">
          @for (s of list(); track s.id; let i = $index) {
            <ecms-session-card [session]="s" [phase]="phases()[i]!" [testid]="TID.attendance.card(i)" />
          }
        </div>
      } @else {
        <div class="panel" [attr.data-testid]="TID.attendance.daySessions">
          <ecms-empty-state icon="calendar-check" [title]="t('attendance.day.empty')" [message]="t('attendance.day.emptyHint')" />
        </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; min-block-size: 100%; }
    .head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--ecms-space-3) var(--ecms-space-4); }
    .titles { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    h1 { margin: 0; }
    .date { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-text-2); padding-inline-start: 19px; }
    .today-chip { padding: 0 var(--ecms-space-2); border-radius: var(--ecms-radius-pill); background: var(--ecms-ink-soft); color: var(--ecms-text);
      font-size: 12px; font-weight: 500; line-height: 22px; }
    .nav { display: flex; align-items: center; gap: var(--ecms-space-2); }
    .rtl-flip-icon::before { transform: scaleX(var(--tui-inline, 1)); }
    .summary { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-4); margin: 0; color: var(--ecms-text-2); }
    .live { display: inline-flex; align-items: center; gap: 6px; color: var(--ecms-ok); font-weight: 600; }
    .live-dot { inline-size: 8px; block-size: 8px; border-radius: 50%; background: currentColor; box-shadow: 0 0 0 3px var(--ecms-ok-bg); }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: var(--ecms-space-4); }
    .panel { background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1); }
    .sk-card { display: flex; flex-direction: column; gap: var(--ecms-space-3); padding: var(--ecms-space-4) var(--ecms-space-5);
      background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1); }
    .sk { display: block; border-radius: var(--ecms-radius-s); }
    .sk-chip { inline-size: 96px; block-size: 22px; border-radius: var(--ecms-radius-pill); }
    .sk-title { inline-size: 60%; block-size: 22px; }
    .sk-line { inline-size: 80%; block-size: 14px; }
    .sk-bar { block-size: 8px; border-radius: var(--ecms-radius-pill); }
    @media (max-width: 599.98px) {
      .head { flex-direction: column; align-items: stretch; }
      .nav { justify-content: space-between; }
      .nav > button[tuiButton] { flex: 1; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AttendanceDayPage {
  private api = inject(AttendanceApi);
  private router = inject(Router);
  private toast = inject(Toast);
  protected readonly TID = TID;
  private readonly clock = injectCairoClock();

  /** ?date=YYYY-MM-DD (bound from the query string) */
  readonly dateParam = input<string | undefined>(undefined, { alias: 'date' });
  readonly date = computed(() => {
    const d = this.dateParam();
    return d && ISO_DATE.test(d) ? d : this.clock().date;
  });
  readonly isToday = computed(() => this.date() === this.clock().date);
  readonly day = computed(() => isoToDay(this.date()));
  protected readonly pickerOpen = signal(false);

  readonly sessions = rxResource({ params: () => this.date(), stream: ({ params }) => this.api.day(params) });
  readonly list = computed(() => (this.sessions.hasValue() ? this.sessions.value() : []));
  readonly phases = computed(() => this.list().map((s) => sessionPhase(s, this.clock())));
  readonly liveCount = computed(() => this.phases().filter((p) => p === 'live').length);

  go(days: number) {
    this.navigate(addDays(this.date(), days));
  }
  today() {
    this.navigate(null);
  }
  pick(d: TuiDay | null) {
    this.pickerOpen.set(false);
    const v = dayToIso(d);
    if (v) this.navigate(v);
  }
  private navigate(date: string | null) {
    void this.router.navigate([], { queryParams: { date: date === this.clock().date ? null : date }, replaceUrl: true }).catch((e) => this.toast.error(e));
  }
}
