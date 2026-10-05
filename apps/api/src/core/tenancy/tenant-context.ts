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
  /** notification bus state of this request / job (modules/notifications/bus.ts owns the contents) */
  notify?: NotifyState;
}

/**
 * Per-context state of the after-commit notification bus. The core only knows its shape: runInTx flushes it before
 * the outermost commit (registerBeforeCommit) and clears it on rollback.
 */
export interface NotifyState {
  /** queued items (events, after-commit callbacks), flushed by the registered flushers */
  pending: unknown[];
  /** > 0 inside withNotificationsSuppressed(): nothing is queued or delivered */
  suppressed: number;
  /** menu-badge hints requested in this transaction (false = none; the bus owns the shape) */
  badges: false | object;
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
 * Work run at the end of the OUTERMOST runInTx, before its commit. It returns an optional callback that runs only
 * after the commit succeeded (e.g. publish to the live notification hub). A flusher that has SQL to run (`hasDbWork`)
 * runs inside a savepoint of the transaction: if it throws, it is logged and rolled back to that savepoint — it never
 * rolls back the business write. A flusher without SQL this time (only callbacks) runs without a savepoint.
 */
export interface BeforeCommitFlusher {
  /** true when flush() will run SQL for this context (then it gets a savepoint); false = callbacks only */
  hasDbWork(c: ReqCtx): boolean;
  flush(tx: TenantConn, c: ReqCtx): Promise<(() => void) | void>;
}

const flushers: BeforeCommitFlusher[] = [];

/** Register a before-commit flusher (idempotent per object). The core never imports the modules that register. */
export function registerBeforeCommit(flusher: BeforeCommitFlusher): void {
  if (!flushers.includes(flusher)) flushers.push(flusher);
}

const logFlushError = (what: string, e: unknown): void =>
  console.warn(JSON.stringify({ level: 'warn', msg: what, err: e instanceof Error ? e.message : String(e) }));

const hasPending = (c: ReqCtx): boolean => !!c.notify && (c.notify.pending.length > 0 || c.notify.badges !== false);

/** Nothing queued in a transaction that rolled back may be delivered later. */
function discardPending(c: ReqCtx): void {
  if (!c.notify) return;
  c.notify.pending = [];
  c.notify.badges = false;
}

async function runFlushers(c: ReqCtx, tx: TenantConn, after: (() => void)[]): Promise<void> {
  if (!flushers.length || !hasPending(c)) return;
  for (const f of flushers) {
    try {
      const done = f.hasDbWork(c) ? await tx.transaction(async (sp) => f.flush(sp as unknown as TenantConn, c)) : await f.flush(tx, c);
      if (done) after.push(done);
    } catch (e) {
      logFlushError('before-commit flush failed (business write kept)', e);
    }
  }
  discardPending(c); // a failed flusher's leftovers are dropped, never carried into the next transaction
}

/**
 * Run `fn` inside a tenant transaction; nested calls reuse the open transaction.
 * Inside, tdb() returns the transaction. The outermost call flushes the before-commit queue (notifications) inside a
 * savepoint after `fn` resolved, runs the flushers' callbacks only once the commit succeeded, and drops the queue
 * when the transaction rolls back.
 */
export async function runInTx<T>(fn: (tx: TenantConn) => Promise<T>): Promise<T> {
  const c = ctx();
  if (c.tx) return fn(c.tx);
  if (!c.db) throw new NotFoundException({ code: 'tenant_required' });
  const after: (() => void)[] = [];
  let out: T;
  try {
    out = await c.db.transaction(async (tx) => {
      c.tx = tx as unknown as TenantConn;
      try {
        const r = await fn(c.tx);
        await runFlushers(c, c.tx, after);
        return r;
      } finally {
        c.tx = undefined;
      }
    });
  } catch (e) {
    discardPending(c);
    throw e;
  }
  for (const done of after) {
    try {
      done();
    } catch (e) {
      logFlushError('after-commit callback failed', e);
    }
  }
  return out;
}

/** For CLIs and tests: run fn with an explicit context. */
export function runWithContext<T>(c: ReqCtx, fn: () => T): T {
  return als.run(c, fn);
}
