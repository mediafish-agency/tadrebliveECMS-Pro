import { computed, effect, inject, signal, untracked } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import type { Domain, GroupRow, ReadGroupResponse } from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { andDomains, groupByKey } from '../domain/facets';
import type { ListRecord, ListStore } from './list-store';

const GROUP_PAGE = 80;

interface NodeState {
  expanded: boolean;
  loading: boolean;
  error: boolean;
  /** leaf level: loaded records */
  records?: ListRecord[];
  recordsTotal?: number;
  /** inner level: sub groups */
  children?: GroupRow[];
}

/** One rendered row of a grouped list (flattened tree → single <tbody>). */
export type GroupedRow =
  | { kind: 'group'; path: string; depth: number; row: GroupRow; expanded: boolean; loading: boolean; error: boolean }
  | { kind: 'record'; depth: number; record: ListRecord; ids: number[]; index: number }
  | { kind: 'more'; path: string; depth: number; loaded: number; total: number };

/**
 * Lazy group-by tree: top level from read_group; expanding a group loads either the next level (read_group with the
 * group's domain) or its records (search with the group's domain, paged by 80).
 */
export class GroupTree {
  private api = inject(ModelApi);
  private readonly state = signal<ReadonlyMap<string, NodeState>>(new Map());

  readonly topRes = rxResource({
    params: () => {
      const s = this.store;
      const levels = s.groupBy();
      if (!s.ready() || !levels.length || !s.meta()) return undefined;
      const b = s.baseRequest();
      return { model: s.modelName(), req: { domain: b.domain, search: b.search, active: b.active, groupBy: [groupByKey(levels[0]!)] }, levels: levels.length };
    },
    stream: ({ params }) => this.api.readGroup(params.model, params.req),
  });

  readonly top = computed<ReadGroupResponse | undefined>(() => (this.topRes.hasValue() ? this.topRes.value() : undefined));
  readonly total = computed(() => this.top()?.total);
  readonly loading = computed(() => this.topRes.isLoading());
  readonly error = computed(() => this.topRes.error());

  /** aggregate (sum) fields shown in group header rows */
  readonly aggFields = computed(() => {
    const m = this.store.meta();
    return m ? Object.entries(m.fields).filter(([, f]) => f.agg === 'sum').map(([k]) => k) : [];
  });

  readonly rows = computed<GroupedRow[]>(() => {
    const top = this.top();
    if (!top) return [];
    const levels = this.store.groupBy().length;
    const st = this.state();
    const out: GroupedRow[] = [];
    const walk = (groups: GroupRow[], depth: number, parent: string) => {
      groups.forEach((row, i) => {
        const path = `${parent}/${i}:${JSON.stringify(row.key)}`;
        const n = st.get(path);
        out.push({ kind: 'group', path, depth, row, expanded: !!n?.expanded, loading: !!n?.loading, error: !!n?.error });
        if (!n?.expanded) return;
        if (depth + 1 < levels) {
          if (n.children) walk(n.children, depth + 1, path);
        } else if (n.records) {
          const ids = n.records.map((r) => r.id);
          n.records.forEach((record, index) => out.push({ kind: 'record', depth: depth + 1, record, ids, index }));
          if ((n.recordsTotal ?? 0) > n.records.length) out.push({ kind: 'more', path, depth: depth + 1, loaded: n.records.length, total: n.recordsTotal ?? 0 });
        }
      });
    };
    walk(top.groups, 0, '');
    return out;
  });

  constructor(private store: ListStore) {
    // any change of the search resets expanded groups
    effect(() => {
      this.store.baseRequest();
      this.store.groupBy();
      untracked(() => this.reset());
    });
  }

  /** Collapse everything (the search changed). */
  reset(): void {
    if (this.state().size) this.state.set(new Map());
  }

  /** Collapse and refetch the top level (after a bulk action / explicit reload). */
  reload(): void {
    this.reset();
    if (this.store.grouped()) this.topRes.reload();
  }

  private patch(path: string, patch: Partial<NodeState>): void {
    const next = new Map(this.state());
    next.set(path, { expanded: false, loading: false, error: false, ...next.get(path), ...patch });
    this.state.set(next);
  }

  async toggle(row: Extract<GroupedRow, { kind: 'group' }>): Promise<void> {
    const n = this.state().get(row.path);
    if (n?.expanded) return this.patch(row.path, { expanded: false });
    if (n?.children || n?.records) return this.patch(row.path, { expanded: true });
    this.patch(row.path, { expanded: true, loading: true, error: false });
    await this.load(row.path, row.row, row.depth, GROUP_PAGE);
  }

  async more(row: Extract<GroupedRow, { kind: 'more' }>, group: GroupRow, depth: number): Promise<void> {
    this.patch(row.path, { loading: true });
    await this.load(row.path, group, depth, row.loaded + GROUP_PAGE);
  }

  /** Group row of a path (for "load more"). */
  findGroup(path: string): { row: GroupRow; depth: number } | null {
    for (const r of this.rows()) if (r.kind === 'group' && r.path === path) return { row: r.row, depth: r.depth };
    return null;
  }

  private async load(path: string, group: GroupRow, depth: number, limit: number): Promise<void> {
    const s = this.store;
    const b = s.baseRequest();
    const domain: Domain | undefined = andDomains(b.domain, group.domain) ?? undefined;
    const levels = s.groupBy();
    try {
      if (depth + 1 < levels.length) {
        const res = await firstValueFrom(this.api.readGroup(s.modelName(), { domain, search: b.search, active: b.active, groupBy: [groupByKey(levels[depth + 1]!)] }));
        this.patch(path, { loading: false, children: res.groups });
      } else {
        const res = await firstValueFrom(this.api.search<ListRecord>(s.modelName(), { ...b, domain, offset: 0, limit: Math.min(limit, 200), fields: s.fetchFields() }));
        this.patch(path, { loading: false, records: res.records, recordsTotal: res.total });
      }
    } catch {
      this.patch(path, { loading: false, error: true, expanded: false });
    }
  }
}
