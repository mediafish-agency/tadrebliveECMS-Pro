/**
 * The desktop app's offline work (docs/DESKTOP-OFFLINE-PLAN.md, step O1): what an approved PC downloads, what it sends back, and the
 * manager's review list. The app's Rust side is the only client of `OFFLINE_PATHS.snapshot` and `ops`, with its device token
 * (`Authorization: Bearer pcd_…`); center pages never see them. Bodies are versioned: an old app's operations stay readable.
 */
import { z } from 'zod';
import type { L } from './i18n.js';

/** The version of an operation's shape. The server keeps reading older ones: a Store update can take days to reach a PC. */
export const OFFLINE_OP_VERSION = 1;

export const OFFLINE_OP_KINDS = [
  'payment.collect',
  'attendance.check_in',
  'attendance.marks',
  'exam.results',
  'shift.count',
  'book.sale',
  'book.deliver',
  'expense.create',
  'income.create',
  'transfer.create',
] as const;
export type OfflineOpKind = (typeof OFFLINE_OP_KINDS)[number];

export const OFFLINE_LIMITS = {
  /** operations in one call: sent in order, and the call stops at the first one the server could not finish */
  batchMax: 50,
  opsPerMin: 120,
  snapshotPerMin: 6,
  /** a clock this far ahead of the server counts as right (and the time is taken as now); beyond it the operation goes to review */
  clockSkewMs: 5 * 60_000,
  /** a center above this many students gets 413 offline_snapshot_too_large rather than a file no PC can hold in memory */
  snapshotStudentsMax: 50_000,
  /** how many days of generated sessions the snapshot carries; the groups' schedules cover the days after */
  snapshotSessionDays: 14,
  /** the exams a reception can mark while offline */
  snapshotExamDays: 30,
  pinMin: 4,
  pinMax: 6,
  /** a review page */
  reviewPageMax: 100,
  /** held operations settled by one call; while more wait, the call applies nothing new and answers `retry` */
  heldPerCall: 100,
  /** what a revoked PC may still leave for a manager; past it the call is refused and the PC keeps its journal */
  revokedKeepMax: 500,
  /** bodies kept under one UUID beyond its first (uuid_body_mismatch); past it nothing more is kept and the PC is told (`uuid_conflicts_full`) */
  uuidConflictsMax: 10,
  /** tries at PUT API.offline.myPin (it checks a password) */
  pinPerMin: 10,
  /** the temporary number on an offline receipt: `OFF-<device>-<seq>` */
  offlineNoMax: 40,
} as const;

export const OFFLINE_NO_RE = /^OFF-\d{1,9}-\d{1,12}$/;
export const OFFLINE_PIN_RE = /^\d{4,6}$/;

/** Where an operation stands on the server. */
export const OFFLINE_OP_STATES = ['applied', 'review', 'held', 'resolved'] as const;
export type OfflineOpState = (typeof OFFLINE_OP_STATES)[number];

/** Why an operation needs a manager. `applied` ones with a reason took effect and only ask to be looked at. */
export const OFFLINE_REASONS = [
  // not applied
  'pc_revoked', 'epoch_mismatch', 'uuid_body_mismatch', 'invalid_body', 'unknown_kind', 'staff_removed', 'no_permission', 'clock_future', 'refused', 'server_newer',
  // no valid proof that the staff member's PIN was entered; what this PC's profile may not send; a transfer or a withdrawal to the owner
  'attribution_failed', 'pc_profile', 'money_out',
  // applied, to be looked at
  'possible_duplicate', 'stock_short', 'shift_missing', 'drawer_invalid', 'price_changed', 'allocation_changed', 'period_locked',
  // applied to the box of a shift it could not join (closed since, another user's): on the row, and asks nobody to look: the next count nets it
  'after_close', 'shift_not_own',
  // a manager applied it with a corrected body: on the row, and asks nobody to look again
  'manager_edited',
] as const;
export type OfflineReason = (typeof OFFLINE_REASONS)[number];

/** A reason the manager's «تطبيق» cannot lift: the operation names records that may not exist, or was applied already. */
export const OFFLINE_NEVER_APPLY: readonly OfflineReason[] = ['epoch_mismatch', 'uuid_body_mismatch', 'invalid_body', 'unknown_kind'];

