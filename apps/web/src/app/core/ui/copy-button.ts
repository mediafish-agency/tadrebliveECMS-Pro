import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { I18nService } from '../i18n/i18n.service';

/** Icon button that copies `value` and flashes a check mark. */
@Component({
  selector: 'ecms-copy-button',
  imports: [MatButtonModule, MatIconModule, MatTooltipModule],
  template: `
    <button mat-icon-button type="button" (click)="copy()" [matTooltip]="copied() ? i18n.t('common.copied') : i18n.t('common.copy')"
      [attr.aria-label]="i18n.t('common.copy')" [attr.data-testid]="testId()">
      <mat-icon>{{ copied() ? 'check' : 'content_copy' }}</mat-icon>
    </button>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CopyButton {
  readonly value = input.required<string>();
  readonly testId = input<string | null>(null);
  protected readonly i18n = inject(I18nService);
  private clipboard = inject(Clipboard);
  readonly copied = signal(false);

  copy() {
    if (this.clipboard.copy(this.value())) {
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1500);
    }
  }
}
