import { ChangeDetectionStrategy, Component, DestroyRef, EventEmitter, Output, computed, effect, inject, input, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { BreakpointObserver } from '@angular/cdk/layout';
import { ActivatedRoute, Router, type Params } from '@angular/router';
import { TuiButton } from '@taiga-ui/core';
import { TuiProgress } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { map } from 'rxjs';
import { TID, type Domain } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EngineText } from '../../shared/i18n/engine-text';
import { EmptyState } from '../../shared/ui/empty-state';
import { ControlPanel } from '../control-panel/control-panel';
import { defaultFacets } from '../domain/facets';
import { RecordNav } from '../domain/record-nav';
import { LIST_QUERY_KEYS, encodeJson } from '../domain/url-state';
import { ExportDialogService } from '../export/export-dialog.service';
import { BulkBar } from './bulk-bar';
import { CREATE_ROUTES } from '../../features/views';
import { ListStore } from './list-store';
import { ListTable, type RowOpenEvent } from './list-table';
import { MobileCards } from './mobile-cards';

const urlKey = (get: (k: string) => unknown) =>
  JSON.stringify(LIST_QUERY_KEYS.map((k) => {
    const v = get(k);
    return v === null || v === undefined ? null : String(v);
  }));

/**
 * OWNER: F2. Odoo-like list: control panel (search facets, filters, group-by, favorites, pager) + table.
 * PUBLIC CONTRACT (used by F3):
 *   <ecms-list-view model="enrollment" [domain]="['studentId','=',id]" [embedded]="true" [columns]="['groupId','state']" />
 *   - domain: fixed extra domain ANDed with the user's search (not shown as facets)
 *   - embedded: compact mode (no breadcrumbs/import; URL state not used)
 *   - columns: override visible columns
 *   - (rowOpen): emitted on row click; when not bound, navigates to /m/:model/:id
 *   - defaults: extra default values passed to "New" (embedded) via query params (?defaults=base64url(JSON))
 *   - [createAction]="false": the host page has its own add action («إضافة لمجموعة», «تسجيل طلاب»), so the list shows
 *     no «+ جديد» of its own (control panel, empty state, Alt+N)
 */
@Component({
  selector: 'ecms-list-view',
  imports: [TuiButton, TuiProgress, TranslocoDirective, EmptyState, ControlPanel, BulkBar, ListTable, MobileCards],
  providers: [ListStore, provideTranslocoScope('engine')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.embedded]': 'embedded()', '[class.ecms-canvas]': '!embedded()', '[class.enter]': '!embedded()' },
  styleUrl: './list-view.scss',
  templateUrl: './list-view.html',
})
export class ListView {
  readonly model = input.required<string>();
  readonly domain = input<Domain | null>(null);
  readonly embedded = input(false);
  readonly columns = input<string[] | null>(null);
  readonly defaults = input<Record<string, unknown> | null>(null);
  readonly createAction = input(true);
  /** any value; each change re-runs the search in place (embedded lists after an action changed their records) */
  readonly refresh = input<unknown>(null);
  /** EventEmitter (instead of output()) so the list can tell whether a parent listens (`observed`). */
  @Output() readonly rowOpen = new EventEmitter<Record<string, unknown> & { id: number }>();

  protected readonly store = inject(ListStore);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private nav = inject(RecordNav);
  private exporter = inject(ExportDialogService);
  private i18n = inject(I18nService);
  private copy = inject(EngineText);
  protected readonly tid = TID;
  protected readonly mobile = toSignal(inject(BreakpointObserver).observe('(max-width: 599.98px)').pipe(map((r) => r.matches)), { initialValue: false });

  /** URL state we wrote last (to tell our own replaceUrl from an external navigation) */
  private lastWritten: string | null = null;

