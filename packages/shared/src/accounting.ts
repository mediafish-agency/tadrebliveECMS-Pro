/**
 * «الحسابات» — the center's double-entry accounting (ACC-1; docs/ACCOUNTING.md, the plan docs/ACCOUNTING-PLAN.md).
 * Shared contracts: the chart template and its system keys, permissions, limits, error codes and DTOs. The API is
 * apps/api/src/accounting/**, the web apps/web/src/app/features/accounting/** and the POS shift / «إيرادات ومصروفات
 * أخرى» (features/pos). Money is EGP with two decimals (round2); dates are Cairo dates (YYYY-MM-DD).
 */
import type { L } from './i18n.js';
import { isTeacherLimited, userCan, type PermUser } from './perms.js';

/* ------------------------------------------------------------------ the chart */

export const ACC_TYPES = ['asset', 'liability', 'equity', 'revenue', 'expense'] as const;
export type AccType = (typeof ACC_TYPES)[number];

export const ACC_TYPE_LABELS: Readonly<Record<AccType, L>> = {
  asset: { ar: 'الأصول', en: 'Assets' },
  liability: { ar: 'الخصوم', en: 'Liabilities' },
  equity: { ar: 'حقوق الملكية', en: 'Equity' },
  revenue: { ar: 'الإيرادات', en: 'Revenue' },
  expense: { ar: 'المصروفات', en: 'Expenses' },
};

/** Debit-normal types (their balance = debit − credit); the others are credit-normal. */
export const DEBIT_NORMAL: ReadonlySet<AccType> = new Set(['asset', 'expense']);

/** «الخزائن»: an account with a treasury kind holds money. */
export const TREASURY_KINDS = ['cash', 'drawer', 'bank', 'wallet'] as const;
export type TreasuryKind = (typeof TREASURY_KINDS)[number];
export const TREASURY_KIND_LABELS: Readonly<Record<TreasuryKind, L>> = {
  cash: { ar: 'خزينة نقدية', en: 'Cash' },
  drawer: { ar: 'صندوق استقبال', en: 'Reception drawer' },
  bank: { ar: 'حساب بنكي', en: 'Bank' },
  wallet: { ar: 'محفظة إلكترونية', en: 'E-wallet' },
};

/** An account offered as a category on the expense / other-income forms. */
export const ACC_CATEGORIES = ['expense', 'income'] as const;
export type AccCategory = (typeof ACC_CATEGORIES)[number];

/** The accounts the posting service uses (acc_accounts.system_key): never deleted, moved or retyped. */
export const ACC_KEYS = [
  'assets', 'cash_main', 'drawers', 'drawer_main', 'banks', 'bank_main', 'wallets', 'wallet_main', 'students_ar', 'inventory', 'advances', 'fixed_assets',
  'liabilities', 'ap_vendors', 'ap_teachers', 'student_credit', 'accrued_expenses', 'grni',
  'equity', 'capital', 'owner_current', 'retained_earnings', 'opening_balances',
  'revenue', 'rev_tuition', 'rev_registration', 'rev_sessions', 'rev_books', 'misc_income', 'misc_income_other', 'rev_other',
  'expenses', 'cogs', 'free_copies', 'shrinkage',
  'exp_teachers', 'exp_salaries', 'exp_rent', 'exp_utilities', 'exp_marketing', 'exp_supplies', 'exp_maintenance', 'exp_misc', 'cash_over_short',
  // ACC-2 (tenant migration 0026): a vendor bill's difference from the goods it clears (docs/ACCOUNTING.md §16)
  'price_variance',
] as const;
export type AccKey = (typeof ACC_KEYS)[number];

export interface AccChartSeed {
  code: string;
  key: AccKey;
  parent: AccKey | null;
  ar: string;
  en: string;
  type: AccType;
  group?: true;
  treasury?: TreasuryKind;
  category?: AccCategory;
  /** offered on the POS forms (expense / income categories) */
  pos?: true;
}

/**
 * The Egyptian template seeded in every center (migration 0025 inserts it; codes are text, sub-accounts six digits).
 * Order = insertion order (a parent before its children).
 */
export const ACC_CHART: readonly AccChartSeed[] = [
  { code: '1', key: 'assets', parent: null, ar: 'الأصول', en: 'Assets', type: 'asset', group: true },
  { code: '1101', key: 'cash_main', parent: 'assets', ar: 'الخزينة الرئيسية', en: 'Main treasury', type: 'asset', treasury: 'cash' },
  { code: '1102', key: 'drawers', parent: 'assets', ar: 'صناديق الاستقبال', en: 'Reception drawers', type: 'asset', group: true },
  { code: '110201', key: 'drawer_main', parent: 'drawers', ar: 'صندوق الاستقبال', en: 'Reception drawer', type: 'asset', treasury: 'drawer' },
  { code: '1103', key: 'banks', parent: 'assets', ar: 'البنوك', en: 'Banks', type: 'asset', group: true },
  { code: '110301', key: 'bank_main', parent: 'banks', ar: 'الحساب البنكي', en: 'Bank account', type: 'asset', treasury: 'bank' },
  { code: '1104', key: 'wallets', parent: 'assets', ar: 'المحافظ الإلكترونية', en: 'E-wallets', type: 'asset', group: true },
  { code: '110401', key: 'wallet_main', parent: 'wallets', ar: 'المحفظة الإلكترونية', en: 'E-wallet', type: 'asset', treasury: 'wallet' },
  { code: '1105', key: 'students_ar', parent: 'assets', ar: 'مدينون — الطلاب', en: 'Receivables — students', type: 'asset' },
  { code: '1106', key: 'inventory', parent: 'assets', ar: 'مخزون الكتب والمذكرات', en: 'Books and handouts stock', type: 'asset' },
  { code: '1107', key: 'advances', parent: 'assets', ar: 'عُهد وسلف', en: 'Custody and advances', type: 'asset' },
  { code: '12', key: 'fixed_assets', parent: 'assets', ar: 'الأصول الثابتة', en: 'Fixed assets', type: 'asset', group: true },
  { code: '2', key: 'liabilities', parent: null, ar: 'الخصوم', en: 'Liabilities', type: 'liability', group: true },
  { code: '2101', key: 'ap_vendors', parent: 'liabilities', ar: 'دائنون — الموردون', en: 'Payables — vendors', type: 'liability' },
  { code: '2102', key: 'ap_teachers', parent: 'liabilities', ar: 'مستحقات المدرسين', en: "Teachers' dues", type: 'liability' },
  { code: '2103', key: 'student_credit', parent: 'liabilities', ar: 'أرصدة دائنة للطلاب (مقدمات)', en: 'Student credit (advances)', type: 'liability' },
  { code: '2104', key: 'accrued_expenses', parent: 'liabilities', ar: 'مصروفات مستحقة', en: 'Accrued expenses', type: 'liability' },
  { code: '2105', key: 'grni', parent: 'liabilities', ar: 'حساب وسيط استلام بضاعة', en: 'Goods received not billed', type: 'liability' },
  { code: '3', key: 'equity', parent: null, ar: 'حقوق الملكية', en: 'Equity', type: 'equity', group: true },
  { code: '3101', key: 'capital', parent: 'equity', ar: 'رأس المال', en: 'Capital', type: 'equity' },
  { code: '3102', key: 'owner_current', parent: 'equity', ar: 'جاري المالك', en: "Owner's current account", type: 'equity' },
  { code: '3103', key: 'retained_earnings', parent: 'equity', ar: 'الأرباح المحتجزة', en: 'Retained earnings', type: 'equity' },
  { code: '3104', key: 'opening_balances', parent: 'equity', ar: 'أرصدة افتتاحية', en: 'Opening balances', type: 'equity' },
  { code: '4', key: 'revenue', parent: null, ar: 'الإيرادات', en: 'Revenue', type: 'revenue', group: true },
  { code: '4101', key: 'rev_tuition', parent: 'revenue', ar: 'رسوم الدراسة', en: 'Tuition fees', type: 'revenue' },
  { code: '4102', key: 'rev_registration', parent: 'revenue', ar: 'رسوم التسجيل', en: 'Registration fees', type: 'revenue' },
  { code: '4103', key: 'rev_sessions', parent: 'revenue', ar: 'رسوم الحصص', en: 'Session fees', type: 'revenue' },
  { code: '4104', key: 'rev_books', parent: 'revenue', ar: 'مبيعات الكتب والمذكرات', en: 'Book and handout sales', type: 'revenue' },
  { code: '4105', key: 'misc_income', parent: 'revenue', ar: 'إيرادات متنوعة', en: 'Other income', type: 'revenue', group: true },
  { code: '410501', key: 'misc_income_other', parent: 'misc_income', ar: 'إيرادات متنوعة أخرى', en: 'Miscellaneous income', type: 'revenue', category: 'income', pos: true },
  { code: '4106', key: 'rev_other', parent: 'revenue', ar: 'رسوم ومبالغ أخرى', en: 'Other fees', type: 'revenue' },
  { code: '5', key: 'expenses', parent: null, ar: 'المصروفات', en: 'Expenses', type: 'expense', group: true },
  { code: '5101', key: 'cogs', parent: 'expenses', ar: 'تكلفة الكتب المباعة', en: 'Cost of books sold', type: 'expense' },
  { code: '5102', key: 'free_copies', parent: 'expenses', ar: 'نسخ مجانية', en: 'Free copies', type: 'expense' },
  { code: '5103', key: 'shrinkage', parent: 'expenses', ar: 'عجز وتلف المخزون', en: 'Stock shortage and damage', type: 'expense' },
  { code: '5201', key: 'exp_teachers', parent: 'expenses', ar: 'أجور المدرسين', en: "Teachers' fees", type: 'expense', category: 'expense', pos: true },
  { code: '5202', key: 'exp_salaries', parent: 'expenses', ar: 'رواتب الموظفين', en: 'Staff salaries', type: 'expense', category: 'expense', pos: true },
  { code: '5203', key: 'exp_rent', parent: 'expenses', ar: 'الإيجار', en: 'Rent', type: 'expense', category: 'expense', pos: true },
  { code: '5204', key: 'exp_utilities', parent: 'expenses', ar: 'كهرباء ومياه وإنترنت', en: 'Electricity, water and internet', type: 'expense', category: 'expense', pos: true },
  { code: '5205', key: 'exp_marketing', parent: 'expenses', ar: 'تسويق وإعلانات', en: 'Marketing and ads', type: 'expense', category: 'expense', pos: true },
  { code: '5206', key: 'exp_supplies', parent: 'expenses', ar: 'أدوات ومستلزمات', en: 'Supplies', type: 'expense', category: 'expense', pos: true },
  { code: '5207', key: 'exp_maintenance', parent: 'expenses', ar: 'صيانة', en: 'Maintenance', type: 'expense', category: 'expense', pos: true },
  { code: '5208', key: 'exp_misc', parent: 'expenses', ar: 'مصروفات متنوعة', en: 'Miscellaneous expenses', type: 'expense', category: 'expense', pos: true },
  { code: '5209', key: 'cash_over_short', parent: 'expenses', ar: 'فروق الصندوق', en: 'Cash over / short', type: 'expense' },
  // ACC-2 (tenant migration 0026 appends it; a center whose 5104 is taken gets the first free code 5104…5199)
  { code: '5104', key: 'price_variance', parent: 'expenses', ar: 'فروق أسعار المشتريات', en: 'Purchase price variance', type: 'expense' },
];

