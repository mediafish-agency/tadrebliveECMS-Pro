import type { DateInterval, Domain, FieldDef, L, Leaf, ModelDef, RangeName } from '@ecms/shared';
import { isLeaf, searchFields } from '@ecms/shared';

/**
 * Control-panel search state (Odoo semantics):
 *  - values inside one facet are OR-ed, different facets are AND-ed;
 *  - filter facets group predefined filters of the same `group` (OR) — groups AND together;
 *  - one group-by facet lists the grouping levels in the order the user picked them.
 * Facets are plain JSON so they can be stored in the URL (?q=) and in saved favorites.
 */
export interface FieldFacetValue {
  value: string | number;
  /** Shown in the chip (the typed text, or a many2one display name). */
  label: string;
  op: 'ilike' | '=';
}

export interface FieldFacet {
  kind: 'field';
  field: string;
  values: FieldFacetValue[];
}

/** Free text over all search fields («البحث في الكل عن: …»). */
export interface TextFacet {
  kind: 'text';
  values: string[];
}

export interface FilterItem {
  /** meta.filters key | `date:<field>:<range>` | `custom:<id>` */
  key: string;
  /** Fallback label (custom filters / filters no longer in the registry). */
  label?: L;
  /** Only for custom filters; predefined/date filters are resolved from the registry by key. */
  domain?: Domain;
}

export interface FilterFacet {
  kind: 'filter';
  group: string;
  items: FilterItem[];
}

export interface GroupBySpec {
  field: string;
  interval?: DateInterval;
}

export interface GroupByFacet {
  kind: 'groupBy';
  fields: GroupBySpec[];
}

export type Facet = FieldFacet | TextFacet | FilterFacet | GroupByFacet;

/** Server read_group accepts at most two levels. */
export const MAX_GROUP_LEVELS = 2;

/** Date periods offered for every filterable date field («هذا الشهر»، «الشهر الماضي»…). */
export const DATE_PERIODS: readonly RangeName[] = ['today', 'this_week', 'this_month', 'last_month', 'this_year'];

export const dateFilterKey = (field: string, range: RangeName) => `date:${field}:${range}`;
export const dateFilterGroup = (field: string) => `date:${field}`;

/** Parses `date:<field>:<range>` keys. */
export function parseDateFilterKey(key: string): { field: string; range: RangeName } | null {
  const m = /^date:([A-Za-z0-9_]+):([a-z_]+)$/.exec(key);
  return m ? { field: m[1]!, range: m[2] as RangeName } : null;
}

/**
 * Domain of one filter item, resolved against the registry (null when it no longer exists). A custom filter counts only
 * while every field it names is in `meta` (a field since removed, or one the user may not query — viewerModel).
 */
export function filterItemDomain(meta: ModelDef, item: FilterItem): Domain | null {
  const predefined = meta.filters?.find((f) => f.key === item.key);
  if (predefined) return predefined.domain;
  const date = parseDateFilterKey(item.key);
  if (date && meta.fields[date.field]) return [date.field, 'range', date.range];
  return item.domain && domainFieldsKnown(item.domain, meta) ? item.domain : null;
}

/** true when every leaf of `d` names `id` or a field of `meta` (anything malformed: false). */
export function domainFieldsKnown(d: Domain, meta: ModelDef): boolean {
  if (!d || typeof d !== 'object') return false;
  if (isLeaf(d)) {
    const f: unknown = d[0];
    return typeof f === 'string' && (f === 'id' || Object.prototype.hasOwnProperty.call(meta.fields, f));
  }
  if ('and' in d) return Array.isArray(d.and) && d.and.every((x) => domainFieldsKnown(x, meta));
  if ('or' in d) return Array.isArray(d.or) && d.or.every((x) => domainFieldsKnown(x, meta));
  if ('not' in d) return domainFieldsKnown(d.not, meta);
  return false;
}

function anyOf(parts: Domain[]): Domain | null {
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0]! : { or: parts };
}

function allOf(parts: Domain[]): Domain | null {
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0]! : { and: parts };
}

