import type { ModelDef } from '../model.js';
import { ACTIVE_FIELD, CREATED_AT, opt } from './common.js';

// A plan type is a kind, not a state: no status colour (green/amber would read as paid/due). Plain neutral chips.
export const PLAN_TYPES = [
  opt('monthly', 'شهري', 'Monthly', undefined, ['شهرية', 'اشتراك شهري']),
  opt('per_session', 'بالحصة', 'Per session', undefined, ['حصة', 'بالحصه']),
  opt('full_course', 'الدورة كاملة', 'Full course', undefined, ['الكورس كامل', 'كورس', 'ترم']),
  opt('installments', 'أقساط', 'Installments', undefined, ['تقسيط', 'اقساط']),
];

// A payment method is a fact, not a state: no status colour (red would read as a failed payment). The badge renders
// these as plain neutral chips without a status dot.
export const PAYMENT_METHODS = [
  opt('cash', 'نقدًا', 'Cash', undefined, ['نقدي', 'نقدا', 'كاش']),
  opt('vodafone_cash', 'فودافون كاش', 'Vodafone Cash', undefined, ['فودافون', 'محفظة']),
  opt('instapay', 'إنستاباي', 'InstaPay', undefined, ['انستاباي', 'instapay']),
  opt('bank_transfer', 'تحويل بنكي', 'Bank transfer', undefined, ['تحويل', 'بنك']),
  opt('card', 'بطاقة بنكية', 'Card', undefined, ['فيزا', 'كارت', 'visa']),
  opt('other', 'أخرى', 'Other'),
  /** «تحصيل شركة الشحن» (D4): cash on delivery a carrier collected into the center's account — recorded by the system only */
  opt('carrier_cod', 'تحصيل شركة الشحن', 'Carrier cash on delivery'),
];

/**
 * Methods only the system records (D4, docs/INVENTORY.md): shown on receipts and lists (PAYMENT_METHODS), never offered —
 * not in the collect / refund schemas, the POS, the dialogs or the center's method picker (STAFF_PAYMENT_METHODS).
 */
export const SYSTEM_PAYMENT_METHODS: readonly string[] = ['carrier_cod'];

/** The methods staff may record and center settings may enable (PAYMENT_METHODS without the system ones). */
export const STAFF_PAYMENT_METHODS = PAYMENT_METHODS.filter((m) => !SYSTEM_PAYMENT_METHODS.includes(m.value));

export const PAY_STATUS = [
  opt('paid', 'مدفوع', 'Paid', 'ok'),
  opt('overdue', 'متأخر في السداد', 'Overdue', 'bad'),
  opt('partial', 'جزئي', 'Partial', 'warn'),
  opt('due', 'مستحق', 'Due', 'warn'),
  opt('upcoming', 'قادم', 'Upcoming', 'muted'),
  opt('cancelled', 'ملغى', 'Cancelled', 'muted'),
];

/** Payment-plan names seeded in colloquial Arabic before tenant migration 0003 → today's names (see LEGACY_GRADE_NAMES). */
export const LEGACY_PLAN_NAMES: Readonly<Record<string, string>> = {
  'الكورس كامل': 'الدورة كاملة',
};

