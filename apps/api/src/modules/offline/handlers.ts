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
import { accountBalance, closeShift, openShift } from '../../accounting/shifts.js';
import { apiError } from '../../core/http/errors.js';
import type { AuthUser, OfflineCtx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { CheckoutSchema, DeliverSchema } from '../../inventory/inventory.schemas.js';
import { checkout, deliverOrder } from '../../inventory/sales.js';
import { checkInStudent, saveStudentMarks } from '../attendance/attendance.service.js';
import { CheckInSchema, StudentMarksSchema } from '../attendance/attendance.controller.js';
import { CollectPaymentSchema } from '../billing/billing.schemas.js';
import { collectPayment } from '../billing/payments.js';
import { one, pgArray, rows } from '../billing/sql.js';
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
  ? { userId: env.user.id, ip: env.ip, canApprove: true, canTransfer: true, atPos: true, approvedBy: env.manager.id }
  : { userId: env.user.id, ip: env.ip, canApprove: !moneyOut && canApproveExpense(env.user), canTransfer: !moneyOut && canTransferCash(env.user), atPos: true });
const scope = (u: AuthUser): number | null => (isTeacherLimited(u) ? u.teacherId ?? -1 : null);

interface ShiftOpenRow {
  id: number | null;
  applied: boolean;
  resolution: string | null;
}

const shiftOpenRow = (tx: TenantConn, shiftOp: string) => one<ShiftOpenRow>(tx, sql`
  select record_id as id, applied, resolution from offline_ops where op_uuid = ${shiftOp} and kind = 'shift.open' and conflict_of is null limit 1`);

/**
 * The cash of this operation belongs to the shift the PC recorded it in:
 *   that shift is on record and has not closed → it is bound to it (FOR SHARE: a close waits for it);
 *   the shift is waiting for a manager, or nobody has heard of it → the cash waits too (shift_pending): nothing posts until the shift is settled;
 *   the shift has closed → review (shift_closed), because a closed shift never receives cash and its count may hold this money already;
 *   a manager dismissed the shift, or a manager applies this one past the last two → the method's treasury, and flagged.
 */
async function bindShift(tx: TenantConn, shiftOp: string | null | undefined, env: HandlerEnv): Promise<void> {
  if (!shiftOp) return;
  const s = await shiftOpenRow(tx, shiftOp);
  if (s?.applied && s.id) {
    const shift = await one<{ state: string }>(tx, sql`select state from cash_sessions where id = ${s.id} for share`);
    if (shift?.state === 'offline') {
      env.off.sessionId = s.id;
      return;
    }
    if (!env.manager) throw new ReviewSignal('shift_closed', 'shift_closed');
  } else if (s?.resolution !== 'dismissed' && !env.manager) {
    throw new ReviewSignal('shift_pending', s ? 'shift_pending' : 'shift_unknown');
  }
  env.off.flags.push('shift_missing');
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
const ShiftCloseBody = ShiftCloseSchema.and(z.object({ shiftOp: z.string().uuid() }));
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
      await bindShift(tx, b.shiftOp, env);
      const { shiftOp: _shift, ...req } = b;
      const date = env.off.date;
      const r = await collectPayment(tx, { ...req, paymentDate: date }, docKey(env), who(env), { asOf: date });
      await flagDoubled(tx, { paymentId: r.paymentId, studentId: b.studentId, amount: round2(b.amount), date }, env);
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
      const s = await openShift(tx, b, { ...who(env), userId: env.user.id }, 'ar');
      const drawerAtSync = await accountBalance(tx, s.drawerId);
      const at = env.off.at.toISOString();
      const overlap = await one(tx, sql`
        select 1 from cash_sessions x where x.drawer_id = ${s.drawerId} and x.id <> ${s.id}
          and (x.state = 'open' or (x.state = 'offline' and x.opened_at <= ${at}::timestamptz) or (x.opened_at <= ${at}::timestamptz and x.closed_at > ${at}::timestamptz))`);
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
      const s = await shiftOpenRow(tx, b.shiftOp);
      if (!s?.applied || !s.id) {
        if (s && s.resolution !== 'dismissed') throw new ReviewSignal('shift_pending', 'shift_pending');
        throw new ReviewSignal('refused', 'offline_shift_missing');
      }
      // what the count must already hold: a close now would book as a variance what is still waiting, and the money would count twice when it applies
      const waiting = await one(tx, sql`
        select 1 from offline_ops where conflict_of is null and not applied and state in ('review', 'held') and op_uuid <> ${env.opId}::uuid and body ->> 'shiftOp' = ${b.shiftOp} limit 1`);
      if (waiting) throw new ReviewSignal('shift_unsettled', 'offline_shift_unsettled');
      const { shiftOp: _shift, ...req } = b;
      const r = await closeShift(tx, s.id!, req, { ...who(env), userId: env.user.id, canCloseOthers: canPostJournal(env.user) }, 'ar');
      return { result: { shiftId: s.id, expected: r.shift.expected, counted: r.shift.counted, variance: r.shift.variance }, recordModel: 'cash_session', recordId: s.id! };
    },
  }),
  'book.sale': entry({
    schema: CheckoutBody,
    may: (u) => canSellBooks(u),
    run: async (tx, b, env) => {
      await bindShift(tx, b.shiftOp, env);
      const { shiftOp: _shift, prices, ...req } = b;
      const paper = prices ? new Map(prices.map((p) => [p.itemId, p.price])) : undefined;
      const r = await checkout(tx, req, docKey(env), who(env), { collect: canSellPaidBooks(env.user) }, { today: env.off.date, paper });
      return { result: { orderId: r.orderId, orderNo: r.orderNo, receiptNo: r.receiptNo, saleNo: r.saleNo, total: r.total, offlineNo: env.off.no }, recordModel: 'inv-order', recordId: r.orderId };
    },
  }),
  'book.deliver': entry({
    schema: DeliverBody,
    may: (u) => canSellBooks(u),
    run: async (tx, b, env) => {
      await bindShift(tx, b.shiftOp, env);
      const { shiftOp: _shift, orderId, ...req } = b;
      const r = await deliverOrder(tx, orderId, req, docKey(env), who(env), { collect: canSellPaidBooks(env.user) }, { today: env.off.date });
      return { result: { orderId, orderNo: r.orderNo, receiptNo: r.receiptNo, total: r.total, offlineNo: env.off.no }, recordModel: 'inv-order', recordId: orderId };
    },
  }),
  'expense.create': entry({
    schema: ExpenseBody,
    may: (u) => canCreateExpense(u),
    run: async (tx, b, env) => {
      await bindShift(tx, b.shiftOp, env);
      const { shiftOp: _shift, ...req } = b;
      const r = await createExpense(tx, req, docKey(env), cashActor(env, true));
      return { result: { id: r.id, no: r.no, state: r.state, amount: r.amount }, recordModel: 'expense', recordId: r.id };
    },
  }),
  'income.create': entry({
    schema: IncomeBody,
    may: (u) => canCreateIncome(u),
    run: async (tx, b, env) => {
      await bindShift(tx, b.shiftOp, env);
      const { shiftOp: _shift, ...req } = b;
      const r = await createIncome(tx, req, docKey(env), cashActor(env));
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
      await bindShift(tx, b.shiftOp, env);
      const { shiftOp: _shift, ...req } = b;
      const r = await createTransfer(tx, req, docKey(env), cashActor(env));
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