/** AND of domains, ignoring empty ones. */
export function andDomains(...parts: (Domain | null | undefined)[]): Domain | null {
  return allOf(parts.filter((d): d is Domain => !!d));
}

export interface CompiledSearch {
  domain: Domain | null;
  /** Free text sent as SearchRequest.search (server: normalized trigram search). */
  search: string | null;
  groupBy: GroupBySpec[];
}

/** Turn facets into the request parts: domain (AND of facets), free-text search and group-by levels. */
export function facetsToDomain(facets: readonly Facet[], meta: ModelDef): CompiledSearch {
  const parts: Domain[] = [];
  let search: string | null = null;
  let groupBy: GroupBySpec[] = [];
  for (const f of facets) {
    switch (f.kind) {
      case 'field': {
        const d = anyOf(f.values.map((v): Domain => [f.field, v.op, v.value]));
        if (d) parts.push(d);
        break;
      }
      case 'text': {
        if (f.values.length === 1) {
          search = f.values[0]!;
        } else {
          const fields = searchFields(meta);
          const d = anyOf(f.values.map((v) => anyOf(fields.map((k): Domain => [k, 'ilike', v])) ?? ['id', '=', -1]));
          if (d) parts.push(d);
        }
        break;
      }
      case 'filter': {
        const d = anyOf(f.items.map((i) => filterItemDomain(meta, i)).filter((x): x is Domain => !!x));
        if (d) parts.push(d);
        break;
      }
      case 'groupBy':
        groupBy = f.fields.filter((g) => !!meta.fields[g.field]).slice(0, MAX_GROUP_LEVELS);
        break;
    }
  }
  return { domain: allOf(parts), search, groupBy };
}

/** read_group key: 'field' or 'field:interval'. */
export const groupByKey = (g: GroupBySpec) => (g.interval ? `${g.field}:${g.interval}` : g.field);

/** true when a domain mentions `field` (used to send active:'all' when the user filters on archive state). */
export function domainMentions(d: Domain | null | undefined, field: string): boolean {
  if (!d) return false;
  if (isLeaf(d)) return (d as Leaf)[0] === field;
  if ('and' in d) return d.and.some((x) => domainMentions(x, field));
  if ('or' in d) return d.or.some((x) => domainMentions(x, field));
  if ('not' in d) return domainMentions(d.not, field);
  return false;
}

/* ------------------------------------------------------------- immutable facet edits */

export function addFieldValue(facets: readonly Facet[], field: string, value: FieldFacetValue): Facet[] {
  const i = facets.findIndex((f) => f.kind === 'field' && f.field === field);
  if (i < 0) return [...facets, { kind: 'field', field, values: [value] }];
  const f = facets[i] as FieldFacet;
  if (f.values.some((v) => v.op === value.op && v.value === value.value)) return [...facets];
  return facets.map((x, j) => (j === i ? { ...f, values: [...f.values, value] } : x));
}

export function addTextValue(facets: readonly Facet[], text: string): Facet[] {
  const i = facets.findIndex((f) => f.kind === 'text');
  if (i < 0) return [...facets, { kind: 'text', values: [text] }];
  const f = facets[i] as TextFacet;
  if (f.values.includes(text)) return [...facets];
  return facets.map((x, j) => (j === i ? { ...f, values: [...f.values, text] } : x));
}

export function isFilterActive(facets: readonly Facet[], key: string): boolean {
  return facets.some((f) => f.kind === 'filter' && f.items.some((i) => i.key === key));
}

/** Toggle a filter item inside its group facet (creating/removing the facet as needed). */
export function toggleFilter(facets: readonly Facet[], group: string, item: FilterItem): Facet[] {
  const i = facets.findIndex((f) => f.kind === 'filter' && f.group === group);
  if (i < 0) return [...facets, { kind: 'filter', group, items: [item] }];
  const f = facets[i] as FilterFacet;
  const has = f.items.some((x) => x.key === item.key);
  const items = has ? f.items.filter((x) => x.key !== item.key) : [...f.items, item];
  if (!items.length) return facets.filter((_, j) => j !== i);
  return facets.map((x, j) => (j === i ? { ...f, items } : x));
}

