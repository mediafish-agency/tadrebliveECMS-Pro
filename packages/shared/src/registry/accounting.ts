import type { ModelDef } from '../model.js';
import { CREATED_AT, opt } from './common.js';

/**
 * «الحسابات» (accounting.ts, docs/ACCOUNTING.md): the generic engine's lists of the cash documents, the shifts and the
 * journal. Everything that posts is a custom endpoint (API.acc.*), so these models are read-only here (`grantable`
 * create = the permission the custom endpoint checks: `expense:create`, `income:create`). Every model is about money
 * (`money: true`): never for a teacher-limited user. The secretary sees only the documents she recorded.
 */

export const CASH_DOC_STATE_OPTIONS = [
  opt('pending', 'في انتظار الاعتماد', 'Awaiting approval', 'warn'),
  opt('posted', 'مُرحّل', 'Posted', 'ok'),
  opt('void', 'ملغى', 'Void', 'muted'),
];

export const CASH_TRANSFER_KIND_OPTIONS = [
  opt('in', 'إيداع نقدية', 'Cash in'),
  opt('out', 'سحب نقدية', 'Cash out'),
  opt('transfer', 'تحويل بين الخزائن', 'Transfer'),
];

export const SHIFT_STATE_OPTIONS = [
  opt('open', 'مفتوحة', 'Open', 'warn'),
  opt('closed', 'مغلقة', 'Closed', 'ok'),
];

export const ACC_ENTRY_KIND_OPTIONS = [
  opt('auto', 'آلي من مستند', 'From a document'),
  opt('sync', 'تسوية حساب طالب أو مخزون', 'Student / stock adjustment'),
  opt('manual', 'قيد يدوي', 'Manual'),
  opt('reversal', 'قيد عكسي', 'Reversal'),
];

export const ACC_SOURCE_OPTIONS = [
  opt('payment', 'إيصال تحصيل', 'Receipt'),
  opt('refund', 'استرداد', 'Refund'),
  opt('cash_sale', 'بيع سريع', 'Walk-in sale'),
  opt('student', 'حساب طالب', 'Student account'),
  opt('inv_receipt', 'إذن استلام', 'Goods receipt'),
  opt('inv_order', 'طلب كتب', 'Book order'),
  opt('inv_return', 'مرتجع كتب', 'Book return'),
  opt('inv_count', 'جرد', 'Stock count'),
  opt('inv_item', 'صنف', 'Item'),
  opt('expense', 'مصروف', 'Expense'),
  opt('other_income', 'إيراد متنوع', 'Other income'),
  opt('cash_transfer', 'إيداع وسحب نقدية', 'Cash transfer'),
  opt('cash_session', 'وردية صندوق', 'Cash shift'),
  opt('manual', 'قيد يدوي', 'Manual journal'),
  opt('vendor_bill', 'فاتورة مورد', 'Vendor bill'),
  opt('vendor_payment', 'سداد مورد', 'Vendor payment'),
  opt('opening', 'أرصدة افتتاحية', 'Opening balances'),
  opt('go_live', 'بدء الحسابات', 'Go-live'),
];

