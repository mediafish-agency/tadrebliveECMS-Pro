import { ChangeDetectionStrategy, Component, Injectable, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { firstValueFrom } from 'rxjs';
import { I18nService } from '../../core/i18n/i18n.service';

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  /** red confirm button (delete) */
  danger?: boolean;
}

@Component({
  selector: 'ecms-confirm-dialog',
  imports: [MatDialogModule, MatButtonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    p { margin: 0; color: var(--mat-sys-on-surface-variant); }
    .danger { --mat-button-filled-container-color: var(--mat-sys-error); --mat-button-filled-label-text-color: var(--mat-sys-on-error); }
  `,
  template: `
    <h2 mat-dialog-title>{{ data.title }}</h2>
    @if (data.message) { <mat-dialog-content><p>{{ data.message }}</p></mat-dialog-content> }
    <mat-dialog-actions align="end">
      <button mat-button type="button" [mat-dialog-close]="false">{{ data.cancelText }}</button>
      <button mat-flat-button type="button" cdkFocusInitial [class.danger]="data.danger" [mat-dialog-close]="true">{{ data.confirmText }}</button>
    </mat-dialog-actions>
  `,
})
export class ConfirmDialog {
  protected readonly data = inject<Required<ConfirmOptions>>(MAT_DIALOG_DATA);
}

/** await confirm.ask({title, message, danger}) → true when confirmed. */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private dialog = inject(MatDialog);
  private i18n = inject(I18nService);

  async ask(opts: ConfirmOptions): Promise<boolean> {
    const data: Required<ConfirmOptions> = {
      message: '',
      danger: false,
      confirmText: this.i18n.t('common.confirm'),
      cancelText: this.i18n.t('common.cancel'),
      ...opts,
    };
    const ref = this.dialog.open(ConfirmDialog, { data, width: '420px', maxWidth: 'calc(100vw - 32px)', direction: this.i18n.dir(), autoFocus: 'dialog' });
    return (await firstValueFrom(ref.afterClosed())) === true;
  }
}