export function groupBySpecs(facets: readonly Facet[]): GroupBySpec[] {
  const f = facets.find((x): x is GroupByFacet => x.kind === 'groupBy');
  return f ? f.fields : [];
}

/** Toggle one group-by level (same field+interval removes it; a field with another interval replaces it). */
export function toggleGroupBy(facets: readonly Facet[], spec: GroupBySpec): Facet[] {
  const current = groupBySpecs(facets);
  const same = current.find((g) => g.field === spec.field && (g.interval ?? null) === (spec.interval ?? null));
  let next = same ? current.filter((g) => g !== same) : [...current.filter((g) => g.field !== spec.field), spec];
  next = next.slice(-MAX_GROUP_LEVELS);
  const rest = facets.filter((f) => f.kind !== 'groupBy');
  return next.length ? [...rest, { kind: 'groupBy', fields: next }] : rest;
}

export function removeFacetAt(facets: readonly Facet[], index: number): Facet[] {
  return facets.filter((_, i) => i !== index);
}

/** Facets for meta.defaultFilters (grouped like the filter menu). */
export function defaultFacets(meta: ModelDef): Facet[] {
  let out: Facet[] = [];
  for (const key of meta.defaultFilters ?? []) {
    const f = meta.filters?.find((x) => x.key === key);
    if (f) out = toggleFilter(out, f.group, { key: f.key });
  }
  return out;
}

/* ------------------------------------------------------------- validation (URL / favorites) */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Defensive parse of facets coming from the URL or a saved favorite. Drops anything malformed. */
export function sanitizeFacets(raw: unknown, meta: ModelDef): Facet[] {
  if (!Array.isArray(raw)) return [];
  const out: Facet[] = [];
  for (const f of raw) {
    if (!isObj(f)) continue;
    if (f['kind'] === 'field' && typeof f['field'] === 'string' && meta.fields[f['field']] && Array.isArray(f['values'])) {
      const values = (f['values'] as unknown[]).filter(
        (v): v is FieldFacetValue => isObj(v) && (v['op'] === 'ilike' || v['op'] === '=') && (typeof v['value'] === 'string' || typeof v['value'] === 'number'),
      ).map((v) => ({ value: v.value, op: v.op, label: typeof v.label === 'string' ? v.label : String(v.value) }));
      if (values.length) out.push({ kind: 'field', field: f['field'], values });
    } else if (f['kind'] === 'text' && Array.isArray(f['values'])) {
      const values = (f['values'] as unknown[]).filter((v): v is string => typeof v === 'string' && v.trim() !== '');
      if (values.length) out.push({ kind: 'text', values });
    } else if (f['kind'] === 'filter' && typeof f['group'] === 'string' && Array.isArray(f['items'])) {
      const items = (f['items'] as unknown[]).filter((i): i is FilterItem => isObj(i) && typeof i['key'] === 'string');
      const valid = items.filter((i) => filterItemDomain(meta, i) !== null);
      if (valid.length) out.push({ kind: 'filter', group: f['group'], items: valid });
    } else if (f['kind'] === 'groupBy' && Array.isArray(f['fields'])) {
      const fields = (f['fields'] as unknown[]).filter((g): g is GroupBySpec => isObj(g) && typeof g['field'] === 'string' && isGroupable(meta.fields[g['field']]));
      if (fields.length) out.push({ kind: 'groupBy', fields: fields.slice(0, MAX_GROUP_LEVELS) });
    }
  }
  return out;
}

export function isGroupable(f: FieldDef | undefined): boolean {
  return !!f && (f.groupBy === true || Array.isArray(f.groupBy));
}

/** Intervals allowed for a date/datetime group-by field. */
export function groupIntervals(f: FieldDef): DateInterval[] {
  if (f.type !== 'date' && f.type !== 'datetime') return [];
  return Array.isArray(f.groupBy) && f.groupBy.length ? f.groupBy : ['day', 'month', 'year'];
}