const OWN = { role: 'secretary', domain: ['createdBy', '=', '$uid'] as ['createdBy', '=', '$uid'] };
const ACCOUNT = (label: { ar: string; en: string }, extra: object = {}) => ({
  type: 'many2one' as const, label, readonly: true, relation: { model: 'acc-account', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: true, exp: true, ...extra,
});
const USER = (label: { ar: string; en: string }, list: boolean | 'optional' = 'optional') => ({
  type: 'many2one' as const, label, readonly: true, relation: { model: 'user', display: 'name', importKeys: [] }, filter: true, groupBy: true, list, exp: true,
});

/** «المصروفات» EX-…: recorded by POST API.acc.expenses (expense:create), approved / voided there. */
export const expenseModel: ModelDef = {
  name: 'expense', money: true, table: 'accExpenses', scope: 'tenant', icon: 'receipt',
  label: { one: { ar: 'مصروف', en: 'Expense' }, many: { ar: 'المصروفات', en: 'Expenses' } },
  rec: 'expenseNo', order: 'date desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  grantable: ['create'],
  emptyHint: { ar: 'لا توجد مصروفات بعد. سجّل مصروفًا من «مصروف جديد» أو من شاشة الاستقبال.', en: 'No expenses yet. Record one with “New expense” or at the reception screen.' },
  recordRules: [OWN],
  fields: {
    expenseNo: { type: 'char', label: { ar: 'رقم المصروف', en: 'Expense #' }, readonly: true, search: true, sort: true, list: true, exp: true },
    date: { type: 'date', label: { ar: 'التاريخ', en: 'Date' }, readonly: true, filter: true, sort: true, groupBy: ['day', 'month', 'year'], list: true, exp: true },
    categoryId: ACCOUNT({ ar: 'البند', en: 'Category' }),
    amount: { type: 'money', label: { ar: 'المبلغ', en: 'Amount' }, readonly: true, agg: 'sum', sort: true, list: true, exp: true },
    treasuryId: ACCOUNT({ ar: 'صُرف من', en: 'Paid from' }, { list: 'optional' }),
    payee: { type: 'char', label: { ar: 'المستفيد', en: 'Payee' }, readonly: true, search: true, list: true, exp: true },
    note: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, readonly: true, search: true, exp: true },
    state: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: CASH_DOC_STATE_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    sessionId: { type: 'many2one', label: { ar: 'الوردية', en: 'Shift' }, readonly: true, relation: { model: 'cash-session', display: 'shiftNo', importKeys: [] }, filter: true, list: 'optional', exp: true },
    /** the photo or receipt (API.acc.attachment; the record page's panel shows it) */
    attachmentId: { type: 'int', label: { ar: 'المرفق', en: 'Attachment' }, readonly: true },
    createdBy: USER({ ar: 'سجّله', en: 'Recorded by' }, true),
    approvedBy: USER({ ar: 'اعتمده', en: 'Approved by' }),
    approvedAt: { type: 'datetime', label: { ar: 'وقت الاعتماد', en: 'Approved at' }, readonly: true, list: 'optional', exp: true },
    voidReason: { type: 'char', label: { ar: 'سبب الإلغاء', en: 'Void reason' }, readonly: true, exp: true },
    createdAt: CREATED_AT,
  },
  // the photo is the record page's panel (features/accounting), not a form field
  form: [{ fields: ['expenseNo', 'date', 'categoryId', 'amount', 'treasuryId', 'payee', 'note', 'state', 'sessionId', 'createdBy', 'approvedBy', 'approvedAt', 'voidReason', 'createdAt'] }],
  filters: [
    { key: 'pending', group: 'state', label: { ar: 'في انتظار الاعتماد', en: 'Awaiting approval' }, domain: ['state', '=', 'pending'] },
    { key: 'posted', group: 'state', label: { ar: 'مُرحّلة', en: 'Posted' }, domain: ['state', '=', 'posted'] },
    { key: 'today', group: 'date', label: { ar: 'اليوم', en: 'Today' }, domain: ['date', 'range', 'today'] },
    { key: 'this_month', group: 'date', label: { ar: 'هذا الشهر', en: 'This month' }, domain: ['date', 'range', 'this_month'] },
  ],
};

