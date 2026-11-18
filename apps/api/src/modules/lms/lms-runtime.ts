/**
 * Process-wide LMS plumbing: the shutdown signal every call listens to, the client factory (one log line per call,
 * never identifiers or the secret), the test hook that swaps the transport, the env timing overrides, the
 * enabled-centers cache the sweep and the wake-ups read, and the access checks of the REST layer.
 */
import { createHash } from 'node:crypto';
import { ForbiddenException, Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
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

/**
 * Fingerprint of a developer public key (lms_subscriptions.key_fp, op_params.keyFp): a remove / suspend / unsuspend or
 * the resend of a write in doubt never runs under another developer account (another ledger, another owner).
 */
export const lmsKeyFingerprint = (publicKey: string): string => createHash('sha256').update(publicKey.trim()).digest('hex').slice(0, 16);

/**
 * SQL (alias r): the row still has LMS work that money depends on: a live subscription of an unpaid month (remove /
 * suspend to do) or a write in doubt. Such rows are worked even while the integration is disabled, and a change of
 * environment / instance needs a confirmation while some are left. (An unpaid `conflict` row is not one: it is only
 * released locally, the LMS subscription is not ours.)
 */
/** SQL: the course of the lms_subscriptions row `alias` is held for its student («إيقاف مؤقت», lms_holds). */
export const heldSql = (alias: string): SQL => {
  const a = sql.raw(alias);
  return sql`exists (select 1 from lms_holds h where h.student_id = ${a}.student_id and h.environment = ${a}.environment
    and h.instance_id = ${a}.instance_id and h.lms_course_id = ${a}.lms_course_id)`;
};

/** A paid month's live subscription whose course staff hold: a suspend is owed (a revocation, worked even when disabled). */
const HELD_LIVE_SQL = sql`(r.desired and r.status in ('active', 'removing') and r.subscription_id is not null and ${heldSql('r')})`;

export const REVOCATION_SQL = sql`((not r.desired and r.status in ('active', 'removing')) or r.in_doubt or ${HELD_LIVE_SQL})`;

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

/** Settings were saved: enabled → cached on; disabled → forgotten (pending revocations may still need the worker). */
export function noteEnabled(tenantId: number, enabled: boolean): void {
  if (enabled) enabledCache.set(tenantId, { enabled, at: Date.now() });
  else enabledCache.delete(tenantId);
}

/**
 * Read (and cache) whether the center needs the LMS worker: the integration is enabled, or — disabled — its scope still
 * holds money-relevant rows (REVOCATION_SQL: a live subscription of an unpaid month, a write in doubt).
 */
export async function isLmsEnabled(conn: TenantConn, tenantId: number): Promise<boolean> {
  const c = cachedEnabled(tenantId);
  if (c !== undefined) return c;
  const r = await conn.execute(sql`select s.enabled or exists (select 1 from lms_subscriptions r
      where r.environment = s.environment and r.instance_id = s.instance_id and ${REVOCATION_SQL}) as on
    from lms_settings s where s.id = 1`).catch(() => null);
  const on = !!(r?.rows[0] as { on?: boolean } | undefined)?.on;
  enabledCache.set(tenantId, { enabled: on, at: Date.now() });
  return on;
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
