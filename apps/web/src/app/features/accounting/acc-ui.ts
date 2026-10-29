import { ACC_TYPE_LABELS, TREASURY_KIND_LABELS, type AccAccountDto, type AccSourceRef, type AccType, type L, type TreasuryKind } from '@ecms/shared';

/**
 * Shared bits of the «الحسابات» screens: the table / card styles (each page adds them to its own `styles`), the account
 * tree's order and depth, labels.
 */
export const ACC_STYLES = `
  .card { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
  .card-title { margin: 0; font: var(--ecms-font-label); }
  .muted { margin: 0; color: var(--ecms-text-2); }
  .table-wrap { overflow-x: auto; }
  .rep { inline-size: 100%; border-collapse: collapse; font-size: 13.5px; }
  .rep th, .rep td { padding: 6px 8px; border-block-end: 1px solid var(--ecms-border); text-align: start; vertical-align: top; }
  .rep thead th { font: var(--ecms-font-caption); color: var(--ecms-text-2); white-space: nowrap; }
  .rep tfoot th, .rep tr.total th, .rep tr.total td { font-weight: 700; border-block-start: 2px solid var(--ecms-border-strong); }
  .rep tr.head td, .rep tr.head th { font-weight: 700; background: var(--ecms-surface-2); }
  .rep .n { text-align: end; white-space: nowrap; }
  .rep small { color: var(--ecms-text-3); }
  .rep .pos { color: var(--ecms-ok); }
  .rep .neg { color: var(--ecms-bad); }
  .nowrap { white-space: nowrap; }
  .sk { display: block; block-size: 220px; border-radius: var(--ecms-radius-l); }
  .facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: var(--ecms-space-3); margin: 0; }
  .facts dt { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
  .facts dd { margin: 2px 0 0; font-weight: 600; }
  .grid-form { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: var(--ecms-space-3); }
  .wide { grid-column: 1 / -1; }
  .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--ecms-space-2); }
  .ok { color: var(--ecms-ok); }
  .bad { color: var(--ecms-bad); }
  @media (max-width: 599.98px) {
    .grid-form { grid-template-columns: 1fr; }
    .actions { justify-content: stretch; }
    .actions > * { flex: 1 1 auto; }
  }
`;

export const typeLabel = (t: AccType): L => ACC_TYPE_LABELS[t];
export const treasuryLabel = (k: TreasuryKind): L => TREASURY_KIND_LABELS[k];

/** The account's name in the UI language. */
export const accName = (a: Pick<AccAccountDto, 'nameAr' | 'nameEn'>, lang: string): string => (lang === 'en' && a.nameEn ? a.nameEn : a.nameAr);

/** Depth of each account in the tree (0 = a class: 1…5). */
export function depths(accounts: readonly AccAccountDto[]): Map<number, number> {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const out = new Map<number, number>();
  const depth = (id: number, guard = 0): number => {
    if (out.has(id)) return out.get(id)!;
    const a = byId.get(id);
    const d = a?.parentId && guard < 20 ? depth(a.parentId, guard + 1) + 1 : 0;
    out.set(id, d);
    return d;
  };
  for (const a of accounts) depth(a.id);
  return out;
}

/** Accounts in tree order: each parent before its children, siblings by code. */
export function treeOrder(accounts: readonly AccAccountDto[]): AccAccountDto[] {
  const kids = new Map<number | null, AccAccountDto[]>();
  for (const a of accounts) kids.set(a.parentId ?? null, [...(kids.get(a.parentId ?? null) ?? []), a]);
  for (const list of kids.values()) list.sort((x, y) => x.code.localeCompare(y.code));
  const ids = new Set(accounts.map((a) => a.id));
  const out: AccAccountDto[] = [];
  const walk = (parent: number | null) => {
    for (const a of kids.get(parent) ?? []) {
      out.push(a);
      walk(a.id);
    }
  };
  walk(null);
  // an account whose parent is missing from the list (never expected) still shows
  for (const a of accounts) if (a.parentId && !ids.has(a.parentId) && !out.includes(a)) out.push(a);
  return out;
}

/** A web route of an entry's document (null = none to open). */
export const sourceRoute = (s: AccSourceRef): string | null => s.link;
