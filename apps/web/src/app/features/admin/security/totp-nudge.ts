import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { AuthService } from '../../../core/auth/auth.service';
import { SECURITY_SCOPE, SecurityApi, totpRequiredRole } from './security-api';

/**
 * OWNER: A4. The nudge on the console's home page: a member whose role needs two-step verification before billing
 * goes live (owner, accounting — the readiness item `totp_enrolled` waits for them) and has not set it up yet sees
 * «التحقق بخطوتين مطلوب لحسابك» with a link to /security. Other roles never call the API; any error hides it.
 */
@Component({
  selector: 'ecms-totp-nudge',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiIcon],
  providers: [SECURITY_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (show()) {
      <div class="nudge notice warn" role="status" data-testid="admin-totp-nudge">
        <tui-icon icon="@tui.shield-alert" />
        <div class="text">
          <b>{{ 'security.banner.title' | transloco }}</b>
          <span>{{ 'security.banner.text' | transloco }}</span>
        </div>
        <a tuiButton appearance="accent" size="s" routerLink="/security" iconStart="@tui.shield-check">{{ 'security.banner.action' | transloco }}</a>
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    .nudge { align-items: center; flex-wrap: wrap; margin-block-end: var(--ecms-space-4); }
    .text { display: flex; flex-direction: column; gap: 2px; flex: 1 1 260px; min-inline-size: 0; color: var(--ecms-text); }
    .text span { color: var(--ecms-text-2); }
  `,
})
export class TotpNudge {
  readonly show = signal(false);

  constructor() {
    const user = inject(AuthService).user();
    if (user?.kind !== 'platform' || !user.roles.some((r) => totpRequiredRole(r))) return;
    inject(SecurityApi).status().then(
      (s) => this.show.set(s.required && !s.enabled),
      () => this.show.set(false),
    );
  }
}
