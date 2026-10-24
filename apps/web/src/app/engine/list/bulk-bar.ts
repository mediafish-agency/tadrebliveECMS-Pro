import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon, TuiLink } from '@taiga-ui/core';
import { TuiChevron } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, type BulkRequest } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe, LabelPipe, NumPipe } from '../../core/i18n/pipes';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import { ListStore } from './list-store';
import { MASS_EDIT_MAX, massEditFields, massEditNote } from './mass-edit';
import { MassEditDialog, type MassEditData, type MassEditResult } from './mass-edit.dialog';

/** Selection banner: «تم اختيار 80 · اختيار الكل (230)» + bulk actions (mass edit/archive/unarchive/delete/export). */
@Component({
  selector: 'ecms-bulk-bar',
  imports: [TuiButton, TuiChevron, TuiDataList, TuiDropdown, TuiIcon, TuiLink, TranslocoDirective, NumPipe],
  providers: [AppDatePipe, LabelPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; min-block-size: 48px;
      padding-block: 6px; padding-inline: 16px 8px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface); border: 1px solid var(--ecms-border);
      box-shadow: inset calc(3px * var(--tui-inline, 1)) 0 0 var(--ecms-signal);
    }
    .lead { font-size: 20px; color: var(--ecms-text); }
    .count { font-weight: 600; color: var(--ecms-text); font-variant-numeric: tabular-nums; }
    .sep { color: var(--ecms-text-3); }
    .clear { color: var(--ecms-text-2); }
    .spacer { flex: 1; }
    .danger { color: var(--ecms-bad); }
  `,
  template: `
    <ng-container *transloco="let t">
      <tui-icon class="lead" icon="@tui.square-check" aria-hidden="true" />
      <span class="count" role="status">
        @if (store.allMatching()) { {{ t('engine.list.allSelected', { total: (store.total() | num) }) }} }
        @else { {{ t('engine.list.selected', { n: (store.selection().size | num) }) }} }
      </span>
      @if (!store.allMatching() && store.pageFullySelected() && store.total() > store.selection().size) {
        <span class="sep" aria-hidden="true">·</span>
        <button tuiLink type="button" (click)="store.selectAllMatching()">{{ t('engine.list.selectAllMatching', { total: (store.total() | num) }) }}</button>
      }
      <span class="sep" aria-hidden="true">·</span>
      <button tuiLink type="button" class="clear" (click)="store.clearSelection()">{{ t('engine.list.clearSelection') }}</button>
      <span class="spacer"></span>
      @if (hasActions()) {
        <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.zap" tuiChevron
          [tuiDropdown]="menu" [(tuiDropdownOpen)]="menuOpen" tuiDropdownAlign="end" [attr.data-testid]="tid.list.bulk">
          {{ t('engine.list.bulk') }}
        </button>
        <ng-template #menu>
          <tui-data-list size="m">
            @if (massFields().length) {
              <button tuiOption type="button" iconStart="@tui.pencil-line" (click)="massEdit()" data-testid="list-mass-edit">{{ t('engine.list.massEdit') }}</button>
            }
            @if (canArchive()) {
              <button tuiOption type="button" iconStart="@tui.archive" (click)="run('archive')">{{ t('common.archive') }}</button>
              <button tuiOption type="button" iconStart="@tui.archive-restore" (click)="run('unarchive')">{{ t('common.unarchive') }}</button>
            }
            @if (canExport()) {
              <button tuiOption type="button" iconStart="@tui.download" (click)="menuOpen.set(false); exportSel.emit()">{{ t('common.export') }}</button>
            }
            @if (canDelete()) {
              <button tuiOption type="button" class="danger" iconStart="@tui.trash-2" (click)="run('delete')">{{ t('common.delete') }}</button>
            }
          </tui-data-list>
        </ng-template>
      }
    </ng-container>
  `,
})
export class BulkBar {
  protected readonly store = inject(ListStore);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly tid = TID;
  readonly exportSel = output<void>();
  protected readonly menuOpen = signal(false);

  protected readonly canArchive = computed(() => !!this.store.meta()?.archivable && this.store.can('update'));
  protected readonly canDelete = computed(() => this.store.can('delete'));
  protected readonly canExport = computed(() => this.store.can('export'));
  /** the model's bulk-editable fields (date fields: the only kind the dialog edits so far) when the user may update */
  protected readonly massFields = computed(() => massEditFields(this.store.meta(), this.store.can('update')));
  protected readonly hasActions = computed(() => this.massFields().length > 0 || this.canArchive() || this.canDelete() || this.canExport());
  private dialogs = inject(EcmsDialogs);
  private appDate = inject(AppDatePipe);
  private labelOf = inject(LabelPipe);

  protected async massEdit(): Promise<void> {
    this.menuOpen.set(false);
    const meta = this.store.meta();
    const n = this.store.selectedCount();
    if (!meta) return;
    if (n > MASS_EDIT_MAX) {
      this.toast.error(this.i18n.t('engine.list.massEditTooMany', { max: MASS_EDIT_MAX }));
      return;
    }
    const pick = await this.dialogs.open<MassEditResult, MassEditData>(MassEditDialog, {
      data: { meta, fields: this.massFields(), count: n },
      label: this.i18n.t('engine.list.massEditTitle', { n }),
      size: 's',
    });
    if (!pick) return;
    const field = this.labelOf.transform(meta.fields[pick.field]!.label);
    const note = massEditNote(meta.name, pick.field);
    const ok = await this.confirm.ask({
      title: this.i18n.t('engine.list.massEditConfirm', { n, field, value: this.appDate.transform(pick.value) }),
      message: note ? this.i18n.t(note) : undefined,
      icon: 'pencil-line',
      confirmText: this.i18n.t('engine.list.massEditApply'),
    });
    if (!ok) return;
    try {
      const affected = await this.store.bulkUpdate({ [pick.field]: pick.value });
      this.toast.success(this.i18n.t('engine.list.done', { n: affected }));
    } catch (err) {
      this.toast.error(err);
    }
  }

  protected async run(action: BulkRequest['action']): Promise<void> {
    this.menuOpen.set(false);
    const n = this.store.selectedCount();
    const key = action === 'delete' ? 'engine.list.confirmDelete' : action === 'archive' ? 'engine.list.confirmArchive' : 'engine.list.confirmUnarchive';
    const ok = await this.confirm.ask({
      title: this.i18n.t(key, { n }),
      danger: action === 'delete',
      icon: action === 'delete' ? 'trash-2' : action === 'archive' ? 'archive' : 'archive-restore',
      confirmText: this.i18n.t(action === 'delete' ? 'common.delete' : action === 'archive' ? 'common.archive' : 'common.unarchive'),
    });
    if (!ok) return;
    try {
      const affected = await this.store.bulk(action);
      this.toast.success(this.i18n.t('engine.list.done', { n: affected }));
    } catch (err) {
      this.toast.error(err);
    }
  }
}