export const OFFLINE_ERRORS = {
  offline_snapshot_too_large: { status: 413, message: { ar: 'بيانات المركز أكبر من أن تُحفظ على هذا الجهاز.', en: "This center's data is too large to keep on this PC." } as L },
  offline_pin_invalid: { status: 422, message: { ar: 'الرقم السري من 4 إلى 6 أرقام.', en: 'The PIN must be 4 to 6 digits.' } as L },
  offline_password_wrong: { status: 403, message: { ar: 'كلمة المرور غير صحيحة.', en: 'The password is wrong.' } as L },
  offline_staff_not_found: { status: 404, message: { ar: 'هذا الموظف غير موجود.', en: 'This staff member was not found.' } as L },
  offline_review_not_found: { status: 404, message: { ar: 'هذه العملية غير موجودة.', en: 'This operation was not found.' } as L },
  offline_review_closed: { status: 409, message: { ar: 'تمت مراجعة هذه العملية من قبل.', en: 'This operation was already reviewed.' } as L },
  offline_never_apply: { status: 409, message: { ar: 'لا يمكن تطبيق هذه العملية. سجّل ما حدث ثم أغلقها.', en: 'This operation cannot be applied. Record what happened and close it.' } as L },
  offline_note_required: { status: 422, message: { ar: 'اكتب سبب إغلاق هذه العملية.', en: 'Write why this operation is closed.' } as L },
  offline_out_of_order: { status: 409, message: { ar: 'سوِّ عمليات هذا الجهاز السابقة أولًا: تُطبَّق بالترتيب الذي حدثت به.', en: "Settle this PC's earlier operations first: they apply in the order they happened." } as L },
  offline_revoked_full: { status: 403, message: { ar: 'تم إلغاء الموافقة على هذا الجهاز.', en: 'This PC is no longer approved.' } as L },
  offline_server_refused: { status: 409, message: { ar: 'تعذّر تطبيق هذه العملية الآن.', en: 'This operation cannot be applied now.' } as L },
  offline_body_invalid: { status: 422, message: { ar: 'البيانات المصحَّحة غير صحيحة لهذا النوع من العمليات.', en: 'The corrected details are not valid for this kind of operation.' } as L },
  offline_body_shift: { status: 422, message: { ar: 'لا يمكن نقل العملية إلى وردية أخرى عند تصحيحها.', en: 'A correction cannot move an operation to another shift.' } as L },
  offline_treasury_required: { status: 422, message: { ar: 'لا توجد وردية ولا خزينة لهذه العملية. حدّد الخزينة في البيانات المصحَّحة.', en: 'This operation has no shift and no drawer. Name the treasury in the corrected details.' } as L },
  offline_treasury_in_shift: { status: 422, message: { ar: 'هذه العملية داخل وردية مفتوحة، فلا تخرج إلا من خزينة هذه الوردية.', en: "This operation is inside an open shift: it can only use that shift's drawer." } as L },
} as const;
export type OfflineErrorCode = keyof typeof OFFLINE_ERRORS;

export const OFFLINE_PATHS = {
  /** GET with the device token: OfflineSnapshot, gzip; 401 pc_revoked */
  snapshot: '/api/desktop/pc/offline/snapshot',
  /** POST OfflineBatchRequest with the device token: OfflineBatchResponse */
  ops: '/api/desktop/pc/offline/ops',
  /** PUT OfflinePinSetRequest: the signed-in user's own PIN */
  myPin: '/api/pcs/pin',
  /** GET (pc:manage): OfflineStaffRow[] */
  staff: '/api/pcs/staff',
  /** PUT OfflinePinManagerRequest / DELETE (pc:manage) */
  staffPin: (id: number) => `/api/pcs/staff/${id}/pin`,
  /** GET ?open=true|false&limit=&before=&kind= (pc:manage): OfflineReviewPage; `open=false&kind=shift.count`: who counted what, and when */
  review: '/api/pcs/offline/review',
  /** GET (pc:manage): OfflineReviewRow */
  reviewOne: (id: number) => `/api/pcs/offline/review/${id}`,
  /** POST OfflineResolveRequest (pc:manage): OfflineReviewRow */
  reviewResolve: (id: number) => `/api/pcs/offline/review/${id}/resolve`,
} as const;

/* ------------------------------------------------------------------ the PIN */

const pin = z.string().regex(OFFLINE_PIN_RE);

export const OfflinePinSetSchema = z.object({ pin, currentPassword: z.string().min(1).max(200) }).strict();
export type OfflinePinSetRequest = z.infer<typeof OfflinePinSetSchema>;

export const OfflinePinManagerSchema = z.object({ pin }).strict();
export type OfflinePinManagerRequest = z.infer<typeof OfflinePinManagerSchema>;

export interface OfflineStaffRow {
  id: number;
  name: string;
  hasPin: boolean;
  pinSetAt: string | null;
}

/* ------------------------------------------------------------------ operations */

