import { inject } from '@angular/core';
import { getModelDef, isWritable, type FieldDef, type ModelDef } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { AuthService } from '../../core/auth/auth.service';

/** Registry lookup for the current host kind (platform console vs center). */
export function resolveModel(name: string, ctx: AppContext = inject(AppContext)): ModelDef | undefined {
  return getModelDef(name, ctx.isPlatform() ? 'platform' : 'tenant');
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