/** The revenue a charge earns by `installments.kind` (an `extra` charge of a book line earns rev_books instead). */
export const REVENUE_KEY_BY_KIND: Readonly<Record<string, AccKey>> = {
  monthly: 'rev_tuition', installment: 'rev_tuition', full: 'rev_tuition',
  registration: 'rev_registration', session: 'rev_sessions', extra: 'rev_other', opening: 'opening_balances',
};

/** The default method → treasury map (acc_settings.method_accounts stores account ids; this seeds it). */
export const DEFAULT_METHOD_KEYS: Readonly<Record<string, AccKey>> = {
  cash: 'cash_main', vodafone_cash: 'wallet_main', instapay: 'bank_main', bank_transfer: 'bank_main', card: 'bank_main',
  other: 'cash_main', carrier_cod: 'bank_main',
};

/* ------------------------------------------------------------------ permissions (perms.ts SPECIAL_PERMS) */

export const ACC_PERMS = {
  read: 'acc:read', journal: 'acc:journal', close: 'acc:close', shift: 'cash:shift', transfer: 'cash:transfer',
  expense: 'expense:create', approve: 'expense:approve', income: 'income:create',
} as const;

const accCan = (u: PermUser | null | undefined, p: string): boolean => !!u && !isTeacherLimited(u) && userCan(u, p);
/** ACC-2's models (registry/accounting.ts): «فواتير الموردين» and «سداد الموردين» (create = record, delete = void). */
export const ACC_VENDOR_PERMS = {
  billRead: 'vendor-bill:read', billCreate: 'vendor-bill:create', billVoid: 'vendor-bill:delete',
  payRead: 'vendor-payment:read', payCreate: 'vendor-payment:create', payVoid: 'vendor-payment:delete',
} as const;

/** Reports, the journal and the chart (acc:read). Never a teacher-limited user (none of these helpers ever is). */
export const canReadAccounts = (u: PermUser | null | undefined): boolean => accCan(u, ACC_PERMS.read);
/** Manual journals, the chart's edits, the accounting settings (acc:journal). */
export const canPostJournal = (u: PermUser | null | undefined): boolean => accCan(u, ACC_PERMS.journal);
export const canLockPeriod = (u: PermUser | null | undefined): boolean => accCan(u, ACC_PERMS.close);
/** Open / close one's own shift, cash in / out of one's drawer (cash:shift). */
export const canUseShift = (u: PermUser | null | undefined): boolean => accCan(u, ACC_PERMS.shift);
export const canTransferCash = (u: PermUser | null | undefined): boolean => accCan(u, ACC_PERMS.transfer);
export const canCreateExpense = (u: PermUser | null | undefined): boolean => accCan(u, ACC_PERMS.expense);
export const canApproveExpense = (u: PermUser | null | undefined): boolean => accCan(u, ACC_PERMS.approve);
export const canCreateIncome = (u: PermUser | null | undefined): boolean => accCan(u, ACC_PERMS.income);
/** The POS «إيرادات ومصروفات أخرى» panel: any of its documents. */
export const canUseCashPanel = (u: PermUser | null | undefined): boolean =>
  canCreateExpense(u) || canCreateIncome(u) || canUseShift(u);
/** «فاتورة مورد جديدة» (vendor-bill:create) / «إلغاء» a bill (vendor-bill:delete). */
export const canRecordVendorBill = (u: PermUser | null | undefined): boolean => accCan(u, ACC_VENDOR_PERMS.billCreate);
export const canVoidVendorBill = (u: PermUser | null | undefined): boolean => accCan(u, ACC_VENDOR_PERMS.billVoid);
/** «سداد مورد» (vendor-payment:create) / «إلغاء» a payment (vendor-payment:delete). */
export const canPayVendor = (u: PermUser | null | undefined): boolean => accCan(u, ACC_VENDOR_PERMS.payCreate);
export const canVoidVendorPayment = (u: PermUser | null | undefined): boolean => accCan(u, ACC_VENDOR_PERMS.payVoid);
/** «الموردون وفواتيرهم»: the vendors' balances and statements (acc:read, or reading the bills / payments). */
export const canSeeVendors = (u: PermUser | null | undefined): boolean =>
  canReadAccounts(u) || accCan(u, ACC_VENDOR_PERMS.billRead) || accCan(u, ACC_VENDOR_PERMS.payRead);
/**
 * Moving the lock date back (or clearing it) «فتح فترة مغلقة»: the center's owner only, with a reason (audited) — never
 * a role, whatever it grants (owner decision in the ACC-2 brief).
 */
export const canUnlockPeriod = (u: PermUser | null | undefined): boolean => !!u && u.isOwner;
/** Any accounting screen of the back office. */
export const canSeeAccounting = (u: PermUser | null | undefined): boolean =>
  canReadAccounts(u) || canCreateExpense(u) || canCreateIncome(u) || canTransferCash(u) || canApproveExpense(u) || canPostJournal(u)
  || canSeeVendors(u) || canRecordVendorBill(u) || canPayVendor(u) || canLockPeriod(u);

/* ------------------------------------------------------------------ limits */

