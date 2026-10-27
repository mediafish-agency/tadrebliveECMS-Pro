/**
 * OWNER: M1. Running a center's WhatsApp work outside the request (the modules/lms/lms-wake.ts pattern): the after-commit
 * wake-ups (a stored webhook, a queued send, a settings change), the per-center timers (the next due row) and the 30 s
 * sweep (wa-sweep.job.ts) all end in runWaCenter().
 *
 * - waWake(tenant) is a hint: debounced WA_WAKE_INTERACTIVE_MS (250 ms: a chat reply, a one-click send, an inbound
 *   webhook) or WA_WAKE_DEBOUNCE_MS (2 s) per center; a no-op under tests (specs call drainWaCenter themselves) unless
 *   setWaWakeEnabled(true).
 * - runWaCenter: one drain per center at a time in this process (a wake during a drain runs once more after it) — the
 *   sends of a center are SERIAL —, at most WA_LIMITS.concurrentCenters (2) centers at once. It borrows the center's open
 *   pool (TenantPools.leaseIfOpen) or, for wake-ups, a short pool of its own (max 1 connection, closed right after).
 * The drain (wa-drain.ts drainWaCenter) registers itself (registerWaDrainer): no import of it here.
 */
import { Logger } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { WA_LIMITS } from '@ecms/shared';
import { runWithContext, type ReqCtx } from '../../core/tenancy/tenant-context.js';
import { onTenantWiped } from '../../core/tenancy/tenant-wiped.js';
import { errorText } from '../../db/migrator.js';
import { baseConn, pg } from '../../db/pg.js';
import { platformDb } from '../../db/platform-db.js';
import { guardPoolClients, tenantPools } from '../../db/tenant-pools.js';
import * as tenantSchema from '../../db/tenant.schema.js';
import type { TenantConn, TenantDb, TenantRecord } from '../../db/types.js';
import { monthlyBillingJobEnabled } from '../../modules/billing/monthly-billing.job.js';

const log = new Logger('WaWorker');

export const WA_WAKE_INTERACTIVE_MS = 250;
export const WA_WAKE_DEBOUNCE_MS = 2_000;

export type WaDrainer = (db: TenantConn, tenant: TenantRecord) => Promise<{ nextDueInMs?: number | null } | unknown>;

let drainer: WaDrainer | null = null;
/** The drain registers itself here (wa-drain.ts). */
export function registerWaDrainer(fn: WaDrainer | null): void {
  drainer = fn;
}

let wakeOn: boolean | null = null;
/** Wake-ups run in the API (not under tests, like the billing job); tests may force them. */
export function setWaWakeEnabled(on: boolean | null): void {
  wakeOn = on;
}
const wakeEnabled = (): boolean => wakeOn ?? monthlyBillingJobEnabled();

const timers = new Map<number, { at: number; t: NodeJS.Timeout }>();
const inFlight = new Set<number>();
const again = new Map<number, TenantRecord>();
let running = 0;
const waiting: (() => void)[] = [];
let stopped = false;

