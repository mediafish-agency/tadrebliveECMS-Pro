/**
 * What a PC sends back (docs/DESKTOP-OFFLINE-PLAN.md §4): its journal, in order, one transaction per operation. Money and goods already moved
 * at the desk, so nothing is ever discarded: an operation is `applied`, or kept for a manager (`review`), or kept until a suspended center
 * returns (`held`). The operation's UUID is the key: a replay answers from its row, and never runs twice.
 *   The order of the checks, and where each lands (never applied unless it says so):
 *     the same UUID with another body → review (uuid_body_mismatch);
 *     a revoked PC → review (pc_revoked); another epoch → review (epoch_mismatch, and never appliable: the ids may name nothing);
 *     an unknown kind, a newer shape or a body that does not parse → review (unknown_kind, invalid_body: kept for the next release to read);
 *     a time ahead of the server by more than the skew allowed → review (clock_future), within it → the server's time;
 *     a staff member gone or inactive → review (staff_removed); no PIN, or no valid proof it was entered → review (attribution_failed);
 *     what an attendance PC may not send → review (pc_profile); without the permission now → review (no_permission);
 *     a suspended center → held, applied by the first call after it returns;
 *     applied through the ordinary services (handlers.ts). A refusal of theirs → review (refused, with their code).
 * Only a passing failure of the server (a deadlock, a lost connection, a 503) answers `retry`: nothing was recorded, and the call stops there so
 * the order holds. A failure that would repeat goes to review, or one bad operation would hold up a PC's cash records for ever.
 *   The order: held operations are settled before anything new (a call with more left, or that met a passing failure, applies nothing new); a
 *   manager's «تطبيق» follows the PC's order (offline_out_of_order); what waits for a shift goes through by itself once that shift is settled.
 */
import { createHash } from 'node:crypto';
import { HttpException, Logger } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, lt, notInArray, sql } from 'drizzle-orm';
import {
  cairoToday, OFFLINE_ATTENDANCE_KINDS, OFFLINE_ERRORS, OFFLINE_LIMITS, OFFLINE_NEVER_APPLY, OFFLINE_OP_KINDS, OFFLINE_OP_VERSION,
  type OfflineBatchRequest, type OfflineBatchResponse, type OfflineOp, type OfflineOpKind, type OfflineOpResult, type OfflineOpState, type OfflineReason,
} from '@ecms/shared';
import { TenantAccounts } from '../../auth/accounts.js';
import { tableError } from '../../core/http/errors.js';
import { ctx, currentTenant, runInTx, tdb, type AuthUser, type OfflineCtx } from '../../core/tenancy/tenant-context.js';
import { offlineOps, type pcDevices, staffPins, users } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { currentEpoch } from './epoch.js';
import { ReviewSignal, handlerFor, mayRun, type Handler } from './handlers.js';
import { proofMatches } from './pins.js';

const log = new Logger('OfflineOps');

type PcRow = typeof pcDevices.$inferSelect;
export type OpRow = typeof offlineOps.$inferSelect;

/** Keys sorted at every level: what the PC wrote and what JSON carried read the same. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => [k, canonical(x)]));
  }
  return v;
}

/** What an operation is, whoever signs it: every field but its id and its proof, keys sorted at every level. */
export function opHash(op: OfflineOp): string {
  const { id: _id, proof: _proof, ...rest } = op;
  return createHash('sha256').update(JSON.stringify(canonical({ ...rest, no: rest.no ?? null })), 'utf8').digest('hex');
}

const toResult = (r: OpRow): OfflineOpResult => ({
  id: r.opUuid,
  state: r.state,
  applied: r.applied,
  reason: r.reason ?? null,
  code: r.code ?? null,
  result: r.result ?? null,
});

interface Times {
  clientAt: Date;
  occurredAt: Date;
  /** ahead of the server by more than the skew allowed */
  future: boolean;
}

function timesOf(op: OfflineOp, now: Date): Times {
  const clientAt = new Date(op.at);
  const corrected = clientAt.getTime() + op.offsetMs;
  const future = corrected > now.getTime() + OFFLINE_LIMITS.clockSkewMs;
  return { clientAt, future, occurredAt: new Date(Math.min(corrected, now.getTime())) };
}

const rowValues = (device: PcRow, epoch: string, op: OfflineOp, times: Times, hash: string) => ({
  opUuid: op.id, bodyHash: hash, deviceId: device.id, v: op.v, kind: op.kind, epoch, staffId: op.staffId, clientAt: times.clientAt, offsetMs: op.offsetMs,
  occurredAt: times.occurredAt, offlineNo: op.no ?? null, body: op.body,
});

