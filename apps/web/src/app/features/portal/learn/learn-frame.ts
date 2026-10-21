import { ChangeDetectionStrategy, Component, effect, inject, untracked } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiLoader } from '@taiga-ui/core';
import { LEARN_TID } from '@ecms/shared';
import { I18nService } from '../../../core/i18n/i18n.service';
import { PortalSession } from '../portal-session';
import { LearnNotice } from './learn-notice';
import { LearnState } from './learn-state';
import { LearnProblemView } from './learn-ui';

/**
 * OWNER: L-W3. The frame of `/portal/learn/**` (inside PortalShell: the portal's session, notice and look are already
 * there): LearnMe first, then «إشعار خصوصية التعلّم» until it is accepted, then the page. «ليس الآن» on the notice goes
 * back to /portal — or signs out an identity that follows nobody (a center-issued code), whose only place is «التعلّم».
 */
@Component({
  selector: 'ecms-learn-frame',
  imports: [RouterOutlet, TranslocoDirective, TuiLoader, LearnNotice, LearnProblemView],
  template: `
    <div class="frame" *transloco="let t" [attr.data-testid]="TID.frame">
      @if (state.noticeRequired()) {
        <ecms-learn-notice (declined)="later()" />
      } @else if (state.me()) {
        <router-outlet />
      } @else if (state.state() === 'failed') {
        <ecms-learn-problem [problem]="state.problem()" (retry)="state.load(true)" />
      } @else {
        <div class="loading" aria-busy="true" [attr.aria-label]="t('portal.loading')"><tui-loader size="m" /></div>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .loading { display: grid; place-items: center; min-block-size: 40vh; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnFrame {
  protected readonly TID = LEARN_TID;
  protected readonly state = inject(LearnState);
  private readonly session = inject(PortalSession);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18nService);

  constructor() {
    // per session and language (the names come in the reader's language)
    effect(() => {
      this.session.epoch();
      this.i18n.lang();
      untracked(() => void this.state.load());
    });
  }

  protected later(): void {
    // nothing to follow (a code, a student's own number): /portal would bring them straight back here
    if (this.state.me()?.followed === 0) void this.session.logout();
    else void this.router.navigateByUrl('/portal');
  }
}
