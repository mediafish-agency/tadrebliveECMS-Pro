import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDragPlaceholder, CdkDropList, CdkDropListGroup, moveItemInArray } from '@angular/cdk/drag-drop';
import { FormsModule } from '@angular/forms';
import { TuiButton, TuiIcon, TuiLabel, TuiRadio } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSegmented } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID, canSeeBalances, getModelDef, listFields, type ExportRequest, type L } from '@ecms/shared';
import { ModelApi, saveBlob } from '../../core/api/model-api.service';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { viewerModel } from '../domain/model-meta';
import type { ExportDialogOptions } from './export-dialog.service';

interface ExportField { key: string; label: L }
type Scope = 'selected' | 'all';
type Mode = 'readable' | 'keys';
type Format = ExportRequest['format'];

const FORMATS: Format[] = ['xlsx', 'csv'];

/** Export dialog: scope (selected / all matching), two-list field picker with drag-drop ordering, mode and format. */
@Component({
  selector: 'ecms-export-dialog',
  imports: [
    CdkDropListGroup, CdkDropList, CdkDrag, CdkDragHandle, CdkDragPlaceholder, FormsModule, TuiButton, TuiButtonLoading, TuiIcon,
    TuiLabel, TuiRadio, TuiSegmented, TranslocoDirective, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('import')],
  templateUrl: './export.dialog.html',
  styleUrl: './export.dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExportDialog {
  protected readonly ctx = dialogContext<ExportDialogOptions, boolean>();
  protected readonly opts = this.ctx.data;
  private api = inject(ModelApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly CHOSEN = 'chosen';
  protected readonly formats = FORMATS;

  private readonly def = getModelDef(this.opts.model);
  /** the model as this user may export it (no balance fields for users who may not see balances) */
  protected readonly meta = this.def ? viewerModel(this.def, canSeeBalances(inject(AuthService).user())) : null;
  /** every exportable field, registry order */
  private readonly exportable: ExportField[] = this.meta
    ? Object.entries(this.meta.fields).filter(([, f]) => f.exp).map(([key, f]) => ({ key, label: f.label }))
    : [];
  private readonly byKey = new Map(this.exportable.map((f) => [f.key, f]));

  protected readonly selectedCount = this.opts.ids?.length ?? 0;
  readonly scope = signal<Scope>(this.selectedCount ? 'selected' : 'all');
  readonly mode = signal<Mode>('readable');
  readonly format = signal<Format>('xlsx');
  readonly chosen = signal<string[]>(this.defaultFields());
  readonly busy = signal(false);

  readonly chosenFields = computed(() => this.chosen().map((k) => this.byKey.get(k)).filter((f): f is ExportField => !!f));
  readonly available = computed(() => {
    const picked = new Set(this.chosen());
    return this.exportable.filter((f) => !picked.has(f.key));
  });
  readonly count = computed(() => (this.scope() === 'selected' ? this.selectedCount : this.opts.total));
  protected readonly formatIndex = computed(() => FORMATS.indexOf(this.format()));

  /** visible list columns that are exportable; else the model's default list columns; else everything */
  private defaultFields(): string[] {
    const ok = (keys: string[]) => keys.filter((k) => this.byKey.has(k));
    const visible = ok(this.opts.columns ?? []);
    if (visible.length) return visible;
    const listed = this.meta ? ok(listFields(this.meta)) : [];
    return listed.length ? listed : this.exportable.map((f) => f.key);
  }

  add(key: string, at?: number) {
    this.chosen.update((list) => {
      if (list.includes(key)) return list;
      const next = [...list];
      next.splice(at ?? next.length, 0, key);
      return next;
    });
  }
  remove(key: string) {
    this.chosen.update((list) => list.filter((k) => k !== key));
  }
  /** keyboard reorder (↑ / ↓ on the handle) */
  move(key: string, delta: number) {
    this.chosen.update((list) => {
      const from = list.indexOf(key);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= list.length) return list;
      const next = [...list];
      moveItemInArray(next, from, to);
      return next;
    });
  }
  addAll() {
    this.chosen.update((list) => [...list, ...this.available().map((f) => f.key)]);
  }
  removeAll() {
    this.chosen.set([]);
  }
  reset() {
    this.chosen.set(this.defaultFields());
  }

  protected setFormat(index: number) {
    const f = FORMATS[index];
    if (f) this.format.set(f);
  }

  /** drag-drop: reorder inside «سيتم تصديرها», or move between the two lists */
  drop(e: CdkDragDrop<string>) {
    const key = (e.item.data as ExportField).key;
    if (e.container.data === this.CHOSEN) {
      if (e.previousContainer === e.container) {
        this.chosen.update((list) => {
          const next = [...list];
          moveItemInArray(next, e.previousIndex, e.currentIndex);
          return next;
        });
      } else {
        this.add(key, e.currentIndex);
      }
    } else if (e.previousContainer !== e.container) {
      this.remove(key);
    }
  }

  submit() {
    if (!this.chosen().length || this.busy()) return;
    const o = this.opts;
    const req: ExportRequest = {
      fields: this.chosen(),
      format: this.format(),
      lang: this.i18n.lang(),
      keys: this.mode() === 'keys',
      ...(o.order ? { order: o.order } : {}),
      ...(this.scope() === 'selected' && o.ids?.length
        ? { ids: o.ids }
        : { ...(o.domain ? { domain: o.domain } : {}), ...(o.search ? { search: o.search } : {}) }),
    };
    this.busy.set(true);
    this.api.exportFile(o.model, req).subscribe({
      next: (file) => {
        saveBlob(file);
        this.busy.set(false);
        this.toast.success(this.i18n.t('import.export.done'));
        this.ctx.close(true);
      },
      error: (e) => {
        this.busy.set(false);
        this.toast.error(e);
      },
    });
  }
}
