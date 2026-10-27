import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TID, type PortalOverview } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { SECTION_STYLES } from './section-styles';
import { UserAvatar } from '../../../shared/ui/user-avatar';

/**
 * OWNER: W6 (Phase 4). «نظرة عامة»: the attendance rate of the results period (own groups; attended / marked) and the
 * next session (day, time 12-hour, group, subject, teacher's display name, room, lesson number). From PortalOverview;
 * a figure whose section the center switched off is absent from the answer and from the page.
 */
@Component({
  selector: 'ecms-portal-overview-tab',
  imports: [TranslocoDirective, TuiIcon, UserAvatar, ...I18N_PIPES],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.portal.section('overview')">
      <dl class="kpis">
        @if (showAttendance()) {
          <div class="kpi box" [attr.data-testid]="TID.portal.attendanceRate">
            <dt><span class="kpi-ico" aria-hidden="true"><tui-icon icon="@tui.clipboard-check" /></span>{{ t('portal.overview.attendanceRate') }}</dt>
            @if (o().attendanceRate !== null) {
              <dd class="kpi-value"><bdi dir="ltr">{{ o().attendanceRate | num: 1 : 'percent' }}</bdi></dd>
              <dd class="kpi-sub">{{ t('portal.overview.attended', { n: (o().attended | num), of: (o().marked | num) }) }}</dd>
            } @else {
              <dd class="kpi-none">{{ t('portal.overview.noAttendance') }}</dd>
            }
          </div>
        }
        @if (showNext()) {
          <div class="kpi box" [attr.data-testid]="TID.portal.nextSession">
            <dt><span class="kpi-ico" aria-hidden="true"><tui-icon icon="@tui.calendar-clock" /></span>{{ t('portal.overview.nextSession') }}</dt>
            @if (o().nextSession; as n) {
              <dd class="kpi-when">{{ n.date | appDate: 'weekday' }}</dd>
              <dd class="kpi-sub"><bdi>{{ n.startTime | appDate: 'time' }} – {{ n.endTime | appDate: 'time' }}</bdi></dd>
            } @else {
              <dd class="kpi-none">{{ t('portal.overview.noNext') }}</dd>
            }
          </div>
        }
      </dl>

      @if (!showAttendance() && !showNext()) {
        <div class="box empty"><tui-icon icon="@tui.layout-dashboard" /><strong>{{ t('portal.overview.nothing') }}</strong></div>
      }
      @if (showNext() && o().nextSession; as n) {
        <section class="box next" aria-labelledby="portal-next-title">
          <h2 id="portal-next-title">{{ t('portal.overview.nextDetails') }}</h2>
          <dl class="facts">
            <div><dt>{{ t('portal.fields.group') }}</dt><dd>{{ n.group }}</dd></div>
            @if (n.subject) { <div><dt>{{ t('portal.fields.subject') }}</dt><dd>{{ n.subject }}</dd></div> }
            @if (n.teacher) {
              <!-- the teacher's photo only with their consent (teacherAvatar), else the initials -->
              <div><dt>{{ t('portal.fields.teacher') }}</dt><dd class="person"><ecms-user-avatar size="s" [name]="n.teacher" [src]="n.teacherAvatar" />{{ n.teacher }}</dd></div>
            }
            @if (n.room) { <div><dt>{{ t('portal.fields.room') }}</dt><dd>{{ n.room }}</dd></div> }
            @if (n.lessonNo !== null) { <div><dt>{{ t('portal.fields.lesson') }}</dt><dd class="num">{{ n.lessonNo | num }}</dd></div> }
            <div><dt>{{ t('portal.fields.date') }}</dt><dd>{{ n.date | appDate }}</dd></div>
          </dl>
        </section>
      }
    </div>
  `,
  styles: [SECTION_STYLES, `
    .kpis { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; margin: 0; }
    @media (min-width: 600px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .kpi { display: flex; flex-direction: column; gap: 4px; padding: 16px; min-inline-size: 0; }
    dt { display: flex; align-items: center; gap: 8px; color: var(--ecms-text-2); font: var(--ecms-font-label); }
    .kpi-ico { display: grid; place-items: center; inline-size: 32px; block-size: 32px; border-radius: var(--ecms-radius-m);
      background: var(--portal-primary-tint, var(--ecms-surface-2)); color: var(--portal-primary-on-tint, var(--ecms-text)); tui-icon { font-size: 18px; } }
    dd { margin: 0; }
    .kpi-value { font: var(--ecms-font-kpi); font-variant-numeric: tabular-nums; color: var(--ecms-text); margin-block-start: 4px; }
    .kpi-when { font-size: 18px; font-weight: 600; margin-block-start: 6px; }
    .kpi-sub { color: var(--ecms-text-2); font-size: 13px; }
    .kpi-none { color: var(--ecms-text-3); margin-block-start: 6px; }
    .next { padding: 16px; }
    .next h2 { margin: 0 0 8px; font: var(--ecms-font-heading); }
    .facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 140px), 1fr)); gap: 12px 16px; margin: 0; }
    .facts div { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .facts dt { font: var(--ecms-font-caption); }
    .facts dd { font-weight: 500; overflow-wrap: anywhere; }
    .facts dd.person { display: flex; align-items: center; gap: 8px; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalOverviewTab {
  protected readonly TID = TID;
  readonly o = input.required<PortalOverview>();
  /** A7 leaves a figure out when its section is off (attendance → the rate, schedule → the next session) */
  protected readonly showAttendance = computed(() => this.o().attendanceRate !== undefined && this.o().sections?.attendance !== false);
  protected readonly showNext = computed(() => this.o().nextSession !== undefined && this.o().sections?.schedule !== false);
}