/** «الإيرادات المتنوعة» OI-…: POST API.acc.income (income:create). */
export const incomeModel: ModelDef = {
  name: 'income', money: true, table: 'accOtherIncome', scope: 'tenant', icon: 'hand-coins',
  label: { one: { ar: 'إيراد متنوع', en: 'Other income' }, many: { ar: 'الإيرادات المتنوعة', en: 'Other income' } },
  rec: 'incomeNo', order: 'date desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  grantable: ['create'],
  emptyHint: { ar: 'لا توجد إيرادات متنوعة بعد.', en: 'No other income yet.' },
  recordRules: [OWN],
  fields: {
    incomeNo: { type: 'char', label: { ar: 'رقم الإيراد', en: 'Income #' }, readonly: true, search: true, sort: true, list: true, exp: true },
    date: { type: 'date', label: { ar: 'التاريخ', en: 'Date' }, readonly: true, filter: true, sort: true, groupBy: ['day', 'month', 'year'], list: true, exp: true },
    categoryId: ACCOUNT({ ar: 'البند', en: 'Category' }),
    amount: { type: 'money', label: { ar: 'المبلغ', en: 'Amount' }, readonly: true, agg: 'sum', sort: true, list: true, exp: true },
    treasuryId: ACCOUNT({ ar: 'استُلم في', en: 'Received into' }, { list: 'optional' }),
    payer: { type: 'char', label: { ar: 'من', en: 'From' }, readonly: true, search: true, list: true, exp: true },
    note: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, readonly: true, search: true, exp: true },
    state: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: CASH_DOC_STATE_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    sessionId: { type: 'many2one', label: { ar: 'الوردية', en: 'Shift' }, readonly: true, relation: { model: 'cash-session', display: 'shiftNo', importKeys: [] }, filter: true, list: 'optional', exp: true },
    createdBy: USER({ ar: 'سجّله', en: 'Recorded by' }, true),
    voidReason: { type: 'char', label: { ar: 'سبب الإلغاء', en: 'Void reason' }, readonly: true, exp: true },
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'today', group: 'date', label: { ar: 'اليوم', en: 'Today' }, domain: ['date', 'range', 'today'] },
    { key: 'this_month', group: 'date', label: { ar: 'هذا الشهر', en: 'This month' }, domain: ['date', 'range', 'this_month'] },
  ],
};

/** «إيداع وسحب نقدية» and back-office transfers CT-…: POST API.acc.transfers (cash:shift at the POS, cash:transfer). */
export const cashTransferModel: ModelDef = {
  name: 'cash-transfer', money: true, table: 'accCashTransfers', scope: 'tenant', icon: 'arrow-left-right',
  label: { one: { ar: 'تحويل نقدية', en: 'Cash transfer' }, many: { ar: 'إيداع وسحب النقدية', en: 'Cash transfers' } },
  rec: 'transferNo', order: 'date desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  recordRules: [OWN],
  fields: {
    transferNo: { type: 'char', label: { ar: 'الرقم', en: 'Number' }, readonly: true, search: true, sort: true, list: true, exp: true },
    date: { type: 'date', label: { ar: 'التاريخ', en: 'Date' }, readonly: true, filter: true, sort: true, groupBy: ['day', 'month'], list: true, exp: true },
    kind: { type: 'selection', label: { ar: 'النوع', en: 'Kind' }, options: CASH_TRANSFER_KIND_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    fromId: ACCOUNT({ ar: 'من', en: 'From' }),
    toId: ACCOUNT({ ar: 'إلى', en: 'To' }),
    amount: { type: 'money', label: { ar: 'المبلغ', en: 'Amount' }, readonly: true, agg: 'sum', sort: true, list: true, exp: true },
    note: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, readonly: true, search: true, exp: true },
    state: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: CASH_DOC_STATE_OPTIONS.filter((o) => o.value !== 'pending'), readonly: true, filter: true, groupBy: true, list: true, exp: true },
    sessionId: { type: 'many2one', label: { ar: 'الوردية', en: 'Shift' }, readonly: true, relation: { model: 'cash-session', display: 'shiftNo', importKeys: [] }, filter: true, list: 'optional', exp: true },
    createdBy: USER({ ar: 'سجّله', en: 'Recorded by' }, true),
    voidReason: { type: 'char', label: { ar: 'سبب الإلغاء', en: 'Void reason' }, readonly: true, exp: true },
    createdAt: CREATED_AT,
  },
};

