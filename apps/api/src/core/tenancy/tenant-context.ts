import { AsyncLocalStorage } from 'node:async_hooks';
import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { Lang } from '@ecms/shared';
import { hasPerm } from '@ecms/shared';
import type { PlatformDb, TenantConn, TenantDb, TenantRecord } from '../../db/types.js';

export interface AuthUser {
  id: number;
  name: string;
  kind: 'tenant' | 'platform';
  isOwner: boolean;
  roles: string[];
  perms: ReadonlySet<string>;
  teacherId: number | null;
  tokenVersion: number;
}

/**
 * Per-request context, stored in AsyncLocalStorage by TenancyMiddleware (core/tenancy).
 * The object is mutable: the auth guard sets `user`, runInTx sets/clears `tx`.
 */
export interface ReqCtx {
  kind: 'public' | 'platform' | 'tenant';
  /** resolved center (kind === 'tenant') */
  tenant: TenantRecord | null;
  /** tenant pool handle (kind === 'tenant') */
  db: TenantDb | null;
  /** active tenant transaction, if any */
  tx?: TenantConn;
  platformDb: PlatformDb;
  user?: AuthUser;
  lang: Lang;
  host: string;
  ip?: string;
  requestId?: string;
}

export const als = new AsyncLocalStorage<ReqCtx>();

export function ctx(): ReqCtx {
  const c = als.getStore();
  if (!c) throw new Error('No request context (call inside a request or runWithContext)');
  return c;
}
export const maybeCtx = (): ReqCtx | undefined => als.getStore();

/** Current tenant connection (transaction if inside runInTx). 404 outside a center host. */
export function tdb(): TenantConn {
  const c = ctx();
  if (c.kind !== 'tenant' || !c.db) throw new NotFoundException({ code: 'tenant_required' });
  return c.tx ?? c.db;
}

export function pdb(): PlatformDb {
  return ctx().platformDb;
}

export function currentTenant(): TenantRecord {
  const c = ctx();
  if (!c.tenant) throw new NotFoundException({ code: 'tenant_required' });
  return c.tenant;
}

export function currentUser(): AuthUser {
  const u = ctx().user;
  if (!u) throw new UnauthorizedException({ code: 'unauthenticated' });
  return u;
}
export const maybeUser = (): AuthUser | undefined => als.getStore()?.user;

export function can(permission: string): boolean {
  const u = maybeUser();
  return !!u && (u.isOwner || hasPerm(u.perms, permission));
}

/** Throws 403 unless the current user has `permission` (e.g. 'student:read'). */
export function assertCan(permission: string): void {
  currentUser();
  if (!can(permission)) throw new ForbiddenException({ code: 'forbidden', details: { permission } });
}

/**
 * Run `fn` inside a tenant transaction; nested calls reuse the open transaction.
 * Inside, tdb() returns the transaction.
 */
export async function runInTx<T>(fn: (tx: TenantConn) => Promise<T>): Promise<T> {
  const c = ctx();
  if (c.tx) return fn(c.tx);
  if (!c.db) throw new NotFoundException({ code: 'tenant_required' });
  return c.db.transaction(async (tx) => {
    c.tx = tx as unknown as TenantConn;
    try {
      return await fn(c.tx);
    } finally {
      c.tx = undefined;
    }
  });
}

/** For CLIs and tests: run fn with an explicit context. */
export function runWithContext<T>(c: ReqCtx, fn: () => T): T {
  return als.run(c, fn);
}
