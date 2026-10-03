import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, type BulkRequest } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { NumPipe } from '../../core/i18n/pipes';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import { ListStore } from './list-store';

/** Selection banner: «اخترت 80 · اختار كل الـ 230» + bulk actions (archive/unarchive/delete/export). */
@Component({
  selector: 'ecms-bulk-bar',
  imports: [MatButtonModule, MatIconModule, MatMenuModule, TranslocoDirective, NumPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-inline: 20px; margin-block-end: 8px;
      padding-block: 6px; padding-inline: 14px 6px; border-radius: 12px;
      background: var(--mat-sys-primary-container); color: var(--mat-sys-on-primary-container); }
    .count { font-weight: 700; }
    .link { border: 0; background: transparent; color: inherit; text-decoration: underline; font: inherit; cursor: pointer; padding: 0; }
    .spacer { flex: 1; }
    @media (max-width: 599.98px) { :host { margin-inline: 12px; } }
  `,
  template: `
    <ng-container *transloco="let t">
      <span class="count" role="status">
        @if (store.allMatching()) { {{ t('engine.list.allSelected', { total: (store.total() | num) }) }} }
        @else { {{ t('engine.list.selected', { n: (store.selection().size | num) }) }} }
      </span>
      @if (!store.allMatching() && store.pageFullySelected() && store.total() > store.selection().size) {
        <span aria-hidden="true">·</span>
        <button type="button" class="link" (click)="store.selectAllMatching()">{{ t('engine.list.selectAllMatching', { total: (store.total() | num) }) }}</button>
      }
      <button type="button" class="link" (click)="store.clearSelection()">{{ t('engine.list.clearSelection') }}</button>
      <span class="spacer"></span>
      @if (hasActions()) {
        <button mat-flat-button type="button" [matMenuTriggerFor]="menu" [attr.data-testid]="tid.list.bulk">
          <mat-icon>bolt</mat-icon>{{ t('engine.list.bulk') }}
        </button>
        <mat-menu #menu="matMenu" xPosition="before">
          @if (canArchive()) {
            <button mat-menu-item type="button" (click)="run('archive')"><mat-icon>archive</mat-icon>{{ t('common.archive') }}</button>
            <button mat-menu-item type="button" (click)="run('unarchive')"><mat-icon>unarchive</mat-icon>{{ t('common.unarchive') }}</button>
          }
          @if (canExport()) {
            <button mat-menu-item type="button" (click)="exportSel.emit()"><mat-icon>download</mat-icon>{{ t('common.export') }}</button>
          }
          @if (canDelete()) {
            <button mat-menu-item type="button" class="danger" (click)="run('delete')"><mat-icon>delete</mat-icon>{{ t('common.delete') }}</button>
          }
        </mat-menu>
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

  protected readonly canArchive = computed(() => !!this.store.meta()?.archivable && this.store.can('update'));
  protected readonly canDelete = computed(() => this.store.can('delete'));
  protected readonly canExport = computed(() => this.store.can('export'));
  protected readonly hasActions = computed(() => this.canArchive() || this.canDelete() || this.canExport());

  protected async run(action: BulkRequest['action']): Promise<void> {
    const n = this.store.selectedCount();
    const key = action === 'delete' ? 'engine.list.confirmDelete' : action === 'archive' ? 'engine.list.confirmArchive' : 'engine.list.confirmUnarchive';
    const ok = await this.confirm.ask({
      title: this.i18n.t(key, { n }),
      danger: action === 'delete',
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