export const paymentPlanModel: ModelDef = {
  name: 'payment-plan', table: 'paymentPlans', scope: 'tenant', icon: 'hand-coins',
  label: { one: { ar: 'خطة دفع', en: 'Payment plan' }, many: { ar: 'خطط الدفع', en: 'Payment plans' } },
  rec: 'nameAr', order: 'nameAr asc', archivable: true, importable: true, exportable: true,
  upsertKeys: [['nameAr']],
  importValueAliases: LEGACY_PLAN_NAMES,
  fields: {
    nameAr: { type: 'char', label: { ar: 'اسم الخطة', en: 'Name (AR)' }, required: true, search: true, sort: true, list: true, imp: true, exp: true },
    nameEn: { type: 'char', label: { ar: 'الاسم بالإنجليزية', en: 'Name (EN)' }, search: true, list: 'optional', imp: true, exp: true, aliases: ['الاسم بالإنجليزي'] },
    type: { type: 'selection', label: { ar: 'النوع', en: 'Type' }, options: PLAN_TYPES, required: true, filter: true, groupBy: true, list: true, imp: true, exp: true },
    amount: { type: 'money', label: { ar: 'القيمة', en: 'Amount' }, required: true, min: 0, sort: true, list: true, imp: true, exp: true },
    installmentsCount: { type: 'int', label: { ar: 'عدد الأقساط', en: 'Installments' }, min: 1, max: 36, default: 1, list: 'optional', imp: true, exp: true },
    intervalMonths: { type: 'int', label: { ar: 'الفترة بين الدفعات (بالأشهر)', en: 'Every (months)' }, min: 1, max: 12, default: 1, imp: true, exp: true, aliases: ['كل كام شهر'] },
    registrationFee: { type: 'money', label: { ar: 'رسوم التسجيل', en: 'Registration fee' }, min: 0, default: 0, list: 'optional', imp: true, exp: true },
    dueDay: { type: 'int', label: { ar: 'يوم الاستحقاق', en: 'Due day' }, min: 1, max: 28, default: 1, imp: true, exp: true },
    chargeableStatuses: { type: 'tags', label: { ar: 'الحالات المحسوبة (بالحصة)', en: 'Chargeable statuses' }, default: ['present', 'late'] },
    prorateFirstMonth: { type: 'bool', label: { ar: 'حساب أول شهر بالتناسب', en: 'Prorate first month' }, default: false },
    active: ACTIVE_FIELD,
  },
  form: [{ fields: ['nameAr', 'nameEn', 'type', 'amount', 'installmentsCount', 'intervalMonths', 'registrationFee', 'dueDay', 'prorateFirstMonth'] }],
};

