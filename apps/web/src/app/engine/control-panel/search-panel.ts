import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, type DateInterval, type FieldDef, type FilterDef, type RangeName } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import {
  DATE_PERIODS, dateFilterGroup, dateFilterKey, groupBySpecs, groupIntervals, isFilterActive, isGroupable, type FilterItem,
} from '../domain/facets';
import { ListStore } from '../list/list-store';
import { CustomFilterDialog, type CustomFilterData } from './custom-filter.dialog';
import type { SavedFilter } from './favorites';

interface FilterGroupView { group: string; filters: FilterDef[] }
interface DateFieldView { field: string; def: FieldDef }
interface GroupFieldView { field: string; def: FieldDef; intervals: DateInterval[] }

/** ▾ panel: Filters | Group by | Favorites (overlay on desktop, bottom sheet on phones). */
@Component({
  selector: 'ecms-search-panel',
  imports: [MatButtonModule, MatCheckboxModule, MatDividerModule, MatFormFieldModule, MatIconModule, MatInputModule, TranslocoDirective, LabelPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './search-panel.scss',
  templateUrl: './search-panel.html',
})
export class SearchPanel {
  protected readonly store = inject(ListStore);
  private dialog = inject(MatDialog);
  private auth = inject(AuthService);
  private toast = inject(Toast);
  private confirm = inject(ConfirmService);
  private i18n = inject(I18nService);
  protected readonly tid = TID;
  protected readonly periods = DATE_PERIODS;
  /** asks the host (overlay / bottom sheet) to close */
  readonly closed = output<void>();

  protected readonly filterGroups = computed<FilterGroupView[]>(() => {
    const groups = new Map<string, FilterDef[]>();
    for (const f of this.store.meta()?.filters ?? []) groups.set(f.group, [...(groups.get(f.group) ?? []), f]);
    return [...groups].map(([group, filters]) => ({ group, filters }));
  });

  protected readonly dateFields = computed<DateFieldView[]>(() =>
    Object.entries(this.store.meta()?.fields ?? {})
      .filter(([, f]) => f.filter && (f.type === 'date' || f.type === 'datetime'))
      .map(([field, def]) => ({ field, def })),
  );

  protected readonly groupFields = computed<GroupFieldView[]>(() =>
    Object.entries(this.store.meta()?.fields ?? {})
      .filter(([, f]) => isGroupable(f) && !f.virtual)
      .map(([field, def]) => ({ field, def, intervals: groupIntervals(def) })),
  );

  protected readonly activeGroups = computed(() => groupBySpecs(this.store.facets()));
  protected readonly openDate = signal<string | null>(null);

  // favorites
  protected readonly saving = signal(false);
  protected readonly showSave = signal(false);
  protected readonly favName = signal('');
  protected readonly favDefault = signal(false);
  protected readonly favShared = signal(false);
  protected readonly canShare = computed(() => this.store.favoritesApi.canShare());
  protected readonly canSaveFavorites = computed(() => this.auth.can('saved-filter:create') || this.auth.can('saved-filter:read'));

  protected filterOn(key: string): boolean {
    return isFilterActive(this.store.facets(), key);
  }

  protected toggleFilter(f: FilterDef): void {
    this.store.toggleFilter(f.group, { key: f.key });
  }

  protected togglePeriod(field: string, range: RangeName): void {
    this.store.toggleFilter(dateFilterGroup(field), { key: dateFilterKey(field, range) });
  }

  protected periodOn(field: string, range: RangeName): boolean {
    return this.filterOn(dateFilterKey(field, range));
  }

  protected dateFieldActive(field: string): boolean {
    return this.periods.some((p) => this.periodOn(field, p));
  }

  protected groupOn(field: string, interval?: DateInterval): boolean {
    return this.activeGroups().some((g) => g.field === field && (interval === undefined || g.interval === interval));
  }

  protected toggleGroup(g: GroupFieldView, interval?: DateInterval): void {
    const iv = interval ?? (g.intervals.length ? (g.intervals.includes('month') ? 'month' : g.intervals[0]) : undefined);
    if (!interval && this.groupOn(g.field)) {
      const current = this.activeGroups().find((x) => x.field === g.field);
      if (current) return this.store.toggleGroupBy(current);
    }
    this.store.toggleGroupBy(iv ? { field: g.field, interval: iv } : { field: g.field });
  }

  protected openCustomFilter(): void {
    const meta = this.store.meta();
    if (!meta) return;
    const ref = this.dialog.open<CustomFilterDialog, CustomFilterData, FilterItem | undefined>(CustomFilterDialog, {
      data: { meta },
      width: '640px',
      maxWidth: 'calc(100vw - 32px)',
      direction: this.i18n.dir(),
      autoFocus: 'first-tabbable',
    });
    ref.afterClosed().subscribe((item) => {
      if (item) this.store.addCustomFilter(item);
    });
    this.closed.emit();
  }

  protected applyFavorite(f: SavedFilter): void {
    this.store.applyFavorite(f);
    this.closed.emit();
  }

  protected canDelete(f: SavedFilter): boolean {
    return this.store.favoritesApi.canDelete(f);
  }

  protected async deleteFavorite(f: SavedFilter, e: Event): Promise<void> {
    e.stopPropagation();
    const ok = await this.confirm.ask({ title: this.i18n.t('engine.cp.favDeleteConfirm', { name: f.name }), danger: true, confirmText: this.i18n.t('common.delete') });
    if (!ok) return;
    try {
      await this.store.deleteFavorite(f);
      this.toast.success(this.i18n.t('engine.cp.favDeleted'));
    } catch (err) {
      this.toast.error(err);
    }
  }

  protected async saveFavorite(): Promise<void> {
    const name = this.favName().trim();
    if (!name || this.saving()) return;
    this.saving.set(true);
    try {
      await this.store.saveFavorite(name, this.favDefault(), this.favShared() && this.canShare());
      this.toast.success(this.i18n.t('engine.cp.favSaved'));
      this.favName.set('');
      this.favDefault.set(false);
      this.favShared.set(false);
      this.showSave.set(false);
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.saving.set(false);
    }
  }

  protected onNameInput(e: Event): void {
    this.favName.set((e.target as HTMLInputElement).value);
  }
}
