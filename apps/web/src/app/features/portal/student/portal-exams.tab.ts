import { ChangeDetectionStrategy, Component, effect, inject, input, untracked } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TID, type MarkRating, type PortalExamsResponse } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { RATING_TONE } from '@ecms/client/portal/portal-format';
import { PortalProblem } from '../ui/portal-problem';
import { SectionLoad } from './section-load';
import { SECTION_STYLES } from './section-styles';

/**
 * OWNER: W6 (Phase 4). «الاختبارات»: the PUBLISHED exams, newest first — the title, the day, the subject, «18 من 20»,
 * the percentage and the rating «ممتاز / جيد جدًا / …» in its colour, or «غائب».
 */
@Component({
  selector: 'ecms-portal-exams-tab',
  imports: [TranslocoDirective, TuiIcon, TuiSkeleton, PortalProblem, ...I18N_PIPES],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.portal.section('exams')">
      @switch (load.state()) {
        @case ('loading') {
          <div class="box rows" aria-busy="true">@for (i of [0, 1, 2]; track i) { <span class="sk sk-row" [tuiSkeleton]="true"></span> }</div>
        }
        @case ('failed') { <div class="box"><ecms-portal-problem [problem]="load.problem()" (retry)="reload()" /></div> }
        @default {
          <div class="panel-head" [attr.data-testid]="TID.portal.panelHead"><h2>{{ t('portal.tabs.exams') }}</h2></div>
          @if (load.data()?.rows?.length) {
            <ul class="box rows" role="list" [attr.data-testid]="TID.portal.rows">
              @for (x of load.data()!.rows; track $index) {
                <li class="row">
                  <div class="row-main">
                    <span class="row-title">{{ x.title }}</span>
                    <span class="row-sub">
                      <span>{{ x.date | appDate }}</span>
                      @if (x.subject) { <span>{{ x.subject }}</span> }
                      @if (x.teacher) { <span>{{ x.teacher }}</span> }
                    </span>
                  </div>
                  <div class="row-end" [attr.data-testid]="TID.portal.score">
                    @if (x.absent) {
                      <span class="chip tone-muted">{{ t('portal.exams.absent') }}</span>
                    } @else {
                      <span class="score num">{{ t('portal.of', { score: (x.score | num), max: (x.max | num) }) }}</span>
                      @if (x.rating) {
                        <span class="chip plain" [class]="'tone-' + tone(x.rating)"><bdi dir="ltr">{{ x.percent | num: 1 : 'percent' }}</bdi> · {{ rating(x.rating) }}</span>
                      }
                    }
                  </div>
                </li>
              }
            </ul>
          } @else {
            <div class="box empty"><tui-icon icon="@tui.file-pen-line" /><strong>{{ t('portal.exams.empty') }}</strong></div>
          }
        }
      }
    </div>
  `,
  styles: [SECTION_STYLES, `.score { font-weight: 600; white-space: nowrap; }`],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalExamsTab {
  protected readonly TID = TID;
  private api = inject(PortalApi);
  private i18n = inject(I18nService);
  readonly studentId = input.required<number>();
  protected readonly load = new SectionLoad<PortalExamsResponse>();

  constructor() {
    effect(() => {
      const id = this.studentId();
      this.i18n.lang();
      untracked(() => void this.load.run(() => this.api.exams(id)));
    });
  }

  protected reload(): void {
    void this.load.run(() => this.api.exams(this.studentId()));
  }

  protected tone(r: MarkRating): string {
    return RATING_TONE[r] ?? 'muted';
  }

  protected rating(r: MarkRating): string {
    return this.i18n.t(`portal.rating.${r}`);
  }
}
