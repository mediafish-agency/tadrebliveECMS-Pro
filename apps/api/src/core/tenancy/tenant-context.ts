import { AsyncLocalStorage } from 'node:async_hooks';
import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { DeviceMode, Lang, MobileClient } from '@ecms/shared';
import { hasPerm } from '@ecms/shared';
import { platformDb } from '../../db/platform-db.js';
import type { PlatformConn, PlatformDb, TenantConn, TenantDb, TenantRecord } from '../../db/types.js';
import type { PortalPrincipal } from '../../portal/contracts.js';
import type { LearningState } from '../../learning/learning-state.js';
import type { Surface } from './host.js';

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

/** The operation being applied. */
export interface OfflineCtx {
  deviceId: number;
  /** when it happened, corrected by the PC's offset */
  at: Date;
  /** `at`'s day in Cairo */
  date: string;
  /** what the paper said */
  no: string | null;
  /** the open shift this operation's cash is in; null = none */
  sessionId: number | null;
  /** with no shift: the box its cash physically sits in (modules/offline/handlers.ts placeCash), or the treasury its document names; null = the method's treasury */
  drawerId: number | null;
  /** what it asks a manager to look at, though it took effect (OfflineReason) */
  flags: string[];
}

/**
 * Per-request context, stored in AsyncLocalStorage by TenancyMiddleware (core/tenancy).
 * The object is mutable: the auth guard sets `user`, runInTx sets/clears `tx`, runInPlatformTx sets/clears `ptx`.
 */
