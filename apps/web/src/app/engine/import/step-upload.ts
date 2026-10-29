import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TuiButton, TuiIcon, TuiNotification } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { IMPORT_LIMITS, TID } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { FileDropZone } from './file-drop-zone';
import { ImportStore } from './import-store';

/** Step 1 — رفع الملف: drop/browse a file (.xlsx/.csv ≤ 5 MB), upload it, or download the Excel template. */
@Component({
  selector: 'ecms-import-step-upload',
  imports: [TuiButton, TuiButtonLoading, TuiIcon, TuiNotification, TranslocoDirective, FileDropZone, ...I18N_PIPES],
  template: `
    <div class="wrap" *transloco="let t">
      <ecms-file-drop-zone accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
        [busy]="store.busy() === 'upload'" [testid]="TID.import.file" [attr.data-testid]="TID.import.drop" (file)="store.pickFile($event)">
        <strong class="drop">{{ t('import.upload.drop') }}</strong>
        <span class="limits">{{ t('import.upload.limits', { mb: maxMb, rows: (maxRows | num) }) }}</span>
      </ecms-file-drop-zone>

      @if (store.fileError(); as err) {
        <div tuiNotification appearance="negative" size="m" icon="@tui.circle-alert" role="alert">{{ err }}</div>
      }

      @if (store.staged(); as f) {
        <div class="file">
          <span class="file-icon" aria-hidden="true"><tui-icon icon="@tui.file-text" /></span>
          <div class="file-info">
            <strong>{{ f.name }}</strong>
            <span class="meta num"><bdi>{{ (f.size / 1024 | num: 0) }} KB</bdi></span>
          </div>
          <button tuiButton appearance="accent" type="button" iconStart="@tui.cloud-upload" [loading]="store.busy() === 'upload'"
                  [disabled]="!!store.busy() && store.busy() !== 'upload'" (click)="store.uploadStaged()" [attr.data-testid]="TID.import.upload">
            {{ t('import.upload.upload') }}
          </button>
        </div>
      } @else if (store.upload(); as up) {
        <div class="file done">
          <span class="file-icon" aria-hidden="true"><tui-icon icon="@tui.file-check" /></span>
          <div class="file-info">
            <strong>{{ up.fileName }}</strong>
            <span class="meta">{{ t('import.upload.rows', { n: (up.rowCount | num), cols: (up.columns.length | num) }) }}</span>
          </div>
          <button tuiButton appearance="accent" type="button" iconEnd="@tui.arrow-right" class="next" (click)="store.step.set(1)">
            {{ t('import.next') }}
          </button>
        </div>
      }

      <div class="template">
        <button tuiButton appearance="secondary" size="s" type="button" iconStart="@tui.download"
                [loading]="store.busy() === 'download'" (click)="store.downloadTemplate()" [attr.data-testid]="TID.import.downloadTemplate">
          {{ t('import.upload.template') }}
        </button>
        <span class="hint">{{ t('import.upload.templateHint') }}</span>
      </div>
    </div>
  `,
  styles: `
    .wrap { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .drop { font: var(--tui-typography-body-l); font-weight: 600; color: var(--ecms-text); }
    .limits { color: var(--ecms-text-2); font: var(--tui-typography-body-s); }
    .file {
      display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3);
      padding: var(--ecms-space-3) var(--ecms-space-4); border-radius: var(--ecms-radius-m);
      border: 1px solid var(--ecms-border); background: var(--ecms-surface-2);
    }
    .file-icon {
      display: grid; place-items: center; inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-s); flex: none;
      background: var(--ecms-surface); color: var(--ecms-text-2);
      tui-icon { font-size: 24px; }
    }
    .file.done .file-icon { color: var(--ecms-ok); background: var(--ecms-ok-bg); }
    .file-info { display: flex; flex-direction: column; flex: 1 1 180px; min-inline-size: 0; }
    .file-info strong { overflow-wrap: anywhere; }
    .meta { color: var(--ecms-text-2); font: var(--tui-typography-body-s); }
    .next::after { transform: scaleX(var(--tui-inline, 1)); }
    .template { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-3); }
    .hint { color: var(--ecms-text-2); font: var(--tui-typography-body-s); }
    @media (max-width: 599.98px) {
      .file button { inline-size: 100%; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportStepUpload {
  protected store = inject(ImportStore);
  protected readonly TID = TID;
  protected readonly maxMb = IMPORT_LIMITS.maxBytes / 1024 / 1024;
  protected readonly maxRows = IMPORT_LIMITS.maxRows;
}
