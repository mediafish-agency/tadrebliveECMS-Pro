/**
 * Process-wide LMS plumbing: the shutdown signal every call listens to, the client factory (one log line per call,
 * never identifiers or the secret), the test hook that swaps the transport, the env timing overrides, the
 * enabled-centers cache the sweep and the wake-ups read, and the access checks of the REST layer.
 */
import { ForbiddenException, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { LMS_TIMING, canManageLms, canSeeLms, canSyncLms } from '@ecms/shared';
import { env } from '../../config/env.js';
import { currentUser } from '../../core/tenancy/tenant-context.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { LmsClient, type LmsCallLog, type LmsClientOptions, type LmsCredentials } from './lms-client.js';

const log = new Logger('Lms');

/* ------------------------------------------------------------------ shutdown */

let shutdown = new AbortController();

/** Aborted on shutdown: claiming stops and calls in flight are cut (their rows stay in doubt, resent later). */
export const lmsShutdownSignal = (): AbortSignal => shutdown.signal;
export function lmsShutdown(): void {
  shutdown.abort(new DOMException('shutdown', 'AbortError'));
}
/** Tests: a fresh signal after lmsShutdown(). */
export function lmsResetShutdown(): void {
  shutdown = new AbortController();
}

/* ------------------------------------------------------------------ transport (tests) */

let fetchOverride: typeof globalThis.fetch | null = null;

/** Tests only: every LMS client built from now on uses this fetch (null = the real one). */
export function setLmsFetchForTests(f: typeof globalThis.fetch | null): void {
  fetchOverride = f;
}

/* ------------------------------------------------------------------ clients */

export interface ClientContext {
  tenant: Pick<TenantRecord, 'id' | 'slug'>;
  /** collects the calls (lms_events) */
  calls?: (LmsCallLog & { rowId: number | null })[];
  /** the row the next call is about (worker) */
  rowId?: () => number | null;
  extra?: Pick<LmsClientOptions, 'readTimeoutMs' | 'writeTimeoutMs'>;
}

/** A client for a center: env URL, the shutdown signal, one log line per call (no identifiers, no secret). */
export function lmsClient(creds: LmsCredentials, c: ClientContext): LmsClient {
  return new LmsClient(creds, {
    ...c.extra,
    fetch: fetchOverride ?? undefined,
    signal: lmsShutdownSignal(),
    onCall: (l) => {
      const rowId = c.rowId?.() ?? null;
      c.calls?.push({ ...l, rowId });
      const line = { tenant: c.tenant.slug, callname: l.callname, code: l.code ?? l.message, ms: l.ms, replayed: l.replayed, rowId };
      if (l.outcome === 'ok') log.log(JSON.stringify(line));
      else log.warn(JSON.stringify(line));
    },
  });
}

/** Append calls to lms_events (no personal data: callname, key, code, outcome, the LMS's static message). */
export async function recordEvents(conn: TenantConn, calls: readonly (LmsCallLog & { rowId: number | null })[]): Promise<void> {
  if (!calls.length) return;
  const v = calls.map((c) => sql`(${c.rowId}::int, ${c.callname}, ${c.opKey}, ${c.code}::int,
    ${c.outcome === 'ok' ? 'ok' : c.outcome === 'transport' ? 'transport' : 'error'}, ${c.message ? c.message.slice(0, 300) : null}, ${c.ms}::int, ${c.replayed})`);
  await conn.execute(sql`insert into lms_events (row_id, op, op_key, code, outcome, message, ms, replayed) values ${sql.join(v, sql`, `)}`);
}

/* ------------------------------------------------------------------ timing */

export interface LmsTimingNow {
  offGraceSec: number;
  sweepMs: number;
}

export function lmsTiming(): LmsTimingNow {
  const e = env();
  return { offGraceSec: e.LMS_OFF_GRACE_SEC ?? LMS_TIMING.offGraceSec, sweepMs: e.LMS_SWEEP_MS ?? 30_000 };
}

/* ------------------------------------------------------------------ enabled cache */

const ENABLED_TTL_MS = 10 * 60_000;
const enabledCache = new Map<number, { enabled: boolean; at: number }>();

/** Cached `lms_settings.enabled` of a center (10 min), or undefined when unknown / stale. */
export function cachedEnabled(tenantId: number, now = Date.now()): boolean | undefined {
  const c = enabledCache.get(tenantId);
  return c && now - c.at < ENABLED_TTL_MS ? c.enabled : undefined;
}

export function noteEnabled(tenantId: number, enabled: boolean): void {
  enabledCache.set(tenantId, { enabled, at: Date.now() });
}

/** Read (and cache) whether the center has the integration enabled. */
export async function isLmsEnabled(conn: TenantConn, tenantId: number): Promise<boolean> {
  const c = cachedEnabled(tenantId);
  if (c !== undefined) return c;
  const r = await conn.execute(sql`select enabled from lms_settings where id = 1`).catch(() => null);
  const enabled = !!(r?.rows[0] as { enabled?: boolean } | undefined)?.enabled;
  noteEnabled(tenantId, enabled);
  return enabled;
}

/* ------------------------------------------------------------------ access (teacher-limited users always refused) */

const forbid = (permission: string) => new ForbiddenException({ code: 'forbidden', details: { permission } });

export function assertManageLms(): void {
  if (!canManageLms(currentUser())) throw forbid('lms:manage');
}
export function assertSyncLms(): void {
  if (!canSyncLms(currentUser())) throw forbid('lms:sync');
}
export function assertSeeLms(): void {
  if (!canSeeLms(currentUser())) throw forbid('lms:manage|lms:sync');
}
