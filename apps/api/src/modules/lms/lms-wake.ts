/**
 * Running a center's LMS work outside the request: the after-commit wake-ups (collect, void, LMS settings / mappings /
 * accounts / retries) and the 30 s sweep both end in runCenter().
 *
 * - lmsWake(tenant) is a hint: debounced 2 s per center, skipped when the center is known to have the integration off
 *   (cached 10 min), and a no-op under tests (specs call drainCenter themselves).
 * - runCenter: one drain per center at a time in this process (a wake during a drain runs once more after it), at most
 *   CENTERS_AT_ONCE centers at once overall. It uses the center's open pool when there is one
 *   (TenantPools.leaseIfOpen: never opens or warms a shared pool); otherwise — wake-ups only — a short pool of its own
 *   (max 1 connection, closed right after), so the LMS work adds at most CENTERS_AT_ONCE connections.
 * After a drain, a per-center timer wakes the center when its next row falls due (scheduleWake), so backoff attempts and
 * the end of the unpaid grace happen on time in idle centers too. The drain itself (lms-worker.ts drainCenter) is
 * registered by the worker module (registerLmsDrainer), so this file has no import of it.
 */
import { Logger } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { runWithContext, type ReqCtx } from '../../core/tenancy/tenant-context.js';
import { errorText } from '../../db/migrator.js';
import { baseConn, pg } from '../../db/pg.js';
import { platformDb } from '../../db/platform-db.js';
import { guardPoolClients, tenantPools } from '../../db/tenant-pools.js';
import * as tenantSchema from '../../db/tenant.schema.js';
import type { TenantConn, TenantDb, TenantRecord } from '../../db/types.js';
import { monthlyBillingJobEnabled } from '../billing/monthly-billing.job.js';
import { cachedEnabled, isLmsEnabled } from './lms-runtime.js';

const log = new Logger('LmsSync');

export const WAKE_DEBOUNCE_MS = 2_000;
export const CENTERS_AT_ONCE = 2;

export type LmsDrainer = (db: TenantConn, tenant: TenantRecord) => Promise<unknown>;

let drainer: LmsDrainer | null = null;
/** The worker registers its drain here (lms-worker.ts). */
export function registerLmsDrainer(fn: LmsDrainer): void {
  drainer = fn;
}

let wakeOn: boolean | null = null;
/** Wake-ups run in the API (not under tests, like the billing job); tests may force them. */
export function setLmsWakeEnabled(on: boolean | null): void {
  wakeOn = on;
}
const wakeEnabled = (): boolean => wakeOn ?? monthlyBillingJobEnabled();

const timers = new Map<number, NodeJS.Timeout>();
const inFlight = new Set<number>();
const again = new Map<number, TenantRecord>();
let running = 0;
const waiting: (() => void)[] = [];
let stopped = false;

