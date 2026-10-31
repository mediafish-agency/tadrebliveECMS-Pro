/**
 * One handler per kind of operation (docs/DESKTOP-OFFLINE-PLAN.md §4). Each only says which ordinary service to call: the money, the stock and the
 * attendance stay theirs. ReqCtx.offline (ops.ts) is what makes those services take the operation's date, time and box of cash, so there is no
 * second copy of any rule here. What a service refuses goes to review, with its own code. Shifts open and close only online: no kind here does either.
 */
import { sql } from 'drizzle-orm';
import { z, type ZodType } from 'zod';
import {
  ACC_ERRORS, canApproveExpense, canCreateExpense, canCreateIncome, canSellBooks, canSellPaidBooks, canTransferCash, canUseShift,
  isTeacherLimited, OFFLINE_ERRORS, OfflineShiftRefSchema, round2, type OfflineOpKind, type OfflineReason,
} from '@ecms/shared';
import { createExpense, createIncome, createTransfer, type CashActor } from '../../accounting/cash-docs.js';
import { ExpenseSchema, IncomeSchema, ShiftCloseSchema, TransferSchema } from '../../accounting/accounting.schemas.js';
import { takenInShift } from '../../accounting/shifts.js';
import { apiError, tableError } from '../../core/http/errors.js';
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
 * Who a cash document acts as. `moneyOut`: an offline expense approves nothing by itself, whatever its recorder may do online (it stays `pending`,
 * its cash the recorder's advance, until someone approves it). A manager's «تطبيق» is that approval, in their name.
 */
const cashActor = (env: HandlerEnv, moneyOut = false): CashActor => (env.manager
  ? { userId: env.user.id, ip: env.ip, canApprove: true, canTransfer: true, approvedBy: env.manager.id }
  : { userId: env.user.id, ip: env.ip, canApprove: !moneyOut && canApproveExpense(env.user), canTransfer: !moneyOut && canTransferCash(env.user), atPos: true });
const scope = (u: AuthUser): number | null => (isTeacherLimited(u) ? u.teacherId ?? -1 : null);

/** What a cash operation names: a shift of the snapshot's `openShifts`, or the box of a PC that knows no shift for this user. */
interface CashRef {
  shiftId?: number | null;
  drawerId?: number | null;
}

const noCashRef = <T extends CashRef>({ shiftId: _s, drawerId: _d, ...req }: T): Omit<T, 'shiftId' | 'drawerId'> => req;

/** The box itself, with no shift. Not an active drawer: the method's treasury, flagged. An open shift's close waits for this document (FOR SHARE), or the document sees it closed. */
async function placeInDrawer(tx: TenantConn, drawerId: number, env: HandlerEnv): Promise<void> {
  const d = await one<{ ok: boolean }>(tx, sql`select treasury_kind = 'drawer' and active as ok from acc_accounts where id = ${drawerId}`);
  if (!d?.ok) {
    env.off.flags.push('drawer_invalid');
    return;
  }
  env.off.drawerId = drawerId;
  await one(tx, sql`select 1 from cash_sessions where drawer_id = ${drawerId} and state = 'open' for share`);
}

/**
 * Where this operation's cash physically sits (docs/DESKTOP-OFFLINE-PLAN.md §4). It never waits and never refuses: so a drawer's ledger is its cash
 * but for what has not arrived, and what arrives after a count comes back at the next shift's opening gap (variance +X, then gap −X).
 *   `shiftId`, open, its user's → in that shift (FOR SHARE: a close waits for it), the normal path;
 *   `shiftId`, closed or another user's → that shift's drawer with no shift, flagged (after_close, shift_not_own): no manager needs to do anything;
 *   `drawerId`, or a shift nobody has heard of (flagged shift_missing) → the named drawer with no shift. Another user's open shift counts it in `other`;
 *   nothing named → as online, a shift of its user open at the operation's time; closed since, its drawer with no shift, flagged after_close;
 *   none → no shift and no box: the method's treasury.
 */
async function placeCash(tx: TenantConn, ref: CashRef, env: HandlerEnv): Promise<void> {
  if (ref.shiftId) {
    const shift = await one<{ state: string; userId: number; drawerId: number }>(tx, sql`
      select state, user_id as "userId", drawer_id as "drawerId" from cash_sessions where id = ${ref.shiftId} for share`);
    if (shift?.state === 'open' && shift.userId === env.user.id) {
      env.off.sessionId = ref.shiftId;
      return;
    }
    if (shift) {
      env.off.flags.push(shift.state === 'open' ? 'shift_not_own' : 'after_close');
      return placeInDrawer(tx, shift.drawerId, env);
    }
    env.off.flags.push('shift_missing');
  }
  if (ref.drawerId) return placeInDrawer(tx, ref.drawerId, env);
  const at = env.off.at.toISOString();
  const mine = await one<{ id: number; state: string; drawerId: number }>(tx, sql`
    select id, state, drawer_id as "drawerId" from cash_sessions
    where user_id = ${env.user.id} and opened_at <= ${at}::timestamptz and (state = 'open' or closed_at > ${at}::timestamptz)
    order by opened_at desc limit 1 for share`);
  if (mine?.state === 'open') {
    env.off.sessionId = mine.id;
  } else if (mine) {
    env.off.flags.push('after_close');
    await placeInDrawer(tx, mine.drawerId, env);
  }
}

/**
 * A document may name its treasury. Inside an open shift it stays in that shift, so only its drawer will do (offline_treasury_in_shift); with no shift
 * to leave, that treasury stands. What is no active treasury: a manager is told now, as online; what a PC sent is what happened, so it is flagged.
 */
async function placeDoc(tx: TenantConn, ref: CashRef, treasuryId: number | null | undefined, env: HandlerEnv): Promise<void> {
  await placeCash(tx, ref, env);
  if (!treasuryId) return;
  if (env.off.sessionId) {
    const shift = await one<{ drawerId: number }>(tx, sql`select drawer_id as "drawerId" from cash_sessions where id = ${env.off.sessionId}`);
    if (shift?.drawerId !== treasuryId) throw tableError(OFFLINE_ERRORS, 'offline_treasury_in_shift');
    return;
  }
  const t = await one<{ kind: string | null; active: boolean }>(tx, sql`select treasury_kind as kind, active from acc_accounts where id = ${treasuryId}`);
  if (t?.kind && t.active) {
    env.off.drawerId = treasuryId;
    await one(tx, sql`select 1 from cash_sessions where drawer_id = ${treasuryId} and state = 'open' for share`);
  } else if (env.manager) {
    throw tableError(ACC_ERRORS, t?.kind ? 'acc_account_inactive' : 'acc_not_treasury', { accountId: treasuryId });
  } else {
    env.off.flags.push('drawer_invalid');
  }
}

/** Every entry of this operation lands past a lock: its date stays, and a manager is told. Documents the user dates say so in docDate. */
async function flagLocked(tx: TenantConn, env: HandlerEnv): Promise<void> {
  const s = await one<{ locked: boolean }>(tx, sql`select live and lock_date is not null and lock_date >= ${env.off.date}::date as locked from acc_settings where id = 1`);
  if (s?.locked) env.off.flags.push('period_locked');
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
/** Information only: what a cashier counted while offline, and which drawer or shift it refers to. Nothing reads it to post. */
const ShiftCountBody = OfflineShiftRefSchema.extend({ counted: ShiftCloseSchema.shape.counted, note: z.string().trim().max(500).nullish() })
  .refine((b) => !!b.shiftId || !!b.drawerId, { message: 'a drawer or a shift' });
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
      if (await takenInShift(tx, b.method)) await placeCash(tx, b, env);
      const date = env.off.date;
      const r = await collectPayment(tx, { ...noCashRef(b), paymentDate: date }, docKey(env), who(env), { asOf: date });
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
  'shift.count': entry({
    schema: ShiftCountBody,
    may: (u) => canUseShift(u),
    run: async (_tx, b) => ({ result: { counted: round2(b.counted) } }),
  }),
  'book.sale': entry({
    schema: CheckoutBody,
    may: (u) => canSellBooks(u),
    run: async (tx, b, env) => {
      if (b.method && await takenInShift(tx, b.method)) await placeCash(tx, b, env);
      const { prices, ...req } = noCashRef(b);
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
      if (b.method && await takenInShift(tx, b.method)) await placeCash(tx, b, env);
      const { orderId, ...req } = noCashRef(b);
      const r = await deliverOrder(tx, orderId, req, docKey(env), who(env), { collect: canSellPaidBooks(env.user) }, { today: env.off.date });
      await flagLocked(tx, env);
      return { result: { orderId, orderNo: r.orderNo, receiptNo: r.receiptNo, total: r.total, offlineNo: env.off.no }, recordModel: 'inv-order', recordId: orderId };
    },
  }),
  'expense.create': entry({
    schema: ExpenseBody,
    may: (u) => canCreateExpense(u),
    run: async (tx, b, env) => {
      await placeDoc(tx, b, b.treasuryId, env);
      const r = await createExpense(tx, noCashRef(b), docKey(env), cashActor(env, true));
      return { result: { id: r.id, no: r.no, state: r.state, amount: r.amount }, recordModel: 'expense', recordId: r.id };
    },
  }),
  'income.create': entry({
    schema: IncomeBody,
    may: (u) => canCreateIncome(u),
    run: async (tx, b, env) => {
      await placeDoc(tx, b, b.treasuryId, env);
      const r = await createIncome(tx, noCashRef(b), docKey(env), cashActor(env));
      return { result: { id: r.id, no: r.no, state: r.state, amount: r.amount }, recordModel: 'other_income', recordId: r.id };
    },
  }),
  'transfer.create': entry({
    schema: TransferBody,
    may: (u, b) => (b.kind === 'transfer' ? canTransferCash(u) : canUseShift(u)),
    run: async (tx, b, env) => {
      // money leaving the center's cash on one PC's word, and cash moved between treasuries: a manager first. A hand-over to the main treasury is the drawer's own
      if (!env.manager) {
        const owner = await one<{ id: number }>(tx, sql`select id from acc_accounts where system_key = 'owner_current'`);
        if (b.kind === 'transfer' || (b.kind === 'out' && b.toId === owner?.id)) throw new ReviewSignal('money_out', 'money_out');
      }
      // the side of a hand-over that is not the main treasury or the owner: from a manager only. A PC names its box, and a treasury on its word would be a transfer
      await placeDoc(tx, b, b.kind !== 'transfer' && env.manager ? (b.kind === 'in' ? b.toId : b.fromId) : null, env);
      const r = await createTransfer(tx, noCashRef(b), docKey(env), cashActor(env));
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

