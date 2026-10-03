import { ChangeDetectionStrategy, Component, ViewContainerRef, computed, inject, output, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { BreakpointObserver } from '@angular/cdk/layout';
import { CdkConnectedOverlay, CdkOverlayOrigin, type ConnectedPosition } from '@angular/cdk/overlay';
import { Router } from '@angular/router';
import { MatBadgeModule } from '@angular/material/badge';
import { MatBottomSheet } from '@angular/material/bottom-sheet';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoDirective } from '@jsverse/transloco';
import { map } from 'rxjs';
import { TID } from '@ecms/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { ExportDialogService } from '../export/export-dialog.service';
import { ListStore } from '../list/list-store';
import { ColumnChooser } from './column-chooser';
import { Pager } from './pager';
import { SearchBar } from './search-bar';
import { SearchPanel } from './search-panel';

const PANEL_POSITIONS: ConnectedPosition[] = [
  { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 6 },
  { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 6 },
];

/** Odoo-like control panel: breadcrumbs, New, ⋮ (import/export), search + facets, ▾ panel, pager, columns. */
@Component({
  selector: 'ecms-control-panel',
  imports: [
    CdkConnectedOverlay, CdkOverlayOrigin, MatBadgeModule, MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule,
    TranslocoDirective, LabelPipe, SearchBar, SearchPanel, Pager, ColumnChooser,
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
  private sheet = inject(MatBottomSheet);
  private vcr = inject(ViewContainerRef);
  private i18n = inject(I18nService);
  protected readonly tid = TID;
  protected readonly positions = PANEL_POSITIONS;
  /** "New" pressed (the list decides where to go — embedded lists pass defaults) */
  readonly create = output<void>();

  private readonly searchBar = viewChild(SearchBar);
  protected readonly panelOpen = signal(false);
  protected readonly mobile = toSignal(inject(BreakpointObserver).observe('(max-width: 599.98px)').pipe(map((r) => r.matches)), { initialValue: false });

  protected readonly canCreate = computed(() => this.store.can('create'));
  protected readonly canImport = computed(() => !this.store.embedded() && this.store.can('import'));
  protected readonly canExport = computed(() => this.store.can('export'));
  protected readonly activeCount = computed(() => this.store.facets().length);

  protected togglePanel(): void {
    if (this.mobile()) {
      const ref = this.sheet.open(SearchPanel, { viewContainerRef: this.vcr, direction: this.i18n.dir(), panelClass: 'ecms-search-sheet' });
      const sub = ref.instance.closed.subscribe(() => ref.dismiss());
      ref.afterDismissed().subscribe(() => sub.unsubscribe());
      return;
    }
    this.panelOpen.update((v) => !v);
  }

  protected closePanel(): void {
    this.panelOpen.set(false);
  }

  protected openImport(): void {
    void this.router.navigate(['/m', this.store.modelName(), 'import']);
  }

  protected openExport(): void {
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
