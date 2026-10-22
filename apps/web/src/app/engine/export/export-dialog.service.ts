import { Injectable, inject } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { catchError, firstValueFrom, of, take } from 'rxjs';
import { getModelDef, type Domain } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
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
  private dialogs = inject(EcmsDialogs);
  private transloco = inject(TranslocoService);
  private i18n = inject(I18nService);

  open(opts: ExportDialogOptions): void {
    void this.show(opts);
  }

  private async show(opts: ExportDialogOptions) {
    const many = getModelDef(opts.model)?.label.many;
    // sentence case like every other dialog title: «Export students» («Receive payment», «New center»)
    const name = many ? this.i18n.l(many) : opts.model;
    const model = this.i18n.lang() === 'en' ? name.toLowerCase() : name;
    // the title lives in the lazily loaded 'import' scope: load it before the dialog header renders
    const label = await firstValueFrom(
      this.transloco.selectTranslate<string>('export.title', { model }, 'import').pipe(
        take(1),
        catchError(() => of('')),
      ),
    );
    await this.dialogs.open<boolean, ExportDialogOptions>(ExportDialog, { data: opts, label, size: 'l' });
  }
}
