import { inject } from '@angular/core';
import { getModelDef, isWritable, type FieldDef, type ModelDef } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { AuthService } from '../../core/auth/auth.service';
import { domainMentions } from './facets';

/** Registry lookup for the current host kind (platform console vs center). */
export function resolveModel(name: string, ctx: AppContext = inject(AppContext)): ModelDef | undefined {
  return getModelDef(name, ctx.isPlatform() ? 'platform' : 'tenant');
}

/** The models as users who may not see balances get them (one copy per registry model). */
const withoutBalances = new WeakMap<ModelDef, ModelDef>();

/**
 * The model as this user may query it. Fields flagged `balances` (the student's «المستحق» / «المتأخرات» / «الرصيد») are
 * left out for users who may not see balances (`seeBalances` = canSeeBalances: never a teacher-limited user), with the
 * predefined filters, default filters, form fields and default order that use them. Every engine screen reads the model
 * from here, so the default and optional columns, the filter and group-by menus, custom filters, favorites, saved
 * sorts and the export never ask for them. (The API drops such a field from a requested `fields` list — 200, no money
 * key — and answers 403 field_forbidden only when it is used in a filter, a sort, a group-by or a sum.) The same object
 * is returned while nothing is hidden.
 */
export function viewerModel(meta: ModelDef, seeBalances: boolean): ModelDef {
  if (seeBalances) return meta;
  const cached = withoutBalances.get(meta);
  if (cached) return cached;
  const hidden = Object.entries(meta.fields).filter(([, f]) => f.balances).map(([k]) => k);
  if (!hidden.length) {
    withoutBalances.set(meta, meta);
    return meta;
  }
  const visible = (k: string) => !hidden.includes(k);
  const filters = meta.filters?.filter((f) => !hidden.some((k) => domainMentions(f.domain, k)));
  const keys = new Set(filters?.map((f) => f.key));
  const order = meta.order
    .split(',')
    .filter((p) => visible(p.trim().split(/\s+/)[0] ?? ''))
    .join(',');
  const out: ModelDef = {
    ...meta,
    fields: Object.fromEntries(Object.entries(meta.fields).filter(([k]) => visible(k))),
    ...(meta.filters ? { filters } : {}),
    ...(meta.defaultFilters ? { defaultFilters: meta.defaultFilters.filter((k) => keys.has(k)) } : {}),
    ...(meta.form ? { form: meta.form.map((s) => ({ ...s, fields: s.fields.filter(visible) })) } : {}),
    order: order || 'id desc',
  };
  withoutBalances.set(meta, out);
  return out;
}

export type ModelAction = 'read' | 'create' | 'update' | 'delete' | 'import' | 'export';

/** Permission + registry switches for a generic action on a model. */
export function canDo(auth: AuthService, meta: ModelDef, action: ModelAction): boolean {
  if (!auth.can(`${meta.name}:${action}`)) return false;
  switch (action) {
    case 'create': return meta.crud?.create !== false;
    case 'update': return meta.crud?.update !== false;
    case 'delete': return meta.crud?.delete !== false;
    case 'import': return !!meta.importable;
    case 'export': return !!meta.exportable;
    default: return true;
  }
}

/** Field keys shown as list columns by default. */
export function defaultColumns(meta: ModelDef): string[] {
  const cols = Object.entries(meta.fields).filter(([, f]) => f.list === true && !f.virtual).map(([k]) => k);
  return cols.length ? cols : [meta.rec];
}

/** Field keys the column chooser offers (default + optional columns). */
export function optionalColumns(meta: ModelDef): string[] {
  return Object.entries(meta.fields).filter(([, f]) => (f.list === true || f.list === 'optional') && !f.virtual).map(([k]) => k);
}

export function writableFields(meta: ModelDef): [string, FieldDef][] {
  return Object.entries(meta.fields).filter(([, f]) => isWritable(f));
}

/** Selection field used as the form statusbar (`state` or `status`). */
export function statusField(meta: ModelDef): string | null {
  for (const k of ['state', 'status']) if (meta.fields[k]?.type === 'selection') return k;
  return null;
}
