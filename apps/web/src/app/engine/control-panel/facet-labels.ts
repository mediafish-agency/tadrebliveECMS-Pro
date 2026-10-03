import type { DateInterval, ModelDef, RangeName } from '@ecms/shared';
import type { TextSource } from '../../shared/i18n/engine-text';
import { parseDateFilterKey, type Facet, type FilterItem, type GroupBySpec } from '../domain/facets';

export interface FacetView {
  icon: string;
  /** e.g. field label («الاسم»); null for filters */
  title: string | null;
  /** values joined with «أو» */
  text: string;
}

export const periodLabel = (i18n: TextSource, r: RangeName) => i18n.t(`engine.periods.${r}`);
export const intervalLabel = (i18n: TextSource, i: DateInterval) => i18n.t(`engine.intervals.${i}`);

export function filterItemLabel(meta: ModelDef, item: FilterItem, i18n: TextSource): string {
  const predefined = meta.filters?.find((f) => f.key === item.key);
  if (predefined) return i18n.l(predefined.label);
  const date = parseDateFilterKey(item.key);
  if (date) return `${i18n.l(meta.fields[date.field]?.label)}: ${periodLabel(i18n, date.range)}`;
  return item.label ? i18n.l(item.label) : item.key;
}

export function groupSpecLabel(meta: ModelDef, g: GroupBySpec, i18n: TextSource): string {
  const base = i18n.l(meta.fields[g.field]?.label);
  return g.interval ? `${base}: ${intervalLabel(i18n, g.interval)}` : base;
}

export function facetView(f: Facet, meta: ModelDef, i18n: TextSource): FacetView {
  const or = ` ${i18n.t('engine.cp.or')} `;
  switch (f.kind) {
    case 'field':
      return { icon: 'search', title: i18n.l(meta.fields[f.field]?.label), text: f.values.map((v) => v.label).join(or) };
    case 'text':
      return { icon: 'search', title: null, text: f.values.join(or) };
    case 'filter':
      return { icon: 'filter_alt', title: null, text: f.items.map((i) => filterItemLabel(meta, i, i18n)).join(or) };
    case 'groupBy':
      return { icon: 'account_tree', title: null, text: f.fields.map((g) => groupSpecLabel(meta, g, i18n)).join(' › ') };
  }
}