async function acquire(): Promise<void> {
  if (running < WA_LIMITS.concurrentCenters) {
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

/** Run the center's WhatsApp work soon (debounced; an interactive wake shortens a pending slower one). Never throws. */
export function waWake(tenant: TenantRecord | null | undefined, o: { interactive?: boolean } = {}): void {
  if (!tenant || stopped || !wakeEnabled() || !drainer) return;
  const delay = o.interactive ? WA_WAKE_INTERACTIVE_MS : WA_WAKE_DEBOUNCE_MS;
  const at = Date.now() + delay;
  const cur = timers.get(tenant.id);
  if (cur && cur.at <= at) return;
  if (cur) clearTimeout(cur.t);
  const t = setTimeout(() => {
    timers.delete(tenant.id);
    void runWaCenter(tenant, { openOwnPool: true });
  }, delay);
  t.unref();
  timers.set(tenant.id, { at, t });
}

export interface RunWaCenterOptions {
  /** without an open shared pool: open a short pool of our own (wake-ups) instead of skipping */
  openOwnPool: boolean;
  /** cheap check before draining (the sweep: is there any work?) */
  precheck?: (db: TenantConn) => Promise<boolean>;
}

/** One center's drain (see the file comment). Resolves false when skipped. */
export async function runWaCenter(tenant: TenantRecord, o: RunWaCenterOptions): Promise<boolean> {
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
        application_name: 'ecms-wa-worker', query_timeout: 30_000,
      });
      guardPoolClients(own, 'wa-worker', { dbName: tenant.dbName });
      db = drizzle({ client: own, schema: tenantSchema, casing: 'snake_case' });
    } else return false;
    const conn = db as unknown as TenantConn;
    if (o.precheck && !(await o.precheck(conn))) return false;
    const c: ReqCtx = { kind: 'tenant', tenant, db, platformDb: platformDb(), lang: 'ar', host: '' };
    const res = await runWithContext(c, () => drainer!(conn, tenant));
    const next = (res as { nextDueInMs?: number | null } | undefined)?.nextDueInMs;
    if (typeof next === 'number' && Number.isFinite(next)) scheduleWaWake(tenant, next);
    return true;
  } catch (e) {
    log.warn(`whatsapp worker (${tenant.slug}): ${errorText(e)}`);
    return false;
  } finally {
    lease?.release();
    if (own) await own.end().catch(() => undefined);
    inFlight.delete(tenant.id);
    releaseSlot();
    const next = again.get(tenant.id);
    if (next) {
      again.delete(tenant.id);
      waWake(next, { interactive: true });
    }
  }
}

/* ------------------------------------------------------------------ timed wake-ups (idle centers) */

const MAX_TIMERS = 1000;
const MIN_DELAY_MS = 250;
const MAX_DELAY_MS = 6 * 3_600_000;
const dueTimers = new Map<number, { at: number; t: NodeJS.Timeout }>();

// a wiped center (center-wipe.ts): no wake-up may open its old database again (a later one starts from its new state)
onTenantWiped('wa-wake', (t) => {
  const a = timers.get(t.id);
  if (a) clearTimeout(a.t);
  timers.delete(t.id);
  const b = dueTimers.get(t.id);
  if (b) clearTimeout(b.t);
  dueTimers.delete(t.id);
  again.delete(t.id);
});

/** Wake the center when its next row falls due (one timer per center, the earliest wins; bounded, unref'd). */
export function scheduleWaWake(tenant: TenantRecord, inMs: number): void {
  if (stopped || !wakeEnabled() || !drainer) return;
  const delay = Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, inMs));
  const fireAt = Date.now() + delay;
  const cur = dueTimers.get(tenant.id);
  if (cur && cur.at <= fireAt) return;
  if (cur) clearTimeout(cur.t);
  else if (dueTimers.size >= MAX_TIMERS) return;
  const t = setTimeout(() => {
    dueTimers.delete(tenant.id);
    void runWaCenter(tenant, { openOwnPool: true });
  }, delay);
  t.unref();
  dueTimers.set(tenant.id, { at: fireAt, t });
}

/** When the center's wake-up fires (tests / diagnostics): the debounce first, else the timer. */
export const waWakeAt = (tenantId: number): number | null => timers.get(tenantId)?.at ?? dueTimers.get(tenantId)?.at ?? null;

/** Shutdown: no new wake-ups; pending debounces and timers are dropped. */
export function stopWaWake(): void {
  stopped = true;
  for (const t of timers.values()) clearTimeout(t.t);
  timers.clear();
  for (const d of dueTimers.values()) clearTimeout(d.t);
  dueTimers.clear();
}

/** Tests: back to the initial state. */
export function resetWaWakeForTests(): void {
  stopped = false;
  for (const t of timers.values()) clearTimeout(t.t);
  timers.clear();
  for (const d of dueTimers.values()) clearTimeout(d.t);
  dueTimers.clear();
  inFlight.clear();
  again.clear();
}
