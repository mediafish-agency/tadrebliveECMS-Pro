import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoPipe } from '@jsverse/transloco';
import { CopyButton } from '../../../core/ui/copy-button';
import { SETTINGS_SCOPE } from './center-section.base';

export interface CredentialsData {
  title: string;
  login: string;
  password: string | null;
}

/** Shows a login + one-time password with copy buttons. */
@Component({
  selector: 'ecms-credentials-dialog',
  imports: [MatDialogModule, MatButtonModule, MatIconModule, TranslocoPipe, CopyButton],
  providers: [SETTINGS_SCOPE],
  template: `
    <h2 mat-dialog-title class="row"><mat-icon class="text-ok">task_alt</mat-icon>{{ data.title }}</h2>
    <mat-dialog-content>
      <dl class="creds">
        <dt>{{ 'settings.center.users.login' | transloco }}</dt>
        <dd><bdi dir="ltr" class="mono" data-testid="issued-login">{{ data.login }}</bdi><ecms-copy-button [value]="data.login" /></dd>
        @if (data.password) {
          <dt>{{ 'settings.center.users.password' | transloco }}</dt>
          <dd><bdi dir="ltr" class="mono strong" data-testid="issued-password">{{ data.password }}</bdi><ecms-copy-button [value]="data.password" /></dd>
        }
      </dl>
      @if (data.password) {
        <div class="notice warn"><mat-icon>visibility_lock</mat-icon><span>{{ 'settings.center.users.passwordOnce' | transloco }}</span></div>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-flat-button type="button" mat-dialog-close>{{ 'common.close' | transloco }}</button>
    </mat-dialog-actions>
  `,
  styles: `
    .creds { display: grid; grid-template-columns: max-content 1fr; gap: 8px 16px; align-items: center; margin: 0 0 16px; }
    dt { color: var(--mat-sys-on-surface-variant); }
    dd { margin: 0; display: flex; align-items: center; gap: 4px; font-size: 16px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CredentialsDialog {
  readonly data = inject<CredentialsData>(MAT_DIALOG_DATA);
}
