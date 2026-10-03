import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID, addDays } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { EmptyState } from '../../shared/ui/empty-state';
import { fromIsoDate, toIsoDate } from '../payments/dates';
import { AttendanceApi } from './attendance-api';
import { SessionCardView } from './session-card';
import { injectCairoClock, sessionPhase } from './session-phase';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** /attendance?date=YYYY-MM-DD — the day's sessions as cards (جاية / شغالة دلوقتي / خلصت), click → sheet. */
@Component({
  selector: 'ecms-attendance-day',
  imports: [MatButtonModule, MatDatepickerModule, MatIconModule, MatProgressBarModule, MatTooltipModule, TranslocoDirective, SessionCardView, EmptyState, ...I18N_PIPES],
  providers: [provideTranslocoScope('attendance')],
  template: `
    <section class="page" *transloco="let t">
      <header class="head">
        <div class="titles">
          <h1>{{ t('attendance.day.title') }}</h1>
          <p class="date">{{ date() | appDate: 'weekday' }}</p>
        </div>
        <nav class="nav" [attr.aria-label]="t('attendance.day.navLabel')">
          <button mat-icon-button type="button" (click)="go(-1)" [matTooltip]="t('attendance.day.prev')" [attr.aria-label]="t('attendance.day.prev')">
            <mat-icon class="rtl-flip">chevron_left</mat-icon>
          </button>
          <button mat-stroked-button type="button" (click)="today()" [disabled]="isToday()">{{ t('common.today') }}</button>
          <button mat-icon-button type="button" (click)="go(1)" [matTooltip]="t('attendance.day.next')" [attr.aria-label]="t('attendance.day.next')">
            <mat-icon class="rtl-flip">chevron_right</mat-icon>
          </button>
          <input class="picker-input" [matDatepicker]="dp" [value]="dateObj()" (dateChange)="pick($event.value)" tabindex="-1" aria-hidden="true" />
          <mat-datepicker-toggle [for]="dp" [attr.aria-label]="t('attendance.day.pick')" [matTooltip]="t('attendance.day.pick')" />
          <mat-datepicker #dp />
        </nav>
      </header>

      @if (sessions.isLoading()) { <mat-progress-bar mode="indeterminate" /> }

      @if (sessions.error()) {
        <ecms-empty-state icon="cloud_off" [title]="t('attendance.day.loadError')" [message]="''">
          <button mat-flat-button type="button" (click)="sessions.reload()">{{ t('attendance.retry') }}</button>
        </ecms-empty-state>
      } @else if (list().length) {
        <p class="summary">
          {{ t('attendance.day.summary', { n: list().length }) }}
          @if (liveCount()) { · <strong class="live">{{ t('attendance.day.liveNow', { n: liveCount() }) }}</strong> }
        </p>
        <div class="grid">
          @for (s of list(); track s.id; let i = $index) {
            <ecms-session-card [session]="s" [phase]="phases()[i]!" [testid]="TID.attendance.card(i)" />
          }
        </div>
      } @else if (!sessions.isLoading()) {
        <ecms-empty-state icon="event_available" [title]="t('attendance.day.empty')" [message]="t('attendance.day.emptyHint')" />
      }
    </section>
  `,
  styles: `
    .page { padding: 16px; max-inline-size: 1200px; margin-inline: auto; }
    .head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-block-end: 12px; }
    h1 { margin: 0; font-size: 1.4rem; }
    .date { margin: 0; color: var(--mat-sys-on-surface-variant); }
    .nav { display: flex; align-items: center; gap: 4px; }
    .picker-input { inline-size: 0; block-size: 0; padding: 0; border: 0; opacity: 0; position: absolute; pointer-events: none; }
    .summary { color: var(--mat-sys-on-surface-variant); margin: 0 0 12px; }
    .live { color: #1b5e20; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr)); gap: 12px; }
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
  readonly dateObj = computed(() => fromIsoDate(this.date()));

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
  pick(d: Date | null) {
    const v = toIsoDate(d);
    if (v) this.navigate(v);
  }
  private navigate(date: string | null) {
    void this.router.navigate([], { queryParams: { date: date === this.clock().date ? null : date }, replaceUrl: true }).catch((e) => this.toast.error(e));
  }
}