/** One entry of the PC's journal, as it was written. `body`'s shape depends on `kind` and is checked by the server. */
export const OfflineOpSchema = z
  .object({
    id: z.string().uuid(),
    v: z.number().int().min(1).max(1000),
    /** a kind this server does not know is kept for review, never refused */
    kind: z.string().min(1).max(40),
    /** who entered their PIN */
    staffId: z.number().int().positive(),
    /** the PC's clock when it happened */
    at: z.string().datetime({ offset: true }),
    /** server time minus the PC's clock at the last contact (added to `at`) */
    offsetMs: z.number().int().min(-100 * 365 * 86_400_000).max(100 * 365 * 86_400_000),
    /** what the paper said */
    no: z.string().regex(OFFLINE_NO_RE).max(OFFLINE_LIMITS.offlineNoMax).nullish(),
    body: z.record(z.string(), z.unknown()),
    /** that `staffId`'s PIN was entered: docs/CONTRACTS.md «Desktop offline». A missing or wrong one is kept for review, not refused */
    proof: z.string().max(200).nullish(),
  })
  .strict();
export type OfflineOp = z.infer<typeof OfflineOpSchema>;

export const OfflineBatchSchema = z
  .object({
    /** the epoch of the snapshot these operations were made on */
    epoch: z.string().uuid(),
    ops: z.array(OfflineOpSchema).min(1).max(OFFLINE_LIMITS.batchMax),
  })
  .strict();
export type OfflineBatchRequest = z.infer<typeof OfflineBatchSchema>;

export interface OfflineOpResult {
  id: string;
  /** `retry`: nothing was recorded, the server could not finish: send it again, with everything after it */
  state: OfflineOpState | 'retry';
  /** took effect (true for `applied`, and for a `resolved` the manager applied) */
  applied: boolean;
  reason: OfflineReason | null;
  /** the refusal's API code when reason = `refused` */
  code: string | null;
  /** the official number and what the operation created */
  result: Record<string, unknown> | null;
}

export interface OfflineBatchResponse {
  /** in the order sent; shorter than the request when the call stopped at a `retry` */
  results: OfflineOpResult[];
  /** the server's clock (the PC keeps `serverTime − its clock` as its offset) */
  serverTime: string;
}

/* ------------------------------------------------------------------ where an operation's cash is */

/**
 * On every operation that moves cash: `shiftId`, a shift the snapshot said was open for this user (`openShifts`) and they went on working in; or, no shift
 * known for them, `drawerId`, the box the PC is using (`accounting.drawers`). Neither: the rule online uses (docs/CONTRACTS.md «Desktop offline»).
 */
export const OfflineShiftRefSchema = z.object({ shiftId: z.number().int().positive().nullish(), drawerId: z.number().int().positive().nullish() });

/* ------------------------------------------------------------------ review */

export interface OfflineReviewRow {
  id: number;
  opId: string;
  kind: string;
  state: OfflineOpState;
  /** took effect on the books */
  applied: boolean;
  /** still waits for a manager */
  open: boolean;
  /** the earliest operation of this PC to settle before «تطبيق» can run on this one; null = nothing is in the way */
  blockedBy: number | null;
  reason: OfflineReason | null;
  code: string | null;
  message: string | null;
  offlineNo: string | null;
  deviceNo: number | null;
  deviceName: string | null;
  staffId: number;
  staffName: string | null;
  /** when it happened, corrected by the PC's offset */
  at: string;
  receivedAt: string;
  /** what the PC sent, always */
  body: Record<string, unknown>;
  /** what a manager applied in its place */
  correctedBody: Record<string, unknown> | null;
  /** why this row has no valid proof of who worked (`pin_missing`, `pin_proof_missing`, `pin_proof_invalid`), whatever its reason says; null = it has one */
  attribution: string | null;
  result: Record<string, unknown> | null;
  resolution: 'applied' | 'dismissed' | 'acknowledged' | null;
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
}

export interface OfflineReviewPage {
  rows: OfflineReviewRow[];
  /** pass as `before` for the next page */
  next: number | null;
  openCount: number;
}

export const OFFLINE_RESOLVE_ACTIONS = ['apply', 'dismiss', 'acknowledge'] as const;
export type OfflineResolveAction = (typeof OFFLINE_RESOLVE_ACTIONS)[number];

export const OfflineResolveSchema = z
  .object({
    action: z.enum(OFFLINE_RESOLVE_ACTIONS),
    note: z.string().trim().max(500).nullish(),
    /** `apply` only: what to apply instead of what the PC sent, checked by its kind's schema, in the operation's own shift, date and device */
    body: z.record(z.string(), z.unknown()).nullish(),
  })
  .strict();
export type OfflineResolveRequest = z.infer<typeof OfflineResolveSchema>;

