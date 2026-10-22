/**
 * The push seams the producers call (P8-A3; docs/PHASE8-APPS-PLAN.md §2.9). PushModule registers the implementation at
 * start; without it (a spec that does not load PushModule, or a process without the app) every call is a no-op with no
 * query. Each producer's call is ONE line in its own file (CONTRACTS «Phase 8 — P8-A3»), so this file imports nothing
 * of them (no cycle):
 *
 *   pushStaffDelivered(tenantId, deliveries)   modules/notifications/bus.ts publish(): every notification delivery of a
 *                       center passes there after its commit (notify(), the digests, the jobs' deliver() + publish()). Sync,
 *                       never throws: the work runs after it returns (only the STAFF_PUSH_KINDS, only while `apps.push`
 *                       is on for the center — a cached read first, no tenant query otherwise).
 *   portalPushEvent(tx, event)                 the portal producers (attendance, the kiosk, the marks publish, the session
 *                       hooks, the payments), INSIDE their transaction: the `portal_notifications`
 *                       rows and the outbox rows in a SAVEPOINT of it — a failure is rolled back alone and logged, never
 *                       thrown into the business write. A no-op unless `apps.push` is on for the center (cached read).
 *   portalPushAbsences(db, tenant)             the attendance sweep (every 5 minutes): the absences now due (portal-events.ts).
 */
import { Logger } from '@nestjs/common';
import type { PortalNotifParams, PortalPushKind } from '@ecms/shared';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import type { Delivery } from '../notifications/deliver.js';
import type { SessionSnapshot } from '../notifications/events.js';

/** The `late` push waits this long after the mark (a correction within it is re-checked at send). */
export const LATE_PUSH_DELAY_MS = 5 * 60_000;

const log = new Logger('Push');

/** One portal event: about these students (each gets its followers' rows), with ids and dates only. */
export interface PortalPushEvent {
  kind: PortalPushKind;
  studentIds: readonly number[];
  params: PortalNotifParams;
  /** the event's identity (`<kind>:<…ids>`): with the student it is the row's dedupe key — a producer that runs twice writes once */
  key: string;
  /** when the push is due (default now; `attendance.late` mark + 5 min); the portal's quiet hours apply on top */
  dueAt?: Date;
  /** the center (default: the request's) */
  tenant?: Pick<TenantRecord, 'id' | 'access'> | null;
}

export interface PushHooks {
  staffDelivered(tenantId: number, deliveries: readonly Delivery[]): Promise<void>;
  portalEvent(tx: TenantConn, tenant: Pick<TenantRecord, 'id' | 'access'>, event: PortalPushEvent): Promise<void>;
  /** the attendance sweep's absences of a center (portal-events.ts portalAbsencesDue) */
  absencesDue(db: TenantConn, tenant: TenantRecord): Promise<void>;
  /** cheap check before any savepoint: is push on for this center? (cached ≤ 60 s) */
  pushOn(tenantId: number): Promise<boolean>;
}

/** The kinds whose students the producer names (the others find theirs: a session's members, an exam's results). */
const GIVEN_STUDENTS: ReadonlySet<PortalPushKind> = new Set(['attendance.absent', 'attendance.late', 'attendance.arrived', 'payment.recorded']);

let hooks: PushHooks | null = null;
/** PushModule's registration (null = none). */
export function registerPushHooks(h: PushHooks | null): void {
  hooks = h;
}

/** bus.ts publish(): the staff deliveries after their commit (see the module comment). */
export function pushStaffDelivered(tenantId: number, deliveries: readonly Delivery[]): void {
  const h = hooks;
  if (!h || !deliveries.length) return;
  void h.staffDelivered(tenantId, deliveries).catch((e: unknown) => {
    log.warn({ msg: 'staff push not queued', err: e instanceof Error ? e.message.split('\n')[0] : String(e) });
  });
}

/**
 * A portal producer's event, inside its transaction (see the module comment); null = nothing to tell. The students are
 * narrowed by kind (portal-events.ts eventStudents: a session's members, an exam's results, the late ones…), so a
 * producer may pass [] where the kind finds them. Never throws.
 */
export async function portalPushEvent(tx: TenantConn, event: PortalPushEvent | null): Promise<void> {
  const h = hooks;
  if (!h || !event) return;
  // kinds about the students the producer names: none named, nothing to do (no read at all)
  if (!event.studentIds.length && GIVEN_STUDENTS.has(event.kind)) return;
  const tenant = event.tenant ?? maybeCtx()?.tenant ?? null;
  if (!tenant) return;
  try {
    if (!(await h.pushOn(tenant.id))) return;
    await tx.transaction(async (sp) => {
      await h.portalEvent(sp as unknown as TenantConn, tenant, event);
    });
  } catch (e) {
    log.warn({ msg: 'portal push not queued', kind: event.kind, err: e instanceof Error ? e.message.split('\n')[0] : String(e) });
  }
}

/** The attendance sweep (attendance-sweep.job.ts sweepCenter): the portal's `attendance.absent` events now due. Never throws. */
export async function portalPushAbsences(db: TenantConn, tenant: TenantRecord): Promise<void> {
  const h = hooks;
  if (!h) return;
  try {
    if (!(await h.pushOn(tenant.id))) return;
    await h.absencesDue(db, tenant);
  } catch (e) {
    log.warn({ msg: 'portal absences not queued', err: e instanceof Error ? e.message.split('\n')[0] : String(e) });
  }
}

/**
 * A session edit (modules/groups/session-hooks.ts afterUpdate) as a portal event: cancelled (it was not) → the group's
 * members are told `session.cancelled`; moved (its date or start, and not cancelled) → `session.moved` with `from` / `to`
 * (Cairo local `YYYY-MM-DDTHH:MM`) and `date` = the planned day; anything else (a substitute teacher, a note) → null.
 */
export function portalSessionChange(old: SessionSnapshot, now: SessionSnapshot): PortalPushEvent | null {
  const cancelled = now.state === 'cancelled' && old.state !== 'cancelled';
  const moved = !cancelled && now.state !== 'cancelled' && (now.date !== old.date || now.startTime !== old.startTime);
  const at = (s: SessionSnapshot) => `${s.date}T${s.startTime.slice(0, 5)}`;
  if (cancelled) {
    return { kind: 'session.cancelled', studentIds: [], params: { sessionId: now.id, groupId: now.groupId, date: now.date }, key: `session.cancelled:${now.id}` };
  }
  if (moved) {
    return {
      kind: 'session.moved', studentIds: [], params: { sessionId: now.id, groupId: now.groupId, date: old.date, from: at(old), to: at(now) },
      key: `session.moved:${now.id}:${at(now)}`,
    };
  }
  return null;
}
