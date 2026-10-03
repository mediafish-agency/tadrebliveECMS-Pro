import { Injectable } from '@angular/core';
import type { Domain } from '@ecms/shared';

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
  open(_opts: ExportDialogOptions): void {}
}
