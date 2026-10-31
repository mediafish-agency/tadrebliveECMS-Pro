/**
 * One handler per kind of operation (docs/DESKTOP-OFFLINE-PLAN.md §4). Each only says which ordinary service to call: the money, the stock, the
 * attendance and the shifts stay theirs. ReqCtx.offline (ops.ts) is what makes those services take the operation's date, time and shift, so
 * there is no second copy of any rule here. What a service refuses goes to review, with its own code.
 */
import { sql } from 'drizzle-orm';
import { z, type ZodType } from 'zod';
import {
  canApproveExpense, canCreateExpense, canCreateIncome, canPostJournal, canSellBooks, canSellPaidBooks, canTransferCash, canUseShift,
  isTeacherLimited, OfflineShiftRefSchema, round2, type OfflineOpKind, type OfflineReason,
} from '@ecms/shared';
import { createExpense, createIncome, createTransfer, type CashActor } from '../../accounting/cash-docs.js';
import { ExpenseSchema, IncomeSchema, ShiftCloseSchema, ShiftOpenSchema, TransferSchema } from '../../accounting/accounting.schemas.js';
import { accountBalance, closeShift, openShift, takenInShift } from '../../accounting/shifts.js';
import { apiError } from '../../core/http/errors.js';
import type { AuthUser, OfflineCtx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { CheckoutSchema, DeliverSchema } from '../../inventory/inventory.schemas.js';
import { checkout, deliverOrder } from '../../inventory/sales.js';
import { checkInStudent, saveStudentMarks } from '../attendance/attendance.service.js';
import { CheckInSchema, StudentMarksSchema } from '../attendance/attendance.controller.js';
import { CollectPaymentSchema } from '../billing/billing.schemas.js';
import { collectPayment } from '../billing/payments.js';
import { one, pgArray, rows, toIso } from '../billing/sql.js';
import { generateSessions } from '../groups/sessions.js';
import { SaveExamResultsSchema } from '../marks/exams.schemas.js';
import { saveExamResults } from '../marks/exams.service.js';

/** Not applied, with a reason of its own (a refusal of a service needs none: its HTTP error says it). */
export class ReviewSignal extends Error {
  constructor(readonly reason: OfflineReason, readonly code: string, message: string | null = null) {
    super(message ?? code);
  }
}

export interface HandlerEnv {
  off: OfflineCtx;
  user: AuthUser;
  ip: string | null;
  opId: string;
  /** a manager's «تطبيق»: their decision stands in for the rules that send an operation to review */
  manager: AuthUser | null;
}

export interface HandlerResult {
  result: Record<string, unknown>;
  recordModel?: string;
  recordId?: number;
}

export type Handler = (tx: TenantConn, body: unknown, env: HandlerEnv) => Promise<HandlerResult>;

const id = z.number().int().positive();
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/);

/** A session as the PC knows it: its id, or (a day the snapshot had not generated) its group, date and start. */
const SessionRefSchema = z.object({ sessionId: id.nullish(), groupId: id.nullish(), date: ymd.nullish(), startTime: hhmm.nullish() })
  .refine((r) => !!r.sessionId || !!r.groupId, { message: 'a session or a group' });

/** The key an operation's document carries, so the service's own replay rule agrees with ours. */
const docKey = (env: HandlerEnv): string => `off:${env.opId}`;
const who = (env: HandlerEnv) => ({ userId: env.user.id, ip: env.ip });
/**
 * Who a cash document acts as. `moneyOut`: an offline expense approves nothing by itself, whatever its recorder may do online, and works from their
 * own shift (it stays `pending`, its cash the recorder's advance, until someone approves it). A manager's «تطبيق» is that approval, in their name.
 */
const cashActor = (env: HandlerEnv, moneyOut = false): CashActor => (env.manager
  ? { userId: env.user.id, ip: env.ip, canApprove: true, canTransfer: true, approvedBy: env.manager.id }
  : { userId: env.user.id, ip: env.ip, canApprove: !moneyOut && canApproveExpense(env.user), canTransfer: !moneyOut && canTransferCash(env.user), atPos: true });
