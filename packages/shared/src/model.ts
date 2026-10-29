import type { L } from './i18n.js';
import type { Domain } from './query/domain.js';

/**
 * Field types understood by the generic engine (API query compiler, import coercion,
 * Angular list cells and form widgets).
 */
export type FieldType =
  | 'char' | 'text' | 'int' | 'money' | 'decimal' | 'bool'
  | 'date' | 'datetime' | 'time'
  | 'selection' | 'many2one' | 'tags'
  | 'phone' | 'nid' | 'email' | 'json';

export type DateInterval = 'day' | 'week' | 'month' | 'year';
export type BadgeColor = 'ok' | 'warn' | 'bad' | 'info' | 'muted';

export interface SelectionOption {
  value: string;
  label: L;
  color?: BadgeColor;
  /** Extra spellings accepted by import (Arabic/English synonyms). */
  aliases?: string[];
}

export interface RelationDef {
  /** Target model name (registry key). */
  model: string;
  /** Field of the target model used as display name. */
  display: string;
  /** Target fields that import may match a cell value against (in order). */
  importKeys: string[];
  /** Optional domain restricting selectable records (many2one autocomplete). */
  domain?: Domain;
}

export interface FieldDef {
  type: FieldType;
  label: L;
  required?: boolean;
  /** Not writable through the generic API (system/computed). */
  readonly?: boolean;
  default?: unknown;
  /**
   * Computed field: trusted SQL expression. The model's base table is ALWAYS aliased as `t`
   * in engine queries, e.g. `(select count(*) from enrollments e where e.group_id = t.id)`.
   * Computed fields are readonly; they may be filterable/sortable/groupable.
   */
  sql?: string;
  /** Offered as a "Search <label> for: X" suggestion in the control panel (ilike leaf). */
  search?: boolean;
  /** Usable in domain leaves (allowed ops: OPS_BY_TYPE[type]). */
  filter?: boolean;
  /** Allowed in group-by. Date/datetime fields may list allowed intervals. */
  groupBy?: boolean | DateInterval[];
  sort?: boolean;
  /** true = visible list column by default; 'optional' = available in the column chooser. */
  list?: boolean | 'optional';
  /** Aggregate shown in grouped rows / footers. */
  agg?: 'sum' | 'avg';
  /** Importable / exportable. */
  imp?: boolean;
  exp?: boolean;
  /** Import header synonyms (any language). */
  aliases?: string[];
  options?: SelectionOption[];
  /**
   * A read-only selection whose `options` label the KNOWN values only: any other stored value is valid too (a filter
   * or group on it is accepted; the UI shows its code). E.g. platform-audit.action.
   */
  openOptions?: boolean;
  relation?: RelationDef;
  validator?: 'egMobile' | 'egPhone' | 'egNid' | 'email';
  min?: number;
  max?: number;
  maxLen?: number;
  /** Import-only pseudo-field handled by a model import hook (no DB column). */
  virtual?: 'import';
  /** UI hint for the form widget: 'textarea' | 'color' | 'schedule' | 'password' | ... */
  widget?: string;
  /**
   * What the student owes or has paid in (the student's «المستحق» / «المتأخرات» / «الرصيد»): only for users who may see
   * balances (canSeeBalances in reminders.ts — never a teacher-limited user). For the others the generic engine leaves it
   * out of every record: the default, form and export fields, and a requested `fields` list (dropped silently, so an
   * old screen still loads); using it in a filter, a sort, a group-by or a sum is 403 `field_forbidden` (values leak).
   */
  balances?: true;
  /**
   * A cost (what the center paid: a goods receipt's total cost): only for users who may see costs (canSeeCosts in
   * inventory.ts — report:finance, never a teacher-limited user). Hidden exactly like `balances` for the others.
   */
  finance?: true;
  /**
   * Offered by the list's «تعديل جماعي» (mass edit) and accepted by the generic engine's bulk `update` (POST
   * /api/m/:model/bulk {action:'update'}). Opt-in per field: a bulk update of a field without it is refused with 422
   * `bulk_field_not_allowed`, so a mass edit can never touch arbitrary fields. Only on writable fields whose hooks make
   * a per-record change safe in bulk (e.g. enrollment.startDate: its hook re-plans the enrollment's dues).
   */
  bulkEdit?: boolean;
}

export interface FilterDef {
  key: string;
  label: L;
  /** Filters in the same group are OR-ed; different groups are AND-ed (Odoo semantics). */
  group: string;
  domain: Domain;
}

