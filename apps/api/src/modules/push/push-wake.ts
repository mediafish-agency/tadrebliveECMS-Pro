/**
 * Running a center's push work outside the request (P8-A3; the whatsapp/core/wa-wake.ts pattern): the after-commit
 * wake-ups (a queued row), the per-center timers (the next due row: a retry, a late mark, the end of the portal's quiet
 * hours) and the 60 s sweep (push-sweep.job.ts) all end in runPushCenter().
 *
 * - pushWake(tenant) is a hint, debounced MOBILE_LIMITS.push.wakeDebounceMs (500 ms) per center; a no-op under tests
 *   (specs call drainPushCenter themselves) unless setPushWakeEnabled(true).
 * - runPushCenter: one drain per center at a time in this process (a wake during a drain runs once more after it), at
 *   most PUSH_CONCURRENT_CENTERS centers at once; the sends themselves share the process's 4 in flight (fcm-client.ts).
 *   It borrows the center's open pool (TenantPools.leaseIfOpen) or, for wake-ups, a short pool of its own (max 1).
 * - withCenterDb(tenant, fn): the same pool rule for one piece of work (the staff hook's enqueue after a commit).
 * The drain (push-drain.ts) registers itself (registerPushDrainer): no import of it here.
 */
import { Logger } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import { MOBILE_LIMITS } from '@ecms/shared';
import { runWithContext, type ReqCtx } from '../../core/tenancy/tenant-context.js';
import { onTenantWiped } from '../../core/tenancy/tenant-wiped.js';
import { loggableError } from '../../core/http/all-exceptions.filter.js';
import { errorText } from '../../db/migrator.js';
import { baseConn, pg } from '../../db/pg.js';
import { platformDb } from '../../db/platform-db.js';
import { tenants } from '../../db/platform.schema.js';
import { guardPoolClients, tenantPools } from '../../db/tenant-pools.js';
import * as tenantSchema from '../../db/tenant.schema.js';
import type { TenantConn, TenantDb, TenantRecord } from '../../db/types.js';
import { monthlyBillingJobEnabled } from '../billing/monthly-billing.job.js';

const log = new Logger('PushWorker');

export const PUSH_CONCURRENT_CENTERS = 2;

export type PushDrainer = (db: TenantConn, tenant: TenantRecord) => Promise<{ nextDueInMs?: number | null } | unknown>;
let drainer: PushDrainer | null = null;
/** The drain registers itself here (push-drain.ts). */
export function registerPushDrainer(fn: PushDrainer | null): void {
  drainer = fn;
}

let wakeOn: boolean | null = null;
/** Wake-ups run in the API (not under tests, like the billing job); tests may force them. */
export function setPushWakeEnabled(on: boolean | null): void {
  wakeOn = on;
}
const wakeEnabled = (): boolean => wakeOn ?? monthlyBillingJobEnabled();

/* ------------------------------------------------------------------ a center's database for one piece of work */

/**
 * Run `fn` on the center's database: its open shared pool when there is one, else a short pool of our own (max 1
 * connection, closed right after) — inside a center context (ctx().tenant). Resolves fn's result.
 */
export async function withCenterDb<T>(tenant: TenantRecord, fn: (db: TenantConn) => Promise<T>, name = 'ecms-push'): Promise<T> {
  let own: pg.Pool | null = null;
  const lease = tenantPools().leaseIfOpen(tenant.dbName);
  try {
    let db: TenantDb;
    if (lease) db = lease.db;
    else {
      own = new pg.Pool({
        ...baseConn(), database: tenant.dbName, max: 1, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000, application_name: name, query_timeout: 30_000,
      });
      guardPoolClients(own, 'push-worker', { dbName: tenant.dbName });
      db = drizzle({ client: own, schema: tenantSchema, casing: 'snake_case' });
    }
    const c: ReqCtx = { kind: 'tenant', tenant, db, platformDb: platformDb(), lang: 'ar', host: '' };
    return await runWithContext(c, () => fn(db as unknown as TenantConn));
  } finally {
    lease?.release();
    if (own) await own.end().catch(() => undefined);
  }
}

const records = new Map<number, { at: number; t: TenantRecord | null }>();
/** A center's record by id (cached 60 s; the staff hook knows only the id). */
export async function tenantRecordById(id: number): Promise<TenantRecord | null> {
  const hit = records.get(id);
  if (hit && Date.now() - hit.at < MOBILE_LIMITS.settingsCacheSec * 1000) return hit.t;
  const [t] = await platformDb().select().from(tenants).where(eq(tenants.id, id)).limit(1);
  records.set(id, { at: Date.now(), t: t ?? null });
  if (records.size > 5000) records.delete(records.keys().next().value!);
  return t ?? null;
}

/* ------------------------------------------------------------------ the drain runner */

const timers = new Map<number, { at: number; t: NodeJS.Timeout }>();
const inFlight = new Set<number>();
const again = new Map<number, TenantRecord>();
let running = 0;
const waiting: (() => void)[] = [];
let stopped = false;