/** Keep it without applying it. The conflict target makes a concurrent call of the same operation one row. */
async function keep(
  device: PcRow, epoch: string, op: OfflineOp, times: Times, hash: string, state: OfflineOpState, reason: OfflineReason | null,
  detail: { code?: string | null; message?: string | null; conflictOf?: number | null } = {},
): Promise<OfflineOpResult> {
  return runInTx(async (tx) => {
    const [row] = await tx.insert(offlineOps).values({
      ...rowValues(device, epoch, op, times, hash), state, reason, open: state === 'review', code: detail.code ?? null, message: detail.message ?? null,
      conflictOf: detail.conflictOf ?? null,
    }).onConflictDoNothing().returning();
    if (row) return toResult(row);
    const [again] = await tx.select().from(offlineOps).where(and(eq(offlineOps.opUuid, op.id), isNull(offlineOps.conflictOf))).limit(1);
    return toResult(again!);
  });
}

/** What pg and its pool throw with no `.code` when the connection is lost or none can be had. */
const PASSING_MESSAGES = /connection terminated|timeout exceeded when trying to connect|client has encountered a connection error|terminating connection|server closed the connection|connection ended unexpectedly|the database system is (starting up|shutting down)/i;

export function isTransient(e: unknown): boolean {
  if (e instanceof HttpException) return e.getStatus() >= 500;
  // the driver wraps what the server said: look at every level
  for (let cur = e as { cause?: unknown; code?: unknown; message?: unknown } | undefined, depth = 0; cur && depth < 5; cur = cur.cause as typeof cur, depth++) {
    const c = typeof cur.code === 'string' ? cur.code : '';
    // serialization and deadlock, lock not available, statement timeout and shutdown, out of resources, connection problems
    if (/^(40|53|57|58|08)/.test(c) || c === '55P03' || ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE'].includes(c)) return true;
    if (!c && typeof cur.message === 'string' && PASSING_MESSAGES.test(cur.message)) return true;
  }
  return false;
}

function refusalOf(e: unknown): { reason: OfflineReason; code: string; message: string | null } {
  if (e instanceof ReviewSignal) return { reason: e.reason, code: e.code, message: e.message };
  if (e instanceof HttpException) {
    const r = e.getResponse() as { code?: string; message?: { ar?: string } | string };
    const message = typeof r.message === 'string' ? r.message : r.message?.ar ?? null;
    return { reason: 'refused', code: r.code ?? `http_${e.getStatus()}`, message };
  }
  const pgCode = (((e as { cause?: unknown })?.cause ?? e) as { code?: string })?.code;
  return { reason: 'refused', code: pgCode ? `db_${pgCode}` : 'server_error', message: e instanceof Error ? e.message.slice(0, 300) : null };
}

/** The staff member an operation names, for a manager's «تطبيق»: whatever their state now, with the manager's approval as the permission. */
async function operatorForManager(staffId: number, manager: AuthUser): Promise<AuthUser> {
  const [u] = await tdb().select({ id: users.id, name: users.name, isOwner: users.isOwner, teacherId: users.teacherId, tokenVersion: users.tokenVersion })
    .from(users).where(eq(users.id, staffId)).limit(1);
  if (!u) return { ...manager, teacherId: null };
  return { id: u.id, name: u.name, kind: 'tenant', isOwner: u.isOwner, roles: [], perms: new Set(['*']), teacherId: null, tokenVersion: u.tokenVersion };
}

interface ApplyInput {
  manager: AuthUser | null;
  deviceId: number;
  op: { id: string; kind: OfflineOpKind; v: number; no: string | null };
  occurredAt: Date;
  body: unknown;
  handler: Handler;
  user: AuthUser;
  ip: string | null;
  /** runs in the operation's transaction after its handler: writes the row that says it was applied */
  record: (tx: TenantConn, done: { result: Record<string, unknown>; recordModel: string | null; recordId: number | null; flags: readonly string[] }) => Promise<OpRow>;
  /** a concurrent call applied it first */
  already: (tx: TenantConn) => Promise<OpRow | null>;
}

/** One operation's transaction: the ordinary services under ReqCtx.offline, then its row. All of it or none. */
async function applyInTx(a: ApplyInput): Promise<OpRow> {
  const c = ctx();
  const callerUser = c.user;
  const off: OfflineCtx = { deviceId: a.deviceId, at: a.occurredAt, date: cairoToday(a.occurredAt), no: a.op.no, sessionId: null, flags: [] };
  c.user = a.user;
  c.offline = off;
  try {
    return await runInTx(async (tx) => {
      await tx.execute(sql`select set_config('ecms.device_id', ${String(a.deviceId)}, true)`);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('offline-op'), hashtext(${a.op.id}))`);
      const prev = await a.already(tx);
      if (prev) return prev;
      const out = await a.handler(tx, a.body, { off, user: a.user, ip: a.ip, opId: a.op.id, manager: a.manager });
      return a.record(tx, { result: out.result, recordModel: out.recordModel ?? null, recordId: out.recordId ?? null, flags: off.flags });
    });
  } finally {
    // a manager's request stays theirs: the request log names them
    c.user = callerUser;
    c.offline = undefined;
  }
}

/** One operation of a batch (the order of the checks: the file comment). */
async function processOne(device: PcRow, epoch: string, currentEpochNow: string, op: OfflineOp, ip: string | null, suspended: boolean): Promise<OfflineOpResult> {
  const hash = opHash(op);
  const now = new Date();
  const times = timesOf(op, now);

  const [known] = await tdb().select().from(offlineOps).where(and(eq(offlineOps.opUuid, op.id), isNull(offlineOps.conflictOf))).limit(1);
  if (known) {
    if (known.bodyHash === hash) return toResult(known);
    // never applied, whatever happens to the first one
    const [c] = await tdb().insert(offlineOps).values({
      ...rowValues(device, epoch, op, times, hash), conflictOf: known.id, state: 'review', open: true, reason: 'uuid_body_mismatch',
    }).onConflictDoNothing().returning();
    if (c) return toResult(c);
    const [again] = await tdb().select().from(offlineOps).where(and(eq(offlineOps.opUuid, op.id), eq(offlineOps.bodyHash, hash))).limit(1);
    return toResult(again!);
  }

  if (device.revokedAt) return keep(device, epoch, op, times, hash, 'review', 'pc_revoked');
  if (epoch !== currentEpochNow) return keep(device, epoch, op, times, hash, 'review', 'epoch_mismatch');
  if (!(OFFLINE_OP_KINDS as readonly string[]).includes(op.kind) || op.v > OFFLINE_OP_VERSION) return keep(device, epoch, op, times, hash, 'review', 'unknown_kind');
  const kind = op.kind as OfflineOpKind;
  const handler = handlerFor(kind);
  const parsed = handler.schema.safeParse(op.body);
  if (!parsed.success) return keep(device, epoch, op, times, hash, 'review', 'invalid_body', { message: parsed.error.issues[0]?.message ?? null });
  if (times.future) return keep(device, epoch, op, times, hash, 'review', 'clock_future');

  const user = await new TenantAccounts(tdb(), currentTenant()).loadAuthUser(op.staffId);
  if (!user) return keep(device, epoch, op, times, hash, 'review', 'staff_removed');
  const [pin] = await tdb().select({ verifier: staffPins.verifier }).from(staffPins).where(eq(staffPins.userId, op.staffId)).limit(1);
  const refusedProof = !pin ? 'pin_missing' : !op.proof ? 'pin_proof_missing' : proofMatches(pin.verifier, op.id, hash, op.proof) ? null : 'pin_proof_invalid';
  if (refusedProof) return keep(device, epoch, op, times, hash, 'review', 'attribution_failed', { code: refusedProof });
  if (device.profile === 'attendance' && !OFFLINE_ATTENDANCE_KINDS.includes(kind)) return keep(device, epoch, op, times, hash, 'review', 'pc_profile');
  if (!mayRun(kind, user, parsed.data)) return keep(device, epoch, op, times, hash, 'review', 'no_permission');
  if (suspended) return keep(device, epoch, op, times, hash, 'held', null);

  const row = await applyNew(device, epoch, op, times, hash, kind, handler.run, parsed.data, user, ip);
  return row;
}

async function applyNew(
  device: PcRow, epoch: string, op: OfflineOp, times: Times, hash: string, kind: OfflineOpKind, run: Handler, body: unknown, user: AuthUser, ip: string | null,
): Promise<OfflineOpResult> {
  try {
    const row = await applyInTx({
      manager: null, deviceId: device.id, op: { id: op.id, kind, v: op.v, no: op.no ?? null }, occurredAt: times.occurredAt, body, handler: run, user, ip,
      already: async (tx) => (await tx.select().from(offlineOps).where(and(eq(offlineOps.opUuid, op.id), isNull(offlineOps.conflictOf))).limit(1))[0] ?? null,
      record: async (tx, done) => (await tx.insert(offlineOps).values({
        ...rowValues(device, epoch, op, times, hash), state: 'applied', applied: true, open: done.flags.length > 0, reason: (done.flags[0] as OfflineReason | undefined) ?? null,
        result: { ...done.result, ...(done.flags.length > 1 ? { flags: done.flags } : {}) }, recordModel: done.recordModel, recordId: done.recordId,
      }).returning())[0]!,
    });
    return toResult(row);
  } catch (e) {
    if (isTransient(e)) {
      log.warn({ msg: 'offline operation: try again', op: op.id, kind, err: e instanceof Error ? e.message : String(e) });
      return { id: op.id, state: 'retry', applied: false, reason: null, code: null, result: null };
    }
    const r = refusalOf(e);
    if (r.code === 'server_error' || r.code.startsWith('db_')) log.error({ msg: 'offline operation: failed for good, kept for review', op: op.id, kind, code: r.code, err: r.message });
    return keep(device, epoch, op, times, hash, 'review', r.reason, { code: r.code, message: r.message });
  }
}

/**
 * Operations kept while the center was suspended: applied now, oldest first, or on to review as any other would. At most `limit` a call, so a
 * request stays bounded. True when none is left: anything else means the order is not settled yet.
 */
export async function applyHeld(limit: number = OFFLINE_LIMITS.heldPerCall): Promise<boolean> {
  const held = await tdb().select().from(offlineOps).where(eq(offlineOps.state, 'held')).orderBy(asc(offlineOps.id)).limit(limit + 1);
  for (const row of held.slice(0, limit)) {
    try {
      await settleRow(row, null);
    } catch (e) {
      // a passing failure: it stays held, and the next call tries again
      if (!isTransient(e)) throw e;
      log.warn({ msg: 'held offline operation: try again', op: row.opUuid, err: e instanceof Error ? e.message : String(e) });
      return false;
    }
  }
  return held.length <= limit;
}

/** What is in the way of `row`: the earliest of its PC's operations before it still waiting for a decision. What can never apply only needs a note. */
export async function firstUnsettled(deviceId: number, before?: number): Promise<number | null> {
  const [r] = await tdb().select({ id: offlineOps.id }).from(offlineOps).where(and(
    eq(offlineOps.deviceId, deviceId), isNull(offlineOps.conflictOf), eq(offlineOps.applied, false), inArray(offlineOps.state, ['review', 'held']),
    notInArray(sql`coalesce(${offlineOps.reason}, '')`, [...OFFLINE_NEVER_APPLY]), before ? lt(offlineOps.id, before) : undefined,
  )).orderBy(asc(offlineOps.id)).limit(1);
  return r?.id ?? null;
}

/**
 * A shift's operation was settled: what was waiting for it runs now, in order, as it would have. Whatever is still refused stays in review with
 * its new reason. A passing failure leaves it for a manager's next look: the list still shows it.
 */
export async function retryWaiting(shiftOp: string): Promise<void> {
  const waiting = await tdb().select().from(offlineOps).where(and(
    isNull(offlineOps.conflictOf), eq(offlineOps.applied, false), eq(offlineOps.state, 'review'), inArray(offlineOps.reason, ['shift_pending', 'shift_unsettled']),
    sql`${offlineOps.body} ->> 'shiftOp' = ${shiftOp}`,
  )).orderBy(asc(offlineOps.id));
  for (const row of waiting) {
    try {
      await settleRow(row, null);
    } catch (e) {
      if (!isTransient(e)) throw e;
      log.warn({ msg: 'waiting offline operation: try again', op: row.opUuid, err: e instanceof Error ? e.message : String(e) });
      return;
    }
  }
}

/**
 * A row already on record (held, or a manager's «تطبيق»): through the same transaction as a new one. `manager` set: their approval stands
 * in for the checks, and the staff member stays the one on the paper. Errors of a held row move it to review; a manager's come back to them.
 */
async function settleRow(row: OpRow, manager: { user: AuthUser; note: string | null } | null): Promise<OpRow> {
  const kind = row.kind as OfflineOpKind;
  const handler = handlerFor(kind);
  const parsed = handler.schema.safeParse(row.body);
  if (!parsed.success) {
    if (manager) throw tableError(OFFLINE_ERRORS, 'offline_never_apply');
    return (await tdb().update(offlineOps).set({ state: 'review', open: true, reason: 'invalid_body' }).where(eq(offlineOps.id, row.id)).returning())[0]!;
  }
  const user = manager
    ? await operatorForManager(row.staffId, manager.user)
    : await new TenantAccounts(tdb(), currentTenant()).loadAuthUser(row.staffId);
  if (!user) return (await tdb().update(offlineOps).set({ state: 'review', open: true, reason: 'staff_removed' }).where(eq(offlineOps.id, row.id)).returning())[0]!;
  if (!manager && !mayRun(kind, user, parsed.data)) return (await tdb().update(offlineOps).set({ state: 'review', open: true, reason: 'no_permission' }).where(eq(offlineOps.id, row.id)).returning())[0]!;
  try {
    return await applyInTx({
      manager: manager?.user ?? null, deviceId: row.deviceId, op: { id: row.opUuid, kind, v: row.v, no: row.offlineNo }, occurredAt: row.occurredAt, body: parsed.data, handler: handler.run, user, ip: null,
      // the row's own lock: of two managers at once, the second finds it settled
      already: async (tx) => {
        const [now] = await tx.select().from(offlineOps).where(eq(offlineOps.id, row.id)).for('update').limit(1);
        return now && (now.applied || (now.state !== 'held' && now.state !== 'review')) ? now : null;
      },
      // a manager's decision does not silence what the operation found: what it flagged stays open for them to look at
      record: async (tx, done) => (await tx.update(offlineOps).set({
        applied: true, open: done.flags.length > 0, reason: (done.flags[0] as OfflineReason | undefined) ?? null, code: null, message: null,
        result: { ...done.result, ...(done.flags.length > 1 ? { flags: done.flags } : {}) }, recordModel: done.recordModel, recordId: done.recordId,
        ...(manager
          ? { state: 'resolved' as const, resolution: 'applied' as const, resolutionNote: manager.note, resolvedBy: manager.user.id, resolvedAt: new Date() }
          : { state: 'applied' as const }),
      }).where(eq(offlineOps.id, row.id)).returning())[0]!,
    });
  } catch (e) {
    if (isTransient(e)) throw e;
    if (manager) {
      if (e instanceof ReviewSignal) throw e.code === 'offline_shift_unsettled' ? tableError(OFFLINE_ERRORS, 'offline_shift_unsettled') : tableError(OFFLINE_ERRORS, 'offline_server_refused', { reason: e.reason, code: e.code });
      throw e;
    }
    const r = refusalOf(e);
    return (await tdb().update(offlineOps).set({ state: 'review', open: true, reason: r.reason, code: r.code, message: r.message }).where(eq(offlineOps.id, row.id)).returning())[0]!;
  }
}

/** A manager's «تطبيق»: not for what can never be applied. */
export async function applyByManager(row: OpRow, manager: AuthUser, note: string | null): Promise<OpRow> {
  if (OFFLINE_NEVER_APPLY.includes(row.reason as OfflineReason) || !(OFFLINE_OP_KINDS as readonly string[]).includes(row.kind)) throw tableError(OFFLINE_ERRORS, 'offline_never_apply');
  const before = await firstUnsettled(row.deviceId, row.id);
  if (before) throw tableError(OFFLINE_ERRORS, 'offline_out_of_order', { blockedBy: before });
  return settleRow(row, { user: manager, note });
}

/** POST API.offline.ops: in order, stopping at the first `retry`. */
export async function processBatch(device: PcRow, batch: OfflineBatchRequest, ip: string | null): Promise<OfflineBatchResponse> {
  // a stolen token's reach: it can leave only so many rows for a manager to read. The PC keeps its journal, and approving it again sends them
  if (device.revokedAt) {
    const [kept] = await tdb().select({ n: sql<number>`count(*)::int` }).from(offlineOps).where(and(eq(offlineOps.deviceId, device.id), eq(offlineOps.reason, 'pc_revoked')));
    if ((kept?.n ?? 0) >= OFFLINE_LIMITS.revokedKeepMax) throw tableError(OFFLINE_ERRORS, 'offline_revoked_full');
  }
  const suspended = currentTenant().status === 'suspended';
  if (!suspended && !(await applyHeld())) {
    return { results: [{ id: batch.ops[0]!.id, state: 'retry', applied: false, reason: null, code: null, result: null }], serverTime: new Date().toISOString() };
  }
  const epochNow = await currentEpoch();
  const results: OfflineOpResult[] = [];
  for (const op of batch.ops) {
    const r = await processOne(device, batch.epoch, epochNow, op, ip, suspended);
    results.push(r);
    if (r.state === 'retry') break;
  }
  return { results, serverTime: new Date().toISOString() };
}
