import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoDirective } from '@jsverse/transloco';
import { IMPORT_LIMITS, TID } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { FileDropZone } from './file-drop-zone';
import { ImportStore } from './import-store';

/** Step 1 — رفع الملف: drop/browse a file (.xlsx/.csv ≤ 5 MB), upload it, or download the Excel template. */
@Component({
  selector: 'ecms-import-step-upload',
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule, TranslocoDirective, FileDropZone, ...I18N_PIPES],
  template: `
    <div class="wrap" *transloco="let t">
      <ecms-file-drop-zone accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
        [busy]="store.busy() === 'upload'" [testid]="TID.import.file" (file)="store.pickFile($event)">
        <strong>{{ t('import.upload.drop') }}</strong>
        <span class="muted">{{ t('import.upload.limits', { mb: maxMb, rows: (maxRows | num) }) }}</span>
      </ecms-file-drop-zone>

      @if (store.fileError(); as err) { <p class="error" role="alert">{{ err }}</p> }

      @if (store.staged(); as f) {
        <div class="file">
          <mat-icon>description</mat-icon>
          <div class="file-info">
            <strong>{{ f.name }}</strong>
            <span class="muted num">{{ (f.size / 1024 | num: 0) }} KB</span>
          </div>
          <button mat-flat-button type="button" (click)="store.uploadStaged()" [disabled]="!!store.busy()" [attr.data-testid]="TID.import.upload">
            <mat-icon>cloud_upload</mat-icon>{{ store.busy() === 'upload' ? t('import.upload.uploading') : t('import.upload.upload') }}
          </button>
        </div>
        @if (store.busy() === 'upload') { <mat-progress-bar mode="indeterminate" /> }
      } @else if (store.upload(); as up) {
        <div class="file">
          <mat-icon>task</mat-icon>
          <div class="file-info">
            <strong>{{ up.fileName }}</strong>
            <span class="muted">{{ t('import.upload.rows', { n: (up.rowCount | num), cols: (up.columns.length | num) }) }}</span>
          </div>
          <button mat-flat-button type="button" (click)="store.step.set(1)">
            {{ t('import.next') }}<mat-icon iconPositionEnd class="rtl-flip">arrow_forward</mat-icon>
          </button>
        </div>
      }

      <div class="row">
        <button mat-stroked-button type="button" (click)="store.downloadTemplate()" [disabled]="store.busy() === 'download'">
          <mat-icon>download</mat-icon>{{ t('import.upload.template') }}
        </button>
        <span class="muted">{{ t('import.upload.templateHint') }}</span>
      </div>
    </div>
  `,
  styles: `
    .wrap { display: flex; flex-direction: column; gap: 16px; padding-block: 8px; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
    .muted { color: var(--mat-sys-on-surface-variant); font-size: .875rem; }
    .error { margin: 0; padding: 8px 12px; border-radius: 10px; color: var(--mat-sys-error);
      background: color-mix(in srgb, var(--mat-sys-error) 10%, transparent); }
    .file { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; padding: 10px 12px; border-radius: 12px;
      background: var(--mat-sys-surface-container); }
    .file-info { display: flex; flex-direction: column; flex: 1; min-inline-size: 0; }
    .file-info strong { overflow-wrap: anywhere; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportStepUpload {
  protected store = inject(ImportStore);
  protected readonly TID = TID;
  protected readonly maxMb = IMPORT_LIMITS.maxBytes / 1024 / 1024;
  protected readonly maxRows = IMPORT_LIMITS.maxRows;
}