export const ACC_LIMITS = {
  /** one document's amount (EGP) */
  amountMax: 10_000_000,
  /** lines of one manual journal */
  journalLinesMax: 50,
  noteMax: 500,
  payeeMax: 120,
  reasonMin: 3,
  reasonMax: 300,
  nameMax: 120,
  codeMax: 12,
  /** the default daily expense limit of each cashier (EGP; a running total per user per Cairo day; owner decision 2026-10-29) */
  defaultExpenseLimit: 1000,
  /** one user's attachments together (bytes), under the center's total */
  attachmentsPerUserMax: 50 * 1024 * 1024,
  /** one attachment (bytes) */
  attachmentMax: 3 * 1024 * 1024,
  /** every attachment of a center together (bytes) */
  attachmentsTotalMax: 300 * 1024 * 1024,
  /** an attachment no expense uses is deleted by the daily pass after this many hours */
  attachmentOrphanHours: 24,
  /** the reconciliation's run (POST API.acc.reconcile): statement timeout (ms) */
  reconcileTimeoutMs: 60_000,
  /** rows of one report / ledger page */
  reportRowsMax: 5000,
  /** a report's period (days) */
  reportDaysMax: 3700,
  /** ACC-2: the expense lines of one vendor bill */
  billLinesMax: 30,
  /** ACC-2: the goods receipts one vendor bill clears */
  billReceiptsMax: 50,
  /** ACC-2: the bills one vendor payment is allocated to */
  allocationsMax: 200,
  /** ACC-2: the vendor's invoice number / a payment's reference (cheque, transfer) */
  referenceMax: 60,
  /** ACC-2: the opening-balances wizard: account lines / vendors of one run */
  openingLinesMax: 100,
  openingVendorsMax: 200,
} as const;

/* ------------------------------------------------------------------ errors */

