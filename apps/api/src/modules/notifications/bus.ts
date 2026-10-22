/**
 * The after-commit notification bus.
 *
 *   await notify(ev)   inside runInTx: queued on the request context; the outermost runInTx flushes the queue inside a
 *                      savepoint right before its commit (deliver.ts: rows + receipts, atomic with the business write;
 *                      a failing flush is logged and never rolls the business write back), and publishes to the live
 *                      hub only after the commit. A rollback drops the queue: nothing is stored, nothing is sent.
 *                      Outside a transaction (jobs, after an import): delivered and published at once.
 *   withNotificationsSuppressed(fn)   nothing is queued or delivered while fn runs (imports: their per-row hooks run
 *                      in savepoints, and one summary is sent at the end instead).
 *   notifyBadges(hint) menu badge counts may have changed (money, or attendance of some teachers' sessions): a
 *                      debounced `badges` hint after the commit, only to the streams of users who see that badge.
 *   afterCommit(fn)    run fn once the current transaction committed — a tenant runInTx() or a platform
 *                      runInPlatformTx(), the innermost one and every one around it — dropped on rollback; now when
 *                      there is none (core/tenancy/tenant-context.ts queueAfterCommit).
 *
 * Coalescing: more than COALESCE_OVER events of the same kind for the same audience in one transaction become one
 * summary notification (`params.count`, link /notifications) — a bulk edit never floods anyone's bell.
 */