const scope = (u: AuthUser): number | null => (isTeacherLimited(u) ? u.teacherId ?? -1 : null);

interface ShiftOpenRow {
  id: number | null;
  applied: boolean;
  resolution: string | null;
}

const shiftOpenRow = (tx: TenantConn, shiftOp: string) => one<ShiftOpenRow>(tx, sql`
  select record_id as id, applied, resolution from offline_ops where op_uuid = ${shiftOp} and kind = 'shift.open' and conflict_of is null limit 1`);

interface ShiftRef {
  shiftOp?: string | null;
  shiftId?: number | null;
}

const noShiftRef = <T extends ShiftRef>({ shiftOp: _op, shiftId: _id, ...req }: T): Omit<T, 'shiftOp' | 'shiftId'> => req;

const bothNamed = (): ReviewSignal => new ReviewSignal('refused', 'shift_ref_both');

/**
 * The cash of this operation belongs to the shift the PC recorded it in, named by its `shift.open` (`shiftOp`):
 *   that shift is on record and has not closed → it is bound to it (FOR SHARE: a close waits for it). A `shift.open` that found a shift already open
 *     on its drawer named that one, so this is that shift, whoever's it is: it is the same box;
 *   the shift is waiting for a manager, or nobody has heard of it → the cash waits too (shift_pending): nothing posts until the shift is settled;
 *   the shift has closed → review (shift_closed), because a closed shift never receives cash and its count may hold this money already;
 *   a manager dismissed the shift, or a manager applies this one past the last two → the method's treasury, and flagged.
 * Named by its id (`shiftId`, a shift the snapshot said was open): it must be open and the operation's user's, or it waits; closed is as above. A
 * manager's decision binds it to what is not closed, and flags another user's.
 * Naming neither, cash follows the rule online uses (bindByTime). `cash`: this operation takes money at the desk; other money has no shift to find.
 */
async function bindShift(tx: TenantConn, ref: ShiftRef, env: HandlerEnv, cash = true): Promise<void> {
  if (ref.shiftOp && ref.shiftId) throw bothNamed();
  if (ref.shiftId) return bindById(tx, ref.shiftId, env);
  if (!ref.shiftOp) return cash ? bindByTime(tx, env) : undefined;
  const s = await shiftOpenRow(tx, ref.shiftOp);
  if (s?.applied && s.id) {
    const shift = await one<{ state: string }>(tx, sql`select state from cash_sessions where id = ${s.id} for share`);
    if (shift?.state === 'offline' || shift?.state === 'open') {
      env.off.sessionId = s.id;
      return;
    }
    if (!env.manager) throw new ReviewSignal('shift_closed', 'shift_closed');
  } else if (s?.resolution !== 'dismissed' && !env.manager) {
    throw new ReviewSignal('shift_pending', s ? 'shift_pending' : 'shift_unknown');
  }
  env.off.flags.push('shift_missing');
}

async function bindById(tx: TenantConn, shiftId: number, env: HandlerEnv): Promise<void> {
  const shift = await one<{ state: string; userId: number }>(tx, sql`select state, user_id as "userId" from cash_sessions where id = ${shiftId} for share`);
  const mine = shift?.userId === env.user.id;
  if (shift && shift.state !== 'closed' && env.manager) {
    env.off.sessionId = shiftId;
    if (!mine) env.off.flags.push('shift_overlap');
    return;
  }
  if (env.manager) {
    env.off.flags.push('shift_missing');
    return;
  }
  if (shift?.state === 'closed') throw new ReviewSignal('shift_closed', 'shift_closed');
  if (shift?.state !== 'open') throw new ReviewSignal('shift_pending', 'shift_unknown');
  if (!mine) throw new ReviewSignal('refused', 'shift_not_yours');
  env.off.sessionId = shiftId;
}

/**
 * Cash naming no shift, as online (cashShiftFor): a user with a shift open when it happened took it in that shift. Inside a shift of theirs that has
 * since closed → review (shift_closed), as if it had named it. Otherwise it was never in a shift: the method's treasury.
 */