/** Error codes of API.acc (ApiError.code), thrown with tableError(ACC_ERRORS, code). */
export const ACC_ERRORS = {
  acc_account_not_found: { status: 404, message: { ar: 'هذا الحساب غير موجود.', en: 'Account not found.' } },
  acc_account_group: { status: 422, message: { ar: 'هذا الحساب حساب رئيسي لا يُرحَّل عليه. اختر حسابًا فرعيًا.', en: 'This is a heading account; choose a sub-account.' } },
  acc_account_inactive: { status: 422, message: { ar: 'هذا الحساب مؤرشف.', en: 'This account is archived.' } },
  acc_account_system: { status: 409, message: { ar: 'هذا حساب أساسي في النظام ولا يمكن حذفه أو نقله أو تغيير نوعه.', en: 'This is a system account; it cannot be deleted, moved or retyped.' } },
  acc_account_used: { status: 409, message: { ar: 'على هذا الحساب قيود أو حسابات فرعية. أرشفه بدلًا من حذفه.', en: 'This account has entries or sub-accounts; archive it instead.' } },
  acc_code_taken: { status: 409, message: { ar: 'رقم الحساب مستخدم لحساب آخر.', en: 'This account code is taken.' } },
  acc_parent_invalid: { status: 422, message: { ar: 'الحساب الرئيسي غير صالح: اختر حسابًا رئيسيًا من نفس النوع.', en: 'Invalid parent: choose a heading of the same type.' } },
  acc_not_treasury: { status: 422, message: { ar: 'اختر خزينة أو صندوقًا أو بنكًا أو محفظة.', en: 'Choose a treasury, drawer, bank or wallet.' } },
  acc_not_category: { status: 422, message: { ar: 'اختر بندًا من بنود المصروفات أو الإيرادات.', en: 'Choose an expense or income category.' } },
  acc_same_treasury: { status: 422, message: { ar: 'لا يمكن التحويل من الخزينة إلى نفسها.', en: 'Choose two different treasuries.' } },
  acc_amount_positive: { status: 422, message: { ar: 'أدخل مبلغًا أكبر من صفر.', en: 'Enter an amount greater than zero.' } },
  acc_date_future: { status: 422, message: { ar: 'لا يمكن أن يكون التاريخ بعد اليوم.', en: 'The date cannot be in the future.' } },
  /** details {lockDate} */
  acc_period_locked: { status: 422, message: { ar: 'هذه الفترة مغلقة. اختر تاريخًا بعد تاريخ الإغلاق.', en: 'This period is locked; choose a date after the lock date.' } },
  acc_journal_unbalanced: { status: 422, message: { ar: 'القيد غير متوازن: مجموع المدين لا يساوي مجموع الدائن.', en: 'The entry does not balance: debits must equal credits.' } },
  acc_journal_lines: { status: 422, message: { ar: 'القيد يحتاج سطرين على الأقل، وكل سطر مدين أو دائن فقط.', en: 'An entry needs at least two lines, each a debit or a credit.' } },
  acc_entry_not_found: { status: 404, message: { ar: 'هذا القيد غير موجود.', en: 'Entry not found.' } },
  acc_entry_reversed: { status: 409, message: { ar: 'تم عكس هذا القيد من قبل.', en: 'This entry was already reversed.' } },
  acc_entry_not_manual: { status: 409, message: { ar: 'هذا قيد آلي من مستند. ألغِ المستند نفسه بدلًا من القيد.', en: 'This entry comes from a document; void the document instead.' } },
  acc_doc_not_found: { status: 404, message: { ar: 'هذا المستند غير موجود.', en: 'Document not found.' } },
  acc_doc_void: { status: 409, message: { ar: 'تم إلغاء هذا المستند من قبل.', en: 'This document is already void.' } },
  acc_not_pending: { status: 409, message: { ar: 'هذا المصروف ليس في انتظار الاعتماد.', en: 'This expense is not awaiting approval.' } },
  acc_approve_forbidden: { status: 403, message: { ar: 'اعتماد المصروفات لصاحب المركز أو المحاسب.', en: 'Only the owner or an accountant approves expenses.' } },
  /** details {fields} */
  acc_idempotency_mismatch: { status: 409, message: { ar: 'تم تسجيل هذا المستند من قبل ببيانات مختلفة. راجع القائمة قبل تسجيله مرة أخرى.', en: 'A document was already recorded with this key and other details; check the list first.' } },
  acc_shift_required: { status: 409, message: { ar: 'افتح وردية الصندوق أولًا: المركز يشترط وردية مفتوحة لتحصيل النقدية.', en: 'Open a cash shift first: this center requires one to take cash.' } },
  acc_shift_open: { status: 409, message: { ar: 'لديك وردية مفتوحة بالفعل.', en: 'You already have an open shift.' } },
  acc_drawer_busy: { status: 409, message: { ar: 'هذا الصندوق عليه وردية مفتوحة لمستخدم آخر. اختر صندوقًا آخر.', en: 'Another user has an open shift on this drawer; choose another drawer.' } },
  acc_shift_not_found: { status: 404, message: { ar: 'هذه الوردية غير موجودة.', en: 'Shift not found.' } },
  acc_shift_closed: { status: 409, message: { ar: 'هذه الوردية مغلقة.', en: 'This shift is closed.' } },
  acc_shift_not_yours: { status: 403, message: { ar: 'لا يقفل الوردية إلا صاحبها أو المحاسب.', en: 'Only its cashier or an accountant can close this shift.' } },
  acc_no_shift: { status: 409, message: { ar: 'افتح وردية الصندوق أولًا.', en: 'Open a cash shift first.' } },
  acc_variance_reason: { status: 422, message: { ar: 'اكتب سبب الفرق بين المعدود والمتوقع.', en: 'Give the reason for the difference.' } },
  acc_handover_exceeds: { status: 422, message: { ar: 'المبلغ المسلَّم أكبر من النقدية المعدودة.', en: 'The handover is more than the counted cash.' } },
  acc_not_ready: { status: 409, message: { ar: 'ترحيل البيانات السابقة لم يكتمل بعد لهذا المركز.', en: "This center's history has not been posted yet." } },
  acc_not_live: { status: 422, message: { ar: 'لم تبدأ الحسابات بعد في هذا المركز: يُدخل المالك أو المحاسب أرصدة الخزائن الفعلية من «إعدادات الحسابات» أولًا.', en: "Accounting has not started in this center yet: the owner or accountant enters the treasuries' real balances in Accounting settings first." } },
  acc_already_live: { status: 409, message: { ar: 'بدأت الحسابات في هذا المركز من قبل.', en: 'Accounting has already started in this center.' } },
  /** details {accountId} */
  acc_control_account: { status: 422, message: { ar: 'لا يُرحَّل على هذا الحساب بقيد يدوي: رصيده يأتي من المستندات نفسها.', en: 'This account takes no manual journal: its balance comes from the documents themselves.' } },
  acc_self_approval: { status: 403, message: { ar: 'لا يعتمد أحد مصروفًا سجّله بنفسه.', en: 'No one approves an expense they recorded.' } },
  acc_drawer_in_shift: { status: 409, message: { ar: 'هذا الصندوق عليه وردية مفتوحة: سجّل العملية من الوردية نفسها أو بعد إغلاقها.', en: 'This drawer has an open shift: record it in that shift or after it closes.' } },
  acc_own_drawer_only: { status: 403, message: { ar: 'تسجل العملية على صندوق ورديتك المفتوحة فقط.', en: 'You can only use your own open shift\'s drawer.' } },
  acc_today_only: { status: 422, message: { ar: 'تاريخ العملية هو اليوم فقط.', en: "The date can only be today." } },
  acc_pos_side: { status: 422, message: { ar: 'الإيداع والسحب من شاشة الاستقبال يكونان من الخزينة الرئيسية أو جاري المالك فقط.', en: 'Cash in / out at the reception is from or to the main treasury or the owner\'s current account only.' } },
  /** details {gap} */
  acc_float_reason: { status: 422, message: { ar: 'رصيد البداية يختلف عن المتوقع في الصندوق: اكتب السبب.', en: 'The opening float differs from what the drawer should hold: give the reason.' } },
  /** details {methods} */
  acc_method_account: { status: 409, message: { ar: 'هذا الحساب مربوط بطريقة دفع في «إعدادات الحسابات». غيّر الربط أولًا.', en: 'A payment method uses this account in Accounting settings; change that first.' } },
  acc_attachment_not_yours: { status: 403, message: { ar: 'هذا المرفق ليس لك.', en: 'This attachment is not yours.' } },
  acc_attachment_quota: { status: 413, message: { ar: 'امتلأت مساحة مرفقات المصروفات في المركز.', en: "The center's expense attachments are full." } },
  acc_attachment_user_quota: { status: 413, message: { ar: 'امتلأت مساحة مرفقاتك. اطلب من المحاسب مراجعة المرفقات القديمة.', en: 'Your attachments are full; ask the accountant to review the old ones.' } },
  acc_pos_owner_side: { status: 403, message: { ar: 'السحب إلى «جاري المالك» لصاحب المركز أو لمن لديه «اعتماد المصروفات» فقط.', en: "Cash out to the owner's current account is for the owner or users who approve expenses only." } },
  /** details {missing: account ids} */
  acc_golive_incomplete: { status: 422, message: { ar: 'اكتب الرصيد الفعلي لكل خزينة نشطة.', en: 'Enter the real balance of every active treasury.' } },
  acc_golive_cash_not_stopped: { status: 422, message: { ar: 'أكّد أن التحصيل النقدي متوقف أثناء العد.', en: 'Confirm that cash collection is stopped while you count.' } },
  acc_golive_mismatch: { status: 409, message: { ar: 'آخر مطابقة للحسابات بها فروق. راجعها، ثم أكّد البدء رغم الفروق.', en: 'The last reconciliation shows differences; review them, then confirm starting anyway.' } },
  /* ACC-2: vendors, bills, payments, the period lock, the opening balances */
  acc_vendor_not_found: { status: 404, message: { ar: 'هذا المورد غير موجود.', en: 'Vendor not found.' } },
  acc_vendor_inactive: { status: 422, message: { ar: 'هذا المورد مؤرشف. أعد تنشيطه أولًا.', en: 'This vendor is archived; restore it first.' } },
  /** details {receiptId} */
  acc_receipt_not_found: { status: 404, message: { ar: 'إذن الاستلام هذا غير موجود.', en: 'Goods receipt not found.' } },
  /** details {receiptId, billNo} */
  acc_receipt_billed: { status: 409, message: { ar: 'صدرت فاتورة مورد لإذن الاستلام هذا من قبل.', en: 'A vendor bill already covers this goods receipt.' } },
  /** details {receiptId} */
  acc_receipt_paid: { status: 409, message: { ar: 'سُدّدت قيمة إذن الاستلام هذا عند الاستلام، فلا يحتاج إلى فاتورة.', en: 'This goods receipt was paid when it was received; it needs no bill.' } },
  /** details {receiptId} */
  acc_receipt_vendor: { status: 422, message: { ar: 'إذن الاستلام هذا لمورد آخر.', en: 'This goods receipt belongs to another vendor.' } },
  acc_bill_receipts: { status: 422, message: { ar: 'اختر إذن استلام واحدًا على الأقل.', en: 'Choose at least one goods receipt.' } },
  acc_bill_lines: { status: 422, message: { ar: 'أضف بندًا واحدًا على الأقل بمبلغ أكبر من صفر.', en: 'Add at least one line with an amount greater than zero.' } },
  /** details {accountId} */
  acc_bill_account: { status: 422, message: { ar: 'اختر حساب مصروف أو حساب أصل لهذا البند.', en: 'Choose an expense or asset account for this line.' } },
  /** details {billNo, reference} */
  acc_vendor_ref_duplicate: { status: 422, message: { ar: 'سُجّلت فاتورة لهذا المورد برقم فاتورته نفسه من قبل. راجع فواتير المورد قبل تسجيلها مرة أخرى.', en: "A bill with this vendor invoice number is already recorded for this vendor; check its bills before recording it again." } },
  acc_due_before_date: { status: 422, message: { ar: 'تاريخ الاستحقاق قبل تاريخ الفاتورة.', en: 'The due date is before the bill date.' } },
  /** details {billId, open} */
  acc_allocation_exceeds: { status: 422, message: { ar: 'المبلغ الموزَّع على الفاتورة أكبر من المتبقي عليها.', en: 'The amount allocated to a bill is more than what is left on it.' } },
  acc_allocation_total: { status: 422, message: { ar: 'مجموع المبالغ الموزعة على الفواتير أكبر من مبلغ السداد.', en: 'The allocations add up to more than the payment.' } },
  /** details {billId} */
  acc_allocation_bill: { status: 422, message: { ar: 'هذه الفاتورة ليست من فواتير هذا المورد المفتوحة.', en: "This bill is not one of the vendor's open bills." } },
  acc_owner_side: { status: 403, message: { ar: 'السداد من «جاري المالك» لصاحب المركز أو لمن لديه «اعتماد المصروفات» فقط.', en: "Paying from the owner's current account is for the owner or users who approve expenses only." } },
  acc_lock_future: { status: 422, message: { ar: 'تاريخ الإقفال يجب أن يكون قبل اليوم.', en: 'The lock date must be before today.' } },
  acc_lock_busy: { status: 409, message: { ar: 'تُرحَّل عمليات على الحسابات الآن؛ حاول الإقفال مرة أخرى بعد لحظات.', en: 'Postings are being written right now; try the lock again in a moment.' } },
  /** details {count, lockDate}: queued postings dated on or before the lock date (they would be pushed past it) */
  acc_lock_queue_pending: { status: 409, message: { ar: 'ما زالت عمليات بتاريخ في هذه الفترة تنتظر الترحيل، فلا يمكن إقفالها الآن. حاول مرة أخرى بعد دقائق.', en: 'Postings dated in this period are still waiting to be posted, so it cannot be locked yet. Try again in a few minutes.' } },
  acc_unlock_owner: { status: 403, message: { ar: 'فتح فترة مغلقة لصاحب المركز فقط.', en: 'Only the center owner can reopen a locked period.' } },
  acc_unlock_reason: { status: 422, message: { ar: 'اكتب سبب فتح الفترة المغلقة.', en: 'Give the reason for reopening the locked period.' } },
  /** details {accountId} */
  acc_opening_account: { status: 422, message: { ar: 'لا تُدخل الأرصدة الافتتاحية لهذا الحساب هنا: أرصدة الخزائن تُدخل عند «بدء الحسابات»، وأرصدة الطلاب والمخزون تأتي من سجلاتها.', en: "This account takes no opening balance here: treasuries are entered at the go-live step, and the students' and the stock's balances come from their records." } },
  acc_opening_empty: { status: 422, message: { ar: 'أدخل رصيدًا افتتاحيًا واحدًا على الأقل.', en: 'Enter at least one opening balance.' } },
  /** details {vendorId, receipts: [{id, no, date}]} */
  acc_opening_unbilled_receipts: { status: 422, message: { ar: 'لهذا المورد أذون استلام بتاريخ الأرصدة الافتتاحية أو قبله لم تُسجَّل فواتيرها. سجّل فواتيرها أولًا، ثم أدخل رصيده الافتتاحي بعد خصم قيمتها.', en: "This vendor has goods receipts dated on or before the opening date with no bill. Record their bills first, then enter its opening balance less their value." } },
} as const satisfies Record<string, { status: number; message: L }>;
export type AccErrorCode = keyof typeof ACC_ERRORS;

