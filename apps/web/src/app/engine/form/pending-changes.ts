import { DOCUMENT, Injectable, inject } from '@angular/core';
import type { CanDeactivateFn } from '@angular/router';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ConfirmService } from '../../shared/ui/confirm-dialog';

export interface DirtySource {
  dirty(): boolean;
}

/** Registry of open forms with unsaved edits (route guard + browser tab close). */
@Injectable({ providedIn: 'root' })
export class PendingChanges {
  private sources = new Set<DirtySource>();
  private confirm = inject(ConfirmService);
  private i18n = inject(I18nService);

  constructor() {
    inject(DOCUMENT).defaultView?.addEventListener('beforeunload', (e) => {
      if (this.anyDirty()) e.preventDefault();
    });
  }

  register(s: DirtySource): () => void {
    this.sources.add(s);
    return () => this.sources.delete(s);
  }

  anyDirty(): boolean {
    for (const s of this.sources) if (s.dirty()) return true;
    return false;
  }

  /** true when there is nothing to lose or the user agrees to leave. */
  async confirmLeave(): Promise<boolean> {
    if (!this.anyDirty()) return true;
    return this.confirm.ask({
      title: this.i18n.t('engine.form.unsaved'),
      confirmText: this.i18n.t('engine.form.leave'),
      cancelText: this.i18n.t('engine.form.stay'),
      danger: true,
    });
  }
}

/** canDeactivate guard: «توجد تعديلات غير محفوظة. هل تريد الخروج؟» */
export const unsavedChangesGuard: CanDeactivateFn<unknown> = () => inject(PendingChanges).confirmLeave();
