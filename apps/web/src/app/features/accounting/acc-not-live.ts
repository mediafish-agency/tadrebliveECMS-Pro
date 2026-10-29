import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiNotification } from '@taiga-ui/core';
import { TID, canPostJournal, isTeacherLimited, userCan, type AccStage } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';

/**
 * «لم تبدأ الحسابات بعد» (docs/ACCOUNTING.md §10): shown wherever accounting would show figures or take a document while the
 * center is not live — its history is being posted (`history`), or it waits for the go-live step (`opening`: the owner or
 * the accountant enters the treasuries' real balances in «إعدادات الحسابات»). `unknown`: the screen only knows it is not
 * live. Users who may do the go-live step get a link to it. The host provides the `accounting` transloco scope.
 */
@Component({
  selector: 'ecms-acc-not-live',
  imports: [RouterLink, TranslocoDirective, TuiButton, TuiNotification],
  template: `
    <div tuiNotification appearance="warning" size="m" icon="@tui.hourglass" class="not-live" *transloco="let t" role="status"
         [attr.data-testid]="TID.acc.notLive" [attr.data-stage]="stage()">
      <strong>{{ t('accounting.notLive.title') }}</strong>
      <span>{{ t('accounting.notLive.' + stage()) }}</span>
      @if (canStart() && stage() !== 'history' && link()) {
        <a tuiButton appearance="secondary" size="s" iconStart="@tui.play" routerLink="/accounting/settings">{{ t('accounting.notLive.start') }}</a>
      }
    </div>
  `,
  styles: `
    .not-live { display: block; }
    strong { display: block; margin-block-end: 4px; }
    span { display: block; }
    a { margin-block-start: var(--ecms-space-2); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccNotLive {
  readonly stage = input<AccStage | 'unknown'>('unknown');
  /** show the «بدء الحسابات» link (off on the settings page itself) */
  readonly link = input(true);
  private readonly auth = inject(AuthService);
  protected readonly TID = TID;
  readonly canStart = computed(() => {
    const u = this.auth.user();
    return canPostJournal(u) || (!!u && !isTeacherLimited(u) && userCan(u, 'settings:center'));
  });
}