/* ------------------------------------------------------------------ settings */

export interface AccBackfillStatus {
  state: 'pending' | 'running' | 'done' | 'failed';
  /** the step being run (or the last one), e.g. 'students' */
  step: string | null;
  /** progress of the step: documents done / total */
  done: number;
  total: number;
  startedAt: string | null;
  finishedAt: string | null;
  /** the reconciliation at the end (null until then) */
  result: AccReconciliation | null;
  error: string | null;
}

/** GET / PUT API.acc.settings */
/**
 * Where a center stands (docs/ACCOUNTING.md §10): `history` = its history is being backfilled (operations queue);
 * `opening` = backfilled, waiting for the go-live step (the treasuries' real balances); `live` = posting at once.
 */
export type AccStage = 'history' | 'opening' | 'live';

export interface AccSettings {
  stage: AccStage;
  backfilledAt: string | null;
  wentLiveAt: string | null;
  /** the last stored reconciliation (the daily pass or POST API.acc.reconcile) */
  lastReconcile: AccReconciliation | null;
  requireShift: boolean;
  expenseLimit: number;
  /** method → treasury account id */
  methodAccounts: Record<string, number>;
  /** null = nothing locked; set on «إقفال الفترة» (acc:close; moved back by the owner only: API.acc.periodLock) */
  lockDate: string | null;
  /** the history is posted and new operations post at once */
  live: boolean;
  backfill: AccBackfillStatus | null;
}
export interface AccSettingsUpdate {
  requireShift?: boolean;
  expenseLimit?: number;
  methodAccounts?: Record<string, number>;
}

/** GET API.acc.goLive: the treasuries with their ledger balances (what the books say), for the go-live step. */
export interface AccGoLiveState {
  stage: AccStage;
  backfill: AccBackfillStatus | null;
  /** the last stored reconciliation (the backfill's, the daily pass's or a run): a failed one needs `acknowledgeMismatch` */
  lastReconcile: AccReconciliation | null;
  reconcileAt: string | null;
  treasuries: { id: number; code: string; name: L; kind: TreasuryKind; ledger: number }[];
}
/** POST API.acc.goLive (acc:journal): the real balance of every treasury; each difference posts against 3102 «جاري المالك». */
export interface AccGoLiveRequest {
  /** every ACTIVE treasury, once (422 acc_golive_incomplete otherwise) */
  balances: { accountId: number; amount: number }[];
  /** «أوقفت التحصيل النقدي أثناء العد»: the counts are as of now — required (422 acc_golive_cash_not_stopped) */
  cashStopped: boolean;
  /** the last reconciliation failed: start anyway (409 acc_golive_mismatch without it) */
  acknowledgeMismatch?: boolean;
  note?: string | null;
}

/** The request header the reception screen sends with its money calls (require-shift and the shift apply there only). */
export const ACC_STATION_HEADER = 'x-ecms-station';
export const ACC_STATION_POS = 'pos';

/* ------------------------------------------------------------------ accounts */

export interface AccAccountDto {
  id: number;
  code: string;
  nameAr: string;
  nameEn: string | null;
  type: AccType;
  parentId: number | null;
  isGroup: boolean;
  systemKey: AccKey | null;
  treasuryKind: TreasuryKind | null;
  category: AccCategory | null;
  posVisible: boolean;
  active: boolean;
  /** debit-normal balance for asset / expense, credit-normal otherwise (only with acc:read; else null) */
  balance: number | null;
}

export interface AccAccountInput {
  code: string;
  nameAr: string;
  nameEn?: string | null;
  parentId: number;
  isGroup?: boolean;
  treasuryKind?: TreasuryKind | null;
  category?: AccCategory | null;
  posVisible?: boolean;
}

/** What the cash forms offer (GET API.acc.options; any cash permission). */
export interface AccOption {
  id: number;
  code: string;
  name: L;
  treasuryKind?: TreasuryKind | null;
  /** a category offered on the POS forms */
  pos?: boolean;
}
export interface AccOptions {
  treasuries: AccOption[];
  drawers: AccOption[];
  expenseCategories: AccOption[];
  incomeCategories: AccOption[];
  /** the owner's current account (a POS «سحب نقدية» may go to it) */
  ownerAccountId: number | null;
  mainTreasuryId: number | null;
  expenseLimit: number;
  /** the signed-in user's expenses today (Cairo day, not void): the daily limit is a running total per cashier */
  spentToday: number;
  /** the user approves expenses (no daily limit, may send cash out to «جاري المالك») */
  canApprove: boolean;
  requireShift: boolean;
  /** accounting has started (the go-live step is done): the cash panel and the shift work only then */
  live: boolean;
}

/* ------------------------------------------------------------------ shifts */

/** `offline`: a shift a PC opened with no connection (docs/DESKTOP-OFFLINE-PLAN.md): its cash is bound to it, and no open-shift rule counts it. */
export type ShiftState = 'open' | 'closed' | 'offline';

export interface ShiftDto {
  id: number;
  shiftNo: string;
  drawerId: number;
  drawerName: string;
  userId: number;
  userName: string;
  state: ShiftState;
  openedAt: string;
  openingFloat: number;
  closedAt: string | null;
  closedBy: string | null;
  counted: number | null;
  expected: number | null;
  pendingExpenses: number | null;
  variance: number | null;
  varianceReason: string | null;
  handover: number | null;
}

export interface ShiftOpenRequest {
  drawerId?: number | null;
  openingFloat: number;
  /** required when the float differs from what the drawer should hold (its last close's counted − handover, plus what was posted to it since) */
  floatReason?: string | null;
  note?: string | null;
}
export interface ShiftCloseRequest {
  counted: number;
  varianceReason?: string | null;
  /** cash handed to the main treasury at the close (the rest stays as the next float) */
  handover?: number | null;
}

/** The figures of a shift's cash (open: now; closed: as stored + the lines). */
export interface ShiftCash {
  openingFloat: number;
  receipts: number;
  refunds: number;
  walkIns: number;
  walkInReturns: number;
  otherIncome: number;
  expenses: number;
  cashIn: number;
  cashOut: number;
  /**
   * ACC-2: what the shift paid vendors from its drawer «سداد الموردين» (net of the voids whose cash came back to it); 0 in
   * a snapshot taken before ACC-2
   */
  vendorPayments?: number;
  /** other movements of the drawer while the shift was open (e.g. an earlier shift's receipt voided now) */
  other: number;
  /** float + receipts − refunds + walk-ins − returns + other income − expenses − pending − rejected expenses + in − out − vendor payments + other */
  expected: number;
  /**
   * The cash of the shift's expenses awaiting approval: out of the drawer since they were recorded (the recorder's
   * advance) — already counted in `expected` (from the drawer's lines of the shift's expenses)
   */
  pendingExpenses: number;
  /**
   * The cash of the shift's rejected expenses that did not come back to this drawer: it stays the recorder's advance
   * (1107) — out of the drawer, counted in `expected`; never called pending. 0 in a snapshot taken before it existed.
   */
  rejectedExpenses: number;
}

export type ShiftLineKind = 'payment' | 'refund' | 'walk_in' | 'walk_in_return' | 'income' | 'expense' | 'cash_in' | 'cash_out' | 'vendor_payment';
export interface ShiftLine {
  kind: ShiftLineKind;
  id: number;
  no: string;
  /** student / buyer / payee / category, in the UI language */
  label: string | null;
  amount: number;
  method: string;
  createdAt: string;
  state: 'posted' | 'void' | 'pending';
}

/** GET API.acc.shiftReport(id): the shift report (replaces «ملخص اليوم» while the user has a shift today). */
export interface ShiftReport {
  shift: ShiftDto;
  cash: ShiftCash;
  /** every method's totals of the shift's window (non-cash ones go to their treasuries) */
  methods: { method: string; collected: number; refunded: number; net: number }[];
  lines: ShiftLine[];
  generatedAt: string;
}