async function acquire(): Promise<void> {
  if (running < PUSH_CONCURRENT_CENTERS) {
    running++;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
}
function releaseSlot(): void {
  running--;
  waiting.shift()?.();
}

/** Run the center's push work soon (debounced; never earlier than a pending wake). Never throws. */
export function pushWake(tenant: TenantRecord | null | undefined): void {
  if (!tenant || stopped || !wakeEnabled() || !drainer) return;
  const delay = MOBILE_LIMITS.push.wakeDebounceMs;
  const at = Date.now() + delay;
  const cur = timers.get(tenant.id);
  if (cur && cur.at <= at) return;
  if (cur) clearTimeout(cur.t);
  const t = setTimeout(() => {
    timers.delete(tenant.id);
    void runPushCenter(tenant, { openOwnPool: true });
  }, delay);
  t.unref();
  timers.set(tenant.id, { at, t });
}

export interface RunPushCenterOptions {
  /** without an open shared pool: open a short pool of our own (wake-ups) instead of skipping */
  openOwnPool: boolean;
  /** cheap check before draining (the sweep: any due row?) */
  precheck?: (db: TenantConn) => Promise<boolean>;
}

/** One center's drain (see the module comment). Resolves false when skipped. */
export async function runPushCenter(tenant: TenantRecord, o: RunPushCenterOptions): Promise<boolean> {
  if (stopped || !drainer) return false;
  if (inFlight.has(tenant.id)) {
    again.set(tenant.id, tenant);
    return false;
  }
  inFlight.add(tenant.id);
  await acquire();
  try {
    if (!o.openOwnPool) {
      const lease = tenantPools().leaseIfOpen(tenant.dbName);
      if (!lease) return false;
      lease.release();
    }
    return await withCenterDb(tenant, async (db) => {
      if (o.precheck && !(await o.precheck(db))) return false;
      const res = await drainer!(db, tenant);
      const next = (res as { nextDueInMs?: number | null } | undefined)?.nextDueInMs;
      if (typeof next === 'number' && Number.isFinite(next)) schedulePushWake(tenant, next);
      return true;
    }, 'ecms-push-worker');
  } catch (e) {
    // never a query's parameters (a token, a phone): loggableError keeps the SQL and scrubs the values (P8-Q)
    log.warn(`push worker (${tenant.slug}): ${e instanceof Error ? loggableError(e).msg : errorText(e)}`);
    return false;
  } finally {
    inFlight.delete(tenant.id);
    releaseSlot();
    const next = again.get(tenant.id);
    if (next) {
      again.delete(tenant.id);
      pushWake(next);
    }
  }
}

/* ------------------------------------------------------------------ timed wake-ups */

const MAX_TIMERS = 1000;
const MIN_DELAY_MS = 500;
const MAX_DELAY_MS = 12 * 3_600_000;
const dueTimers = new Map<number, { at: number; t: NodeJS.Timeout }>();

// a wiped center (center-wipe.ts): no wake-up may open its old database again (a later one starts from its new state)
onTenantWiped('push-wake', (t) => {
  const a = timers.get(t.id);
  if (a) clearTimeout(a.t);
  timers.delete(t.id);
  const b = dueTimers.get(t.id);
  if (b) clearTimeout(b.t);
  dueTimers.delete(t.id);
  again.delete(t.id);
});

/** Wake the center when its next row falls due (one timer per center, the earliest wins; bounded, unref'd). */
export function schedulePushWake(tenant: TenantRecord, inMs: number): void {
  if (stopped || !wakeEnabled() || !drainer) return;
  const delay = Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, inMs));
  const fireAt = Date.now() + delay;
  const cur = dueTimers.get(tenant.id);
  if (cur && cur.at <= fireAt) return;
  if (cur) clearTimeout(cur.t);
  else if (dueTimers.size >= MAX_TIMERS) return;
  const t = setTimeout(() => {
    dueTimers.delete(tenant.id);
    void runPushCenter(tenant, { openOwnPool: true });
  }, delay);
  t.unref();
  dueTimers.set(tenant.id, { at: fireAt, t });
}

/** When the center's wake-up fires (tests / diagnostics). */
export const pushWakeAt = (tenantId: number): number | null => timers.get(tenantId)?.at ?? dueTimers.get(tenantId)?.at ?? null;

/** Shutdown: no new wake-ups; pending debounces and timers are dropped. */
export function stopPushWake(): void {
  stopped = true;
  for (const t of timers.values()) clearTimeout(t.t);
  timers.clear();
  for (const d of dueTimers.values()) clearTimeout(d.t);
  dueTimers.clear();
}

/** Tests: back to the initial state. */
export function resetPushWakeForTests(): void {
  stopped = false;
  for (const t of timers.values()) clearTimeout(t.t);
  timers.clear();
  for (const d of dueTimers.values()) clearTimeout(d.t);
  dueTimers.clear();
  inFlight.clear();
  again.clear();
  records.clear();
}
