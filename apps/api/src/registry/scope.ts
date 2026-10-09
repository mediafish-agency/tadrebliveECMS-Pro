import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { isTeacherLimited, type Lang } from '@ecms/shared';
import { apiError } from '../core/http/errors.js';
import {
  assertCan, ctx, currentUser, pconn, runInPlatformTx, runInTx, tdb, type AuthUser,
} from '../core/tenancy/tenant-context.js';
import type { TenantConn } from '../db/types.js';
import { bindingFor, type ModelBinding } from './model-registry.js';
import type { QueryEnv } from './query/tokens.js';

/**
 * Connection used by the engine. Tenant and platform handles share the same query-builder API
 * (select/insert/update/delete/execute/transaction); only the relational `db.query` typing differs,
 * which the engine does not use.
 */
export type EngineConn = TenantConn;

export type EngineAction = 'read' | 'create' | 'update' | 'delete' | 'export';

export interface EngineScope {
  kind: 'tenant' | 'platform';
  binding: ModelBinding;
  conn: EngineConn;
  user: AuthUser;
  env: QueryEnv;
  lang: Lang;
}

const CRUD_DISABLED = { ar: 'هذه العملية غير متاحة هنا', en: 'This operation is not available for this model' };

/**
 * Resolve model + connection + permission for the current request.
 * Tenant hosts: `assertCan('<model>:<action>')`, and never a money model (ModelDef.money) for a teacher-limited user.
 * Platform host: a platform admin must be signed in and hold `<model>:<action>` through their role (platform-perms.ts,
 * auth/accounts.ts; the owner holds `*`).
 * Honors `meta.crud` switches (403 crud_disabled) and `exportable` for exports.
 */
export function openScope(model: string, action: EngineAction): EngineScope {
  const c = ctx();
  if (c.kind !== 'tenant' && c.kind !== 'platform') throw new NotFoundException({ code: 'model_not_found', details: { model } });
  const binding = bindingFor(model);
  const user = currentUser();
  if (c.kind === 'tenant') {
    assertCan(`${model}:${action}`);
    // a model about money (ModelDef.money): never for a teacher-limited user, whatever their roles grant
    if (binding.meta.money && isTeacherLimited(user)) throw new ForbiddenException({ code: 'forbidden', details: { model, teacherLimited: true } });
  } else if (user.kind !== 'platform') {
    throw new ForbiddenException({ code: 'forbidden', details: { model } });
  } else {
    assertCan(`${model}:${action}`);
  }
  if ((action === 'create' || action === 'update' || action === 'delete') && binding.meta.crud?.[action] === false) {
    throw apiError(403, 'crud_disabled', CRUD_DISABLED, { model, action });
  }
  if (action === 'export' && !binding.meta.exportable) throw apiError(403, 'crud_disabled', CRUD_DISABLED, { model, action });
  const conn = c.kind === 'platform' ? (pconn() as unknown as EngineConn) : tdb();
  return {
    kind: c.kind,
    binding,
    conn,
    user,
    env: { now: new Date(), uid: user.id, teacherId: user.teacherId },
    lang: c.lang,
  };
}

/**
 * The scope openScope builds on a center host, WITHOUT its `${model}:${action}` permission check and crud switches,
 * bound to `conn` (the caller's transaction). For domain code that already checked its own permission and writes
 * records through the engine's write path (lockRows / validateWrite / updateRecord) so hooks, stamps and audit match
 * a manual edit: a refund that withdraws the student (payment:refund) is made by an accountant, who has no
 * enrollment:update. Record rules (securityWhere) still apply.
 */
export function trustedScope(model: string, conn: EngineConn): EngineScope {
  const c = ctx();
  if (c.kind !== 'tenant') throw new NotFoundException({ code: 'model_not_found', details: { model } });
  const binding = bindingFor(model);
  const user = currentUser();
  return { kind: 'tenant', binding, conn, user, env: { now: new Date(), uid: user.id, teacherId: user.teacherId }, lang: c.lang };
}

/**
 * Run `fn` in a write transaction of the scope's database; the callback gets a scope bound to the tx. Platform models
 * write through runInPlatformTx(): their hooks' afterCommit() callbacks (epoch purge, worker wake-ups) run only after
 * the commit.
 */
export async function inWriteTx<T>(s: EngineScope, fn: (w: EngineScope) => Promise<T>): Promise<T> {
  if (s.kind === 'tenant') return runInTx((tx) => fn({ ...s, conn: tx }));
  return runInPlatformTx((tx) => fn({ ...s, conn: tx as unknown as EngineConn }));
}
