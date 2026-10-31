/**
 * The manager's list (docs/DESKTOP-OFFLINE-PLAN.md §4): what a PC sent that did not apply, and what applied but asks to be looked at. `pc:manage`,
 * the owner's and the admin's: a manager who already decides which PCs exist. Three ways out, each audited:
 *   «تطبيق» (`apply`, what did not apply): through the same transaction as any operation, with the manager's approval as the permission and the
 *     staff member still the one on the paper; a refusal comes back to the manager and the operation stays open. With a corrected `body` (its kind's
 *     schema) it goes through that same handler instead, in the operation's own shift, date and device; the PC's body stays on the row. This is how a
 *     student who is gone, a wrong delivery or a treasury to name gets fixed;
 *   «إغلاق» (`dismiss`, what did not apply; a note is required): nothing happens on the books, and the note says why. Money dismissed has no document:
 *     the count of its box posts the difference to 5209 once, and that stands. Entering it again online counts it twice: a corrected body is the way;
 *   «تمت المراجعة» (`acknowledge`, what applied): nothing changes.
 * The order: «تطبيق» of attendance and marks follows the PC's journal, so such a row shows the earliest one in its way (`blockedBy`). Money waits for
 * nothing, and nothing waits for it. `kind` narrows the list: `shift.count` is how a manager reads who counted what, and when.
 */
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { OFFLINE_ERRORS, OFFLINE_LIMITS, OFFLINE_NEVER_APPLY, type OfflineReason, type OfflineResolveRequest, type OfflineReviewPage, type OfflineReviewRow } from '@ecms/shared';
import { tableError } from '../../core/http/errors.js';
import { currentUser, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { auditLog, offlineOps, pcDevices, users } from '../../db/tenant.schema.js';
import { alias } from 'drizzle-orm/pg-core';
import { applyByManager, applyHeld, firstUnsettled, OFFLINE_ORDERED_KINDS, type OpRow } from './ops.js';

const staff = alias(users, 'staff');
const resolver = alias(users, 'resolver');

const selection = {
  op: offlineOps, deviceNo: pcDevices.deviceNo, deviceName: pcDevices.name, staffName: staff.name, resolvedByName: resolver.name,
};

const query = () => tdb().select(selection).from(offlineOps)
  .leftJoin(pcDevices, eq(pcDevices.id, offlineOps.deviceId))
  .leftJoin(staff, eq(staff.id, offlineOps.staffId))
  .leftJoin(resolver, eq(resolver.id, offlineOps.resolvedBy));

type Joined = { op: OpRow; deviceNo: number | null; deviceName: string | null; staffName: string | null; resolvedByName: string | null };

const dto = ({ op, deviceNo, deviceName, staffName, resolvedByName }: Joined, first: number | null): OfflineReviewRow => ({
  id: op.id, opId: op.opUuid, kind: op.kind, state: op.state, applied: op.applied, open: op.open, reason: op.reason ?? null, code: op.code, message: op.message,
  blockedBy: !op.applied && op.open && OFFLINE_ORDERED_KINDS.includes(op.kind) && first !== null && first < op.id && !OFFLINE_NEVER_APPLY.includes(op.reason as OfflineReason) ? first : null,
  offlineNo: op.offlineNo, deviceNo, deviceName, staffId: op.staffId, staffName, at: op.occurredAt.toISOString(), receivedAt: op.receivedAt.toISOString(),
  body: op.body, correctedBody: op.correctedBody ?? null, attribution: op.attribution ?? null, result: op.result ?? null, resolution: op.resolution ?? null, resolutionNote: op.resolutionNote, resolvedBy: resolvedByName,
  resolvedAt: op.resolvedAt?.toISOString() ?? null,
});

/** GET API.offline.review: newest first; `open` (default) what waits for a manager, else everything a PC sent; `kind`: only that kind. */
export async function reviewPage(q: { open: boolean; limit: number; before?: number | null; kind?: string | null }): Promise<OfflineReviewPage> {
  // a center back from a suspension settles what it held before anyone reads the list
  await applyHeld();
  const limit = Math.min(q.limit, OFFLINE_LIMITS.reviewPageMax);
  const list = await query()
    .where(and(q.open ? eq(offlineOps.open, true) : undefined, q.before ? lt(offlineOps.id, q.before) : undefined, q.kind ? eq(offlineOps.kind, q.kind) : undefined))
    .orderBy(desc(offlineOps.id)).limit(limit + 1);
  const [count] = await tdb().select({ n: sql<number>`count(*)::int` }).from(offlineOps).where(eq(offlineOps.open, true));
  const firsts = new Map<number, number | null>();
  for (const r of list) if (!firsts.has(r.op.deviceId)) firsts.set(r.op.deviceId, await firstUnsettled(r.op.deviceId));
  const rows = list.slice(0, limit).map((r) => dto(r, firsts.get(r.op.deviceId) ?? null));
  return { rows, next: list.length > limit ? rows[rows.length - 1]!.id : null, openCount: count?.n ?? 0 };
}

async function load(id: number): Promise<Joined> {
  const [r] = await query().where(eq(offlineOps.id, id)).limit(1);
  if (!r) throw tableError(OFFLINE_ERRORS, 'offline_review_not_found');
  return r;
}

/** GET API.offline.reviewOne(id) */
export async function reviewOne(id: number): Promise<OfflineReviewRow> {
  const r = await load(id);
  return dto(r, await firstUnsettled(r.op.deviceId));
}

/** POST API.offline.reviewResolve(id) */
export async function resolveReview(id: number, req: OfflineResolveRequest, ip: string | null): Promise<OfflineReviewRow> {
  const me = currentUser();
  const { op } = await load(id);
  const note = req.note?.trim() || null;
  if (!op.open) throw tableError(OFFLINE_ERRORS, 'offline_review_closed');
  if (req.body && req.action !== 'apply') throw tableError(OFFLINE_ERRORS, 'offline_body_invalid');
  if (req.action === 'apply') {
    if (op.applied) throw tableError(OFFLINE_ERRORS, 'offline_review_closed');
    await applyByManager(op, me, note, req.body ?? null);
  } else {
    if (req.action === 'dismiss') {
      if (op.applied) throw tableError(OFFLINE_ERRORS, 'offline_review_closed');
      if (!note) throw tableError(OFFLINE_ERRORS, 'offline_note_required');
    } else if (!op.applied) {
      // nothing to acknowledge on something that did not happen: it needs a decision
      throw tableError(OFFLINE_ERRORS, 'offline_review_closed');
    }
    await runInTx(async (tx) => {
      const done = await tx.update(offlineOps).set({
        open: false, state: op.applied ? op.state : 'resolved',
        // a manager's «تطبيق» stays what they did, once they have also looked at what it flagged
        resolution: req.action === 'dismiss' ? 'dismissed' : op.resolution === 'applied' ? 'applied' : 'acknowledged',
        resolutionNote: note ?? op.resolutionNote, resolvedBy: me.id, resolvedAt: new Date(),
      }).where(and(eq(offlineOps.id, id), eq(offlineOps.open, true), req.action === 'dismiss' ? eq(offlineOps.applied, false) : undefined)).returning({ id: offlineOps.id });
      if (!done.length) throw tableError(OFFLINE_ERRORS, 'offline_review_closed');
    });
  }
  await tdb().insert(auditLog).values({
    userId: me.id, model: 'offline-op', recordId: id, action: req.action, ip,
    changes: { opId: op.opUuid, kind: op.kind, reason: op.reason, note, attribution: op.attribution, ...(req.body ? { correctedBody: req.body } : {}) },
  });
  return reviewOne(id);
}