/** GET API.acc.currentShift: the user's open shift (or the last one of today), with its cash now. */
export interface CurrentShift {
  shift: ShiftDto | null;
  cash: ShiftCash | null;
  /** the drawers the user may open a shift on (free ones first); `balance` = the float the drawer should hold */
  drawers: (AccOption & { busyBy: string | null; balance: number | null })[];
  requireShift: boolean;
  /** accounting has started: shifts and the cash panel work only then (422 acc_not_live before) */
  live: boolean;
}

/* ------------------------------------------------------------------ cash documents */

export type CashDocState = 'pending' | 'posted' | 'void';

export interface ExpenseRequest {
  categoryId: number;
  amount: number;
  /** default today */
  date?: string | null;
  /** default: the open shift's drawer, else the main treasury */
  treasuryId?: number | null;
  payee?: string | null;
  note?: string | null;
  /** an uploaded photo / receipt (API.acc.attachments) */
  attachmentId?: number | null;
}
export interface IncomeRequest {
  categoryId: number;
  amount: number;
  date?: string | null;
  treasuryId?: number | null;
  payer?: string | null;
  note?: string | null;
}
/** «إيداع نقدية» (in: into the drawer), «سحب نقدية» (out: from the drawer), or a back-office transfer. */
export interface TransferRequest {
  kind: 'in' | 'out' | 'transfer';
  amount: number;
  /** in: the source (default the main treasury); transfer: required */
  fromId?: number | null;
  /** out: the destination (default the main treasury); transfer: required */
  toId?: number | null;
  date?: string | null;
  note?: string | null;
}
export interface VoidDocRequest {
  reason: string;
  /**
   * A PENDING expense: its cash left the drawer when it was recorded (Dr 1107 «عُهد وسلف», the recorder as the party). Rejected,
   * it stays the recorder's advance — unless the cash came back (`cashReturned`): then that entry is reversed.
   */
  cashReturned?: boolean;
}

export interface CashDocResponse {
  id: number;
  no: string;
  state: CashDocState;
  amount: number;
  /** the journal entry posted (null while pending) */
  entryId: number | null;
}

export type CashDocKind = 'expense' | 'income' | 'transfer';

/** GET API.acc.voucher(kind, id): a printable voucher «إذن صرف» / «إذن قبض» / «إذن تحويل». */
export interface CashVoucherData {
  center: { nameAr: string; nameEn: string | null; logoUrl: string | null; phone: string | null; address: string | null; receiptPaper: string };
  kind: CashDocKind;
  /** in / out / transfer for a CT- voucher */
  direction: 'in' | 'out' | 'transfer' | null;
  no: string;
  date: string;
  createdAt: string;
  amount: number;
  state: CashDocState;
  category: string | null;
  from: string | null;
  to: string | null;
  party: string | null;
  note: string | null;
  by: string | null;
  approvedBy: string | null;
  voidReason: string | null;
  shiftNo: string | null;
}

/* ------------------------------------------------------------------ the journal */

export type AccEntryKind = 'auto' | 'sync' | 'manual' | 'reversal';

export interface AccLineDto {
  id: number;
  accountId: number;
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  partyType: AccPartyType | null;
  partyId: number | null;
  partyName: string | null;
  groupId: number | null;
  teacherId: number | null;
  sessionId: number | null;
  memo: string | null;
}
export type AccPartyType = 'student' | 'vendor' | 'teacher' | 'user';

/** Where an entry came from: the document's link on the web («المستند»). */
export interface AccSourceRef {
  type: string;
  id: number;
  /** the document's number (RC-…, RF-…, WS-…, GR-…, BO-…, EX-…, OI-…, CT-…, SH-…, MJ-…) */
  ref: string | null;
  /** a web route that opens it, or null */
  link: string | null;
}

export interface AccEntryDto {
  id: number;
  date: string;
  kind: AccEntryKind;
  purpose: string;
  memo: string | null;
  total: number;
  source: AccSourceRef;
  reversalOf: number | null;
  reversedBy: number | null;
  createdAt: string;
  createdBy: string | null;
  lines: AccLineDto[];
}

export interface ManualJournalLine {
  accountId: number;
  debit?: number;
  credit?: number;
  memo?: string | null;
  partyType?: AccPartyType | null;
  partyId?: number | null;
}
export interface ManualJournalRequest {
  date: string;
  memo: string;
  lines: ManualJournalLine[];
}

/* ------------------------------------------------------------------ reports */

/** The tabs of «التقارير المالية» (/accounting/reports). */
export const ACC_REPORTS = [
  'trial-balance', 'ledger', 'journal', 'cash-book', 'daily-cash', 'income-statement', 'expenses-by-category', 'revenue-by-source', 'reconciliation',
] as const;
/**
 * ACC-2's reports, each on a page of its own (also GET API.acc.report(kind), with Excel): «الميزانية»
 * (/accounting/balance-sheet), «أعمار ديون الموردين» / «أعمار ديون الطلاب» (/accounting/aging), «كشف حساب مورد»
 * (/accounting/vendors/:id).
 */
export const ACC2_REPORTS = ['balance-sheet', 'ap-aging', 'ar-aging', 'vendor-statement'] as const;
export const ACC_REPORT_KINDS = [...ACC_REPORTS, ...ACC2_REPORTS] as const;
export type AccReportKind = (typeof ACC_REPORT_KINDS)[number];

export interface AccReportQuery {
  from?: string;
  to?: string;
  accountId?: number;
  /** revenue-by-source: group | teacher | subject */
  by?: 'group' | 'teacher' | 'subject';
  /** daily-cash: the day; balance-sheet: as of (default today) */
  date?: string;
  /** balance-sheet: the comparison date (optional) */
  compare?: string;
  /** vendor-statement: the vendor */
  vendorId?: number;
  /** ar-aging: only these charges (the group, the group's teacher) / students (the grade) */
  groupId?: number;
  teacherId?: number;
  gradeId?: number;
}

export interface TrialBalanceRow {
  accountId: number;
  code: string;
  name: string;
  type: AccType;
  isGroup: boolean;
  depth: number;
  parentId: number | null;
  openingDebit: number;
  openingCredit: number;
  debit: number;
  credit: number;
  closingDebit: number;
  closingCredit: number;
}
export interface TrialBalance {
  from: string;
  to: string;
  rows: TrialBalanceRow[];
  totals: { openingDebit: number; openingCredit: number; debit: number; credit: number; closingDebit: number; closingCredit: number };
  balanced: boolean;
}

export interface LedgerRow {
  lineId: number;
  entryId: number;
  date: string;
  memo: string | null;
  source: AccSourceRef;
  partyName: string | null;
  debit: number;
  credit: number;
  /** running, in the account's normal side */
  balance: number;
}
export interface AccountLedger {
  account: AccAccountDto;
  from: string;
  to: string;
  opening: number;
  rows: LedgerRow[];
  closing: number;
  totalDebit: number;
  totalCredit: number;
  truncated: boolean;
}

export interface DailyCashRow {
  shift: ShiftDto;
  cash: ShiftCash;
}
export interface DailyCash {
  date: string;
  shifts: DailyCashRow[];
  /** treasury balances at the end of the day */
  treasuries: { id: number; code: string; name: string; kind: TreasuryKind; balance: number }[];
}

export interface IncomeStatementRow {
  accountId: number;
  code: string;
  name: string;
  type: 'revenue' | 'expense';
  current: number;
  previous: number;
}
export interface IncomeStatement {
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  revenue: IncomeStatementRow[];
  expenses: IncomeStatementRow[];
  totals: { revenue: number; expenses: number; net: number; previousRevenue: number; previousExpenses: number; previousNet: number };
}

export interface AmountRow {
  key: string;
  id: number | null;
  name: string;
  amount: number;
  count: number;
}
export interface RevenueBySource {
  from: string;
  to: string;
  by: 'group' | 'teacher' | 'subject';
  fees: AmountRow[];
  books: number;
  other: AmountRow[];
  total: number;
}
export interface ExpensesByCategory {
  from: string;
  to: string;
  rows: AmountRow[];
  total: number;
  pending: number;
}

export interface AccCheck {
  key: 'balanced' | 'students_ar' | 'student_credit' | 'inventory' | 'ap_vendors' | 'grni' | 'drawers' | 'queue';
  ok: boolean;
  ledger: number;
  subledger: number;
  diff: number;
  /** what differs (students / items / shifts), at most 50 */
  details: { id: number; name: string; ledger: number; subledger: number }[];
}
export interface AccReconciliation {
  asOf: string;
  ok: boolean;
  checks: AccCheck[];
}

