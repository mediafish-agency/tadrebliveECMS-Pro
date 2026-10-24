import { Injectable, computed, inject, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import type { ParamMap } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { canSeeBalances, type ActiveFilter, type BulkRequest, type Domain, type ModelDef, type SearchRequest, type SearchResponse } from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import type { ExportDialogOptions } from '../export/export-dialog.service';
import { AppContext } from '../../core/context/app-context';
import { AuthService } from '../../core/auth/auth.service';
import { UserPrefs } from '../../core/prefs/user-prefs.service';
import { FavoritesApi, type SavedFilter } from '../control-panel/favorites';
import {
  addFieldValue, addTextValue, andDomains, defaultFacets, domainMentions, facetsToDomain, groupByKey, removeFacetAt,
  sanitizeFacets, toggleFilter, toggleGroupBy, type Facet, type FieldFacetValue, type FilterItem, type GroupBySpec,
} from '../domain/facets';
import { canDo, defaultColumns, optionalColumns, resolveModel, statusField, viewerModel, type ModelAction } from '../domain/model-meta';
import { cycleSort, knownOrder, parseApiOrder, toApiOrder, type SortSpec } from '../domain/order';
import { listUrlParams, readListUrl } from '../domain/url-state';
import { CREATE_ROUTES } from '../../features/views';
import { DisplayFormats } from '../display/display-formats';
import { GroupTree } from './group-tree';

export type ListRecord = Record<string, unknown> & { id: number };

export interface ListInit {
  model: string;
  embedded: boolean;
  domain: Domain | null;
  columns: string[] | null;
  /** current route query params (null = embedded, URL state not used) */
  query: ParamMap | null;
}

const MAX_LIMIT = 200;

/** State of one list (search facets, order, paging, selection, results). Provided by <ecms-list-view>. */
@Injectable()
export class ListStore {
  private api = inject(ModelApi);
  private prefs = inject(UserPrefs);
  private auth = inject(AuthService);
  private ctx = inject(AppContext);
  readonly favoritesApi = inject(FavoritesApi);

  readonly modelName = signal('');
  readonly meta = signal<ModelDef | null>(null);
  readonly embedded = signal(false);
  /** false when the host page offers its own add action for this list (no competing «+ جديد») */
  readonly createAction = signal(true);
  readonly fixedDomain = signal<Domain | null>(null);
  readonly columnsOverride = signal<string[] | null>(null);

  readonly facets = signal<Facet[]>([]);
  readonly order = signal<SortSpec[]>([]);
  readonly defaultOrder = signal<SortSpec[]>([]);
  readonly offset = signal(0);
  readonly limit = signal(80);
  /** initial state (URL → default favorite → defaultFilters) resolved; no request before that */
  readonly ready = signal(false);
  readonly favorites = signal<SavedFilter[]>([]);

  readonly selection = signal<ReadonlySet<number>>(new Set());
  /** "select all N" → bulk actions use the domain instead of ids */
  readonly allMatching = signal(false);
  private readonly version = signal(0);

  constructor() {
    // the words of the model's display formats (engine/display): their translation scope, with the list
    inject(DisplayFormats).useScope(() => this.modelName());
  }

  /* ------------------------------------------------------------------ derived request */
  readonly compiled = computed(() => {
    const m = this.meta();
    return m ? facetsToDomain(this.facets(), m) : { domain: null, search: null, groupBy: [] as GroupBySpec[] };
  });
  /** user domain AND the embedding (fixed) domain */
  readonly domain = computed(() => andDomains(this.fixedDomain(), this.compiled().domain));
  readonly search = computed(() => this.compiled().search);
  readonly groupBy = computed(() => this.compiled().groupBy);
  readonly grouped = computed(() => this.groupBy().length > 0);
  readonly active = computed<ActiveFilter | undefined>(() => (this.meta()?.archivable && domainMentions(this.domain(), 'active') ? 'all' : undefined));
  readonly apiOrder = computed(() => toApiOrder(this.order()));

  readonly availableColumns = computed(() => {
    const m = this.meta();
    return m ? optionalColumns(m) : [];
  });
  readonly columns = computed(() => {
    const m = this.meta();
    if (!m) return [];
    const valid = (cs: readonly string[] | null | undefined) => (cs ?? []).filter((c) => !!m.fields[c]);
    const override = valid(this.columnsOverride());
    if (override.length) return override;
    const saved = valid(this.prefs.settings().listPrefs?.[m.name]?.columns);
    return saved.length ? saved : defaultColumns(m);
  });
  /** fields requested from the API (columns + display name + status for mobile cards) */
  readonly fetchFields = computed(() => {
    const m = this.meta();
    if (!m) return [];
    const extra = [m.rec, statusField(m)].filter((f): f is string => !!f && !!m.fields[f]);
    return [...new Set([...this.columns(), ...extra])];
  });

  /** domain/search/order/active shared by every request of this list */
  readonly baseRequest = computed<SearchRequest>(() => ({
    domain: this.domain() ?? undefined,
    search: this.search() ?? undefined,
    order: this.apiOrder(),
    active: this.active(),
  }));

  /* ------------------------------------------------------------------ resources */
  readonly listRes = rxResource({
    params: () =>
      this.ready() && !this.grouped() && this.meta()
        ? { model: this.modelName(), req: { ...this.baseRequest(), offset: this.offset(), limit: this.limit(), fields: this.fetchFields() }, v: this.version() }
        : undefined,
    stream: ({ params }) => this.api.search<ListRecord>(params.model, params.req),
  });

  /** last successful page, kept while the next one loads (no layout jump) */
  readonly page = linkedSignal<SearchResponse<ListRecord> | undefined, SearchResponse<ListRecord> | undefined>({
    source: () => (this.listRes.hasValue() ? this.listRes.value() : undefined),
    computation: (v, prev) => v ?? prev?.value,
  });
  readonly records = computed(() => (this.grouped() ? [] : (this.page()?.records ?? [])));

  readonly groups = new GroupTree(this);

  readonly total = computed(() => (this.grouped() ? (this.groups.total() ?? 0) : (this.page()?.total ?? 0)));
  readonly loading = computed(() => (this.grouped() ? this.groups.loading() : this.listRes.isLoading()));
  readonly firstLoad = computed(() => (this.grouped() ? this.groups.top() === undefined : this.page() === undefined) && !this.error());
  readonly error = computed(() => (this.grouped() ? this.groups.error() : this.listRes.error()) ?? null);

  readonly rangeFrom = computed(() => (this.total() ? this.offset() + 1 : 0));
  readonly rangeTo = computed(() => Math.min(this.offset() + this.limit(), this.total()));
  readonly selectedCount = computed(() => (this.allMatching() ? this.total() : this.selection().size));
  readonly pageIds = computed(() => this.records().map((r) => r.id));
  readonly pageFullySelected = computed(() => {
    const ids = this.pageIds();
    const sel = this.selection();
    return ids.length > 0 && ids.every((id) => sel.has(id));
  });

  can(action: ModelAction): boolean {
    const m = this.meta();
    if (!m) return false;
    // a model with its own creation page (centers → /centers/new) keeps the list's «+ جديد»
    if (action === 'create' && CREATE_ROUTES[m.name]) return this.auth.can(`${m.name}:create`);
    return canDo(this.auth, m, action);
  }

  /* ------------------------------------------------------------------ init */
  async init(o: ListInit): Promise<void> {
    // the model as this user may query it (no balance fields / filters for users who may not see balances)
    const found = resolveModel(o.model, this.ctx);
    const meta = found ? viewerModel(found, canSeeBalances(this.auth.user())) : null;
    this.ready.set(false);
    this.modelName.set(o.model);
    this.meta.set(meta);
    this.embedded.set(o.embedded);
    this.fixedDomain.set(o.domain);
    this.columnsOverride.set(o.columns);
    this.clearSelection();
    if (!meta) return;

    const defaultOrder = parseApiOrder(meta.order);
    const savedOrder = knownOrder(parseApiOrder(this.prefs.settings().listPrefs?.[meta.name]?.order), meta);
    this.defaultOrder.set(defaultOrder);
    const pageSize = Math.min(this.prefs.pageSize(), MAX_LIMIT);
    const url = o.query ? readListUrl(o.query, meta) : null;
    this.order.set(url?.order ?? (savedOrder.length ? savedOrder : defaultOrder));
    this.limit.set(o.embedded ? Math.min(pageSize, 40) : (url?.pageSize ?? pageSize));
    this.offset.set(url ? (url.page - 1) * this.limit() : 0);

    if (o.embedded) {
      this.facets.set([]);
      this.ready.set(true);
      return;
    }
    if (url?.facets) {
      this.facets.set(url.facets);
      this.ready.set(true);
      void this.loadFavorites();
      return;
    }
    // no URL state → default favorite → registry default filters
    await this.loadFavorites();
    const fav = this.favoritesApi.pickDefault(this.favorites());
    if (fav) this.applyFavorite(fav);
    else this.facets.set(defaultFacets(meta));
    this.ready.set(true);
  }

  /** Re-read state after an external URL change (e.g. a link with ?q=). */
  syncFromUrl(query: ParamMap): void {
    const meta = this.meta();
    if (!meta) return;
    const url = readListUrl(query, meta);
    if (url.facets) this.facets.set(url.facets);
    else {
      // plain /m/<model> link (e.g. the sidebar): back to the default favorite / default filters
      const fav = this.favoritesApi.pickDefault(this.favorites());
      this.facets.set(fav ? sanitizeFacets(fav.facets, meta) : defaultFacets(meta));
    }
    if (url.order) this.order.set(url.order);
    if (url.pageSize) this.limit.set(url.pageSize);
    this.offset.set((url.page - 1) * this.limit());
    this.clearSelection();
  }

  /** Query params describing the current state (for router.navigate with replaceUrl). */
  urlParams() {
    return listUrlParams({
      facets: this.facets(),
      order: this.order(),
      defaultOrder: this.defaultOrder(),
      page: Math.floor(this.offset() / Math.max(this.limit(), 1)) + 1,
      pageSize: this.limit(),
      defaultPageSize: Math.min(this.prefs.pageSize(), MAX_LIMIT),
    });
  }

  /* ------------------------------------------------------------------ facets */
  private setFacets(next: Facet[]): void {
    this.facets.set(next);
    this.offset.set(0);
    this.clearSelection();
  }
  addFieldValue(field: string, value: FieldFacetValue): void {
    this.setFacets(addFieldValue(this.facets(), field, value));
  }
  addText(text: string): void {
    this.setFacets(addTextValue(this.facets(), text));
  }
  toggleFilter(group: string, item: FilterItem): void {
    this.setFacets(toggleFilter(this.facets(), group, item));
  }
  /** Adds a custom filter as its own facet (AND with the rest). */
  addCustomFilter(item: FilterItem): void {
    this.setFacets([...this.facets(), { kind: 'filter', group: item.key, items: [item] }]);
  }
  toggleGroupBy(spec: GroupBySpec): void {
    this.setFacets(toggleGroupBy(this.facets(), spec));
  }
  removeFacet(index: number): void {
    this.setFacets(removeFacetAt(this.facets(), index));
  }
  removeLastFacet(): void {
    if (this.facets().length) this.removeFacet(this.facets().length - 1);
  }
  clearFacets(): void {
    this.setFacets([]);
  }

  /* ------------------------------------------------------------------ favorites */
  async loadFavorites(): Promise<void> {
    const m = this.meta();
    if (!m || this.embedded()) return;
    try {
      this.favorites.set(await this.favoritesApi.list(m.name));
    } catch {
      this.favorites.set([]);
    }
  }

  applyFavorite(f: SavedFilter): void {
    const m = this.meta();
    if (!m) return;
    this.setFacets(sanitizeFacets(f.facets, m));
    const order = knownOrder(parseApiOrder(f.orderBy), m);
    if (order.length) this.order.set(order);
  }

  async saveFavorite(name: string, isDefault: boolean, shared: boolean): Promise<void> {
    const m = this.meta();
    if (!m) return;
    await this.favoritesApi.save(
      {
        model: m.name,
        name,
        facets: this.facets(),
        domain: this.compiled().domain,
        groupBy: this.groupBy().map(groupByKey),
        orderBy: this.apiOrder() ?? null,
        isDefault,
        shared,
      },
      this.favorites(),
    );
    await this.loadFavorites();
  }

  async deleteFavorite(f: SavedFilter): Promise<void> {
    await this.favoritesApi.remove(f);
    this.favorites.update((list) => list.filter((x) => x.id !== f.id));
  }

  /* ------------------------------------------------------------------ order / paging / columns */
  sortBy(field: string, multi: boolean): void {
    this.order.set(cycleSort(this.order(), field, multi));
    this.offset.set(0);
  }

  next(): void {
    const total = this.total();
    if (!total) return;
    const n = this.offset() + this.limit();
    this.offset.set(n >= total ? 0 : n);
    this.clearSelection();
  }

  prev(): void {
    const total = this.total();
    if (!total) return;
    const lim = this.limit();
    const p = this.offset() - lim;
    this.offset.set(p < 0 ? Math.max(0, Math.floor((total - 1) / lim) * lim) : p);
    this.clearSelection();
  }

  /** Editable pager: "1-200" → offset 0, limit 200 (max 200 per page). */
  setRange(from: number, to: number): void {
    const f = Math.max(1, Math.floor(from));
    const t = Math.max(f, Math.floor(to));
    this.offset.set(f - 1);
    this.limit.set(Math.min(MAX_LIMIT, t - f + 1));
    this.clearSelection();
  }

  async setColumns(cols: string[]): Promise<void> {
    const m = this.meta();
    if (!m) return;
    const listPrefs = { ...(this.prefs.settings().listPrefs ?? {}) };
    listPrefs[m.name] = { ...(listPrefs[m.name] ?? {}), columns: cols };
    try {
      await this.prefs.save({ listPrefs });
    } catch {
      /* keep the local change even if the server is unreachable */
    }
  }

  reload(): void {
    this.version.update((v) => v + 1);
    this.groups.reload();
  }

  /* ------------------------------------------------------------------ selection / bulk */
  toggleRow(id: number): void {
    const next = new Set(this.selection());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.selection.set(next);
    this.allMatching.set(false);
  }

  togglePage(): void {
    this.selection.set(this.pageFullySelected() ? new Set() : new Set(this.pageIds()));
    this.allMatching.set(false);
  }

  selectAllMatching(): void {
    this.allMatching.set(true);
  }

  clearSelection(): void {
    if (this.selection().size) this.selection.set(new Set());
    this.allMatching.set(false);
  }

  /** ids or domain of the current selection (for bulk/export). */
  selectionTarget(): { ids: number[] } | { domain: Domain | undefined; search: string | undefined } {
    return this.allMatching() ? { domain: this.domain() ?? undefined, search: this.search() ?? undefined } : { ids: [...this.selection()] };
  }

  /** Options for ExportDialogService.open(): selection (ids) when rows are picked, else the whole search. */
  exportOptions(): ExportDialogOptions {
    const target = this.selectionTarget();
    return {
      model: this.modelName(),
      domain: this.domain(),
      search: this.search(),
      order: this.apiOrder() ?? null,
      ids: 'ids' in target && target.ids.length ? target.ids : null,
      columns: this.columns(),
      total: this.total(),
    };
  }

  /** «تعديل جماعي»: the same value for the bulk-editable fields of every selected record (engine bulk `update`). */
  async bulkUpdate(values: Record<string, unknown>): Promise<number> {
    const req: BulkRequest = { action: 'update', values, ...this.selectionTarget() };
    const res = await firstValueFrom(this.api.bulk(this.modelName(), req));
    this.clearSelection();
    this.reload();
    return res.affected;
  }

  async bulk(action: BulkRequest['action']): Promise<number> {
    const req: BulkRequest = { action, ...this.selectionTarget() };
    const res = await firstValueFrom(this.api.bulk(this.modelName(), req));
    this.clearSelection();
    this.reload();
    return res.affected;
  }
}
