import { signal } from '@angular/core';
import type { GroupRow } from '@ecms/shared';

/** records fetched per «load more» click inside one group */
export const GROUP_PAGE = 80;
/** the engine never returns more than this per search (SEARCH_MAX_LIMIT on the API) */
export const GROUP_PAGE_MAX = 200;

export interface NodeState<R> {
  expanded: boolean;
  loading: boolean;
  error: boolean;
  /** leaf level: loaded records */
  records?: R[];
  recordsTotal?: number;
  /** inner level: sub groups */
  children?: GroupRow[];
}

export interface PageRequest {
  offset: number;
  limit: number;
}

/** How a GroupNodes tree fetches data (GroupTree binds these to the list's current request). */
export interface GroupFetcher<R> {
  /** true when groups at `depth` hold records (the last group-by level) */
  isLeaf(depth: number): boolean;
  /** the next group-by level inside `group` */
  children(group: GroupRow, depth: number): Promise<GroupRow[]>;
  /** one page of the records inside `group` */
  records(group: GroupRow, depth: number, page: PageRequest): Promise<{ records: R[]; total: number }>;
}

/** The page after `loaded` records: offset-based, never above the server's cap. */
export function nextGroupPage(loaded: number, size = GROUP_PAGE): PageRequest {
  return { offset: Math.max(0, loaded), limit: Math.max(1, Math.min(size, GROUP_PAGE_MAX)) };
}

/** Append a page, skipping records already shown (rows can shift between pages while others edit). */
export function appendPage<R extends { id: number }>(loaded: readonly R[], page: readonly R[]): R[] {
  const seen = new Set(loaded.map((r) => r.id));
  return [...loaded, ...page.filter((r) => !seen.has(r.id))];
}

/**
 * Expand/collapse + lazy loading state of a group-by tree, keyed by node path.
 *
 * Every load gets a token; a response is applied only while its token is still the latest one for that path
 * (switchMap per group). `reset()` drops every token, so a response that arrives after the search changed, or after
 * an explicit reload, can never be stored under a path of the new tree.
 */
export class GroupNodes<R extends { id: number }> {
  private readonly nodes = signal<ReadonlyMap<string, NodeState<R>>>(new Map());
  readonly state = this.nodes.asReadonly();

  private readonly latest = new Map<string, number>();
  private seq = 0;

  constructor(private readonly fetch: GroupFetcher<R>) {}

  get(path: string): NodeState<R> | undefined {
    return this.nodes().get(path);
  }

  /** Collapse everything and forget in-flight loads (the search or the grouping changed). */
  reset(): void {
    this.latest.clear();
    if (this.nodes().size) this.nodes.set(new Map());
  }

  async toggle(path: string, group: GroupRow, depth: number): Promise<void> {
    const n = this.get(path);
    if (n?.expanded) return this.patch(path, { expanded: false });
    if (n?.children || n?.records) return this.patch(path, { expanded: true });
    this.patch(path, { expanded: true, loading: true, error: false });
    await this.load(path, group, depth, nextGroupPage(0), false);
  }

  /** Next page of a leaf group's records (offset = what is already loaded), appended to the group. */
  async more(path: string, group: GroupRow, depth: number): Promise<void> {
    const n = this.get(path);
    // nothing loaded yet, or a page is already on its way (double click)
    if (!n?.records || n.loading) return;
    this.patch(path, { loading: true, error: false });
    await this.load(path, group, depth, nextGroupPage(n.records.length), true);
  }

  private async load(path: string, group: GroupRow, depth: number, page: PageRequest, append: boolean): Promise<void> {
    const token = ++this.seq;
    this.latest.set(path, token);
    const current = () => this.latest.get(path) === token;
    try {
      if (!this.fetch.isLeaf(depth)) {
        const children = await this.fetch.children(group, depth);
        if (current()) this.patch(path, { loading: false, children });
      } else {
        const res = await this.fetch.records(group, depth, page);
        if (!current()) return;
        const before = append ? (this.get(path)?.records ?? []) : [];
        const records = appendPage(before, res.records);
        // a page that adds nothing new means the group shrank meanwhile: stop offering «load more»
        const total = append && records.length === before.length ? records.length : Math.max(res.total, records.length);
        this.patch(path, { loading: false, records, recordsTotal: total });
      }
    } catch {
      if (!current()) return;
      // a failed first load collapses the group; a failed «load more» keeps what is already shown
      this.patch(path, append ? { loading: false, error: true } : { loading: false, error: true, expanded: false });
    } finally {
      if (current()) this.latest.delete(path);
    }
  }

  private patch(path: string, patch: Partial<NodeState<R>>): void {
    const next = new Map(this.nodes());
    next.set(path, { expanded: false, loading: false, error: false, ...next.get(path), ...patch });
    this.nodes.set(next);
  }
}