async function bindByTime(tx: TenantConn, env: HandlerEnv): Promise<void> {
  const at = env.off.at.toISOString();
  const open = await one<{ id: number }>(tx, sql`
    select id from cash_sessions where user_id = ${env.user.id} and state = 'open' and opened_at <= ${at}::timestamptz for share`);
  if (open) {
    env.off.sessionId = open.id;
    return;
  }
  const closed = await one(tx, sql`
    select 1 from cash_sessions where user_id = ${env.user.id} and state = 'closed' and opened_at <= ${at}::timestamptz and closed_at > ${at}::timestamptz limit 1`);
  if (!closed) return;
  if (!env.manager) throw new ReviewSignal('shift_closed', 'shift_closed');
  env.off.flags.push('shift_missing');
}

/** A cash document: on a manager's «تطبيق» with no shift to bind, the method's or the named treasury, and they are told. */
async function bindDoc(tx: TenantConn, ref: ShiftRef, env: HandlerEnv): Promise<void> {
  await bindShift(tx, ref, env);
  if (env.manager && env.off.sessionId === null) env.off.flags.push('shift_missing');
}

/**
 * A transfer between treasuries naming no shift (only a manager's «تطبيق» gets this far): the shift counting one of its drawers when it happened
 * takes it, the side it leaves first. One document has one shift, so a transfer between two drawers in two shifts is counted in the first only.
 * Inside a shift that has since closed, that count may hold it already: flagged.
 */
async function bindTransfer(tx: TenantConn, b: { fromId?: number | null; toId?: number | null }, env: HandlerEnv): Promise<void> {
  const sides = [b.fromId, b.toId].filter((x): x is number => !!x);
  if (!sides.length) return;
  const at = env.off.at.toISOString();
  const drawers = pgArray(sides);
  const unclosed = await one<{ id: number }>(tx, sql`
    select id from cash_sessions where drawer_id = any(${drawers}::int[]) and state <> 'closed' and opened_at <= ${at}::timestamptz
    order by (drawer_id = ${sides[0]!}) desc, opened_at desc limit 1 for share`);
  if (unclosed) {
    env.off.sessionId = unclosed.id;
    return;
  }
  const closed = await one(tx, sql`
    select 1 from cash_sessions where drawer_id = any(${drawers}::int[]) and state = 'closed' and opened_at <= ${at}::timestamptz and closed_at > ${at}::timestamptz limit 1`);
  if (closed) env.off.flags.push('shift_missing');
}

/** Every entry of this operation lands past a lock: its date stays, and a manager is told. Documents the user dates say so in docDate. */
async function flagLocked(tx: TenantConn, env: HandlerEnv): Promise<void> {
  const s = await one<{ locked: boolean }>(tx, sql`select live and lock_date is not null and lock_date >= ${env.off.date}::date as locked from acc_settings where id = 1`);
  if (s?.locked) env.off.flags.push('period_locked');
}

interface CloseTarget {
  id: number;
  drawerId: number;
  userId: number;
  state: string;
  openedAt: string;
  /** a `shift.open` found this shift open on its drawer: the same box, whoever's it is */
  joined: boolean;
}

/** The shift a `shift.close` closes, or why it waits. A count has nothing to apply to in a closed shift, a manager's decision included. */
async function closeTarget(tx: TenantConn, b: ShiftRef, env: HandlerEnv): Promise<CloseTarget> {
  if (b.shiftOp && b.shiftId) throw bothNamed();
  let id = b.shiftId;
  if (b.shiftOp) {
    const s = await shiftOpenRow(tx, b.shiftOp);
    if (!s?.applied || !s.id) {
      if (s && s.resolution !== 'dismissed') throw new ReviewSignal('shift_pending', 'shift_pending');
      throw new ReviewSignal('refused', 'offline_shift_missing');
    }
    id = s.id;
  }
  const shift = await one<Omit<CloseTarget, 'joined' | 'openedAt'> & { openedAt: Date | string }>(tx, sql`
    select id, drawer_id as "drawerId", user_id as "userId", state, opened_at as "openedAt" from cash_sessions where id = ${id!}`);
  if (!shift) throw new ReviewSignal('shift_pending', 'shift_unknown');
  if (shift.state === 'closed') throw new ReviewSignal('shift_closed', 'shift_closed');
  if (b.shiftId && !env.manager) {
    if (shift.state !== 'open') throw new ReviewSignal('shift_pending', 'shift_unknown');
    if (shift.userId !== env.user.id) throw new ReviewSignal('refused', 'shift_not_yours');
  }
  return { ...shift, openedAt: toIso(shift.openedAt)!, joined: !b.shiftId && shift.state === 'open' };
}

