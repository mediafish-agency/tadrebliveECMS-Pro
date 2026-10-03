import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import type { Domain } from '@ecms/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { ExportDialog } from './export.dialog';

export interface ExportDialogOptions {
  model: string;
  domain: Domain | null;
  search: string | null;
  order: string | null;
  /** selected ids (when the user selected rows) */
  ids: number[] | null;
  /** currently visible list columns (default export fields) */
  columns: string[];
  total: number;
}

/** OWNER: F3. Opens the export dialog (scope, fields, format) and downloads the file. Called by F2's control panel. */
@Injectable({ providedIn: 'root' })
export class ExportDialogService {
  private dialog = inject(MatDialog);
  private i18n = inject(I18nService);

  open(opts: ExportDialogOptions): void {
    this.dialog.open(ExportDialog, {
      data: opts,
      width: '820px',
      maxWidth: '96vw',
      direction: this.i18n.dir(),
      autoFocus: 'dialog',
    });
  }
}