/** «ورديات الصندوق» SH-…: opened / closed by API.acc.shifts (cash:shift); the report is API.acc.shiftReport. */
export const cashSessionModel: ModelDef = {
  name: 'cash-session', money: true, table: 'cashSessions', scope: 'tenant', icon: 'vault',
  label: { one: { ar: 'وردية صندوق', en: 'Cash shift' }, many: { ar: 'ورديات الصندوق', en: 'Cash shifts' } },
  rec: 'shiftNo', order: 'openedAt desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  recordRules: [{ role: 'secretary', domain: ['userId', '=', '$uid'] }],
  fields: {
    shiftNo: { type: 'char', label: { ar: 'رقم الوردية', en: 'Shift #' }, readonly: true, search: true, sort: true, list: true, exp: true },
    drawerId: ACCOUNT({ ar: 'الصندوق', en: 'Drawer' }),
    userId: USER({ ar: 'الكاشير', en: 'Cashier' }, true),
    state: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: SHIFT_STATE_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    openedAt: { type: 'datetime', label: { ar: 'فُتحت', en: 'Opened' }, readonly: true, filter: true, sort: true, groupBy: ['day', 'month'], list: true, exp: true },
    openingFloat: { type: 'money', label: { ar: 'رصيد البداية', en: 'Opening float' }, readonly: true, list: 'optional', exp: true },
    closedAt: { type: 'datetime', label: { ar: 'أُغلقت', en: 'Closed' }, readonly: true, sort: true, list: true, exp: true },
    expected: { type: 'money', label: { ar: 'النقدية المتوقعة', en: 'Expected cash' }, readonly: true, list: true, exp: true },
    counted: { type: 'money', label: { ar: 'النقدية المعدودة', en: 'Counted cash' }, readonly: true, list: true, exp: true },
    variance: { type: 'money', label: { ar: 'الفرق', en: 'Over / short' }, readonly: true, agg: 'sum', list: true, exp: true },
    varianceReason: { type: 'char', label: { ar: 'سبب الفرق', en: 'Reason' }, readonly: true, exp: true },
    handover: { type: 'money', label: { ar: 'المسلَّم للخزينة', en: 'Handed over' }, readonly: true, list: 'optional', exp: true },
  },
  filters: [
    { key: 'open', group: 'state', label: { ar: 'المفتوحة', en: 'Open' }, domain: ['state', '=', 'open'] },
    { key: 'today', group: 'date', label: { ar: 'اليوم', en: 'Today' }, domain: ['openedAt', 'range', 'today'] },
    { key: 'with_variance', group: 'var', label: { ar: 'بها فرق', en: 'With a difference' }, domain: ['variance', '!=', 0] },
  ],
};

/** «القيود»: every journal entry (posted by the posting service or a manual journal); read-only (acc:read). */
export const accEntryModel: ModelDef = {
  name: 'acc-entry', money: true, table: 'accEntries', scope: 'tenant', icon: 'book-open-text',
  label: { one: { ar: 'قيد', en: 'Journal entry' }, many: { ar: 'القيود', en: 'Journal entries' } },
  rec: 'id', order: 'entryDate desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    entryDate: { type: 'date', label: { ar: 'التاريخ', en: 'Date' }, readonly: true, filter: true, sort: true, groupBy: ['day', 'month', 'year'], list: true, exp: true },
    kind: { type: 'selection', label: { ar: 'النوع', en: 'Kind' }, options: ACC_ENTRY_KIND_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    sourceType: { type: 'selection', label: { ar: 'المستند', en: 'Document' }, options: ACC_SOURCE_OPTIONS, openOptions: true, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    sourceRef: { type: 'char', label: { ar: 'رقم المستند', en: 'Document #' }, readonly: true, search: true, list: true, exp: true },
    memo: { type: 'char', label: { ar: 'البيان', en: 'Description' }, readonly: true, search: true, list: true, exp: true },
    total: { type: 'money', label: { ar: 'المبلغ', en: 'Amount' }, readonly: true, agg: 'sum', list: true, exp: true, finance: true },
    reversalOf: { type: 'int', label: { ar: 'عكس القيد', en: 'Reverses' }, readonly: true, list: 'optional', exp: true },
    createdBy: USER({ ar: 'بواسطة', en: 'By' }),
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'manual', group: 'kind', label: { ar: 'القيود اليدوية', en: 'Manual' }, domain: ['kind', '=', 'manual'] },
    { key: 'this_month', group: 'date', label: { ar: 'هذا الشهر', en: 'This month' }, domain: ['entryDate', 'range', 'this_month'] },
  ],
};