export interface ReqCtx {
  kind: 'public' | 'platform' | 'tenant';
  /**
   * Phase 7 (core/tenancy/host.ts Surface): which face of the platform the request reached — `console` (CONSOLE_HOST),
   * `site` (the platform host once the console moved: marketing endpoints only), `both` (the platform host before the
   * move or during the transition); null on center hosts and public paths. Absent in contexts built by hand (jobs,
   * tests): the route-kind matrix reads a platform context without one as `both`.
   */
  surface?: Surface | null;
  /** resolved center (kind === 'tenant') */
  tenant: TenantRecord | null;
  /** tenant pool handle (kind === 'tenant') */
  db: TenantDb | null;
  /** active tenant transaction, if any */
  tx?: TenantConn;
  /** active platform-DB transaction (runInPlatformTx), if any */
  ptx?: PlatformConn;
  /** the open transactions, innermost last, with their after-commit callbacks (queueAfterCommit) */
  txFrames?: TxFrame[];
  platformDb: PlatformDb;
  user?: AuthUser;
  /**
   * The portal's signed-in phone (Phase 4): set by PortalAuthGuard on @PortalApi() routes only — never together with
   * `user`, so every staff check (assertCan, currentUser) refuses a portal request.
   */
  portal?: PortalPrincipal;
  /**
   * «التعلّم» (Phase 9): the center's learning state as LearningGateGuard read it for this request (@LearningStaff /
   * @LearningLearner routes only; learning/learning-state.ts). Handlers read it instead of reading the settings again.
   */
  learning?: LearningState;
  /**
   * «ECMS Pro» app (Phase 8): the request came from the app — a VALID X-ECMS-Client header (parseMobileClient) and the
   * sha256 of X-ECMS-Device (null when absent or not a DEVICE_ID_RE). Set by P8-A1 (MobileGateGuard on @MobileApi
   * routes, the throttler's tracker, the guards on app tokens); the per-device limits read it (§2.11). Never the raw id.
   */
  app?: { client: MobileClient; deviceHash: string | null };
  /**
   * The live device of an APP token (`m:t:` staff / kiosk — P8-A1's JwtAuthGuard; `m:p:` portal — P8-A2's
   * PortalAuthGuard): its row id, public id and mode (`kind` says which table). Absent for web tokens.
   */
  device?: { kind: 'staff' | 'portal'; id: number; publicId: string; mode: DeviceMode | null; familyId: string };
  lang: Lang;
  host: string;
  /**
   * «الحسابات» (accounting.ts ACC_STATION_HEADER): `pos` when the request came from the reception screen — the cash shift
   * attaches and «تتطلب التحصيل النقدي وردية مفتوحة» applies to those requests only. Absent / null elsewhere (jobs, CLIs).
   */
  station?: 'pos' | null;
  /**
   * The desktop's offline work (modules/offline/ops.ts; docs/DESKTOP-OFFLINE-PLAN.md): set only while one of a PC's operations is applied. It
   * is what makes the ordinary services record what happened then rather than now, and it only ever narrows their reading of "today".
   */
  offline?: OfflineCtx;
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

/** One open transaction (tenant: runInTx, platform: runInPlatformTx) and what runs once it committed. */
export interface TxFrame {
  kind: 'tenant' | 'platform';
  after: (() => void)[];
}

export const als = new AsyncLocalStorage<ReqCtx>();

export function ctx(): ReqCtx {
  const c = als.getStore();
  if (!c) throw new Error('No request context (call inside a request or runWithContext)');
  return c;
}
export const maybeCtx = (): ReqCtx | undefined => als.getStore();

/** For a row's `created_at`: now, or when the offline operation being applied says it happened, so its day is right. */
export function happenedAt(): SQL {
  const at = maybeCtx()?.offline?.at;
  return at ? sql`${at.toISOString()}::timestamptz` : sql`now()`;
}

/** Current tenant connection (transaction if inside runInTx). 404 outside a center host. */
export function tdb(): TenantConn {
  const c = ctx();
  if (c.kind !== 'tenant' || !c.db) throw new NotFoundException({ code: 'tenant_required' });
  return c.tx ?? c.db;
}

export function pdb(): PlatformDb {
  return ctx().platformDb;
}

/** The current platform connection: the open runInPlatformTx() transaction, else the pool handle. */
export function pconn(): PlatformConn {
  const c = ctx();
  return c.ptx ?? c.platformDb;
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
  /**
   * Run even when nothing is queued on the notification bus (the accounting posting outbox, accounting/queue.ts: its own
   * savepoint, only when the transaction queued postings). Such a flusher must never leave the transaction aborted.
   */
  always?: boolean;
  /** true when flush() will run SQL for this context (then it gets a savepoint); false = callbacks only */
  hasDbWork(c: ReqCtx): boolean;
  flush(tx: TenantConn, c: ReqCtx): Promise<(() => void) | void>;
}

const flushers: BeforeCommitFlusher[] = [];

/** Register a before-commit flusher (idempotent per object). The core never imports the modules that register. */
export function registerBeforeCommit(flusher: BeforeCommitFlusher): void {
  if (!flushers.includes(flusher)) flushers.push(flusher);
}

/** Remove a flusher (specs only). */
export function unregisterBeforeCommit(flusher: BeforeCommitFlusher): void {
  const i = flushers.indexOf(flusher);
  if (i >= 0) flushers.splice(i, 1);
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
  if (!flushers.length) return;
  const pending = hasPending(c);
  if (!pending && !flushers.some((f) => f.always)) return;
  for (const f of flushers) {
    if (!pending && !f.always) continue;
    const savepoint = f.hasDbWork(c);
    try {
      const done = savepoint ? await tx.transaction(async (sp) => f.flush(sp as unknown as TenantConn, c)) : await f.flush(tx, c);
      if (done) after.push(done);
    } catch (e) {
      // without a savepoint a failed flusher may have left the transaction aborted: fail closed (the request fails loudly,
      // nothing commits) — never a silent rollback after the caller printed a receipt
      if (!savepoint) {
        discardPending(c);
        throw e;
      }
      logFlushError('before-commit flush failed (business write kept)', e);
    }
  }
  discardPending(c); // a failed flusher's leftovers are dropped, never carried into the next transaction
}

/* ------------------------------------------------------------------ after-commit callbacks */

/**
 * Queue `fn` to run once the innermost open transaction (tenant or platform) of the current context has committed —
 * and every transaction enclosing it too: a callback queued in an inner transaction moves to the enclosing one at the
 * inner commit, so it never runs when any transaction it was queued under rolls back. false when no transaction is
 * open (the caller runs `fn` now). The notification bus's afterCommit() is built on this.
 */
export function queueAfterCommit(fn: () => void): boolean {
  const frame = maybeCtx()?.txFrames?.at(-1);
  if (!frame) return false;
  frame.after.push(fn);
  return true;
}

function openFrame(c: ReqCtx, kind: TxFrame['kind']): TxFrame {
  const frame: TxFrame = { kind, after: [] };
  (c.txFrames ??= []).push(frame);
  return frame;
}

function closeFrame(c: ReqCtx, frame: TxFrame): void {
  const i = c.txFrames?.lastIndexOf(frame) ?? -1;
  if (i >= 0) c.txFrames!.splice(i, 1);
}

/** After a commit: hand the frame's callbacks to the enclosing transaction, or run them when none is left. */
function releaseFrame(c: ReqCtx, frame: TxFrame): void {
  const outer = c.txFrames?.at(-1);
  if (outer) {
    outer.after.push(...frame.after);
    return;
  }
  runCallbacks(frame.after);
}

function runCallbacks(list: readonly (() => void)[]): void {
  for (const done of list) {
    try {
      done();
    } catch (e) {
      logFlushError('after-commit callback failed', e);
    }
  }
}

/**
 * Run `fn` inside a tenant transaction; nested calls reuse the open transaction.
 * Inside, tdb() returns the transaction. The outermost call flushes the before-commit queue (notifications) inside a
 * savepoint after `fn` resolved, runs the flushers' callbacks only once the commit succeeded, and drops the queue
 * when the transaction rolls back. afterCommit() callbacks follow the same rule (queueAfterCommit).
 */
export async function runInTx<T>(fn: (tx: TenantConn) => Promise<T>): Promise<T> {
  const c = ctx();
  if (c.tx) return fn(c.tx);
  if (!c.db) throw new NotFoundException({ code: 'tenant_required' });
  const after: (() => void)[] = [];
  const frame = openFrame(c, 'tenant');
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
    closeFrame(c, frame);
    discardPending(c);
    throw e;
  }
  closeFrame(c, frame);
  runCallbacks(after);
  releaseFrame(c, frame);
  return out;
}

