import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import {
  EFFECTIVE_ATTENDANCE_STATUS, TID, markRatingDef,
  type AttendanceStatus, type MarkRating, type MarkValue, type ResultsAverage, type ResultsSubject,
} from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';

type AverageKind = 'recitation' | 'homework' | 'exams';
const AVERAGE_KINDS: readonly AverageKind[] = ['recitation', 'homework', 'exams'];

/**
 * The cards of a student's results «الدرجات» (one per subject and teacher): attendance rate, the recitation /
 * homework / exam averages with their ratings, the published exams and the latest sessions with their marks.
 * Presentational: the public page `/s/:token` and the student page's tab both render it (the host provides the
 * `marks` translation scope). Numbers go through the app's number pipes (left to right in Arabic).
 */
@Component({
  selector: 'ecms-results-view',
  imports: [TranslocoDirective, TuiIcon, ...I18N_PIPES],
  template: `
    <div class="subjects" *transloco="let t">
      @for (s of subjects(); track $index; let i = $index) {
        <article class="subject" [attr.data-testid]="subjectId(i)">
          <header class="sub-head">
            <span class="sub-ico" aria-hidden="true"><tui-icon icon="@tui.book-open" /></span>
            <div class="sub-titles">
              <h2>{{ s.subject ?? t('marks.noSubject') }}</h2>
              @if (s.teacher) { <p class="teacher">{{ s.teacher }}</p> }
            </div>
          </header>

          <dl class="kpis">
            <div class="kpi" [attr.data-testid]="averageId(i, 'attendance')">
              <dt><tui-icon icon="@tui.clipboard-check" />{{ t('marks.attendance') }}</dt>
              @if (s.attendanceRate !== null) {
                <dd class="num"><bdi dir="ltr">{{ s.attendanceRate | num: 1 : 'percent' }}</bdi></dd>
                <dd class="sub">{{ t('marks.attended', { n: (s.attended | num), of: (s.marked | num) }) }}</dd>
              } @else {
                <dd class="none">—</dd>
              }
            </div>
            @for (k of averageKinds; track k) {
              @let a = average(s, k);
              <div class="kpi" [attr.data-tone]="a ? tone(a.rating) : null" [attr.data-testid]="averageId(i, k)">
                <dt><tui-icon [icon]="kindIcon[k]" />{{ t('marks.' + k) }}</dt>
                @if (a) {
                  <dd class="num"><bdi dir="ltr">{{ a.percent | num: 1 : 'percent' }}</bdi> <span class="rating">{{ ratingLabel(a.rating) }}</span></dd>
                  <dd class="sub">{{ t('marks.of', { score: (a.score | num), max: (a.max | num) }) }} · {{ t('marks.count', { n: (a.count | num) }) }}</dd>
                } @else {
                  <dd class="none">—</dd>
                }
              </div>
            }
          </dl>

          @if (s.examResults.length) {
            <h3>{{ t('marks.examResults') }}</h3>
            <ul class="exams">
              @for (x of s.examResults; track $index; let j = $index) {
                <li class="exam" [attr.data-tone]="x.rating ? tone(x.rating) : 'muted'" [attr.data-testid]="examId(i, j)">
                  <span class="ex-title">{{ x.title }}</span>
                  <span class="ex-date">{{ x.date | appDate }}</span>
                  @if (x.absent) {
                    <span class="ex-score absent">{{ t('marks.absent') }}</span>
                  } @else {
                    <span class="ex-score">{{ t('marks.of', { score: (x.score | num), max: (x.max | num) }) }}</span>
                    <span class="ex-pct num"><bdi dir="ltr">{{ x.percent | num: 1 : 'percent' }}</bdi></span>
                    <span class="rating">{{ ratingLabel(x.rating!) }}</span>
                  }
                </li>
              }
            </ul>
          }

          @if (s.sessions.length) {
            <h3>{{ t('marks.latestSessions') }}</h3>
            <table class="sessions">
              <thead>
                <tr>
                  <th scope="col">{{ t('marks.date') }}</th>
                  <th scope="col" class="c-lesson">{{ t('marks.lesson') }}</th>
                  <th scope="col">{{ t('marks.status') }}</th>
                  <th scope="col">{{ t('marks.recitation') }}</th>
                  <th scope="col">{{ t('marks.homework') }}</th>
                </tr>
              </thead>
              <tbody>
                @for (r of s.sessions; track $index; let j = $index) {
                  <tr [attr.data-status]="r.status" [attr.data-testid]="sessionId(i, j)">
                    <td class="c-date">{{ r.date | appDate }}</td>
                    <td class="c-lesson num">{{ r.lessonNo === null ? '—' : (r.lessonNo | num) }}</td>
                    <td class="c-status">
                      <span class="status"><span class="dot" aria-hidden="true"></span>{{ statusLabel(r.status) }}</span>
                      @if (r.otherGroup) { <span class="other">{{ t('marks.otherGroup') }}</span> }
                    </td>
                    <td class="c-mark" [attr.data-label]="t('marks.recitation')">{{ markText(r.recitation, t('marks.of', { score: (r.recitation?.score | num), max: (r.recitation?.max | num) })) }}</td>
                    <td class="c-mark" [attr.data-label]="t('marks.homework')">{{ markText(r.homework, t('marks.of', { score: (r.homework?.score | num), max: (r.homework?.max | num) })) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }

          @if (!s.sessions.length && !s.examResults.length) {
            <p class="empty">{{ t('marks.nothingYet') }}</p>
          }
        </article>
      } @empty {
        <p class="empty all">{{ t('marks.noResults') }}</p>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .subjects { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .subject {
      display: flex; flex-direction: column; gap: var(--ecms-space-3); padding: var(--ecms-space-4) var(--ecms-space-5);
      border-radius: var(--ecms-radius-l); background: var(--ecms-surface); border: 1px solid var(--ecms-border); box-shadow: var(--ecms-elevation-1);
    }
    .sub-head { display: flex; align-items: center; gap: var(--ecms-space-3); }
    .sub-ico { display: grid; place-items: center; inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); background: var(--ecms-ink-soft);
      color: var(--ecms-text); tui-icon { font-size: 20px; } }
    .sub-titles { min-inline-size: 0; }
    h2 { margin: 0; font: var(--ecms-font-heading); font-weight: 600; }
    .teacher { margin: 0; color: var(--ecms-text-2); font-size: 13px; }
    h3 { margin: var(--ecms-space-2) 0 0; font: var(--ecms-font-label); color: var(--ecms-text-2); }

    .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--ecms-space-2); margin: 0; }
    .kpi {
      --c: var(--ecms-text); display: flex; flex-direction: column; gap: 2px; padding: var(--ecms-space-2) var(--ecms-space-3);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
      dt { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--ecms-text-2); tui-icon { font-size: 14px; } }
      dd { margin: 0; }
      dd.num { font-size: 20px; font-weight: 600; color: var(--c); font-variant-numeric: tabular-nums; display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; }
      dd.sub { font-size: 12px; color: var(--ecms-text-3); }
      dd.none { font-size: 20px; color: var(--ecms-text-3); }
      &[data-tone='ok'] { --c: var(--ecms-ok); }
      &[data-tone='info'] { --c: var(--ecms-info); }
      &[data-tone='warn'] { --c: var(--ecms-warn); }
      &[data-tone='bad'] { --c: var(--ecms-bad); }
    }
    .rating { display: inline-block; padding: 0 8px; border-radius: var(--ecms-radius-pill); font-size: 12px; font-weight: 600; line-height: 20px;
      background: color-mix(in srgb, var(--c, var(--ecms-text-2)) 14%, transparent); color: var(--c, var(--ecms-text-2)); }

    .exams { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .exam {
      --c: var(--ecms-text-2); display: flex; flex-wrap: wrap; align-items: center; gap: 4px var(--ecms-space-3); padding: 8px var(--ecms-space-3);
      border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border);
      &[data-tone='ok'] { --c: var(--ecms-ok); }
      &[data-tone='info'] { --c: var(--ecms-info); }
      &[data-tone='warn'] { --c: var(--ecms-warn); }
      &[data-tone='bad'] { --c: var(--ecms-bad); }
    }
    .ex-title { flex: 1 1 10rem; min-inline-size: 0; font-weight: 600; }
    .ex-date { color: var(--ecms-text-3); font-size: 12px; }
    .ex-score { font-weight: 600; font-variant-numeric: tabular-nums; }
    .ex-score.absent { color: var(--ecms-text-2); }
    .ex-pct { color: var(--c); font-weight: 600; }

    .sessions { inline-size: 100%; border-collapse: collapse; font-size: 13px; }
    th { text-align: start; font: var(--ecms-font-label); color: var(--ecms-text-2); padding: 6px 8px; border-block-end: 1px solid var(--ecms-border); }
    td { padding: 7px 8px; border-block-end: 1px solid var(--ecms-border); vertical-align: middle; font-variant-numeric: tabular-nums; }
    tr { --st: var(--ecms-text-3); }
    tr[data-status='present'] { --st: var(--ecms-ok); }
    tr[data-status='late'] { --st: var(--ecms-warn); }
    tr[data-status='excused'] { --st: var(--ecms-info); }
    tr[data-status='absent'] { --st: var(--ecms-bad); }
    .status { display: inline-flex; align-items: center; gap: 6px; font-weight: 500; }
    .dot { inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--st); }
    .other { display: inline-block; margin-inline-start: 6px; padding: 0 6px; border-radius: var(--ecms-radius-pill); background: var(--ecms-info-bg);
      color: var(--ecms-info); font-size: 11px; font-weight: 600; line-height: 18px; }
    .c-mark { white-space: nowrap; }
    .empty { margin: 0; color: var(--ecms-text-3); font-size: 13px; }
    .empty.all { padding: var(--ecms-space-5); text-align: center; border-radius: var(--ecms-radius-l); background: var(--ecms-surface); border: 1px dashed var(--ecms-border); }

    @media (max-width: 599.98px) {
      .subject { padding: var(--ecms-space-3); }
      .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .sessions thead { display: none; }
      .sessions, .sessions tbody, .sessions tr { display: block; }
      .sessions tr { display: grid; grid-template-columns: 1fr auto; gap: 2px var(--ecms-space-2); padding: 8px 0; border-block-end: 1px solid var(--ecms-border); }
      .sessions td { padding: 0; border: 0; }
      .sessions .c-lesson { display: none; }
      .sessions .c-status { text-align: end; }
      .sessions .c-mark::before { content: attr(data-label) ': '; color: var(--ecms-text-3); font-size: 12px; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResultsView {
  private i18n = inject(I18nService);
  readonly subjects = input.required<readonly ResultsSubject[]>();
  /** test ids of the public page ('results') or of the student tab ('student') */
  readonly ids = input<'results' | 'student'>('results');

  protected readonly averageKinds = AVERAGE_KINDS;
  protected readonly kindIcon: Record<AverageKind, string> = { recitation: '@tui.mic', homework: '@tui.notebook-pen', exams: '@tui.file-pen-line' };
  private readonly statusLabels = computed(() => {
    this.i18n.lang();
    return new Map(EFFECTIVE_ATTENDANCE_STATUS.map((o) => [o.value, this.i18n.l(o.label)]));
  });

  protected average(s: ResultsSubject, k: AverageKind): ResultsAverage | null {
    return s[k];
  }

  protected tone(r: MarkRating): string {
    return markRatingDef(r).color;
  }

  protected ratingLabel(r: MarkRating): string {
    return this.i18n.l(markRatingDef(r).label);
  }

  protected statusLabel(s: AttendanceStatus): string {
    return this.statusLabels().get(s) ?? s;
  }

  /** «18 من 20», or «—» without a mark */
  protected markText(m: MarkValue | null, text: string): string {
    return m ? text : '—';
  }

  protected subjectId(i: number): string {
    return this.ids() === 'student' ? TID.marks.student.subject(i) : TID.marks.results.subject(i);
  }
  protected averageId(i: number, kind: string): string | null {
    return this.ids() === 'results' ? TID.marks.results.average(i, kind) : null;
  }
  protected sessionId(i: number, j: number): string | null {
    return this.ids() === 'results' ? TID.marks.results.session(i, j) : null;
  }
  protected examId(i: number, j: number): string | null {
    return this.ids() === 'results' ? TID.marks.results.exam(i, j) : null;
  }
}