/**
 * Whether a stored reconciliation stops the go-live without `acknowledgeMismatch` (docs/ACCOUNTING.md §10.1): a failed
 * check other than the queue — the go-live posts what is queued first, so postings that were waiting are no difference.
 */
export function reconcileBlocksGoLive(r: AccReconciliation | null | undefined): boolean {
  return !!r && r.checks.some((c) => c.key !== 'queue' && !c.ok);
}

/** GET API.acc.dashboard (acc:read): this month's result and the cash position. */
export interface AccDashboard {
  month: string;
  revenue: number;
  expenses: number;
  net: number;
  cash: { id: number; name: string; kind: TreasuryKind; balance: number }[];
  cashTotal: number;
  pendingExpenses: number;
  /** ACC-2: what the center owes its vendors (2101) and the open bills DUE (due date ≤ today: isDue) */
  payables?: number;
  payablesDue?: number;
  live: boolean;
}

/** The entry purposes and source types the posting service writes (docs/ACCOUNTING.md §3). */
export const ACC_SOURCE_LABELS: Readonly<Record<string, L>> = {
  payment: { ar: 'إيصال تحصيل', en: 'Receipt' },
  refund: { ar: 'استرداد', en: 'Refund' },
  cash_sale: { ar: 'بيع سريع', en: 'Walk-in sale' },
  student: { ar: 'حساب طالب', en: 'Student account' },
  inv_receipt: { ar: 'إذن استلام', en: 'Goods receipt' },
  inv_order: { ar: 'طلب كتب', en: 'Book order' },
  inv_return: { ar: 'مرتجع كتب', en: 'Book return' },
  inv_count: { ar: 'جرد', en: 'Stock count' },
  inv_item: { ar: 'صنف', en: 'Item' },
  expense: { ar: 'مصروف', en: 'Expense' },
  other_income: { ar: 'إيراد متنوع', en: 'Other income' },
  cash_transfer: { ar: 'إيداع وسحب نقدية', en: 'Cash transfer' },
  cash_session: { ar: 'وردية صندوق', en: 'Cash shift' },
  manual: { ar: 'قيد يدوي', en: 'Manual journal' },
  vendor_bill: { ar: 'فاتورة مورد', en: 'Vendor bill' },
  vendor_payment: { ar: 'سداد مورد', en: 'Vendor payment' },
  opening: { ar: 'أرصدة افتتاحية', en: 'Opening balances' },
  go_live: { ar: 'بدء الحسابات', en: 'Go-live' },
};

/* ================================================================== ACC-2: vendors, AP / AR, balance sheet, period lock */

/**
 * «فاتورة مورد» VB-…: `receipt` clears goods receipts' «حساب وسيط استلام بضاعة» (2105) against «دائنون — الموردون» (2101),
 * the difference to «فروق أسعار المشتريات» (5104); `expense` = bought on credit (Dr the lines' accounts / Cr 2101);
 * `opening` = a vendor's opening balance from «الأرصدة الافتتاحية» (Dr 3104 / Cr 2101). docs/ACCOUNTING.md §16.
 */
export const VENDOR_BILL_KINDS = ['receipt', 'expense', 'opening'] as const;
export type VendorBillKind = (typeof VENDOR_BILL_KINDS)[number];
export type VendorDocState = 'posted' | 'void';

export interface VendorBillLineInput {
  /** an expense account, or an asset account that is neither a treasury nor a system account (e.g. a fixed asset) */
  accountId: number;
  amount: number;
  memo?: string | null;
}

/** POST API.acc.vendorBills + Idempotency-Key (vendor-bill:create). */
export interface VendorBillRequest {
  vendorId: number;
  kind: 'receipt' | 'expense';
  /** receipt: the goods receipts it covers (the vendor's or without a vendor; not paid when received; not billed yet) */
  receiptIds?: number[] | null;
  /** receipt: the vendor's invoice total — default the receipts' received value (no price variance) */
  amount?: number | null;
  /** expense: what was bought on credit, per account */
  lines?: VendorBillLineInput[] | null;
  /** default today; never after today; refused in a locked period */
  date?: string | null;
  /** «تاريخ الاستحقاق»: default the bill's date (the aging counts from it) */
  dueDate?: string | null;
  /** the vendor's own invoice number */
  reference?: string | null;
  note?: string | null;
  /** a photo or PDF of the vendor's invoice (API.acc.attachments) */
  attachmentId?: number | null;
  /** apply the vendor's unallocated payments (advances) to this bill, oldest first — default true */
  applyAdvances?: boolean;
}

/** What a vendor document's write answers. */
export interface VendorDocResponse {
  id: number;
  no: string;
  state: VendorDocState;
  amount: number;
  entryId: number | null;
}

export interface VendorBillDto {
  id: number;
  no: string;
  kind: VendorBillKind;
  vendorId: number;
  vendorName: string;
  date: string;
  dueDate: string;
  reference: string | null;
  note: string | null;
  amount: number;
  /** receipt: the received value it cleared from 2105 — null without report:finance */
  grni: number | null;
  /** receipt: amount − grni («فروق أسعار المشتريات») — null without report:finance */
  variance: number | null;
  paid: number;
  open: number;
  state: VendorDocState;
  attachmentId: number | null;
  voidReason: string | null;
  createdBy: string | null;
  createdAt: string;
  entryId: number | null;
  lines: { accountId: number; code: string; name: string; amount: number; memo: string | null }[];
  receipts: { id: number; no: string; date: string; grni: number | null }[];
  allocations: { paymentId: number; paymentNo: string; date: string; amount: number }[];
}

/** POST API.acc.vendorPayments + Idempotency-Key (vendor-payment:create). */
export interface VendorPaymentRequest {
  vendorId: number;
  amount: number;
  /**
   * The treasury it is paid from (the user's open shift's drawer when none is given, else «الخزينة الرئيسية»); a cashier
   * (neither cash:transfer nor expense:approve) pays from their own open shift's drawer only, dated today.
   * «جاري المالك» (the owner paid it himself) for the owner or an approver only (403 acc_owner_side).
   */
  treasuryId?: number | null;
  date?: string | null;
  /** a cheque / transfer number */
  reference?: string | null;
  note?: string | null;
  /**
   * Absent / null: oldest first over the vendor's open bills (by due date). An array: exactly these (each at most the
   * bill's open amount, Σ at most the payment). Whatever is left is the vendor's advance «دفعة مقدمة».
   */
  allocations?: { billId: number; amount: number }[] | null;
}

export interface VendorPaymentDto {
  id: number;
  no: string;
  vendorId: number;
  vendorName: string;
  date: string;
  amount: number;
  /** not allocated to any bill: the vendor's advance */
  unallocated: number;
  treasuryId: number;
  treasuryName: string;
  /** paid from «جاري المالك» (3102): the owner paid it himself — its void gives the amount back there, not to a treasury */
  ownerSide: boolean;
  sessionId: number | null;
  shiftNo: string | null;
  reference: string | null;
  note: string | null;
  state: VendorDocState;
  voidReason: string | null;
  createdBy: string | null;
  createdAt: string;
  entryId: number | null;
  allocations: { billId: number; billNo: string; dueDate: string; amount: number }[];
}

/** An open vendor bill (what a payment may be allocated to), oldest first. */
export interface VendorOpenBill {
  id: number;
  no: string;
  kind: VendorBillKind;
  date: string;
  dueDate: string;
  reference: string | null;
  amount: number;
  paid: number;
  open: number;
}

/** A goods receipt that can still be billed: not paid when received, not billed (or its bill voided). */
export interface UnbilledReceipt {
  id: number;
  no: string;
  date: string;
  reference: string | null;
  /** null = received without a vendor (any vendor's bill may cover it) */
  vendorId: number | null;
  totalQty: number;
  /** the cost written on the receipt — null without report:finance (a cost the center paid: canSeeCosts) */
  totalCost: number | null;
  /** the received value in 2105: Σ round2(qty × unit cost) of its moves (a line without a cost at the moving average) — null without report:finance */
  grni: number | null;
}

/** GET API.acc.vendorOpen(id): what the bill and payment forms need about one vendor. */
export interface VendorOpenItems {
  vendor: { id: number; name: string; phone: string | null; taxId: string | null; active: boolean };
  /** credit balance of 2101 for the vendor: what the center owes (negative = the vendor holds an advance) */
  balance: number;
  bills: VendorOpenBill[];
  /** posted payments not fully allocated (advances), oldest first */
  advances: { id: number; no: string; date: string; amount: number; unallocated: number }[];
  receipts: UnbilledReceipt[];
}