export const studentPlanModel: ModelDef = {
  name: 'student-plan', money: true, table: 'studentPlans', scope: 'tenant', icon: 'file-signature',
  label: { one: { ar: 'خطة طالب', en: 'Student plan' }, many: { ar: 'خطط الطلاب', en: 'Student plans' } },
  rec: 'id', order: 'id desc', exportable: true,
  crud: { create: false, delete: false },
  grantable: ['create'], // «تعيين خطة دفع» (POST /api/students/:id/plans) checks student-plan:create or payment:collect
  fields: {
    studentId: { type: 'many2one', label: { ar: 'الطالب', en: 'Student' }, readonly: true, relation: { model: 'student', display: 'nameAr', importKeys: ['code'] }, filter: true, search: true, list: true, exp: true },
    enrollmentId: { type: 'many2one', label: { ar: 'الاشتراك', en: 'Enrollment' }, readonly: true, relation: { model: 'enrollment', display: 'id', importKeys: [] }, filter: true },
    groupId: { type: 'many2one', label: { ar: 'المجموعة', en: 'Group' }, sql: '(select e.group_id from enrollments e where e.id = t.enrollment_id)', relation: { model: 'group', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true },
    planId: { type: 'many2one', label: { ar: 'الخطة', en: 'Plan' }, readonly: true, relation: { model: 'payment-plan', display: 'nameAr', importKeys: ['nameAr'] }, filter: true, groupBy: true, list: true, exp: true },
    type: { type: 'selection', label: { ar: 'النوع', en: 'Type' }, options: PLAN_TYPES, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    amount: { type: 'money', label: { ar: 'القيمة', en: 'Amount' }, readonly: true, list: true, exp: true },
    installmentsCount: { type: 'int', label: { ar: 'عدد الأقساط', en: 'Installments' }, readonly: true },
    intervalMonths: { type: 'int', label: { ar: 'الفترة بين الدفعات (بالأشهر)', en: 'Every (months)' }, readonly: true },
    dueDay: { type: 'int', label: { ar: 'يوم الاستحقاق', en: 'Due day' }, readonly: true },
    registrationFee: { type: 'money', label: { ar: 'رسوم التسجيل', en: 'Registration fee' }, readonly: true },
    startDate: { type: 'date', label: { ar: 'من', en: 'Start' }, readonly: true, filter: true, sort: true, list: true, exp: true },
    endDate: { type: 'date', label: { ar: 'إلى', en: 'End' }, filter: true, sort: true, exp: true },
    // the price and the discount change only through «تعديل الخطة» (POST /api/student-plans/:id/edit), which re-prices the dues
    discountType: { type: 'selection', label: { ar: 'نوع الخصم', en: 'Discount type' }, options: [opt('none', 'بدون', 'None'), opt('percent', 'نسبة %', 'Percent'), opt('fixed', 'مبلغ ثابت', 'Fixed')], readonly: true, filter: true, exp: true },
    discountValue: { type: 'decimal', label: { ar: 'قيمة الخصم', en: 'Discount' }, readonly: true, list: 'optional', exp: true },
    discountReason: {
      type: 'selection', label: { ar: 'سبب الخصم', en: 'Discount reason' }, readonly: true, filter: true, groupBy: true, exp: true,
      options: [opt('siblings', 'خصم الإخوة', 'Siblings'), opt('orphan', 'يتيم', 'Orphan'), opt('excellence', 'تفوق', 'Excellence'), opt('staff', 'أبناء العاملين', 'Staff'), opt('other', 'أخرى', 'Other')],
    },
    discountNote: { type: 'char', label: { ar: 'ملاحظة الخصم', en: 'Discount note' }, readonly: true },
    state: {
      type: 'selection', label: { ar: 'الحالة', en: 'Status' }, filter: true, groupBy: true, list: true, exp: true,
      options: [opt('active', 'سارية', 'Active', 'ok'), opt('paused', 'متوقفة', 'Paused', 'warn'), opt('closed', 'مغلقة', 'Closed', 'info'), opt('cancelled', 'ملغاة', 'Cancelled', 'muted')],
    },
    createdAt: CREATED_AT,
  },
};

export const installmentModel: ModelDef = {
  name: 'installment', money: true, table: 'installments', scope: 'tenant', icon: 'receipt-text',
  label: { one: { ar: 'مستحق', en: 'Installment' }, many: { ar: 'المستحقات', en: 'Installments' } },
  rec: 'id', order: 'dueDate asc, id asc', exportable: true,
  crud: { create: false, delete: false },
  fields: {
    studentId: { type: 'many2one', label: { ar: 'الطالب', en: 'Student' }, readonly: true, relation: { model: 'student', display: 'nameAr', importKeys: ['code'] }, filter: true, groupBy: true, search: true, list: true, exp: true },
    groupId: { type: 'many2one', label: { ar: 'المجموعة', en: 'Group' }, readonly: true, relation: { model: 'group', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true },
    studentPlanId: { type: 'many2one', label: { ar: 'خطة الطالب', en: 'Student plan' }, readonly: true, relation: { model: 'student-plan', display: 'id', importKeys: [] }, filter: true },
    enrollmentId: { type: 'many2one', label: { ar: 'الاشتراك', en: 'Enrollment' }, readonly: true, relation: { model: 'enrollment', display: 'id', importKeys: [] }, filter: true },
    kind: {
      type: 'selection', label: { ar: 'النوع', en: 'Kind' }, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true,
      options: [opt('registration', 'رسوم تسجيل', 'Registration'), opt('monthly', 'رسوم شهرية', 'Monthly'), opt('session', 'حصة', 'Session'), opt('installment', 'قسط', 'Installment'), opt('full', 'الدورة كاملة', 'Full course'), opt('extra', 'إضافي', 'Extra'), opt('opening', 'رصيد سابق', 'Opening balance')],
    },
    seqNo: { type: 'int', label: { ar: 'رقم القسط', en: '#' }, readonly: true },
    periodMonth: { type: 'date', label: { ar: 'عن شهر', en: 'For month' }, readonly: true, filter: true, groupBy: ['month'], list: 'optional', exp: true },
    dueDate: { type: 'date', label: { ar: 'تاريخ الاستحقاق', en: 'Due date' }, filter: true, sort: true, groupBy: ['week', 'month'], list: true, exp: true },
    amount: { type: 'money', label: { ar: 'المبلغ', en: 'Amount' }, readonly: true, agg: 'sum', list: true, exp: true },
    discountAmount: { type: 'money', label: { ar: 'الخصم', en: 'Discount' }, readonly: true, agg: 'sum', list: 'optional', exp: true },
    paidAmount: { type: 'money', label: { ar: 'المدفوع', en: 'Paid' }, readonly: true, agg: 'sum', list: true, exp: true },
    residual: { type: 'money', label: { ar: 'المتبقي', en: 'Remaining' }, readonly: true, filter: true, sort: true, agg: 'sum', list: true, exp: true },
    payStatus: {
      type: 'selection', label: { ar: 'حالة الدفع', en: 'Payment status' }, options: PAY_STATUS, filter: true, groupBy: true, list: true, exp: true,
      sql: "(case when t.state = 'cancelled' or t.state = 'waived' then 'cancelled' when t.residual <= 0 then 'paid' when t.due_date + coalesce((select c.grace_days from center_settings c where c.id = 1), 0) < current_date then 'overdue' when t.paid_amount > 0 then 'partial' when t.due_date <= current_date then 'due' else 'upcoming' end)",
    },
    state: {
      type: 'selection', label: { ar: 'الحالة', en: 'Status' }, readonly: true, filter: true, groupBy: true, exp: true,
      options: [opt('open', 'مفتوح', 'Open', 'warn'), opt('paid', 'مدفوع', 'Paid', 'ok'), opt('waived', 'معفى', 'Waived', 'muted'), opt('cancelled', 'ملغى', 'Cancelled', 'muted')],
    },
    note: { type: 'char', label: { ar: 'ملاحظة', en: 'Note' }, list: 'optional', exp: true },
  },
  filters: [
    { key: 'open', group: 'state', label: { ar: 'غير مدفوع', en: 'Unpaid' }, domain: ['residual', '>', 0] },
    { key: 'overdue', group: 'pay', label: { ar: 'متأخر في السداد', en: 'Overdue' }, domain: ['payStatus', '=', 'overdue'] },
    { key: 'due_month', group: 'date', label: { ar: 'مستحق هذا الشهر', en: 'Due this month' }, domain: ['dueDate', 'range', 'this_month'] },
  ],
  defaultFilters: ['open'],
};

export const paymentModel: ModelDef = {
  name: 'payment', money: true, table: 'payments', scope: 'tenant', icon: 'banknote',
  label: { one: { ar: 'دفعة', en: 'Payment' }, many: { ar: 'المدفوعات', en: 'Payments' } },
  rec: 'receiptNo', order: 'paymentDate desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    receiptNo: { type: 'char', label: { ar: 'رقم الإيصال', en: 'Receipt #' }, readonly: true, search: true, sort: true, list: true, exp: true },
    paymentDate: { type: 'date', label: { ar: 'التاريخ', en: 'Date' }, readonly: true, filter: true, sort: true, groupBy: ['day', 'week', 'month', 'year'], list: true, exp: true },
    studentId: { type: 'many2one', label: { ar: 'الطالب', en: 'Student' }, readonly: true, relation: { model: 'student', display: 'nameAr', importKeys: ['code'] }, filter: true, groupBy: true, search: true, list: true, exp: true },
    amount: { type: 'money', label: { ar: 'المبلغ', en: 'Amount' }, readonly: true, filter: true, sort: true, agg: 'sum', list: true, exp: true },
    method: { type: 'selection', label: { ar: 'طريقة الدفع', en: 'Method' }, options: PAYMENT_METHODS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    reference: { type: 'char', label: { ar: 'رقم العملية', en: 'Reference' }, readonly: true, search: true, list: 'optional', exp: true },
    receivedBy: { type: 'many2one', label: { ar: 'المستلم', en: 'Received by' }, readonly: true, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
    unallocatedAmount: { type: 'money', label: { ar: 'رصيد غير مخصص', en: 'Unallocated' }, readonly: true, agg: 'sum', list: 'optional', exp: true },
    /** what refunds drew from this payment («استرداد»): amount = allocated + unallocated + refunded */
    refundedAmount: { type: 'money', label: { ar: 'المبلغ المُسترد', en: 'Refunded' }, readonly: true, agg: 'sum', list: 'optional', exp: true },
    state: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, readonly: true, filter: true, groupBy: true, list: true, exp: true, options: [opt('posted', 'مسجلة', 'Posted', 'ok'), opt('void', 'ملغاة', 'Void', 'bad')] },
    voidReason: { type: 'char', label: { ar: 'سبب الإلغاء', en: 'Void reason' }, readonly: true, exp: true },
    voidedAt: { type: 'datetime', label: { ar: 'وقت الإلغاء', en: 'Voided at' }, readonly: true },
    notes: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, readonly: true, exp: true },
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'today', group: 'date', label: { ar: 'اليوم', en: 'Today' }, domain: ['paymentDate', '=', '$today'] },
    { key: 'this_month', group: 'date', label: { ar: 'هذا الشهر', en: 'This month' }, domain: ['paymentDate', 'range', 'this_month'] },
    { key: 'last_month', group: 'date', label: { ar: 'الشهر الماضي', en: 'Last month' }, domain: ['paymentDate', 'range', 'last_month'] },
    { key: 'posted', group: 'state', label: { ar: 'مسجلة', en: 'Posted' }, domain: ['state', '=', 'posted'] },
    { key: 'void', group: 'state', label: { ar: 'ملغاة', en: 'Void' }, domain: ['state', '=', 'void'] },
  ],
  defaultFilters: ['posted'],
};

export const REFUND_STATES = [opt('posted', 'مسجلة', 'Posted', 'ok'), opt('void', 'ملغاة', 'Void', 'bad')];

/**
 * Refunds («عمليات الاسترداد»): money paid back to a student from their credit and the charges staff released. Created
 * and voided only through API.refunds (payment:refund); the list, filters, totals and export are the generic engine.
 */
export const refundModel: ModelDef = {
  name: 'refund', money: true, table: 'refunds', scope: 'tenant', icon: 'banknote-arrow-down',
  label: { one: { ar: 'عملية استرداد', en: 'Refund' }, many: { ar: 'عمليات الاسترداد', en: 'Refunds' } },
  rec: 'refundNo', order: 'refundDate desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    refundNo: { type: 'char', label: { ar: 'رقم الإيصال', en: 'Voucher #' }, readonly: true, search: true, sort: true, list: true, exp: true },
    refundDate: { type: 'date', label: { ar: 'التاريخ', en: 'Date' }, readonly: true, filter: true, sort: true, groupBy: ['day', 'week', 'month', 'year'], list: true, exp: true },
    studentId: { type: 'many2one', label: { ar: 'الطالب', en: 'Student' }, readonly: true, relation: { model: 'student', display: 'nameAr', importKeys: ['code'] }, filter: true, groupBy: true, search: true, list: true, exp: true },
    amount: { type: 'money', label: { ar: 'المبلغ', en: 'Amount' }, readonly: true, filter: true, sort: true, agg: 'sum', list: true, exp: true },
    deductionAmount: { type: 'money', label: { ar: 'مبلغ مستقطع', en: 'Deduction' }, readonly: true, agg: 'sum', list: 'optional', exp: true },
    method: { type: 'selection', label: { ar: 'طريقة الصرف', en: 'Method' }, options: PAYMENT_METHODS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    reference: { type: 'char', label: { ar: 'رقم العملية', en: 'Reference' }, readonly: true, search: true, list: 'optional', exp: true },
    reason: { type: 'char', label: { ar: 'السبب', en: 'Reason' }, readonly: true, search: true, list: 'optional', exp: true },
    paidBy: { type: 'many2one', label: { ar: 'القائم بالصرف', en: 'Paid by' }, readonly: true, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
    deactivated: { type: 'bool', label: { ar: 'سحب من المجموعات', en: 'Withdrawn from groups' }, readonly: true, filter: true, list: 'optional', exp: true },
    state: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, readonly: true, filter: true, groupBy: true, list: true, exp: true, options: REFUND_STATES },
    voidReason: { type: 'char', label: { ar: 'سبب الإلغاء', en: 'Void reason' }, readonly: true, exp: true },
    voidedAt: { type: 'datetime', label: { ar: 'وقت الإلغاء', en: 'Voided at' }, readonly: true },
    notes: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, readonly: true, exp: true },
    createdAt: CREATED_AT,
  },
  // read-only: the record a notification opens (the voucher prints from the student account)
  form: [
    { fields: ['refundNo', 'refundDate', 'studentId', 'amount', 'deductionAmount', 'method', 'reference', 'paidBy', 'reason', 'deactivated', 'notes'] },
    { label: { ar: 'الإلغاء', en: 'Cancellation' }, fields: ['voidReason', 'voidedAt'] },
  ],
  filters: [
    { key: 'today', group: 'date', label: { ar: 'اليوم', en: 'Today' }, domain: ['refundDate', '=', '$today'] },
    { key: 'this_month', group: 'date', label: { ar: 'هذا الشهر', en: 'This month' }, domain: ['refundDate', 'range', 'this_month'] },
    { key: 'last_month', group: 'date', label: { ar: 'الشهر الماضي', en: 'Last month' }, domain: ['refundDate', 'range', 'last_month'] },
    { key: 'posted', group: 'state', label: { ar: 'مسجلة', en: 'Posted' }, domain: ['state', '=', 'posted'] },
    { key: 'void', group: 'state', label: { ar: 'ملغاة', en: 'Void' }, domain: ['state', '=', 'void'] },
  ],
  defaultFilters: ['posted'],
};