/** «دفتر الأستاذ» lines (read-only, exportable; acc:read). */
export const accLineModel: ModelDef = {
  name: 'acc-line', money: true, table: 'accLines', scope: 'tenant', icon: 'list',
  label: { one: { ar: 'سطر قيد', en: 'Journal line' }, many: { ar: 'أسطر القيود', en: 'Journal lines' } },
  rec: 'id', order: 'entryDate desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    entryDate: { type: 'date', label: { ar: 'التاريخ', en: 'Date' }, readonly: true, filter: true, sort: true, groupBy: ['day', 'month', 'year'], list: true, exp: true },
    entryId: { type: 'many2one', label: { ar: 'القيد', en: 'Entry' }, readonly: true, relation: { model: 'acc-entry', display: 'id', importKeys: [] }, filter: true, list: true, exp: true },
    accountId: ACCOUNT({ ar: 'الحساب', en: 'Account' }),
    debit: { type: 'money', label: { ar: 'مدين', en: 'Debit' }, readonly: true, agg: 'sum', list: true, exp: true, finance: true },
    credit: { type: 'money', label: { ar: 'دائن', en: 'Credit' }, readonly: true, agg: 'sum', list: true, exp: true, finance: true },
    partyType: { type: 'selection', label: { ar: 'نوع الطرف', en: 'Party type' }, readonly: true, filter: true, groupBy: true, exp: true,
      options: [opt('student', 'طالب', 'Student'), opt('vendor', 'مورد', 'Vendor'), opt('teacher', 'مدرس', 'Teacher'), opt('user', 'مستخدم', 'User')] },
    groupId: { type: 'many2one', label: { ar: 'المجموعة', en: 'Group' }, readonly: true, relation: { model: 'group', display: 'name', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
    teacherId: { type: 'many2one', label: { ar: 'المدرس', en: 'Teacher' }, readonly: true, relation: { model: 'teacher', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
    memo: { type: 'char', label: { ar: 'البيان', en: 'Description' }, readonly: true, search: true, list: true, exp: true },
  },
};

export const ACC_TYPE_OPTIONS = [
  opt('asset', 'أصول', 'Asset'),
  opt('liability', 'خصوم', 'Liability'),
  opt('equity', 'حقوق ملكية', 'Equity'),
  opt('revenue', 'إيرادات', 'Revenue'),
  opt('expense', 'مصروفات', 'Expense'),
];

export const TREASURY_KIND_OPTIONS = [
  opt('cash', 'خزينة نقدية', 'Cash'),
  opt('drawer', 'صندوق استقبال', 'Reception drawer'),
  opt('bank', 'حساب بنكي', 'Bank'),
  opt('wallet', 'محفظة إلكترونية', 'E-wallet'),
];

/**
 * «شجرة الحسابات» as a flat list (the tree page is features/accounting; edits go through API.acc.accounts, acc:journal).
 * Read with acc-account:read (admin, accountant); the cash forms read their options through API.acc.options.
 */
export const accAccountModel: ModelDef = {
  name: 'acc-account', money: true, table: 'accAccounts', scope: 'tenant', icon: 'network',
  label: { one: { ar: 'حساب', en: 'Account' }, many: { ar: 'شجرة الحسابات', en: 'Chart of accounts' } },
  rec: 'nameAr', order: 'code asc', exportable: true, archivable: true,
  crud: { create: false, update: false, delete: false },
  fields: {
    code: { type: 'char', label: { ar: 'رقم الحساب', en: 'Code' }, readonly: true, search: true, sort: true, list: true, exp: true },
    nameAr: { type: 'char', label: { ar: 'اسم الحساب', en: 'Name (AR)' }, readonly: true, search: true, sort: true, list: true, exp: true },
    nameEn: { type: 'char', label: { ar: 'الاسم بالإنجليزية', en: 'Name (EN)' }, readonly: true, search: true, list: 'optional', exp: true },
    type: { type: 'selection', label: { ar: 'النوع', en: 'Type' }, options: ACC_TYPE_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    parentId: { type: 'many2one', label: { ar: 'الحساب الرئيسي', en: 'Parent' }, readonly: true, relation: { model: 'acc-account', display: 'nameAr', importKeys: [] }, filter: true, groupBy: true, list: 'optional', exp: true },
    isGroup: { type: 'bool', label: { ar: 'حساب رئيسي', en: 'Heading' }, readonly: true, filter: true, list: 'optional', exp: true },
    treasuryKind: { type: 'selection', label: { ar: 'نوع الخزينة', en: 'Treasury kind' }, options: TREASURY_KIND_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    systemKey: { type: 'char', label: { ar: 'مفتاح النظام', en: 'System key' }, readonly: true, exp: true },
    active: { type: 'bool', label: { ar: 'نشط', en: 'Active' }, filter: true, readonly: true, default: true },
  },
  filters: [
    { key: 'treasuries', group: 'kind', label: { ar: 'الخزائن', en: 'Treasuries' }, domain: ['treasuryKind', 'set'] },
  ],
};

/* ------------------------------------------------------------------ ACC-2 */

export const VENDOR_BILL_KIND_OPTIONS = [
  opt('receipt', 'من أذون استلام', 'From goods receipts'),
  opt('expense', 'مصروفات بالآجل', 'Expenses on credit'),
  opt('opening', 'رصيد افتتاحي', 'Opening balance'),
];

export const VENDOR_DOC_STATE_OPTIONS = [
  opt('posted', 'مُرحّل', 'Posted', 'ok'),
  opt('void', 'ملغى', 'Void', 'muted'),
];

const VENDOR = { type: 'many2one' as const, label: { ar: 'المورد', en: 'Vendor' }, readonly: true, relation: { model: 'inv-supplier', display: 'name', importKeys: [] }, filter: true, groupBy: true, search: true, list: true, exp: true };

/**
 * «فواتير الموردين» VB-…: recorded by POST API.acc.vendorBills (vendor-bill:create), voided there (vendor-bill:delete =
 * «إلغاء»). Read-only here; the record page's panel shows the lines, the receipts, the payments and the actions.
 */
export const vendorBillModel: ModelDef = {
  name: 'vendor-bill', money: true, table: 'accVendorBills', scope: 'tenant', icon: 'file-text',
  label: { one: { ar: 'فاتورة مورد', en: 'Vendor bill' }, many: { ar: 'فواتير الموردين', en: 'Vendor bills' } },
  rec: 'billNo', order: 'date desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  grantable: ['create', 'delete'],
  emptyHint: { ar: 'لا توجد فواتير موردين بعد. سجّل فاتورة من «الموردون وفواتيرهم».', en: 'No vendor bills yet. Record one from “Vendors and bills”.' },
  fields: {
    billNo: { type: 'char', label: { ar: 'رقم الفاتورة', en: 'Bill #' }, readonly: true, search: true, sort: true, list: true, exp: true },
    date: { type: 'date', label: { ar: 'التاريخ', en: 'Date' }, readonly: true, filter: true, sort: true, groupBy: ['day', 'month', 'year'], list: true, exp: true },
    vendorId: VENDOR,
    kind: { type: 'selection', label: { ar: 'النوع', en: 'Kind' }, options: VENDOR_BILL_KIND_OPTIONS, readonly: true, filter: true, groupBy: true, list: 'optional', exp: true },
    reference: { type: 'char', label: { ar: 'رقم فاتورة المورد', en: 'Vendor invoice #' }, readonly: true, search: true, list: true, exp: true },
    dueDate: { type: 'date', label: { ar: 'تاريخ الاستحقاق', en: 'Due date' }, readonly: true, filter: true, sort: true, list: true, exp: true },
    amount: { type: 'money', label: { ar: 'المبلغ', en: 'Amount' }, readonly: true, agg: 'sum', sort: true, list: true, exp: true },
    paidAmount: { type: 'money', label: { ar: 'المسدَّد', en: 'Paid' }, readonly: true, agg: 'sum', list: 'optional', exp: true },
    openAmount: {
      type: 'money', label: { ar: 'المتبقي', en: 'Open' }, readonly: true, agg: 'sum', filter: true, list: true, exp: true,
      sql: "(case when t.state = 'posted' then t.amount - t.paid_amount else 0 end)",
    },
    state: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: VENDOR_DOC_STATE_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    note: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, readonly: true, search: true, exp: true },
    /** the vendor's invoice photo / PDF (the record page's panel shows it) */
    attachmentId: { type: 'int', label: { ar: 'المرفق', en: 'Attachment' }, readonly: true },
    createdBy: USER({ ar: 'سجّلها', en: 'Recorded by' }),
    voidReason: { type: 'char', label: { ar: 'سبب الإلغاء', en: 'Void reason' }, readonly: true, exp: true },
    createdAt: CREATED_AT,
  },
  form: [{ fields: ['billNo', 'date', 'vendorId', 'kind', 'reference', 'dueDate', 'amount', 'paidAmount', 'openAmount', 'state', 'note', 'createdBy', 'voidReason', 'createdAt'] }],
  filters: [
    { key: 'open', group: 'state', label: { ar: 'غير مسددة بالكامل', en: 'Not fully paid' }, domain: ['openAmount', '>', 0] },
    { key: 'void', group: 'state', label: { ar: 'الملغاة', en: 'Void' }, domain: ['state', '=', 'void'] },
    { key: 'this_month', group: 'date', label: { ar: 'هذا الشهر', en: 'This month' }, domain: ['date', 'range', 'this_month'] },
  ],
};

/** «سداد الموردين» VP-…: POST API.acc.vendorPayments (vendor-payment:create); voided there (vendor-payment:delete). */
export const vendorPaymentModel: ModelDef = {
  name: 'vendor-payment', money: true, table: 'accVendorPayments', scope: 'tenant', icon: 'banknote-arrow-up',
  label: { one: { ar: 'سداد مورد', en: 'Vendor payment' }, many: { ar: 'سداد الموردين', en: 'Vendor payments' } },
  rec: 'paymentNo', order: 'date desc, id desc', exportable: true,
  crud: { create: false, update: false, delete: false },
  grantable: ['create', 'delete'],
  emptyHint: { ar: 'لا توجد مبالغ مسددة للموردين بعد.', en: 'No vendor payments yet.' },
  fields: {
    paymentNo: { type: 'char', label: { ar: 'رقم السداد', en: 'Payment #' }, readonly: true, search: true, sort: true, list: true, exp: true },
    date: { type: 'date', label: { ar: 'التاريخ', en: 'Date' }, readonly: true, filter: true, sort: true, groupBy: ['day', 'month', 'year'], list: true, exp: true },
    vendorId: VENDOR,
    amount: { type: 'money', label: { ar: 'المبلغ', en: 'Amount' }, readonly: true, agg: 'sum', sort: true, list: true, exp: true },
    unallocatedAmount: { type: 'money', label: { ar: 'دفعة مقدمة غير موزعة', en: 'Unallocated (advance)' }, readonly: true, agg: 'sum', list: 'optional', exp: true },
    treasuryId: ACCOUNT({ ar: 'صُرف من', en: 'Paid from' }),
    reference: { type: 'char', label: { ar: 'المرجع', en: 'Reference' }, readonly: true, search: true, list: 'optional', exp: true },
    state: { type: 'selection', label: { ar: 'الحالة', en: 'Status' }, options: VENDOR_DOC_STATE_OPTIONS, readonly: true, filter: true, groupBy: true, list: true, exp: true },
    sessionId: { type: 'many2one', label: { ar: 'الوردية', en: 'Shift' }, readonly: true, relation: { model: 'cash-session', display: 'shiftNo', importKeys: [] }, filter: true, list: 'optional', exp: true },
    note: { type: 'text', label: { ar: 'ملاحظات', en: 'Notes' }, readonly: true, search: true, exp: true },
    createdBy: USER({ ar: 'سجّله', en: 'Recorded by' }, true),
    voidReason: { type: 'char', label: { ar: 'سبب الإلغاء', en: 'Void reason' }, readonly: true, exp: true },
    createdAt: CREATED_AT,
  },
  filters: [
    { key: 'advance', group: 'state', label: { ar: 'بها دفعة مقدمة', en: 'With an advance' }, domain: ['unallocatedAmount', '>', 0] },
    { key: 'this_month', group: 'date', label: { ar: 'هذا الشهر', en: 'This month' }, domain: ['date', 'range', 'this_month'] },
  ],
};
