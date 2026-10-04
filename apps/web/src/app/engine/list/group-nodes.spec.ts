import { describe, expect, it } from 'vitest';
import type { GroupRow } from '@ecms/shared';
import { GROUP_PAGE, GROUP_PAGE_MAX, GroupNodes, appendPage, nextGroupPage, type GroupFetcher, type PageRequest } from './group-nodes';

type Rec = { id: number; name: string };

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const group = (key: string): GroupRow => ({ key: [key], labels: [key], count: 0, domain: [['state', '=', key]] }) as unknown as GroupRow;
const recs = (from: number, n: number): Rec[] => Array.from({ length: n }, (_, i) => ({ id: from + i, name: `s${from + i}` }));

/** a leaf-only tree whose record calls are answered by hand */
function manualTree() {
  const calls: { page: PageRequest; d: ReturnType<typeof deferred<{ records: Rec[]; total: number }>> }[] = [];
  const fetcher: GroupFetcher<Rec> = {
    isLeaf: () => true,
    children: () => Promise.resolve([]),
    records: (_g, _depth, page) => {
      const d = deferred<{ records: Rec[]; total: number }>();
      calls.push({ page, d });
      return d.promise;
    },
  };
  return { tree: new GroupNodes<Rec>(fetcher), calls };
}

/** a leaf-only tree backed by a group of `size` records that honours offset/limit like the engine (max 200) */
function serverTree(size: number) {
  const all = recs(1, size);
  const pages: PageRequest[] = [];
  const fetcher: GroupFetcher<Rec> = {
    isLeaf: () => true,
    children: () => Promise.resolve([]),
    records: async (_g, _depth, page) => {
      pages.push(page);
      const limit = Math.min(page.limit, 200);
      return { records: all.slice(page.offset, page.offset + limit), total: all.length };
    },
  };
  return { tree: new GroupNodes<Rec>(fetcher), pages };
}

describe('GroupNodes — stale responses (#31)', () => {
  it('drops a response that arrives after the search changed (reset)', async () => {
    const { tree, calls } = manualTree();
    const path = '/0:["active"]';
    const pending = tree.toggle(path, group('active'), 0);
    expect(tree.get(path)?.loading).toBe(true);

    tree.reset(); // user added a facet while the request was in flight
    calls[0]!.d.resolve({ records: recs(1, 3), total: 3 });
    await pending;

    expect(tree.get(path)).toBeUndefined();
    // expanding the same path again must refetch, not show the unfiltered cache
    void tree.toggle(path, group('active'), 0);
    expect(calls).toHaveLength(2);
    calls[1]!.d.resolve({ records: recs(10, 1), total: 1 });
    await Promise.resolve();
    await Promise.resolve();
    expect(tree.get(path)?.records?.map((r) => r.id)).toEqual([10]);
  });

  it('only the latest load of a path is applied (collapse + re-expand while loading)', async () => {
    const { tree, calls } = manualTree();
    const path = '/0:["a"]';
    const first = tree.toggle(path, group('a'), 0);
    await tree.toggle(path, group('a'), 0); // collapse
    const second = tree.toggle(path, group('a'), 0); // expand again → new request
    expect(calls).toHaveLength(2);

    calls[1]!.d.resolve({ records: recs(100, 2), total: 2 });
    await second;
    calls[0]!.d.resolve({ records: recs(1, 5), total: 5 }); // the older answer comes last
    await first;

    const n = tree.get(path)!;
    expect(n.records?.map((r) => r.id)).toEqual([100, 101]);
    expect(n.recordsTotal).toBe(2);
    expect(n.expanded).toBe(true);
    expect(n.loading).toBe(false);
  });

  it('a failed load after reset does not mark the new tree as errored', async () => {
    const { tree, calls } = manualTree();
    const path = '/0:["a"]';
    const p = tree.toggle(path, group('a'), 0);
    tree.reset();
    calls[0]!.d.reject(new Error('boom'));
    await p;
    expect(tree.get(path)).toBeUndefined();
  });
});

describe('GroupNodes — load more pages past 200 (#32)', () => {
  it('reaches every record of a 600-record group with offset pages of at most 200', async () => {
    const { tree, pages } = serverTree(600);
    const path = '/0:["grade-3"]';
    await tree.toggle(path, group('grade-3'), 0);
    expect(tree.get(path)?.records).toHaveLength(GROUP_PAGE);

    let guard = 0;
    while ((tree.get(path)?.records?.length ?? 0) < (tree.get(path)?.recordsTotal ?? 0) && guard++ < 50) {
      await tree.more(path, group('grade-3'), 0);
    }

    const n = tree.get(path)!;
    expect(n.records).toHaveLength(600);
    expect(n.records!.map((r) => r.id)).toEqual(recs(1, 600).map((r) => r.id));
    expect(n.recordsTotal).toBe(600);
    expect(pages.every((p) => p.limit <= GROUP_PAGE_MAX)).toBe(true);
    expect(pages.map((p) => p.offset)).toEqual([0, 80, 160, 240, 320, 400, 480, 560]);
  });

  it('ignores a second «load more» while a page is loading (no duplicate rows)', async () => {
    const { tree, calls } = manualTree();
    const path = '/0:["a"]';
    const open = tree.toggle(path, group('a'), 0);
    calls[0]!.d.resolve({ records: recs(1, 80), total: 300 });
    await open;

    const m1 = tree.more(path, group('a'), 0);
    const m2 = tree.more(path, group('a'), 0);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.page).toEqual({ offset: 80, limit: GROUP_PAGE });
    calls[1]!.d.resolve({ records: recs(81, 80), total: 300 });
    await Promise.all([m1, m2]);
    expect(tree.get(path)?.records).toHaveLength(160);
  });

  it('a failed «load more» keeps the loaded records and the group open', async () => {
    const { tree, calls } = manualTree();
    const path = '/0:["a"]';
    const open = tree.toggle(path, group('a'), 0);
    calls[0]!.d.resolve({ records: recs(1, 80), total: 300 });
    await open;
    const m = tree.more(path, group('a'), 0);
    calls[1]!.d.reject(new Error('offline'));
    await m;
    const n = tree.get(path)!;
    expect(n.records).toHaveLength(80);
    expect(n.expanded).toBe(true);
    expect(n.error).toBe(true);
    expect(n.loading).toBe(false);
  });

  it('stops offering «load more» when a page brings nothing new', async () => {
    const { tree, calls } = manualTree();
    const path = '/0:["a"]';
    const open = tree.toggle(path, group('a'), 0);
    calls[0]!.d.resolve({ records: recs(1, 80), total: 120 });
    await open;
    const m = tree.more(path, group('a'), 0);
    calls[1]!.d.resolve({ records: [], total: 120 }); // rows were deleted meanwhile
    await m;
    expect(tree.get(path)?.recordsTotal).toBe(80);
  });
});

describe('group paging helpers', () => {
  it('nextGroupPage is offset-based and capped at the server maximum', () => {
    expect(nextGroupPage(0)).toEqual({ offset: 0, limit: 80 });
    expect(nextGroupPage(200)).toEqual({ offset: 200, limit: 80 });
    expect(nextGroupPage(10, 500)).toEqual({ offset: 10, limit: 200 });
  });

  it('appendPage skips records already loaded', () => {
    expect(appendPage(recs(1, 3), recs(3, 3)).map((r) => r.id)).toEqual([1, 2, 3, 4, 5]);
  });
});
