import { ChangeDetectionStrategy, Component, computed, inject, output, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { BreakpointObserver } from '@angular/cdk/layout';
import { Router } from '@angular/router';
import { TuiButton, TuiDataList, TuiDropdown, TuiHint } from '@taiga-ui/core';
import { TuiSheetDialog } from '@taiga-ui/addon-mobile/components/sheet-dialog';
import { TranslocoDirective } from '@jsverse/transloco';
import { map } from 'rxjs';
import { TID } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { listPinLabel } from '../../core/layout/nav-pins';
import { PinToggle } from '../../core/layout/pin-toggle';
import { EngineText } from '../../shared/i18n/engine-text';
import { sanitizeFacets } from '../domain/facets';
import { ExportDialogService } from '../export/export-dialog.service';
import { ListStore } from '../list/list-store';
import { ColumnChooser } from './column-chooser';
import { facetView } from './facet-labels';
import { Pager } from './pager';
import { SearchBar } from './search-bar';
import { SearchPanel } from './search-panel';

/**
 * Odoo-like control panel: title (.signal-title), the ONE accent «جديد», ⋮ (import/export), search + facet chips,
 * ▾ Filters | Group by | Favorites (Taiga dropdown on desktop, bottom sheet on phones), pager, columns.
 */
@Component({
  selector: 'ecms-control-panel',
  imports: [
    TuiButton, TuiDataList, TuiDropdown, TuiHint, TuiSheetDialog, TranslocoDirective, LabelPipe, SearchBar, SearchPanel, Pager, ColumnChooser,
    PinToggle,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.embedded]': 'store.embedded()', '(document:keydown)': 'onKey($event)' },
  styleUrl: './control-panel.scss',
  templateUrl: './control-panel.html',
})
export class ControlPanel {
  protected readonly store = inject(ListStore);
  private router = inject(Router);
  private exporter = inject(ExportDialogService);
  private i18n = inject(I18nService);
  private copy = inject(EngineText);
  protected readonly tid = TID;
  /** "New" pressed (the list decides where to go — embedded lists pass defaults) */
  readonly create = output<void>();

  private readonly searchBar = viewChild(SearchBar);
  /** desktop: the ▾ dropdown */
  protected readonly panelOpen = signal(false);
  /** phones: the same panel as a bottom sheet */
  protected readonly sheetOpen = signal(false);
  protected readonly actionsOpen = signal(false);
  protected readonly mobile = toSignal(inject(BreakpointObserver).observe('(max-width: 599.98px)').pipe(map((r) => r.matches)), { initialValue: false });

  protected readonly canCreate = computed(() => this.store.createAction() && this.store.can('create'));
  protected readonly canImport = computed(() => !this.store.embedded() && this.store.can('import'));
  protected readonly canExport = computed(() => this.store.can('export'));
  protected readonly activeCount = computed(() => this.store.facets().length);

  /** The saved filter («المفضلة») whose search is the one shown now, if any. */
  protected readonly appliedFavorite = computed(() => {
    const meta = this.store.meta();
    if (!meta) return null;
    const shown = JSON.stringify(this.store.facets());
    return this.store.favorites().find((f) => JSON.stringify(sanitizeFacets(f.facets, meta)) === shown) ?? null;
  });
  /**
   * A pinned list is named after its applied saved filter, else after the list and its search bar chips
   * («الطلاب · مستمر، أحمد»), so two pins of one list read differently (nav-pins cuts it to the pin limit with «…»).
   */
  protected readonly pinLabel = computed(() => {
    const favorite = this.appliedFavorite();
    if (favorite) return favorite.name;
    const meta = this.store.meta();
    const title = this.i18n.l(meta?.label?.many);
    if (!meta) return title;
    const chips = this.store.facets().map((f) => facetView(f, meta, this.copy).text);
    return listPinLabel(title, chips, this.i18n.lang());
  });

  /** The dropdown toggles itself on desktop (tuiDropdownOpen); phones get the sheet. */
  protected onToggle(): void {
    if (this.mobile()) this.sheetOpen.update((v) => !v);
  }

  protected closePanel(): void {
    this.panelOpen.set(false);
  }

  protected openImport(): void {
    this.actionsOpen.set(false);
    void this.router.navigate(['/m', this.store.modelName(), 'import']);
  }

  protected openExport(): void {
    this.actionsOpen.set(false);
    this.exporter.open(this.store.exportOptions());
  }

  /** Shortcuts match event.code (Arabic keyboard layouts change event.key). */
  protected onKey(e: KeyboardEvent): void {
    if (this.store.embedded() || e.defaultPrevented) return;
    const el = e.target as HTMLElement | null;
    const typing = !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
    if (!e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'Slash' && !typing) {
      e.preventDefault();
      this.searchBar()?.focus();
      return;
    }
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const rtl = this.i18n.dir() === 'rtl';
    switch (e.code) {
      case 'KeyN':
        if (this.canCreate()) {
          e.preventDefault();
          this.create.emit();
        }
        break;
      case 'KeyI':
        if (this.canImport()) {
          e.preventDefault();
          this.openImport();
        }
        break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        e.preventDefault();
        const forward = (e.code === 'ArrowLeft') === rtl;
        if (forward) this.store.next();
        else this.store.prev();
        break;
      }
    }
  }
}