async function acquire(): Promise<void> {
  if (running < CENTERS_AT_ONCE) {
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

/** Run the center's LMS work soon (debounced). Never throws. */
export function lmsWake(tenant: TenantRecord | null | undefined): void {
  if (!tenant || stopped || !wakeEnabled() || !drainer) return;
  if (cachedEnabled(tenant.id) === false) return;
  if (timers.has(tenant.id)) return;
  const t = setTimeout(() => {
    timers.delete(tenant.id);
    void runCenter(tenant, { openOwnPool: true });
  }, WAKE_DEBOUNCE_MS);
  t.unref();
  timers.set(tenant.id, t);
}

export interface RunCenterOptions {
  /** without an open shared pool: open a short pool of our own (wake-ups) instead of skipping (sweep) */
  openOwnPool: boolean;
  /** cheap check before draining (the sweep: is there any work?) */
  precheck?: (db: TenantConn) => Promise<boolean>;
}

/** One center's drain (see the file comment). Resolves false when skipped. */
export async function runCenter(tenant: TenantRecord, o: RunCenterOptions): Promise<boolean> {
  if (stopped || !drainer) return false;
  if (inFlight.has(tenant.id)) {
    again.set(tenant.id, tenant);
    return false;
  }
  inFlight.add(tenant.id);
  await acquire();
  let own: pg.Pool | null = null;
  const lease = tenantPools().leaseIfOpen(tenant.dbName);
  try {
    let db: TenantDb;
    if (lease) db = lease.db;
    else if (o.openOwnPool) {
      own = new pg.Pool({
        ...baseConn(), database: tenant.dbName, max: 1, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000,
        application_name: 'ecms-lms-sync', query_timeout: 30_000,
      });
      guardPoolClients(own, 'lms-sync', { dbName: tenant.dbName });
      db = drizzle({ client: own, schema: tenantSchema, casing: 'snake_case' });
    } else return false;
    const conn = db as unknown as TenantConn;
    if (!(await isLmsEnabled(conn, tenant.id))) return false;
    if (o.precheck && !(await o.precheck(conn))) return false;
    const c: ReqCtx = { kind: 'tenant', tenant, db, platformDb: platformDb(), lang: 'ar', host: '' };
    const res = await runWithContext(c, () => drainer!(conn, tenant));
    // the next row falls due later: wake this center then, even if nobody uses it meanwhile
    const next = (res as { nextDueInMs?: number | null } | undefined)?.nextDueInMs;
    if (typeof next === 'number' && Number.isFinite(next)) scheduleWake(tenant, next);
    return true;
  } catch (e) {
    log.warn(`lms sync (${tenant.slug}): ${errorText(e)}`);
    return false;
  } finally {
    lease?.release();
    if (own) await own.end().catch(() => undefined);
    inFlight.delete(tenant.id);
    releaseSlot();
    const next = again.get(tenant.id);
    if (next) {
      again.delete(tenant.id);
      lmsWake(next);
    }
  }
}

/* ------------------------------------------------------------------ timed wake-ups (idle centers) */

/** at most this many centers with a timer; a center far in the future is re-armed every MAX_DELAY_MS */
const MAX_TIMERS = 1000;
const MIN_DELAY_MS = 1_000;
const MAX_DELAY_MS = 6 * 3_600_000;
const dueTimers = new Map<number, { at: number; t: NodeJS.Timeout }>();

/**
 * Wake the center when its next row falls due (a backoff, a recheck, the end of the unpaid grace), so retries happen on
 * time even when nobody uses the center (the sweep only looks at centers in use). One timer per center (the earliest
 * wins), bounded in number and length, unref'd, dropped on shutdown.
 */
export function scheduleWake(tenant: TenantRecord, inMs: number): void {
  if (stopped || !wakeEnabled() || !drainer) return;
  // a delay, not a date: the due time was measured on the database clock (no app / database clock skew)
  const delay = Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, inMs));
  const fireAt = Date.now() + delay;
  const cur = dueTimers.get(tenant.id);
  if (cur && cur.at <= fireAt) return;
  if (cur) clearTimeout(cur.t);
  else if (dueTimers.size >= MAX_TIMERS) return;
  const t = setTimeout(() => {
    dueTimers.delete(tenant.id);
    void runCenter(tenant, { openOwnPool: true });
  }, delay);
  t.unref();
  dueTimers.set(tenant.id, { at: fireAt, t });
}

/** When the center's timed wake-up fires (tests / diagnostics). */
export const scheduledWakeAt = (tenantId: number): number | null => dueTimers.get(tenantId)?.at ?? null;

/** Shutdown: no new wake-ups; pending debounces and timers are dropped. */
export function stopLmsWake(): void {
  stopped = true;
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  for (const d of dueTimers.values()) clearTimeout(d.t);
  dueTimers.clear();
}

/** Tests: back to the initial state. */
export function resetLmsWakeForTests(): void {
  stopped = false;
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  for (const d of dueTimers.values()) clearTimeout(d.t);
  dueTimers.clear();
  inFlight.clear();
  again.clear();
}
