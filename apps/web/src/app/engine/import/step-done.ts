import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { ImportStore } from './import-store';

/** Step 4 — Done: created / updated / skipped / failed and the way back to the list. */
@Component({
  selector: 'ecms-import-step-done',
  imports: [RouterLink, MatButtonModule, MatIconModule, TranslocoDirective, ...I18N_PIPES],
  template: `
    @if (store.result(); as r) {
      <div class="wrap" *transloco="let t" [attr.data-testid]="TID.import.done">
        <mat-icon class="hero" [class.partial]="r.failed > 0">{{ r.failed ? 'rule' : 'celebration' }}</mat-icon>
        <h3>{{ r.failed ? t('import.done.partial') : t('import.done.title') }}</h3>
        <dl class="stats">
          <div class="ok"><dt>{{ t('import.done.created') }}</dt><dd class="num" [attr.data-testid]="TID.import.createdCount">{{ r.created | num }}</dd></div>
          <div><dt>{{ t('import.done.updated') }}</dt><dd class="num">{{ r.updated | num }}</dd></div>
          <div><dt>{{ t('import.done.skipped') }}</dt><dd class="num">{{ r.skipped | num }}</dd></div>
          <div [class.bad]="r.failed > 0"><dt>{{ t('import.done.failed') }}</dt><dd class="num">{{ r.failed | num }}</dd></div>
        </dl>
        <div class="actions">
          @if (r.failed > 0) {
            <button mat-stroked-button type="button" (click)="store.downloadErrors()"><mat-icon>download</mat-icon>{{ t('import.review.downloadErrors') }}</button>
          }
          <button mat-stroked-button type="button" (click)="store.reset()"><mat-icon>upload_file</mat-icon>{{ t('import.done.another') }}</button>
          <a mat-flat-button [routerLink]="['/m', store.model()]"><mat-icon>list</mat-icon>{{ t('import.done.backToList') }}</a>
        </div>
      </div>
    }
  `,
  styles: `
    .wrap { display: flex; flex-direction: column; align-items: center; gap: 12px; padding-block: 24px; text-align: center; }
    .hero { font-size: 56px; inline-size: 56px; block-size: 56px; color: #2e7d32; &.partial { color: #b26a00; } }
    h3 { margin: 0; font-size: 1.25rem; }
    .stats { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; margin: 0;
      div { min-inline-size: 110px; padding: 10px 14px; border-radius: 14px; border: 1px solid var(--mat-sys-outline-variant); background: var(--mat-sys-surface); }
      dt { font-size: .8rem; color: var(--mat-sys-on-surface-variant); }
      dd { margin: 0; font-size: 1.5rem; font-weight: 700; }
      .ok dd { color: #2e7d32; }
      .bad dd { color: var(--mat-sys-error); } }
    .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportStepDone {
  protected store = inject(ImportStore);
  protected readonly TID = TID;
}
