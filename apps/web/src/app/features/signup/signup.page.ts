import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { EmptyState } from '../../shared/ui/empty-state';

/**
 * /signup — the self-serve signup wizard (docs/SAAS-DESIGN.md §5.4). OWNER: W3. p1-0 placeholder: the route, its
 * platform-host guard (core/context/host-guards.ts) and the `signup` translation scope exist; W3 builds the wizard
 * («بياناتك» → «تأكيد الرقم» → «بيانات مركزك» → «تجهيز مركزك», shared/ui provision-checklist) behind API.saas.signup.
 */
@Component({
  selector: 'ecms-signup-page',
  imports: [TranslocoPipe, EmptyState],
  providers: [provideTranslocoScope('signup')],
  template: `
    <main class="signup" [attr.data-testid]="TID.admin.placeholder">
      <ecms-empty-state icon="user-round-plus" [title]="'signup.title' | transloco" [message]="'common.comingSoon' | transloco" />
    </main>
  `,
  styles: `:host { display: block; min-block-size: 100dvh; background: var(--ecms-canvas); } .signup { padding: var(--ecms-space-6) var(--ecms-space-4); }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SignupPage {
  protected readonly TID = TID;
}
