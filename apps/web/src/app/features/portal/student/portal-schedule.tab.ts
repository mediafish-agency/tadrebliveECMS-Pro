import { ChangeDetectionStrategy, Component, effect, inject, input, untracked } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TID, type PortalScheduleResponse } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { PortalProblem } from '../ui/portal-problem';
import { SectionLoad } from './section-load';
import { SECTION_STYLES } from './section-styles';
import { UserAvatar } from '../../../shared/ui/user-avatar';

/**
 * OWNER: W6 (Phase 4). «المواعيد»: the student's groups with their weekly appointments (the day, «4:00 م – 6:00 م», the
 * room) and the next sessions (at most 10: the day, the time, the group, the lesson).
 */
@Component({
  selector: 'ecms-portal-schedule-tab',
  imports: [TranslocoDirective, TuiIcon, TuiSkeleton, PortalProblem, UserAvatar, ...I18N_PIPES],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.portal.section('schedule')">
      @switch (load.state()) {
        @case ('loading') {
          <div class="box rows" aria-busy="true">@for (i of [0, 1, 2]; track i) { <span class="sk sk-row" [tuiSkeleton]="true"></span> }</div>
        }
        @case ('failed') { <div class="box"><ecms-portal-problem [problem]="load.problem()" (retry)="reload()" /></div> }
        @default {
          @let d = load.data()!;
          <div class="panel-head" [attr.data-testid]="TID.portal.panelHead"><h2>{{ t('portal.schedule.groups') }}</h2></div>
          @if (d.groups.length) {
            <div class="groups">
              @for (g of d.groups; track $index) {
                <article class="box group" [attr.data-testid]="TID.portal.group">
                  <h3>{{ g.group }}</h3>
                  <p class="row-sub">
                    @if (g.subject) { <span>{{ g.subject }}</span> }
                    @if (g.teacher) { <span class="person"><ecms-user-avatar size="xs" [name]="g.teacher" [src]="g.teacherAvatar" />{{ g.teacher }}</span> }
                  </p>
                  @if (g.slots.length) {
                    <ul class="slots" role="list">
                      @for (s of g.slots; track $index) {
                        <li>
                          <span class="day">{{ t('portal.days.' + s.day) }}</span>
                          <bdi class="num">{{ s.start | appDate: 'time' }} – {{ s.end | appDate: 'time' }}</bdi>
                          @if (s.room) { <span class="room"><tui-icon icon="@tui.map-pin" />{{ s.room }}</span> }
                        </li>
                      }
                    </ul>
                  } @else {
                    <p class="count">{{ t('portal.schedule.noSlots') }}</p>
                  }
                </article>
              }
            </div>
          } @else {
            <div class="box empty"><tui-icon icon="@tui.calendar-days" /><strong>{{ t('portal.schedule.empty') }}</strong></div>
          }

          @if (d.upcoming.length) {
            <div class="panel-head" [attr.data-testid]="TID.portal.panelHead"><h2>{{ t('portal.schedule.upcoming') }}</h2></div>
            <ul class="box rows" role="list" [attr.data-testid]="TID.portal.rows">
              @for (n of d.upcoming; track $index) {
                <li class="row">
                  <div class="row-main">
                    <span class="row-title">{{ n.date | appDate: 'weekday' }}</span>
                    <span class="row-sub">
                      <span>{{ n.group }}</span>
                      @if (n.subject) { <span>{{ n.subject }}</span> }
                      @if (n.lessonNo !== null) { <span>{{ t('portal.fields.lessonNo', { n: (n.lessonNo | num) }) }}</span> }
                      @if (n.room) { <span>{{ n.room }}</span> }
                    </span>
                  </div>
                  <div class="row-end"><bdi class="num time">{{ n.startTime | appDate: 'time' }}</bdi></div>
                </li>
              }
            </ul>
          }
        }
      }
    </div>
  `,
  styles: [SECTION_STYLES, `
    .groups { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
    @media (min-width: 640px) { .groups { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .group { padding: 16px; display: flex; flex-direction: column; gap: 6px; }
    .group h3 { margin: 0; font: var(--ecms-font-heading); }
    .group .row-sub { margin: 0; }
    .person { display: inline-flex; align-items: center; gap: 6px; }
    .slots { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .slots li { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 8px 12px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .day { font-weight: 600; min-inline-size: 4.5em; }
    .room { display: inline-flex; align-items: center; gap: 4px; color: var(--ecms-text-2); font-size: 13px; tui-icon { font-size: 14px; } }
    .time { font-weight: 600; white-space: nowrap; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalScheduleTab {
  protected readonly TID = TID;
  private api = inject(PortalApi);
  private i18n = inject(I18nService);
  readonly studentId = input.required<number>();
  protected readonly load = new SectionLoad<PortalScheduleResponse>();

  constructor() {
    effect(() => {
      const id = this.studentId();
      this.i18n.lang();
      untracked(() => void this.load.run(() => this.api.schedule(id)));
    });
  }

  protected reload(): void {
    void this.load.run(() => this.api.schedule(this.studentId()));
  }
}
