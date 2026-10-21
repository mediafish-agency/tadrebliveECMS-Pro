import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiChip } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, type DateInterval, type FieldDef, type FilterDef, type RangeName } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { NavPins } from '../../core/layout/nav-pins';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import {
  DATE_PERIODS, dateFilterGroup, dateFilterKey, groupBySpecs, groupIntervals, isFilterActive, isGroupable, sanitizeFacets, type FilterItem,
} from '../domain/facets';
import { parseApiOrder, toUrlOrder } from '../domain/order';
import { encodeJson } from '../domain/url-state';
import { ListStore } from '../list/list-store';
import { CustomFilterDialog, type CustomFilterData } from './custom-filter.dialog';
import { FavoriteDialog, type FavoriteDialogData } from './favorite.dialog';
import type { SavedFilter } from './favorites';

interface FilterGroupView { group: string; filters: FilterDef[] }
interface DateFieldView { field: string; def: FieldDef }
interface GroupFieldView { field: string; def: FieldDef; intervals: DateInterval[] }

/** ▾ panel: Filters | Group by | Favorites (Taiga dropdown on desktop, bottom sheet on phones). */
@Component({
  selector: 'ecms-search-panel',
  imports: [TuiButton, TuiChip, TuiIcon, TranslocoDirective, LabelPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './search-panel.scss',
  templateUrl: './search-panel.html',
})
export class SearchPanel {
  protected readonly store = inject(ListStore);
  private dialogs = inject(EcmsDialogs);
  private toast = inject(Toast);
  private confirm = inject(ConfirmService);
  private i18n = inject(I18nService);
  private pins = inject(NavPins);
  protected readonly tid = TID;
  protected readonly periods = DATE_PERIODS;
  /** asks the host (dropdown / bottom sheet) to close */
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

  protected readonly canSaveFavorites = computed(() => this.store.favoritesApi.available());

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

  protected async openCustomFilter(): Promise<void> {
    const meta = this.store.meta();
    if (!meta) return;
    const store = this.store; // the panel itself closes (and is destroyed) while the dialog is open
    this.closed.emit();
    const item = await this.dialogs.open<FilterItem, CustomFilterData>(CustomFilterDialog, {
      data: { meta },
      label: this.i18n.t('engine.custom.title'),
      size: 'l',
    });
    if (item) store.addCustomFilter(item);
  }

  protected openSaveFavorite(): void {
    const store = this.store;
    this.closed.emit();
    void this.dialogs.open<boolean, FavoriteDialogData>(FavoriteDialog, {
      data: {
        canShare: store.favoritesApi.canShare(),
        save: (name, isDefault, shared) => store.saveFavorite(name, isDefault, shared),
      },
      label: this.i18n.t('engine.cp.saveCurrent'),
      size: 's',
    });
  }

  protected applyFavorite(f: SavedFilter): void {
    this.store.applyFavorite(f);
    this.closed.emit();
  }

  /** «تثبيت في القائمة»: the list with this saved filter applied (`?q=`, and its order) joins the side menu's Favorites. */
  protected async pinFavorite(f: SavedFilter): Promise<void> {
    const meta = this.store.meta();
    if (!meta) return;
    const params = new URLSearchParams({ q: encodeJson(sanitizeFacets(f.facets, meta)) });
    // the same query the list writes itself (listUrlParams: `o` only when it is not the default order)
    const order = toUrlOrder(parseApiOrder(f.orderBy));
    if (order && order !== toUrlOrder(parseApiOrder(meta.order))) params.set('o', order);
    const url = `/m/${this.store.modelName()}?${params.toString()}`;
    const pinned = await this.pins.pin({ url, label: f.name, icon: meta.icon ?? null });
    if (pinned) this.toast.success(this.i18n.t('nav.pinned'));
  }

  protected canDelete(f: SavedFilter): boolean {
    return this.store.favoritesApi.canDelete(f);
  }

  protected async deleteFavorite(f: SavedFilter): Promise<void> {
    const store = this.store;
    const ok = await this.confirm.ask({
      title: this.i18n.t('engine.cp.favDeleteConfirm', { name: f.name }),
      danger: true,
      icon: 'bookmark-minus',
      confirmText: this.i18n.t('common.delete'),
    });
    if (!ok) return;
    try {
      await store.deleteFavorite(f);
      this.toast.success(this.i18n.t('engine.cp.favDeleted'));
    } catch (err) {
      this.toast.error(err);
    }
  }
}
