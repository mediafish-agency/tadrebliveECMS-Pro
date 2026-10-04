import { computed, effect, inject, untracked } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import type { Domain, GroupRow, ReadGroupResponse } from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { andDomains, groupByKey } from '../domain/facets';
import { GroupNodes } from './group-nodes';
import type { ListRecord, ListStore } from './list-store';

/** One rendered row of a grouped list (flattened tree → single <tbody>). */
export type GroupedRow =
  | { kind: 'group'; path: string; depth: number; row: GroupRow; expanded: boolean; loading: boolean; error: boolean }
  | { kind: 'record'; depth: number; record: ListRecord; ids: number[]; index: number }
  | { kind: 'more'; path: string; depth: number; loaded: number; total: number; loading: boolean };

/**
 * Lazy group-by tree: top level from read_group; expanding a group loads either the next level (read_group with the
 * group's domain) or its records (search with the group's domain, offset pages of 80). Node state and the
 * stale-response guard live in GroupNodes.
 */
export class GroupTree {
  private api = inject(ModelApi);
  private readonly nodes = new GroupNodes<ListRecord>({
    isLeaf: (depth) => depth + 1 >= this.store.groupBy().length,
    children: (group, depth) => {
      const s = this.store;
      const b = s.baseRequest();
      const levels = s.groupBy();
      return firstValueFrom(this.api.readGroup(s.modelName(), { domain: this.domainOf(group), search: b.search, active: b.active, groupBy: [groupByKey(levels[depth + 1]!)] }))
        .then((res) => res.groups);
    },
    records: (group, _depth, page) => {
      const s = this.store;
      return firstValueFrom(this.api.search<ListRecord>(s.modelName(), { ...s.baseRequest(), domain: this.domainOf(group), offset: page.offset, limit: page.limit, fields: s.fetchFields() }));
    },
  });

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
    const st = this.nodes.state();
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
          if ((n.recordsTotal ?? 0) > n.records.length) {
            out.push({ kind: 'more', path, depth: depth + 1, loaded: n.records.length, total: n.recordsTotal ?? 0, loading: n.loading });
          }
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

  /** Collapse everything (the search changed); responses still in flight are dropped. */
  reset(): void {
    this.nodes.reset();
  }

  /** Collapse and refetch the top level (after a bulk action / explicit reload). */
  reload(): void {
    this.reset();
    if (this.store.grouped()) this.topRes.reload();
  }

  toggle(row: Extract<GroupedRow, { kind: 'group' }>): Promise<void> {
    return this.nodes.toggle(row.path, row.row, row.depth);
  }

  /** Next page of a leaf group (offset = records already loaded); a click while a page is loading is ignored. */
  more(row: Extract<GroupedRow, { kind: 'more' }>, group: GroupRow, depth: number): Promise<void> {
    return this.nodes.more(row.path, group, depth);
  }

  /** Group row of a path (for "load more"). */
  findGroup(path: string): { row: GroupRow; depth: number } | null {
    for (const r of this.rows()) if (r.kind === 'group' && r.path === path) return { row: r.row, depth: r.depth };
    return null;
  }

  private domainOf(group: GroupRow): Domain | undefined {
    return andDomains(this.store.baseRequest().domain, group.domain) ?? undefined;
  }
}
