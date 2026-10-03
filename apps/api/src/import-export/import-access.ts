import type { ModelDef } from '@ecms/shared';
import { getModelDef } from '@ecms/shared';
import { assertCan, currentTenant, currentUser } from '../core/tenancy/tenant-context.js';
import { importHttpError } from './import-messages.js';
import type { ImportJobMeta, ImportStore } from './store/import-store.js';

/** Tenant model with `importable: true`, else 404. */
export function importableModel(name: string): ModelDef {
  const model = getModelDef(name, 'tenant');
  if (!model?.importable) throw importHttpError.notImportable(name);
  return model;
}

/**
 * Load a staged job for the current request. Jobs are bound to the tenant (directory + meta check)
 * and to the uploader (owners may act on any job of their center); the caller needs `<model>:import`.
 */
export async function loadJob(store: ImportStore, jobId: string): Promise<{ meta: ImportJobMeta; model: ModelDef }> {
  const tenant = currentTenant();
  const user = currentUser();
  const meta = store.isJobId(jobId) ? await store.meta(tenant.slug, jobId) : null;
  if (!meta || meta.tenantId !== tenant.id || (meta.userId !== user.id && !user.isOwner)) throw importHttpError.jobNotFound();
  assertCan(`${meta.model}:import`);
  return { meta, model: importableModel(meta.model) };
}