/** A context for platform work outside a request (jobs, CLIs): no center, no user. */
function jobContext(db: PlatformDb): ReqCtx {
  return { kind: 'public', tenant: null, db: null, platformDb: db, lang: 'ar', host: '' };
}

/**
 * Run `fn` inside a platform-DB transaction (docs/SAAS-DESIGN.md §1.4); nested calls reuse the open transaction.
 * Inside, pconn() returns it. Callbacks queued with afterCommit() (purging the renderer, waking a worker, …) run only
 * after the commit — never after a rollback — with their own queue, independent of the tenant one: inside a tenant
 * transaction they wait for that one as well. Every platform write of the commerce, CMS and billing services and the
 * engine's platform models goes through here. Outside a request (a job), it opens a context of its own, on `db` or the
 * process-wide platform pool.
 */
export async function runInPlatformTx<T>(fn: (tx: PlatformConn) => Promise<T>, db?: PlatformDb): Promise<T> {
  const c = maybeCtx();
  if (!c) return runWithContext(jobContext(db ?? platformDb()), () => runInPlatformTx(fn));
  if (c.ptx) return fn(c.ptx);
  const frame = openFrame(c, 'platform');
  let out: T;
  try {
    out = await (db ?? c.platformDb).transaction(async (tx) => {
      c.ptx = tx as unknown as PlatformConn;
      try {
        return await fn(c.ptx);
      } finally {
        c.ptx = undefined;
      }
    });
  } catch (e) {
    closeFrame(c, frame);
    throw e;
  }
  closeFrame(c, frame);
  releaseFrame(c, frame);
  return out;
}

/** For CLIs and tests: run fn with an explicit context. */
export function runWithContext<T>(c: ReqCtx, fn: () => T): T {
  return als.run(c, fn);
}
