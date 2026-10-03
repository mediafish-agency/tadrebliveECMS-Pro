import type { FieldType } from '../model.js';
import type { Lang } from '../i18n.js';

/**
 * Filter domain: a JSON tree.
 *   Leaf   = [field, op, value?]
 *   Domain = Leaf | { and: Domain[] } | { or: Domain[] } | { not: Domain }
 * Field names are registry field keys (camelCase). One-hop paths are NOT supported;
 * use computed (sql) fields instead.
 *
 * Value tokens (strings starting with `$`), resolved server-side in Africa/Cairo,
 * weeks start on Saturday:
 *   $today  $yesterday  $week_start  $month_start  $last_month_start  $year_start  $uid  $teacher_id
 * The `range` op takes a RangeName and expands to [start, end) on date/datetime fields.
 */
export type Op =
  | '=' | '!=' | '>' | '>=' | '<' | '<='
  | 'in' | 'not in' | 'ilike' | 'not ilike'
  | 'between' | 'set' | 'not set' | 'range';

export type Leaf = [field: string, op: Op, value?: unknown];
export type Domain = Leaf | { and: Domain[] } | { or: Domain[] } | { not: Domain };

export type RangeName =
  | 'today' | 'yesterday' | 'this_week' | 'last_week'
  | 'this_month' | 'last_month' | 'this_year' | 'last_year';

export const RANGE_NAMES: readonly RangeName[] = [
  'today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'this_year', 'last_year',
];

export const DOMAIN_TOKENS = [
  '$today', '$yesterday', '$week_start', '$month_start', '$last_month_start', '$year_start', '$uid', '$teacher_id',
] as const;
export type DomainToken = (typeof DOMAIN_TOKENS)[number];

export const DOMAIN_LIMITS = { depth: 6, leaves: 50, inValues: 500 } as const;

const CMP: Op[] = ['=', '!=', '>', '>=', '<', '<=', 'between', 'in', 'not in', 'set', 'not set'];
export const OPS_BY_TYPE: Record<FieldType, Op[]> = {
  char: ['=', '!=', 'ilike', 'not ilike', 'in', 'not in', 'set', 'not set'],
  text: ['ilike', 'not ilike', 'set', 'not set'],
  email: ['=', '!=', 'ilike', 'not ilike', 'set', 'not set'],
  phone: ['=', '!=', 'ilike', 'in', 'set', 'not set'],
  nid: ['=', '!=', 'ilike', 'in', 'set', 'not set'],
  int: CMP,
  money: CMP,
  decimal: CMP,
  date: ['=', '!=', '>', '>=', '<', '<=', 'between', 'range', 'set', 'not set'],
  datetime: ['>', '>=', '<', '<=', 'between', 'range', 'set', 'not set'],
  time: ['=', '>', '>=', '<', '<=', 'between', 'set', 'not set'],
  bool: ['=', '!='],
  selection: ['=', '!=', 'in', 'not in', 'set', 'not set'],
  many2one: ['=', '!=', 'in', 'not in', 'set', 'not set', 'ilike'],
  tags: ['in', 'not in', 'set', 'not set'],
  json: ['set', 'not set'],
};

export const and = (...ds: (Domain | null | undefined | false)[]): Domain => ({ and: ds.filter(Boolean) as Domain[] });
export const or = (...ds: (Domain | null | undefined | false)[]): Domain => ({ or: ds.filter(Boolean) as Domain[] });
export const isLeaf = (d: Domain): d is Leaf => Array.isArray(d);

/** Archive state filter (models with `archivable`). Default 'active'. */
export type ActiveFilter = 'active' | 'archived' | 'all';

/* ---------------------------------------------------------------- DTOs */

export interface SearchRequest {
  domain?: Domain;
  /** Free text; matched against search_text (or OR of search fields), Arabic-normalized, tokenized. */
  search?: string;
  /** 'field asc, other desc'. Only sortable fields. Engine always appends `id desc`. */
  order?: string;
  offset?: number;
  /** default 80, max 200 */
  limit?: number;
  /** Field keys to return (default: list fields + rec). `id` is always returned. */
  fields?: string[];
  active?: ActiveFilter;
}

export interface SearchResponse<T = Record<string, unknown>> {
  records: (T & { id: number })[];
  total: number;
}

export interface ReadGroupRequest {
  domain?: Domain;
  search?: string;
  /** ≤2 entries: 'field' or 'dateField:month' (interval: day|week|month|year). */
  groupBy: string[];
  /** money/int fields to sum (default: fields with agg). */
  sums?: string[];
  active?: ActiveFilter;
  /** Optional limit on number of groups (default 200). */
  limit?: number;
}

export interface GroupRow {
  /** Raw group keys (one per groupBy level actually grouped). many2one → id, date → 'YYYY-MM-DD' bucket start. */
  key: unknown[];
  /** Display labels for each key (already localized by Accept-Language). */
  labels: string[];
  count: number;
  sums: Record<string, number>;
  /** Domain selecting exactly this group's records — AND it with the request domain to expand. */
  domain: Domain;
}

export interface ReadGroupResponse {
  groups: GroupRow[];
  total: number;
}

export interface NameSearchRequest {
  q?: string;
  domain?: Domain;
  limit?: number;
}

export interface BulkRequest {
  ids?: number[];
  /** Alternative to ids: act on all records matching domain+search ("select all N"). */
  domain?: Domain;
  search?: string;
  action: 'archive' | 'unarchive' | 'delete' | 'update';
  values?: Record<string, unknown>;
}

export interface BulkResponse {
  affected: number;
}

export interface ExportRequest {
  domain?: Domain;
  search?: string;
  order?: string;
  ids?: number[];
  fields: string[];
  format: 'xlsx' | 'csv';
  lang: Lang;
  /** true => import-compatible (raw values/codes, field-name headers). */
  keys?: boolean;
  active?: ActiveFilter;
}