import { Logger } from '@nestjs/common';
import { maybeCtx, queueAfterCommit, registerBeforeCommit, type NotifyState, type ReqCtx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { invalidateBadgeCache } from './badge-cache.js';
import { deliver, type Delivery, type NotifEvent } from './deliver.js';
import { mergeBadgeHints, notificationHub, type BadgeHint } from './hub.js';
import { pushStaffDelivered } from '../push/hooks.js';

const log = new Logger('Notifications');

/** More events than this of one kind + audience in one transaction are sent as one summary. */
export const COALESCE_OVER = 3;

type Pending = { t: 'event'; ev: NotifEvent; actorId: number | null };

function state(c: ReqCtx): NotifyState {
  c.notify ??= { pending: [], suppressed: 0, badges: false };
  return c.notify;
}

/** Inside withNotificationsSuppressed (nothing is sent). */
export function notificationsSuppressed(): boolean {
  return (maybeCtx()?.notify?.suppressed ?? 0) > 0;
}

/** The database's reason (drizzle wraps it in "Failed query: …" with the SQL), else the message. */
export const errText = (e: unknown): string => {
  const cause = (e as { cause?: unknown })?.cause;
  if (cause instanceof Error) return cause.message;
  return e instanceof Error ? e.message.split('\n')[0]! : String(e);
};

/** Publish deliveries of a center to the live hub (never throws). */
export function publish(tenantId: number, deliveries: readonly Delivery[]): void {
  if (!deliveries.length) return;
  try {
    notificationHub().publish(tenantId, deliveries);
  } catch (e) {
    log.warn(`publish failed: ${errText(e)}`);
  }
  // Phase 8 (P8-A3): the app's staff push — the STAFF_PUSH_KINDS among these receipts, after the commit (never throws)
  pushStaffDelivered(tenantId, deliveries);
}

/**
 * Send a notification: queued until the commit inside a transaction, delivered now outside one. Never throws (a
 * notification must not fail the operation that caused it); a no-op outside a center or while suppressed.
 */
export async function notify(events: NotifEvent | readonly NotifEvent[] | null | undefined): Promise<void> {
  const list = (Array.isArray(events) ? events : events ? [events] : []) as readonly NotifEvent[];
  const c = maybeCtx();
  if (!list.length || !c || c.kind !== 'tenant' || !c.db || !c.tenant) return;
  const s = state(c);
  if (s.suppressed > 0) return;
  for (const ev of list) {
    const actorId = ev.actorId !== undefined ? ev.actorId : (c.user?.id ?? null);
    if (c.tx) {
      s.pending.push({ t: 'event', ev, actorId } satisfies Pending);
      continue;
    }
    try {
      publish(c.tenant.id, await deliver(c.db, ev, actorId));
    } catch (e) {
      log.warn(`notification ${ev.kind} not delivered: ${errText(e)}`);
    }
  }
}

/** Notifications can be sent from here (a center context, not suppressed): producers skip their lookups otherwise. */
export function canNotify(): boolean {
  const c = maybeCtx();
  return !!c && c.kind === 'tenant' && !!c.db && !!c.tenant && (c.notify?.suppressed ?? 0) === 0;
}

/**
 * A badge hint after the commit (debounced by the hub): `money` for writes that change what students owe (to users
 * who may see balances), `attendance` with the teachers of the sessions written (to attendance:mark holders who see
 * those sessions).
 */
export function notifyBadges(hint: BadgeHint): void {
  const c = maybeCtx();
  if (!c || c.kind !== 'tenant' || !c.tenant) return;
  const s = state(c);
  if (s.suppressed > 0) return;
  if (c.tx) {
    s.badges = mergeBadgeHints(s.badges === false ? null : (s.badges as BadgeHint), hint);
    return;
  }
  sendBadges(c.tenant.id, hint);
}

function sendBadges(tenantId: number, hint: BadgeHint): void {
  invalidateBadgeCache(tenantId);
  notificationHub().badges(tenantId, hint);
}

/**
 * Run `fn` after the current transaction commits (dropped on rollback); right away outside a transaction. Platform
 * transactions (runInPlatformTx) have their own queue: a renderer purge or a worker wake-up queued there never fires
 * before that commit.
 */
export function afterCommit(fn: () => void): void {
  if (!queueAfterCommit(fn)) fn();
}

/** Nothing is queued or delivered while `fn` runs (nested calls count). */
export async function withNotificationsSuppressed<T>(fn: () => Promise<T>): Promise<T> {
  const c = maybeCtx();
  if (!c) return fn();
  const s = state(c);
  s.suppressed++;
  try {
    return await fn();
  } finally {
    s.suppressed--;
  }
}

const ids = (x: readonly unknown[] | undefined): string[] | null => (x?.length ? [...new Set(x.map(String))].sort() : null);

/**
 * The scope part of the coalescing key. When the scope names its teachers (`scope.teacherIds`, as every producer of
 * scoped events does: the session's and group's teachers), events about different sessions / groups of the SAME
 * teachers reach the same people and may merge; otherwise the session / group itself is part of the key.
 */
function scopeKey(a: NotifEvent['audience']): unknown {
  if (!a.scope) return null;
  const teachers = ids(a.scope.teacherIds);
  return teachers ?? [a.scope.groupId ?? null, a.scope.sessionId ?? null];
}

/** Stable key of an audience (coalescing groups events by kind + this); null = never merged (a dedupe key). */
function audienceKey(ev: NotifEvent, actorId: number | null): string | null {
  if (ev.dedupeKey) return null; // a once-only event (per session, group and day, date…) stays itself
  const a = ev.audience;
  return JSON.stringify([
    ids(a.perms), ids(a.userIds), ids(a.teacherIds), ids(a.roles), !!a.all, a.excludeActor !== false ? actorId : null, scopeKey(a),
    !!a.excludeTeacherLimited,
  ]);
}

/**
 * Merge runs: more than COALESCE_OVER events of one kind for one audience → one summary (`params.count`). The
 * summary keeps the kind, audience (scope reduced to the teachers it names) and actor; it has no dedupe key and links
 * to /notifications. Events with a dedupe key are never merged.
 */
export function coalesce(events: readonly { ev: NotifEvent; actorId: number | null }[]): { ev: NotifEvent; actorId: number | null }[] {
  const groups = new Map<string, { ev: NotifEvent; actorId: number | null }[]>();
  const out: { ev: NotifEvent; actorId: number | null }[] = [];
  for (const e of events) {
    const k = audienceKey(e.ev, e.actorId);
    if (k === null) {
      out.push(e);
      continue;
    }
    const key = `${e.ev.kind}|${k}`;
    const g = groups.get(key);
    if (g) g.push(e);
    else groups.set(key, [e]);
  }
  for (const g of groups.values()) {
    if (g.length <= COALESCE_OVER) {
      out.push(...g);
      continue;
    }
    const first = g[0]!;
    const { scope, ...audience } = first.ev.audience;
    const teachers = scope?.teacherIds?.length ? { scope: { teacherIds: scope.teacherIds } } : scope ? { scope } : {};
    out.push({
      actorId: first.actorId,
      ev: { kind: first.ev.kind, audience: { ...audience, ...teachers }, params: { count: g.length }, link: '/notifications', ref: { summary: true } },
    });
  }
  return out;
}

const isEvent = (p: Pending): p is Pending => p.t === 'event';

/**
 * Before-commit flushers (registered with the core):
 *  - deliveries: the queued events, coalesced, delivered on the core's savepoint (only when there are events: a
 *    transaction that queued none pays no savepoint); published after the commit;
 *  - hints: badge hints — no SQL, no savepoint — so they survive a failed delivery (afterCommit callbacks are the core's:
 *    queueAfterCommit, run after the commit like the flushers' callbacks).
 */
const deliveries = {
  hasDbWork: (c: ReqCtx): boolean => !!c.notify?.pending.some((p) => isEvent(p as Pending)),
  async flush(tx: TenantConn, c: ReqCtx): Promise<(() => void) | void> {
    const s = c.notify;
    const tenantId = c.tenant?.id;
    if (!s || tenantId == null) return;
    const pending = s.pending as Pending[];
    const events = coalesce(pending.filter(isEvent));
    s.pending = pending.filter((p) => !isEvent(p)); // taken: never delivered twice, even if this throws
    const delivered: Delivery[] = [];
    try {
      for (const e of events) delivered.push(...(await deliver(tx, e.ev, e.actorId)));
    } catch (e) {
      log.warn(`${events.length} notification(s) not delivered (the transaction goes on): ${errText(e)}`);
      throw e; // the core rolls back to its savepoint
    }
    if (delivered.length) return () => publish(tenantId, delivered);
  },
};

const hints = {
  hasDbWork: (): boolean => false,
  async flush(_tx: TenantConn, c: ReqCtx): Promise<(() => void) | void> {
    const s = c.notify;
    const tenantId = c.tenant?.id;
    if (!s || tenantId == null) return;
    const badges = s.badges === false ? null : (s.badges as BadgeHint);
    s.pending = [];
    s.badges = false;
    if (!badges) return;
    return () => sendBadges(tenantId, badges);
  },
};

registerBeforeCommit(deliveries);
registerBeforeCommit(hints);