export interface FormSection {
  label?: L;
  fields: string[];
}

export interface ModelDef {
  /** Registry key, used in URLs (/api/m/:model) and permissions (`${name}:read`). kebab-case. */
  name: string;
  /** Export name of the Drizzle table in tenant.schema.ts / platform.schema.ts. */
  table: string;
  scope: 'tenant' | 'platform';
  label: { one: L; many: L };
  /** Display-name field (many2one display, breadcrumbs). */
  rec: string;
  /** Default order, e.g. 'id desc' or 'nameAr asc'. */
  order: string;
  icon?: string;
  /**
   * The empty list's message (no record yet, default filters) in place of the engine's «add your first record or import
   * from Excel» — for a model whose records come from somewhere else (create / import off), e.g. the website's requests.
   */
  emptyHint?: L;
  /** Table has an Odoo-style `active` boolean (archive instead of delete). */
  archivable?: boolean;
  /** Table has a generated, Arabic-normalized `search_text` column (trigram indexed). */
  searchText?: boolean;
  fields: Record<string, FieldDef>;
  filters?: FilterDef[];
  /** Filter keys applied when a list opens without URL state / default favorite. */
  defaultFilters?: string[];
  /** Candidate unique keys for import create-or-update. */
  upsertKeys?: string[][];
  /**
   * Former spellings of seeded records → their current spelling, for import many2one lookups that target this
   * model (e.g. the colloquial grade names seeded before tenant migration 0003). Tried only when the cell value
   * itself matches no record, so a center that still has (or re-created) the old name keeps matching it.
   */
  importValueAliases?: Readonly<Record<string, string>>;
  importable?: boolean;
  exportable?: boolean;
  /** Generic CRUD switches (default: all true). false => only custom endpoints may write. */
  crud?: { create?: boolean; update?: boolean; delete?: boolean };
  /**
   * Actions switched off in `crud` that a custom endpoint still checks as `<model>:<action>` (exams are created by
   * POST /api/exams with exam:create): the roles matrix offers them so the owner can grant them to any role.
   */
  grantable?: readonly ('create' | 'update' | 'delete')[];
  /**
   * Records about money (charges, payments, refunds, plans of students): never for a teacher-limited user, whatever their
   * roles grant (isTeacherLimited: teachers never see money) — the generic engine answers 403 on every action.
   */
  money?: true;
  /** Domain ANDed into every query for every user (e.g. own-or-shared favorites). */
  baseDomain?: Domain;
  /** Domain ANDed into every query when the user has `role` (and is not owner). */
  recordRules?: { role: string; domain: Domain }[];
  /** Generic form layout; custom forms may override in the web view-registry. */
  form?: FormSection[];
  /**
   * The field holding the record's photo path (a user's «الصورة الشخصية», people.ts): every many2one TO this model comes
   * with it as `M2O.avatar` (one correlated lookup, like its display), so lists show the person's avatar beside the name.
   */
  avatar?: string;
}

/** many2one value as returned by the API in records. Writes send the plain id. */
export interface M2O {
  id: number;
  display: string;
  /**
   * The related record's photo path when its model declares `avatar` (ModelDef.avatar: a user's «الصورة الشخصية»;
   * people.ts avatarSrc), null without one; absent for every other model.
   */
  avatar?: string | null;
}

export type RecordData = Record<string, unknown> & { id: number };

export function fieldEntries(m: ModelDef): [string, FieldDef][] {
  return Object.entries(m.fields);
}
export function listFields(m: ModelDef): string[] {
  return fieldEntries(m).filter(([, f]) => f.list === true).map(([k]) => k);
}
export function importFields(m: ModelDef): string[] {
  return fieldEntries(m).filter(([, f]) => f.imp).map(([k]) => k);
}
export function exportFields(m: ModelDef): string[] {
  return fieldEntries(m).filter(([, f]) => f.exp).map(([k]) => k);
}
export function searchFields(m: ModelDef): string[] {
  return fieldEntries(m).filter(([, f]) => f.search).map(([k]) => k);
}
export function isWritable(f: FieldDef): boolean {
  return !f.readonly && !f.sql && !f.virtual;
}
/** Fields the list's «تعديل جماعي» (bulk update) may set: flagged `bulkEdit` and writable. */
export function bulkEditFields(m: ModelDef): string[] {
  return fieldEntries(m).filter(([, f]) => f.bulkEdit === true && isWritable(f)).map(([k]) => k);
}