/**
 * What a close's count must already hold, and it is still waiting: a close now would book it as a variance, and the money would count twice when it
 * applies. What names this shift, either way; and what names none but will land in it, inside its window: a transfer from or to its drawer,
 * and in a shift that is open, the cash of its user (bindByTime).
 */
async function closeWaits(tx: TenantConn, shift: CloseTarget, env: HandlerEnv): Promise<boolean> {
  const at = env.off.at.toISOString();
  const drawer = String(shift.drawerId);
  const found = await one(tx, sql`
    select 1 from offline_ops o where o.conflict_of is null and not o.applied and o.state in ('review', 'held') and o.op_uuid <> ${env.opId}::uuid and (
      o.body ->> 'shiftId' = ${String(shift.id)}
      or o.body ->> 'shiftOp' in (select x.op_uuid::text from offline_ops x where x.kind = 'shift.open' and x.applied and x.conflict_of is null and x.record_id = ${shift.id})
      or (coalesce(o.body ->> 'shiftOp', o.body ->> 'shiftId') is null and o.occurred_at >= ${shift.openedAt}::timestamptz and o.occurred_at <= ${at}::timestamptz and (
        (o.kind = 'transfer.create' and o.body ->> 'kind' = 'transfer' and (o.body ->> 'fromId' = ${drawer} or o.body ->> 'toId' = ${drawer}))
        or (${shift.state === 'open'} and o.staff_id = ${shift.userId} and o.kind in ('payment.collect', 'book.sale', 'book.deliver', 'expense.create', 'income.create', 'transfer.create')
          and o.body ->> 'kind' is distinct from 'transfer'))))
    limit 1`);
  return !!found;
}

/** The session of a mark, made now if the PC reached a day the server had not generated. */
async function sessionOf(tx: TenantConn, ref: z.infer<typeof SessionRefSchema>, env: HandlerEnv): Promise<number> {
  if (ref.sessionId) return ref.sessionId;
  const date = ref.date ?? env.off.date;
  const find = () => one<{ id: number }>(tx, sql`
    select id from class_sessions where group_id = ${ref.groupId!} and date = ${date}::date
      ${ref.startTime ? sql`and start_time = ${ref.startTime}::time` : sql``}
    order by start_time limit 1`);
  const found = await find();
  if (found) return found.id;
  await generateSessions(tx, ref.groupId!, { from: date, to: date });
  const made = await find();
  if (!made) throw apiError(409, 'offline_session_missing', { ar: 'لا توجد حصة لهذه المجموعة في هذا اليوم.', en: 'This group has no session on this day.' });
  return made.id;
}

/** Two payments of one student in a day from different PCs (or the same amount from anywhere): both stand, and both are looked at. */
async function flagDoubled(tx: TenantConn, p: { paymentId: number; studentId: number; amount: number; date: string }, env: HandlerEnv): Promise<void> {
  const others = await rows<{ id: number; opId: number | null }>(tx, sql`
    select x.id, o.id as "opId" from payments x
    left join offline_ops o on o.record_model = 'payment' and o.record_id = x.id and o.conflict_of is null
    where x.student_id = ${p.studentId} and x.payment_date = ${p.date}::date and x.state = 'posted' and x.id <> ${p.paymentId}
      and (x.amount = ${p.amount} or x.device_id is distinct from ${env.off.deviceId}::int)`);
  if (!others.length) return;
  env.off.flags.push('possible_duplicate');
  const ops = others.map((o) => o.opId).filter((o): o is number => o !== null);
  if (ops.length) {
    await tx.execute(sql`
      update offline_ops set open = true, reason = coalesce(reason, 'possible_duplicate')
      where id = any(${pgArray(ops)}::bigint[]) and resolved_at is null`);
  }
}

