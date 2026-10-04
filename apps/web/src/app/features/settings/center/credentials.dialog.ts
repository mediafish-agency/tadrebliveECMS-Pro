import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { CopyButton } from '../../../core/ui/copy-button';
import { dialogContext } from '../../../core/ui/dialogs';
import { SETTINGS_SCOPE } from './center-section.base';

export interface CredentialsData {
  title: string;
  login: string;
  password: string | null;
}

/** Shows a login + one-time password with copy buttons. Open with `label: data.title`. */
@Component({
  selector: 'ecms-credentials-dialog',
  imports: [TranslocoPipe, TuiButton, TuiIcon, CopyButton],
  providers: [SETTINGS_SCOPE],
  template: `
    <div class="done"><tui-icon icon="@tui.circle-check-big" /><span>{{ 'settings.center.users.shareHint' | transloco }}</span></div>
    <dl class="creds">
      <div class="row">
        <dt>{{ 'settings.center.users.login' | transloco }}</dt>
        <dd><bdi dir="ltr" class="mono" data-testid="issued-login">{{ data.login }}</bdi><ecms-copy-button [value]="data.login" /></dd>
      </div>
      @if (data.password) {
        <div class="row">
          <dt>{{ 'settings.center.users.password' | transloco }}</dt>
          <dd><bdi dir="ltr" class="mono secret" data-testid="issued-password">{{ data.password }}</bdi><ecms-copy-button [value]="data.password" /></dd>
        </div>
      }
    </dl>
    @if (data.password) {
      <div class="notice warn"><tui-icon icon="@tui.lock-keyhole" /><span>{{ 'settings.center.users.passwordOnce' | transloco }}</span></div>
    }
    <div class="dialog-actions">
      <button tuiButton type="button" appearance="accent" (click)="ctx.close()" data-testid="credentials-close">{{ 'common.close' | transloco }}</button>
    </div>
  `,
  styles: `
    .done { display: flex; align-items: center; gap: 8px; color: var(--ecms-ok); font-weight: 500; margin-block-end: 16px; }
    .done tui-icon { font-size: 22px; }
    .creds { margin: 0 0 16px; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); overflow: hidden; }
    .row { display: grid; grid-template-columns: 120px minmax(0, 1fr); align-items: center; gap: 12px; padding: 10px 14px; }
    .row + .row { border-block-start: 1px solid var(--ecms-border); }
    dt { color: var(--ecms-text-2); font-size: 13px; }
    dd { margin: 0; display: flex; align-items: center; justify-content: space-between; gap: 4px; min-inline-size: 0; font-size: 16px; }
    .secret { font-weight: 600; letter-spacing: 0.04em; }
    .mono { overflow-wrap: anywhere; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CredentialsDialog {
  protected readonly ctx = dialogContext<CredentialsData, void>();
  readonly data = this.ctx.data;
}
