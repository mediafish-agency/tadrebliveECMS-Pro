import { ChangeDetectionStrategy, Component, Injectable, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';
import { I18nService } from '../i18n/i18n.service';

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  /** red confirm button + warning icon */
  danger?: boolean;
  icon?: string;
  /** user must type this exact text to enable the confirm button (e.g. a center slug) */
  typeToConfirm?: string;
}

/** Generic yes/no dialog. Prefer ConfirmService.ask(). */
@Component({
  selector: 'ecms-confirm-dialog',
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatIconModule],
  template: `
    <h2 mat-dialog-title class="title">
      <mat-icon [class.text-bad]="data.danger" [class.text-info]="!data.danger">{{ data.icon ?? (data.danger ? 'warning' : 'help') }}</mat-icon>
      {{ data.title }}
    </h2>
    <mat-dialog-content>
      @if (data.message) { <p class="msg">{{ data.message }}</p> }
      @if (data.typeToConfirm) {
        <p class="muted small">{{ typeHint() }} <bdi dir="ltr" class="strong">{{ data.typeToConfirm }}</bdi></p>
        <mat-form-field appearance="outline" class="full-width" subscriptSizing="dynamic">
          <input matInput dir="ltr" class="ltr" autocomplete="off" [value]="typed()" (input)="typed.set($any($event.target).value)" data-testid="confirm-type" />
        </mat-form-field>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" [mat-dialog-close]="false">{{ data.cancelText ?? cancelLabel() }}</button>
      <button mat-flat-button type="button" [class.danger]="data.danger" [disabled]="!canConfirm()" [mat-dialog-close]="true" data-testid="confirm-ok">
        {{ data.confirmText ?? okLabel() }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .title { display: flex; align-items: center; gap: 8px; }
    .msg { white-space: pre-line; }
    .danger { --mat-button-filled-container-color: var(--mat-sys-error); --mat-button-filled-label-text-color: var(--mat-sys-on-error); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmDialog {
  readonly data = inject<ConfirmOptions>(MAT_DIALOG_DATA);
  private i18n = inject(I18nService);
  readonly typed = signal('');
  readonly canConfirm = computed(() => !this.data.typeToConfirm || this.typed().trim() === this.data.typeToConfirm);
  readonly okLabel = computed(() => this.i18n.t('common.confirm'));
  readonly cancelLabel = computed(() => this.i18n.t('common.cancel'));
  readonly typeHint = computed(() => this.i18n.t('shell.typeToConfirm'));
}

/** `if (await confirm.ask({title, message, danger: true})) …` */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private dialog = inject(MatDialog);
  private i18n = inject(I18nService);

  async ask(options: ConfirmOptions): Promise<boolean> {
    const ref: MatDialogRef<ConfirmDialog, boolean> = this.dialog.open(ConfirmDialog, {
      data: options,
      width: '440px',
      maxWidth: '92vw',
      direction: this.i18n.dir(),
      autoFocus: options.typeToConfirm ? 'input' : 'first-tabbable',
    });
    return (await firstValueFrom(ref.afterClosed())) === true;
  }
}
