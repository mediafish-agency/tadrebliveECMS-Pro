import { ChangeDetectionStrategy, Component, effect, inject, input, untracked } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TID, type MarkRating, type PortalResultsResponse, type ResultsAverage, type ResultsSubject } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { RATING_TONE } from '@ecms/client/portal/portal-format';
import { PortalProblem } from '../ui/portal-problem';
import { SectionLoad } from './section-load';
import { SECTION_STYLES } from './section-styles';

type AverageKind = 'recitation' | 'homework' | 'exams';
const KINDS: readonly AverageKind[] = ['recitation', 'homework', 'exams'];
const KIND_ICONS: Record<AverageKind, string> = { recitation: '@tui.mic', homework: '@tui.notebook-pen', exams: '@tui.file-pen-line' };

/**
 * OWNER: W6 (Phase 4). «النتائج»: the same data and look as the public results page `/s/<token>` (PublicResultsData,
 * buildResults): the period, then one card per subject and teacher — the attendance rate and the recitation / homework /
 * exam averages with their ratings, and the published exam results. The session-by-session marks are the «التسميع
 * والواجب» tab's.
 */
@Component({
  selector: 'ecms-portal-results-tab',
  imports: [TranslocoDirective, TuiIcon, TuiSkeleton, PortalProblem, ...I18N_PIPES],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.portal.section('results')">
      @switch (load.state()) {
        @case ('loading') {
          <div class="box sub-card" aria-busy="true"><span class="sk sk-title" [tuiSkeleton]="true"></span><span class="sk sk-kpis" [tuiSkeleton]="true"></span></div>
        }
        @case ('failed') { <div class="box"><ecms-portal-problem [problem]="load.problem()" (retry)="reload()" /></div> }
        @default {
          @let d = load.data()!;
          <div class="panel-head" [attr.data-testid]="TID.portal.panelHead">
            <h2>{{ t('portal.tabs.results') }}</h2>
            <span class="count">{{ t(d.period.academicYear ? 'portal.results.periodYear' : 'portal.results.periodRecent', { from: (d.period.from | appDate), to: (d.period.to | appDate) }) }}</span>
          </div>
          @for (s of d.subjects; track $index) {
            <article class="box sub-card" [attr.data-testid]="TID.portal.subject">
              <header class="sub-head">
                <span class="sub-ico" aria-hidden="true"><tui-icon icon="@tui.book-open" /></span>
                <div class="sub-titles">
                  <h3>{{ s.subject ?? t('portal.results.noSubject') }}</h3>
                  @if (s.teacher) { <p>{{ s.teacher }}</p> }
                </div>
              </header>
              <dl class="kpis">
                <div class="kpi">
                  <dt><tui-icon icon="@tui.clipboard-check" />{{ t('portal.results.attendance') }}</dt>
                  @if (s.attendanceRate !== null) {
                    <dd class="v"><bdi dir="ltr">{{ s.attendanceRate | num: 1 : 'percent' }}</bdi></dd>
                    <dd class="s">{{ t('portal.overview.attended', { n: (s.attended | num), of: (s.marked | num) }) }}</dd>
                  } @else { <dd class="v none">—</dd> }
                </div>
                @for (k of kinds; track k) {
                  @let a = average(s, k);
                  <div class="kpi" [class]="a ? 'tone-' + tone(a.rating) : ''">
                    <dt><tui-icon [icon]="kindIcon[k]" />{{ t('portal.results.' + k) }}</dt>
                    @if (a) {
                      <dd class="v"><bdi dir="ltr">{{ a.percent | num: 1 : 'percent' }}</bdi> <span class="rating">{{ rating(a.rating) }}</span></dd>
                      <dd class="s">{{ t('portal.of', { score: (a.score | num), max: (a.max | num) }) }} · {{ t('portal.results.count', { n: (a.count | num) }) }}</dd>
                    } @else { <dd class="v none">—</dd> }
                  </div>
                }
              </dl>
              @if (s.examResults.length) {
                <h4>{{ t('portal.results.examResults') }}</h4>
                <ul class="exams" role="list">
                  @for (x of s.examResults; track $index) {
                    <li class="exam" [class]="x.rating ? 'tone-' + tone(x.rating) : 'tone-muted'">
                      <span class="ex-title">{{ x.title }}</span>
                      <span class="ex-date">{{ x.date | appDate }}</span>
                      @if (x.absent) {
                        <span class="ex-score">{{ t('portal.exams.absent') }}</span>
                      } @else {
                        <span class="ex-score num">{{ t('portal.of', { score: (x.score | num), max: (x.max | num) }) }}</span>
                        <span class="ex-pct num"><bdi dir="ltr">{{ x.percent | num: 1 : 'percent' }}</bdi></span>
                        @if (x.rating) { <span class="rating">{{ rating(x.rating) }}</span> }
                      }
                    </li>
                  }
                </ul>
              }
            </article>
          } @empty {
            <div class="box empty"><tui-icon icon="@tui.chart-no-axes-column" /><strong>{{ t('portal.results.empty') }}</strong></div>
          }
        }
      }
    </div>
  `,
  styles: [SECTION_STYLES, `
    .sub-card { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
    .sub-head { display: flex; align-items: center; gap: 12px; }
    .sub-ico { display: grid; place-items: center; inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); flex: none;
      background: var(--portal-primary-tint, var(--ecms-surface-2)); color: var(--portal-primary-on-tint, var(--ecms-text)); tui-icon { font-size: 20px; } }
    .sub-titles { min-inline-size: 0; h3 { margin: 0; font: var(--ecms-font-heading); } p { margin: 0; color: var(--ecms-text-2); font-size: 13px; } }
    h4 { margin: 4px 0 0; font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 0; }
    @media (min-width: 720px) { .kpis { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
    .kpi { --c: var(--ecms-text); display: flex; flex-direction: column; gap: 2px; padding: 8px 12px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); min-inline-size: 0;
      dt { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--ecms-text-2); tui-icon { font-size: 14px; } }
      dd { margin: 0; } }
    .kpi.tone-ok { --c: var(--ecms-ok); } .kpi.tone-info { --c: var(--ecms-info); } .kpi.tone-warn { --c: var(--ecms-warn); } .kpi.tone-bad { --c: var(--ecms-bad); }
    .v { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--c); }
    .v.none { color: var(--ecms-text-3); }
    .s { font-size: 12px; color: var(--ecms-text-3); }
    .rating { display: inline-block; padding: 0 8px; border-radius: 999px; font-size: 12px; font-weight: 600; line-height: 20px;
      background: color-mix(in srgb, var(--c, var(--ecms-text-2)) 14%, transparent); color: var(--c, var(--ecms-text-2)); }
    .exams { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .exam { --c: var(--ecms-text-2); display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 8px 12px; border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border); }
    .exam.tone-ok { --c: var(--ecms-ok); } .exam.tone-info { --c: var(--ecms-info); } .exam.tone-warn { --c: var(--ecms-warn); } .exam.tone-bad { --c: var(--ecms-bad); }
    .ex-title { flex: 1 1 10rem; min-inline-size: 0; font-weight: 600; }
    .ex-date { color: var(--ecms-text-3); font-size: 12px; }
    .ex-score { font-weight: 600; }
    .ex-pct { color: var(--c); font-weight: 600; }
    .sk-title { block-size: 24px; inline-size: 40%; }
    .sk-kpis { block-size: 72px; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalResultsTab {
  protected readonly TID = TID;
  private api = inject(PortalApi);
  private i18n = inject(I18nService);
  readonly studentId = input.required<number>();
  protected readonly load = new SectionLoad<PortalResultsResponse>();
  protected readonly kinds = KINDS;
  protected readonly kindIcon = KIND_ICONS;

  constructor() {
    effect(() => {
      const id = this.studentId();
      this.i18n.lang();
      untracked(() => void this.load.run(() => this.api.results(id)));
    });
  }

  protected reload(): void {
    void this.load.run(() => this.api.results(this.studentId()));
  }

  protected average(s: ResultsSubject, k: AverageKind): ResultsAverage | null {
    return s[k];
  }

  protected tone(r: MarkRating): string {
    return RATING_TONE[r] ?? 'muted';
  }

  protected rating(r: MarkRating): string {
    return this.i18n.t(`portal.rating.${r}`);
  }
}
