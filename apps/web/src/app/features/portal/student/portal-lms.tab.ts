import { ChangeDetectionStrategy, Component, effect, inject, input, untracked } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TID, type LmsSyncStatus, type PortalLmsResponse } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { monthDate } from '@ecms/client/portal/portal-format';
import { PortalProblem } from '../ui/portal-problem';
import { SectionLoad } from './section-load';
import { SECTION_STYLES } from './section-styles';

/**
 * What a guardian reads for each LMS sync status (the staff's statuses are about their own work — «لا توجد دورة مرتبطة»,
 * «أكثر من حساب» — so the portal says only where the subscription stands): active / conflict «مشترك»; the ones staff
 * still work on «قيد التفعيل»; removing / removed / suspended as they are; failed «قيد المتابعة لدى المركز»; disabled
 * «غير مشمول».
 */
export const LMS_GUARDIAN_STATUS: Readonly<Record<LmsSyncStatus, { key: string; tone: string }>> = {
  active: { key: 'active', tone: 'ok' },
  conflict: { key: 'active', tone: 'ok' },
  pending: { key: 'pending', tone: 'info' },
  no_mapping: { key: 'pending', tone: 'info' },
  no_account: { key: 'pending', tone: 'info' },
  ambiguous: { key: 'pending', tone: 'info' },
  removing: { key: 'removing', tone: 'warn' },
  removed: { key: 'removed', tone: 'muted' },
  suspended: { key: 'suspended', tone: 'warn' },
  failed: { key: 'followUp', tone: 'warn' },
  disabled: { key: 'notIncluded', tone: 'muted' },
};

/**
 * OWNER: W6 (Phase 4). «المنصة التعليمية»: the student's learning-platform subscriptions by month — the course and where
 * it stands (statuses only: never an account number).
 */
@Component({
  selector: 'ecms-portal-lms-tab',
  imports: [TranslocoDirective, TuiIcon, TuiSkeleton, PortalProblem, ...I18N_PIPES],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.portal.section('lms')">
      @switch (load.state()) {
        @case ('loading') {
          <div class="box rows" aria-busy="true">@for (i of [0, 1]; track i) { <span class="sk sk-row" [tuiSkeleton]="true"></span> }</div>
        }
        @case ('failed') { <div class="box"><ecms-portal-problem [problem]="load.problem()" (retry)="reload()" /></div> }
        @default {
          <div class="panel-head" [attr.data-testid]="TID.portal.panelHead"><h2>{{ t('portal.tabs.lms') }}</h2></div>
          @if (load.data()?.rows?.length) {
            <ul class="box rows" role="list" [attr.data-testid]="TID.portal.rows">
              @for (r of load.data()!.rows; track $index) {
                @let s = status(r.status);
                <li class="row">
                  <div class="row-main">
                    <span class="row-title">{{ month(r.month) | appDate: 'month' }}</span>
                    <span class="row-sub">{{ r.course ?? t('portal.lms.noCourse') }}</span>
                  </div>
                  <div class="row-end"><span class="chip" [class]="'tone-' + s.tone" [attr.data-status]="r.status" [attr.data-testid]="TID.portal.chip">{{ t('portal.lms.status.' + s.key) }}</span></div>
                </li>
              }
            </ul>
          } @else {
            <div class="box empty"><tui-icon icon="@tui.monitor-play" /><strong>{{ t('portal.lms.empty') }}</strong></div>
          }
        }
      }
    </div>
  `,
  styles: [SECTION_STYLES],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalLmsTab {
  protected readonly TID = TID;
  private api = inject(PortalApi);
  private i18n = inject(I18nService);
  readonly studentId = input.required<number>();
  protected readonly load = new SectionLoad<PortalLmsResponse>();
  protected readonly month = monthDate;

  constructor() {
    effect(() => {
      const id = this.studentId();
      this.i18n.lang();
      untracked(() => void this.load.run(() => this.api.lms(id)));
    });
  }

  protected reload(): void {
    void this.load.run(() => this.api.lms(this.studentId()));
  }

  protected status(s: LmsSyncStatus): { key: string; tone: string } {
    return LMS_GUARDIAN_STATUS[s] ?? { key: 'pending', tone: 'info' };
  }
}