  protected readonly isEmpty = computed(() => !this.store.firstLoad() && !this.store.error() && !this.store.loading() && this.store.total() === 0);
  /** nothing but the default filters → "no records yet" rather than "no match" */
  protected readonly pristine = computed(() => {
    const m = this.store.meta();
    return !!m && JSON.stringify(this.store.facets()) === JSON.stringify(defaultFacets(m));
  });
  protected readonly emptyTitle = computed(() => {
    const m = this.store.meta();
    if (!m) return '';
    // Arabic: the plural label stands alone as the title's subject («المدرسون: …»), so its case never depends on the sentence
    const many = this.i18n.lang() === 'ar' ? m.label.many.ar : m.label.many.en.toLowerCase();
    return this.copy.t('engine.list.emptyTitle', { model: many });
  });
  /** the model's own hint (records that come from elsewhere: create / import off), else «add or import» */
  protected readonly emptyMessage = computed(() => {
    const hint = this.store.meta()?.emptyHint;
    return hint ? this.i18n.l(hint) : this.copy.t('engine.list.emptyMessage');
  });
  protected readonly addLabel = computed(() => this.copy.t('engine.list.add', { one: this.i18n.l(this.store.meta()?.label.one) }));

  constructor() {
    effect(() => this.store.createAction.set(this.createAction()));
    // (re)initialise when the inputs change (deep compare: literal arrays in parents are new objects)
    let lastKey = '';
    effect(() => {
      const model = this.model();
      const embedded = this.embedded();
      const domain = this.domain();
      const columns = this.columns();
      const key = JSON.stringify([model, embedded, domain, columns]);
      if (key === lastKey) return;
      lastKey = key;
      untracked(() => void this.store.init({ model, embedded, domain, columns, query: embedded ? null : this.route.snapshot.queryParamMap }));
    });

    // parent asked for fresh data (keeps filters, page and selection; the first value is the initial load)
    let firstRefresh = true;
    effect(() => {
      this.refresh();
      if (firstRefresh) {
        firstRefresh = false;
        return;
      }
      untracked(() => this.store.reload());
    });

    // state → URL (replaceUrl, only when it changed)
    effect(() => {
      if (!this.store.ready() || this.store.embedded() || !this.store.meta()) return;
      const params = this.store.urlParams();
      untracked(() => this.writeUrl(params));
    });

    // external URL change (link with ?q=, back/forward) → state
    const sub = this.route.queryParamMap.subscribe((q) => {
      if (this.store.embedded() || !this.store.ready() || this.lastWritten === null) return;
      if (urlKey((k) => q.get(k)) !== this.lastWritten) this.store.syncFromUrl(q);
    });
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());
  }

  private writeUrl(params: Params): void {
    const target = urlKey((k) => params[k]);
    const q = this.route.snapshot.queryParamMap;
    this.lastWritten = target;
    if (target === urlKey((k) => q.get(k))) return;
    void this.router.navigate([], { relativeTo: this.route, queryParams: params, queryParamsHandling: 'merge', replaceUrl: true });
  }

  protected openRow(e: RowOpenEvent): void {
    if (this.rowOpen.observed) {
      this.rowOpen.emit(e.record);
      return;
    }
    const grouped = this.store.grouped();
    this.nav.set({
      model: this.store.modelName(),
      ids: e.ids,
      offset: grouped ? 0 : this.store.offset(),
      total: grouped ? e.ids.length : this.store.total(),
      request: { ...this.store.baseRequest(), limit: this.store.limit() },
    });
    void this.router.navigate(['/m', this.store.modelName(), e.record.id]);
  }

  protected openNew(): void {
    const route = CREATE_ROUTES[this.store.modelName()];
    if (route) {
      void this.router.navigateByUrl(route);
      return;
    }
    const defaults = this.defaults();
    void this.router.navigate(['/m', this.store.modelName(), 'new'], {
      queryParams: defaults && Object.keys(defaults).length ? { defaults: encodeJson(defaults) } : {},
    });
  }

  protected openImport(): void {
    void this.router.navigate(['/m', this.store.modelName(), 'import']);
  }

  protected exportSelection(): void {
    this.exporter.open(this.store.exportOptions());
  }

  protected retry(): void {
    this.store.reload();
  }
}