/* ------------------------------------------------------------------ the snapshot */

export interface OfflineSnapshot {
  /** a new database (a center reset) has a new one: operations made on another epoch are never applied */
  epoch: string;
  generatedAt: string;
  /** what `generatedAt`'s day is in Cairo */
  today: string;
  device: { deviceNo: number; name: string; profile: string };
  center: {
    nameAr: string;
    nameEn: string | null;
    logo: string | null;
    lateAfterMin: number;
    receiptPaper: string;
    receiptFooter: string | null;
    paymentMethods: unknown;
    showPiasters: boolean;
    holidays: unknown;
    marks: unknown;
  };
  grades: { id: number; name: string; nameEn: string | null }[];
  students: {
    id: number;
    code: string;
    nameAr: string;
    nameEn: string | null;
    gradeId: number | null;
    phone: string | null;
    guardianPhone: string | null;
    guardianName: string | null;
    status: string;
    active: boolean;
  }[];
  groups: {
    id: number;
    name: string;
    subject: string | null;
    teacherId: number | null;
    teacher: string | null;
    state: string;
    active: boolean;
    startDate: string | null;
    endDate: string | null;
    schedule: unknown;
  }[];
  enrollments: { id: number; studentId: number; groupId: number; state: string; startDate: string | null; endDate: string | null }[];
  sessions: { id: number; groupId: number; date: string; startTime: string; endTime: string; state: string; lessonNo: number | null; teacherId: number | null }[];
  /** today's marks, so a second scan says «حضر» */
  attendance: { sessionId: number; studentId: number; status: string; checkInAt: string | null; recitationScore: number | null; recitationMax: number | null; homeworkScore: number | null; homeworkMax: number | null }[];
  /** only students who owe or hold anything */
  balances: { studentId: number; dueNow: number; overdue: number; totalOpen: number; nextDue: string | null; credit: number }[];
  installments: { id: number; studentId: number; enrollmentId: number | null; groupId: number | null; kind: string; dueDate: string; residual: number }[];
  lastPayments: { studentId: number; receiptNo: string; date: string; amount: number }[];
  exams: { id: number; groupId: number; name: string; date: string; maxScore: number }[];
  examResults: { examId: number; studentId: number; score: number | null; absent: boolean }[];
  items: { id: number; code: string; nameAr: string; nameEn: string | null; barcode: string | null; price: number; onHand: number; reserved: number; allowNegative: boolean; freeForEnrolled: boolean; groupId: number | null; subjectId: number | null; gradeId: number | null }[];
  freeGiven: { itemId: number; studentId: number }[];
  /** pre-orders ready to hand over */
  readyOrders: { id: number; orderNo: string; studentId: number; total: number; lines: { itemId: number; qty: number; free: boolean; unitPrice: number }[] }[];
  accounting: {
    live: boolean;
    requireShift: boolean;
    expenseLimit: number;
    drawers: { id: number; code: string; nameAr: string; nameEn: string | null; balance: number }[];
    treasuries: { id: number; code: string; nameAr: string; nameEn: string | null; kind: string }[];
    categories: { id: number; code: string; nameAr: string; nameEn: string | null; category: string }[];
  };
  /** the shifts open now, so a signed-in cashier is told theirs goes on: `shiftId` on their cash operations. Shifts open and close only online. `expected`: its cash when this file was made */
  openShifts: { id: number; shiftNo: string; drawerId: number; userId: number; openedAt: string; openingFloat: number; expected: number }[];
  /**
   * Those who may sign in on this PC: active, with a PIN. `pinVerifier`: `scrypt$N$r$p$<salt>$<check>`, base64: the app derives the key from the PIN
   * and compares its check (see docs/CONTRACTS.md). The key itself never leaves the server, and the app holds it only while someone is signed in.
   */
  staff: { id: number; name: string; isOwner: boolean; teacherId: number | null; perms: string[]; pinVerifier: string }[];
}

/** An `attendance` PC: its kinds of operation, and the only permissions its snapshot names. */
export const OFFLINE_ATTENDANCE_KINDS: readonly OfflineOpKind[] = ['attendance.check_in', 'attendance.marks'];
export const OFFLINE_ATTENDANCE_PERMS = ['attendance:mark', 'student:read'] as const;

/** The permissions a PC needs to know: what the reception screen checks. `*` for an owner. */
export const OFFLINE_STAFF_PERMS = [
  'payment:collect', 'attendance:mark', 'exam:mark', 'cash:shift', 'book:sell', 'expense:create', 'expense:approve', 'income:create', 'cash:transfer',
  'student:read', 'balance:read',
] as const;