const PaymentBody = CollectPaymentSchema.omit({ paymentDate: true }).merge(OfflineShiftRefSchema);
const CheckInBody = SessionRefSchema.and(CheckInSchema);
const MarksBody = SessionRefSchema.and(StudentMarksSchema.and(z.object({ studentId: id })));
const ExamBody = SaveExamResultsSchema.and(z.object({ examId: id }));
const ShiftCloseBody = ShiftCloseSchema.and(OfflineShiftRefSchema).refine((b) => !!b.shiftOp || !!b.shiftId, { message: 'a shift' });
/** `prices`: what the PC charged per item, from its snapshot: the book left at that price, whatever the price is now. */
const CheckoutBody = CheckoutSchema.and(OfflineShiftRefSchema).and(z.object({ prices: z.array(z.object({ itemId: id, price: z.number().nonnegative() })).max(200).nullish() }));
const DeliverBody = DeliverSchema.and(OfflineShiftRefSchema).and(z.object({ orderId: id }));
/** An attachment needs its own upload (a later step): the PC sends it on its own, and the document goes without. */
const ExpenseBody = ExpenseSchema.omit({ attachmentId: true }).merge(OfflineShiftRefSchema);
const IncomeBody = IncomeSchema.merge(OfflineShiftRefSchema);
const TransferBody = TransferSchema.merge(OfflineShiftRefSchema);

interface Entry<S extends ZodType> {
  schema: S;
  may: (u: AuthUser, body: z.infer<S>) => boolean;
  run: (tx: TenantConn, body: z.infer<S>, env: HandlerEnv) => Promise<HandlerResult>;
}
const entry = <S extends ZodType>(e: Entry<S>): Entry<S> => e;

const has = (u: AuthUser, p: string): boolean => u.perms.has('*') || u.perms.has(p);