/** GET API.acc.vendors: every vendor with its balance (acc:read, or reading the bills / payments). */
export interface VendorSummary {
  id: number;
  name: string;
  phone: string | null;
  taxId: string | null;
  active: boolean;
  /** what the center owes (2101, credit balance); negative = an advance */
  balance: number;
  openBills: number;
  openAmount: number;
  /** open amount of the bills DUE: due date today or earlier (isDue) */
  due: number;
  /** open amount of the bills OVERDUE: due date before today (isOverdue) */
  overdue: number;
  /** unallocated payments */
  advance: number;
  /** goods receipts of this vendor not billed yet (their received value) — null without report:finance */
  unbilled: number | null;
}

/** GET report('vendor-statement') ?vendorId&from&to: the vendor's ledger of 2101 (credit-normal: the balance is what is owed). */
export interface VendorStatement {
  vendor: VendorOpenItems['vendor'];
  from: string;
  to: string;
  opening: number;
  rows: { lineId: number; entryId: number; date: string; memo: string | null; source: AccSourceRef; debit: number; credit: number; balance: number }[];
  closing: number;
  totalDebit: number;
  totalCredit: number;
  truncated: boolean;
  bills: VendorOpenBill[];
  advance: number;
}

/* ------------------------------------------------------------------ aging «أعمار الديون» */

/**
 * One definition everywhere (vendors page, dashboard, aging, the bill and payment pages): a bill is DUE on its due date
 * and after it — due date ≤ today («مستحق حتى اليوم»); it is OVERDUE once its due date has passed — due date < today
 * («متأخر»). Aging's 0–30 days counts from the due date itself (due today = 0 days).
 */
export const isDue = (dueDate: string, today: string): boolean => dueDate <= today;
export const isOverdue = (dueDate: string, today: string): boolean => dueDate < today;

/** `current` = not due yet (AP only: a charge is not a receivable before its due date); then days past due. */
export const AGING_BUCKETS = ['current', 'd0_30', 'd31_60', 'd61_90', 'd90'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

/** The bucket of an amount due on `due`, as of `asOf` (both YYYY-MM-DD): 0–30 / 31–60 / 61–90 / over 90 days past due. */
export function agingBucket(due: string, asOf: string): AgingBucket {
  const days = Math.round((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / 86_400_000);
  if (days < 0) return 'current';
  if (days <= 30) return 'd0_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'd90';
}

export interface AgingRow {
  /** the vendor / student */
  id: number;
  code: string | null;
  name: string;
  phone: string | null;
  buckets: Record<AgingBucket, number>;
  /** Σ buckets: what is due (AR: due charges not paid; AP: open bills) */
  total: number;
  /** AR: the student's credit (unallocated money + paid ahead); AP: the vendor's unallocated payments */
  credit: number;
  /** total − credit */
  net: number;
}

/**
 * GET report('ap-aging') / report('ar-aging') (acc:read): the open items now, aged by their due date as of today.
 * AR: the due charges (live, due on or before today) per student — filters group / teacher (the charge's group) and grade
 * (the student's); the student's credit is the student's whole credit. AP: open vendor bills per vendor (not due yet in
 * `current`) less their unallocated payments. Unfiltered, Σ total − Σ credit is the control account's balance
 * (`ledger`: 1105 − 2103 for AR, 2101 for AP).
 */
export interface AgingReport {
  kind: 'ap' | 'ar';
  asOf: string;
  buckets: AgingBucket[];
  rows: AgingRow[];
  totals: { buckets: Record<AgingBucket, number>; total: number; credit: number; net: number };
  /** the ledger's side of `totals.net`: AP 2101's credit balance; AR 1105 − 2103 (due − the students' credit); null when a filter applies */
  ledger: number | null;
  filters: { groupId: number | null; teacherId: number | null; gradeId: number | null };
  truncated: boolean;
}

/* ------------------------------------------------------------------ «الميزانية» */

/** The fiscal year starts on this month (1 = January): the balance sheet splits the result into this year's and the years before. */
export const ACC_FISCAL_YEAR_START_MONTH = 1;

export interface BalanceSheetRow {
  /** null on the result rows */
  accountId: number | null;
  /** the result rows: `result_prior` (earlier years, not closed into 3103) and `result_year` (this fiscal year to date) */
  key: 'result_prior' | 'result_year' | null;
  code: string;
  name: string;
  isGroup: boolean;
  depth: number;
  amount: number;
  compare: number | null;
}

/**
 * GET report('balance-sheet') ?date&compare (acc:read): every balance sheet account as of the date (assets debit-normal,
 * liabilities and equity credit-normal), and the revenue − expenses not closed yet shown in equity as «صافي ربح (خسارة)»:
 * this fiscal year's and the years before. Assets = liabilities + equity at every date (every entry balances).
 */
export interface BalanceSheet {
  asOf: string;
  compareTo: string | null;
  fiscalYearStart: string;
  assets: BalanceSheetRow[];
  liabilities: BalanceSheetRow[];
  equity: BalanceSheetRow[];
  totals: {
    assets: number; liabilities: number; equity: number; liabilitiesAndEquity: number;
    compareAssets: number | null; compareLiabilities: number | null; compareEquity: number | null; compareLiabilitiesAndEquity: number | null;
  };
  balanced: boolean;
}

/* ------------------------------------------------------------------ «إقفال الفترة» */

/** GET API.acc.periodLock ?date (acc:read | acc:close): the lock date, what the proposed date would leave behind, the history. */
export interface PeriodLockState {
  lockDate: string | null;
  /** the date the checks are about (?date, default the end of last month) */
  proposed: string;
  checks: {
    /** expenses awaiting approval dated on or before the proposed date: approved later, they post on the first open day */
    pendingExpenses: number;
    pendingAmount: number;
    /** postings still queued (the lock drains the queue first) */
    queued: number;
    /** of which dated on or before the proposed date: the lock is refused while any remain (409 acc_lock_queue_pending) */
    queuedInPeriod: number;
    /** shifts opened on or before the proposed date and still open */
    openShifts: number;
    /** the center is live: locking forward needs its history posted (422 acc_not_live before) */
    live: boolean;
    /** the last stored reconciliation (null = never run) */
    reconciled: boolean | null;
    reconcileAt: string | null;
  };
  history: { at: string; by: string | null; action: 'lock' | 'unlock'; from: string | null; to: string | null; reason: string | null }[];
  /** acc:close: may lock / move the date forward */
  canLock: boolean;
  /** the owner: may move it back or clear it */
  canUnlock: boolean;
}

/** POST API.acc.periodLock: a later date locks more (acc:close); an earlier one or null reopens (the owner, with a reason). */
export interface PeriodLockRequest {
  lockDate: string | null;
  reason?: string | null;
}

/* ------------------------------------------------------------------ «الأرصدة الافتتاحية» */

/** GET API.acc.opening (acc:journal): what the wizard offers, and the earlier runs. */
export interface OpeningState {
  live: boolean;
  /** the day before the go-live, else today */
  defaultDate: string;
  lockDate: string | null;
  /** asset / liability / equity accounts that take an opening balance here: no heading, treasury or control account, not 3104 */
  accounts: { id: number; code: string; name: L; type: AccType }[];
  /** `unbilled`: its goods receipts on account no bill covers yet — an opening balance waits for their bills when dated on or before it */
  vendors: { id: number; name: string; balance: number; unbilled: { id: number; no: string; date: string }[] }[];
  runs: { id: number; date: string; memo: string | null; entryId: number | null; bills: number; total: number; createdAt: string; createdBy: string | null }[];
}

/**
 * POST API.acc.opening + Idempotency-Key (acc:journal). Each vendor balance becomes an opening bill (Dr 3104 / Cr 2101,
 * paid later like any bill); the account lines post as one entry whose difference goes to 3104 «أرصدة افتتاحية».
 * Treasuries are the go-live step's; the students', the stock's and goods received come from their records.
 */
export interface OpeningRequest {
  date: string;
  memo?: string | null;
  vendors?: { vendorId: number; amount: number; dueDate?: string | null; reference?: string | null }[] | null;
  lines?: { accountId: number; debit?: number; credit?: number; memo?: string | null }[] | null;
}
export interface OpeningResponse {
  id: number;
  entryId: number | null;
  bills: { id: number; no: string; vendorId: number; amount: number }[];
}
