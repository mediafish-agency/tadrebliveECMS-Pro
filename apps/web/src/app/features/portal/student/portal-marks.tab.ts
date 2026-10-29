import { ChangeDetectionStrategy, Component, effect, inject, input, untracked } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TID, type MarkValue, type PortalMarksResponse } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { PortalProblem } from '../ui/portal-problem';
import { SectionLoad } from './section-load';
import { SECTION_STYLES } from './section-styles';

/**
 * OWNER: W6 (Phase 4). «التسميع والواجب»: the session marks of the results period, newest first — the day, the lesson,
 * the subject and teacher, «التسميع: 8 من 10» and «الواجب: 9 من 10» (— when not marked).
 */
@Component({
  selector: 'ecms-portal-marks-tab',
  imports: [TranslocoDirective, TuiIcon, TuiSkeleton, PortalProblem, ...I18N_PIPES],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.portal.section('marks')">
      @switch (load.state()) {
        @case ('loading') {
          <div class="box rows" aria-busy="true">@for (i of [0, 1, 2]; track i) { <span class="sk sk-row" [tuiSkeleton]="true"></span> }</div>
        }
        @case ('failed') { <div class="box"><ecms-portal-problem [problem]="load.problem()" (retry)="reload()" /></div> }
        @default {
          <div class="panel-head" [attr.data-testid]="TID.portal.panelHead"><h2>{{ t('portal.tabs.marks') }}</h2></div>
          @if (load.data()?.rows?.length) {
            <ul class="box rows" role="list" [attr.data-testid]="TID.portal.rows">
              @for (r of load.data()!.rows; track $index) {
                <li class="row mark-row">
                  <div class="row-main">
                    <span class="row-title">{{ r.date | appDate: 'weekday' }}</span>
                    <span class="row-sub">
                      @if (r.subject) { <span>{{ r.subject }}</span> }
                      @if (r.teacher) { <span>{{ r.teacher }}</span> }
                      @if (r.lessonNo !== null) { <span>{{ t('portal.fields.lessonNo', { n: (r.lessonNo | num) }) }}</span> }
                    </span>
                  </div>
                  <dl class="marks" [attr.data-testid]="TID.portal.score">
                    <div><dt>{{ t('portal.marks.recitation') }}</dt><dd class="num">{{ markText(r.recitation, t('portal.of', { score: (r.recitation?.score | num), max: (r.recitation?.max | num) })) }}</dd></div>
                    <div><dt>{{ t('portal.marks.homework') }}</dt><dd class="num">{{ markText(r.homework, t('portal.of', { score: (r.homework?.score | num), max: (r.homework?.max | num) })) }}</dd></div>
                  </dl>
                </li>
              }
            </ul>
          } @else {
            <div class="box empty"><tui-icon icon="@tui.notebook-pen" /><strong>{{ t('portal.marks.empty') }}</strong></div>
          }
        }
      }
    </div>
  `,
  styles: [SECTION_STYLES, `
    .mark-row { flex-wrap: wrap; }
    .marks { display: flex; gap: 8px; margin: 0; flex: none; }
    .marks div { display: flex; flex-direction: column; align-items: center; min-inline-size: 72px; padding: 4px 8px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .marks dt { font-size: 11px; color: var(--ecms-text-2); }
    .marks dd { margin: 0; font-weight: 600; white-space: nowrap; }
    @media (max-width: 419.98px) { .marks { inline-size: 100%; } .marks div { flex: 1 1 0; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalMarksTab {
  protected readonly TID = TID;
  private api = inject(PortalApi);
  private i18n = inject(I18nService);
  readonly studentId = input.required<number>();
  protected readonly load = new SectionLoad<PortalMarksResponse>();

  constructor() {
    effect(() => {
      const id = this.studentId();
      this.i18n.lang();
      untracked(() => void this.load.run(() => this.api.marks(id)));
    });
  }

  protected reload(): void {
    void this.load.run(() => this.api.marks(this.studentId()));
  }

  /** «8 من 10», or «—» without a mark */
  protected markText(m: MarkValue | null, text: string): string {
    return m ? text : '—';
  }
}