const HANDLERS = {
  'payment.collect': entry({
    schema: PaymentBody,
    may: (u) => has(u, 'payment:collect') && !isTeacherLimited(u),
    run: async (tx, b, env) => {
      await bindShift(tx, b, env, await takenInShift(tx, b.method));
      const date = env.off.date;
      const r = await collectPayment(tx, { ...noShiftRef(b), paymentDate: date }, docKey(env), who(env), { asOf: date });
      await flagDoubled(tx, { paymentId: r.paymentId, studentId: b.studentId, amount: round2(b.amount), date }, env);
      await flagLocked(tx, env);
      return { result: { paymentId: r.paymentId, receiptNo: r.receiptNo, offlineNo: env.off.no, unallocated: r.unallocated, balance: r.balance }, recordModel: 'payment', recordId: r.paymentId };
    },
  }),
  'attendance.check_in': entry({
    schema: CheckInBody,
    may: (u) => has(u, 'attendance:mark'),
    run: async (tx, b, env) => {
      const sessionId = await sessionOf(tx, b, env);
      const r = await checkInStudent(tx, sessionId, { studentId: b.studentId, guestConfirmed: b.guestConfirmed, switchTo: b.switchTo }, scope(env.user), env.user.id, env.off.at);
      return { result: { sessionId, result: r.result, status: r.status, previous: r.previous, charged: r.charged, guest: r.guest }, recordModel: 'class_session', recordId: sessionId };
    },
  }),
  'attendance.marks': entry({
    schema: MarksBody,
    may: (u) => has(u, 'attendance:mark'),
    run: async (tx, b, env) => {
      const sessionId = await sessionOf(tx, b, env);
      const stored = await one<{ newer: boolean }>(tx, sql`
        select updated_at > ${env.off.at.toISOString()}::timestamptz as newer from attendance where session_id = ${sessionId} and student_id = ${b.studentId}`);
      if (stored?.newer && !env.manager) throw new ReviewSignal('server_newer', 'server_newer');
      const r = await saveStudentMarks(tx, sessionId, b.studentId, { recitation: b.recitation, homework: b.homework }, scope(env.user));
      if (r.marksRejected.length) throw new ReviewSignal('refused', r.marksRejected[0]!.code);
      return { result: { sessionId, marks: r.marks }, recordModel: 'class_session', recordId: sessionId };
    },
  }),
  'exam.results': entry({
    schema: ExamBody,
    may: (u) => has(u, 'exam:mark'),
    run: async (tx, b, env) => {
      const ids = b.results.map((r) => r.studentId);
      const newer = ids.length ? await one<{ studentId: number }>(tx, sql`
        select student_id as "studentId" from exam_results where exam_id = ${b.examId} and student_id = any(${pgArray(ids)}::int[])
          and updated_at > ${env.off.at.toISOString()}::timestamptz limit 1`) : undefined;
      if (newer && !env.manager) throw new ReviewSignal('server_newer', 'server_newer');
      const r = await saveExamResults(tx, b.examId, b.results, scope(env.user), who(env));
      if (r.rejected.length) throw new ReviewSignal('refused', r.rejected[0]!.code);
      return { result: { saved: r.saved, removed: r.removed }, recordModel: 'exam', recordId: b.examId };
    },
  }),
  'shift.open': entry({
    schema: ShiftOpenSchema,
    may: (u) => canUseShift(u),
    run: async (tx, b, env) => {
      const at = env.off.at.toISOString();
      // a shift was already open on this drawer when this one says it began (a snapshot too old to show it): one box, one shift. No shift is made: what
      // names this operation goes to that one (bindShift), and what the PC counted is kept here for the manager. With no drawer, the user's own
      const open = await one<{ id: number; shiftNo: string; drawerId: number }>(tx, sql`
        select id, shift_no as "shiftNo", drawer_id as "drawerId" from cash_sessions
        where state = 'open' and opened_at <= ${at}::timestamptz and ${b.drawerId ? sql`drawer_id = ${b.drawerId}` : sql`user_id = ${env.user.id}`} limit 1 for share`);
      if (open) {
        const declaredFloat = round2(b.openingFloat);
        const atSync = await accountBalance(tx, open.drawerId);
        env.off.flags.push('shift_overlap');
        return {
          result: { shiftId: open.id, shiftNo: open.shiftNo, drawerId: open.drawerId, joined: true, declaredFloat, drawerAtSync: atSync, gap: round2(declaredFloat - atSync) },
          recordModel: 'cash_session', recordId: open.id,
        };
      }
      const s = await openShift(tx, b, { ...who(env), userId: env.user.id }, 'ar');
      const drawerAtSync = await accountBalance(tx, s.drawerId);
      // inside a shift since closed: its cash may sit in that count as a variance already. It waits (everything above rolls back), and a manager decides
      const inClosed = await one(tx, sql`
        select 1 from cash_sessions x where x.drawer_id = ${s.drawerId} and x.id <> ${s.id} and x.state = 'closed' and x.opened_at <= ${at}::timestamptz and x.closed_at > ${at}::timestamptz limit 1`);
      if (inClosed && !env.manager) throw new ReviewSignal('shift_closed', 'shift_overlap');
      const overlap = inClosed ?? await one(tx, sql`
        select 1 from cash_sessions x where x.drawer_id = ${s.drawerId} and x.id <> ${s.id}
          and (x.state = 'open' or (x.state = 'offline' and x.opened_at <= ${at}::timestamptz))`);
      if (overlap) env.off.flags.push('shift_overlap');
      return {
        result: { shiftId: s.id, shiftNo: s.shiftNo, drawerId: s.drawerId, declaredFloat: s.openingFloat, drawerAtSync, gap: round2(s.openingFloat - drawerAtSync) },
        recordModel: 'cash_session', recordId: s.id,
      };
    },
  }),
  'shift.close': entry({
    schema: ShiftCloseBody,
    may: (u) => canUseShift(u) || canPostJournal(u),
    run: async (tx, b, env) => {
      const shift = await closeTarget(tx, b, env);
      if (await closeWaits(tx, shift, env)) throw new ReviewSignal('shift_unsettled', 'offline_shift_unsettled');
      if (shift.joined) env.off.flags.push('shift_overlap');
      const r = await closeShift(tx, shift.id, noShiftRef(b), { ...who(env), userId: env.user.id, canCloseOthers: shift.joined || canPostJournal(env.user) }, 'ar');
      return { result: { shiftId: shift.id, expected: r.shift.expected, counted: r.shift.counted, variance: r.shift.variance }, recordModel: 'cash_session', recordId: shift.id };
    },
  }),
  'book.sale': entry({
    schema: CheckoutBody,
    may: (u) => canSellBooks(u),
    run: async (tx, b, env) => {
      await bindShift(tx, b, env, !!b.method && await takenInShift(tx, b.method));
      const { prices, ...req } = noShiftRef(b);
      const paper = prices ? new Map(prices.map((p) => [p.itemId, p.price])) : undefined;
      const r = await checkout(tx, req, docKey(env), who(env), { collect: canSellPaidBooks(env.user) }, { today: env.off.date, paper });
      await flagLocked(tx, env);
      return { result: { orderId: r.orderId, orderNo: r.orderNo, receiptNo: r.receiptNo, saleNo: r.saleNo, total: r.total, offlineNo: env.off.no }, recordModel: 'inv-order', recordId: r.orderId };
    },
  }),
  'book.deliver': entry({
    schema: DeliverBody,
    may: (u) => canSellBooks(u),
    run: async (tx, b, env) => {
      await bindShift(tx, b, env, !!b.method && await takenInShift(tx, b.method));
      const { orderId, ...req } = noShiftRef(b);
      const r = await deliverOrder(tx, orderId, req, docKey(env), who(env), { collect: canSellPaidBooks(env.user) }, { today: env.off.date });
      await flagLocked(tx, env);
      return { result: { orderId, orderNo: r.orderNo, receiptNo: r.receiptNo, total: r.total, offlineNo: env.off.no }, recordModel: 'inv-order', recordId: orderId };
    },
  }),
  'expense.create': entry({
    schema: ExpenseBody,
    may: (u) => canCreateExpense(u),
    run: async (tx, b, env) => {
      await bindDoc(tx, b, env);
      const r = await createExpense(tx, noShiftRef(b), docKey(env), cashActor(env, true));
      return { result: { id: r.id, no: r.no, state: r.state, amount: r.amount }, recordModel: 'expense', recordId: r.id };
    },
  }),
  'income.create': entry({
    schema: IncomeBody,
    may: (u) => canCreateIncome(u),
    run: async (tx, b, env) => {
      await bindDoc(tx, b, env);
      const r = await createIncome(tx, noShiftRef(b), docKey(env), cashActor(env));
      return { result: { id: r.id, no: r.no, state: r.state, amount: r.amount }, recordModel: 'other_income', recordId: r.id };
    },
  }),
  'transfer.create': entry({
    schema: TransferBody,
    may: (u, b) => (b.kind === 'transfer' ? canTransferCash(u) : canUseShift(u)),
    run: async (tx, b, env) => {
      // money leaving the center's cash on one PC's word, and cash moved between treasuries: a manager first. A hand-over to the main treasury is the shift's own
      if (!env.manager) {
        const owner = await one<{ id: number }>(tx, sql`select id from acc_accounts where system_key = 'owner_current'`);
        if (b.kind === 'transfer' || (b.kind === 'out' && b.toId === owner?.id)) throw new ReviewSignal('money_out', 'money_out');
      }
      if (b.kind === 'transfer' && !b.shiftOp && !b.shiftId) await bindTransfer(tx, b, env);
      else if (b.kind === 'transfer') await bindShift(tx, b, env);
      else await bindDoc(tx, b, env);
      const r = await createTransfer(tx, noShiftRef(b), docKey(env), cashActor(env));
      return { result: { id: r.id, no: r.no, state: r.state, amount: r.amount }, recordModel: 'cash_transfer', recordId: r.id };
    },
  }),
} as const;

export function handlerFor(kind: OfflineOpKind): { schema: ZodType; run: Handler } {
  const e = HANDLERS[kind];
  return { schema: e.schema, run: e.run as unknown as Handler };
}

/** Holds the permission now. A manager's «تطبيق» goes past this: their approval is the permission. */
export function mayRun(kind: OfflineOpKind, user: AuthUser, body: unknown): boolean {
  return (HANDLERS[kind].may as unknown as (u: AuthUser, b: unknown) => boolean)(user, body);
}

