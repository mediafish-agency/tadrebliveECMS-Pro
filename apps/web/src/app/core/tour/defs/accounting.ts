import { TID, type TourDef } from '@ecms/shared';
import { centerStep, defineTour } from './helpers';

/**
 * «الحسابات» (ACC-1; docs/ACCOUNTING.md; help 40–45). Its own pages under /accounting: a new expense / other income,
 * «الخزائن والورديات», «القيود», «شجرة الحسابات», «التقارير المالية» and «إعدادات الحسابات» (the go-live step «بدء
 * الحسابات»); an expense's record page (`form-expense`). The documents' lists are engine lists (`/m/expense`,
 * `/m/income`, … — the `list` tour with each model's line). The reception's shift and «إيرادات ومصروفات أخرى» are steps
 * of the `pos` tour. Never a teacher-limited user's (navCan); each tour carries its route's permissions.
 * ACC-2 (help 46–49 to come): vendors and their bills and payments, a vendor's page, the two record pages, aging, the
 * balance sheet, the period lock and the opening balances; the bills' and payments' lists are engine lists (`list`).
 */
const HELP = (slug: string) => `/help/accounting/${slug}`;

/** «مصروف جديد» (/accounting/expenses/new; help 42): the category, the amount, where it is paid from, the photo. */
export const ACC_EXPENSE_NEW_TOUR = defineTour({
  id: 'acc-expense-new',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/expenses/new',
  perms: ['expense:create'],
  help: HELP('expenses-and-approval'),
  ready: TID.acc.docCategory,
  steps: [
    { id: 'category', anchors: [TID.acc.docCategory], placement: 'bottom' },
    { id: 'amount', anchors: [TID.acc.docAmount], placement: 'bottom' },
    // a cashier has no picker: their own shift's drawer (or a warning when they have no open shift)
    { id: 'treasury', anchors: [TID.acc.docTreasury, TID.acc.docOwnShift, TID.acc.docNoShift], placement: 'bottom' },
    { id: 'payee', anchors: [TID.acc.docParty], placement: 'top' },
    { id: 'attach', anchors: [TID.acc.docAttach], placement: 'top' },
    { id: 'save', anchors: [TID.acc.docSave], placement: 'top' },
  ],
});

/** «إيراد متنوع جديد» (/accounting/income/new; help 41): the category, the amount, where it is received, from whom. */
export const ACC_INCOME_NEW_TOUR = defineTour({
  id: 'acc-income-new',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/income/new',
  perms: ['income:create'],
  help: HELP('other-income-and-expenses'),
  ready: TID.acc.docCategory,
  steps: [
    { id: 'category', anchors: [TID.acc.docCategory], placement: 'bottom' },
    { id: 'amount', anchors: [TID.acc.docAmount], placement: 'bottom' },
    { id: 'treasury', anchors: [TID.acc.docTreasury, TID.acc.docOwnShift, TID.acc.docNoShift], placement: 'bottom' },
    { id: 'payer', anchors: [TID.acc.docParty], placement: 'top' },
    { id: 'save', anchors: [TID.acc.docSave], placement: 'top' },
  ],
});

/** An expense's record page (/m/expense/:id; help 42): its state, «اعتماد», «إلغاء», the voucher and the photo. */
export const FORM_EXPENSE_TOUR = defineTour({
  id: 'form-expense',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model/:id',
  model: 'expense',
  perms: ['expense:read'],
  help: HELP('expenses-and-approval'),
  ready: TID.acc.docPanel,
  steps: [
    { id: 'state', anchors: [TID.acc.docState, TID.acc.docPanel], placement: 'bottom' },
    // a pending expense, for those who may approve (never their own: the self-approval notice shows instead)
    { id: 'approve', anchors: [TID.acc.docApprove, TID.acc.docSelfApproval], perms: ['expense:approve'], placement: 'bottom' },
    { id: 'void', anchors: [TID.acc.docVoid], perms: ['expense:approve'], placement: 'bottom' },
    { id: 'print', anchors: [TID.acc.docPrint], placement: 'bottom' },
    { id: 'attachment', anchors: [TID.acc.docAttachment], placement: 'top' },
  ],
});

/** «الخزائن والورديات» (/accounting/treasuries; help 43): the balances, today's shifts, every shift, a transfer. */
export const ACC_TREASURIES_TOUR = defineTour({
  id: 'acc-treasuries',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/treasuries',
  perms: ['acc:read', 'cash:transfer'],
  help: HELP('treasuries-and-transfers'),
  ready: TID.acc.treasuries,
  steps: [
    { id: 'balances', anchors: [TID.acc.treasuries], placement: 'bottom' },
    { id: 'total', anchors: [TID.acc.cashTotal], placement: 'bottom' },
    { id: 'shifts', anchors: [TID.acc.allShifts], placement: 'top' },
    { id: 'transfer', anchors: [TID.acc.newTransfer], perms: ['cash:transfer'], placement: 'bottom' },
  ],
});

/** «القيود» (/accounting/journal; help 44): the entries of a period, a manual journal, the automatic ones. */
export const ACC_JOURNAL_TOUR = defineTour({
  id: 'acc-journal',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/journal',
  perms: ['acc:read'],
  help: HELP('chart-of-accounts-and-journal'),
  ready: TID.acc.journal,
  steps: [
    { id: 'list', anchors: [TID.acc.journalList, TID.acc.journal], placement: 'bottom' },
    centerStep('auto'),
    { id: 'new', anchors: [TID.acc.journalNew], perms: ['acc:journal'], placement: 'bottom' },
  ],
});

/** «شجرة الحسابات» (/accounting/chart; help 44): the tree and balances, a sub-account, the archived ones, system accounts. */
export const ACC_CHART_TOUR = defineTour({
  id: 'acc-chart',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/chart',
  perms: ['acc:read', 'acc:journal'],
  help: HELP('chart-of-accounts-and-journal'),
  ready: TID.acc.chart,
  steps: [
    { id: 'tree', anchors: [TID.acc.chart], placement: 'top' },
    // «إضافة حساب فرعي» on the first heading «الأصول» (the chart's first account in every center)
    { id: 'add', anchors: [TID.acc.chartAdd(1)], perms: ['acc:journal'], placement: 'bottom' },
    { id: 'archived', anchors: [TID.acc.chartInactive], placement: 'bottom' },
    centerStep('system'),
  ],
});

/** «التقارير المالية» (/accounting/reports; help 45): the reports, the period, Excel and printing, the reconciliation. */
export const ACC_REPORTS_TOUR = defineTour({
  id: 'acc-reports',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/reports',
  perms: ['acc:read'],
  help: HELP('financial-reports'),
  ready: TID.acc.reportTab('trial-balance'),
  steps: [
    { id: 'kinds', anchors: [TID.acc.reportTab('trial-balance')], placement: 'bottom' },
    { id: 'period', anchors: [TID.acc.reportFrom], placement: 'bottom' },
    { id: 'export', anchors: [TID.acc.reportExport], placement: 'bottom' },
    { id: 'print', anchors: [TID.acc.reportPrint], placement: 'bottom' },
    { id: 'reconcile', anchors: [TID.acc.reportTab('reconciliation')], placement: 'bottom' },
  ],
});

/** «إعدادات الحسابات» (/accounting/settings; help 43): the go-live step, the method → treasury map, shifts, the limit. */
export const ACC_SETTINGS_TOUR = defineTour({
  id: 'acc-settings',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/settings',
  perms: ['acc:journal'],
  help: HELP('treasuries-and-transfers'),
  ready: TID.acc.settings,
  steps: [
    // «بدء الحسابات»: only while the center waits for its go-live step
    { id: 'goLive', anchors: [TID.acc.goLive], placement: 'bottom' },
    { id: 'methods', anchors: [TID.acc.settingsMethod('cash')], placement: 'bottom' },
    { id: 'requireShift', anchors: [TID.acc.settingsRequireShift], placement: 'bottom' },
    { id: 'limit', anchors: [TID.acc.settingsLimit], placement: 'top' },
    { id: 'save', anchors: [TID.acc.settingsSave], placement: 'top' },
  ],
});

/* ------------------------------------------------------------------ ACC-2 (docs/ACCOUNTING.md §16–§20) */

/**
 * ACC-2's guides: the closest existing article until the content release adds its own (vendors and bills, vendor
 * payments, aging and the balance sheet, the period lock and the opening balances — docs/ACCOUNTING.md §22); the
 * help-url spec requires an article of the deck.
 */
const ACC2_HELP = {
  vendors: HELP('expenses-and-approval'),
  payments: HELP('treasuries-and-transfers'),
  reports: HELP('financial-reports'),
  closing: HELP('chart-of-accounts-and-journal'),
} as const;

/** «الموردون وفواتيرهم» (/accounting/vendors): the balances, a new bill, a payment, a vendor's page. */
export const ACC_VENDORS_TOUR = defineTour({
  id: 'acc-vendors',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/vendors',
  perms: ['acc:read', 'vendor-bill:read', 'vendor-payment:read'],
  help: ACC2_HELP.vendors,
  ready: TID.acc.vendors,
  steps: [
    { id: 'totals', anchors: [TID.acc.vendorsTotal], placement: 'bottom' },
    { id: 'list', anchors: [TID.acc.vendorsSearch, TID.acc.vendors], placement: 'bottom' },
    { id: 'newBill', anchors: [TID.acc.vendorsNewBill], perms: ['vendor-bill:create'], placement: 'bottom' },
    { id: 'pay', anchors: [TID.acc.vendorsPay], perms: ['vendor-payment:create'], placement: 'bottom' },
    { id: 'bills', anchors: [TID.acc.vendorsBills], placement: 'bottom' },
  ],
});

/** A vendor's page (/accounting/vendors/:id): what is owed, its open bills, advances, the statement. */
export const ACC_VENDOR_TOUR = defineTour({
  id: 'acc-vendor',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/vendors/:id',
  perms: ['acc:read', 'vendor-bill:read', 'vendor-payment:read'],
  help: ACC2_HELP.vendors,
  ready: TID.acc.vendor,
  steps: [
    { id: 'balance', anchors: [TID.acc.vendorBalance], placement: 'bottom' },
    { id: 'bills', anchors: [TID.acc.vendorOpenBills], placement: 'top' },
    { id: 'advance', anchors: [TID.acc.vendorApplyAdvance, TID.acc.vendorAdvance], placement: 'bottom' },
    { id: 'statement', anchors: [TID.acc.vendorStatement], placement: 'top' },
  ],
});

/** «فاتورة مورد جديدة» (/accounting/vendor-bills/new): the vendor, the kind, the receipts or lines, the amount, the dates. */
export const ACC_VENDOR_BILL_NEW_TOUR = defineTour({
  id: 'acc-vendor-bill-new',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/vendor-bills/new',
  perms: ['vendor-bill:create'],
  help: ACC2_HELP.vendors,
  ready: TID.acc.billVendor,
  steps: [
    { id: 'vendor', anchors: [TID.acc.billVendor], placement: 'bottom' },
    { id: 'kind', anchors: [TID.acc.billKind('receipt')], placement: 'bottom' },
    { id: 'amount', anchors: [TID.acc.billAmount, TID.acc.billLineAccount(0)], placement: 'bottom' },
    { id: 'due', anchors: [TID.acc.billDue], placement: 'top' },
    { id: 'save', anchors: [TID.acc.billSave], placement: 'top' },
  ],
});

/** «سداد مورد» (/accounting/vendor-payments/new): the vendor, the amount, where from, the allocation. */
export const ACC_VENDOR_PAYMENT_NEW_TOUR = defineTour({
  id: 'acc-vendor-payment-new',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/vendor-payments/new',
  perms: ['vendor-payment:create'],
  help: ACC2_HELP.payments,
  ready: TID.acc.payVendor,
  steps: [
    { id: 'vendor', anchors: [TID.acc.payVendor], placement: 'bottom' },
    { id: 'amount', anchors: [TID.acc.payAmount], placement: 'bottom' },
    // a cashier has no picker: her own shift's drawer (or a warning when she has no open shift)
    { id: 'treasury', anchors: [TID.acc.payTreasury, TID.acc.docOwnShift, TID.acc.docNoShift], placement: 'bottom' },
    { id: 'allocation', anchors: [TID.acc.payAuto], placement: 'top' },
    { id: 'save', anchors: [TID.acc.paySave], placement: 'top' },
  ],
});

/** A vendor bill's record page (/m/vendor-bill/:id): its state, the vendor, its lines or receipts, the payments, «إلغاء». */
export const FORM_VENDOR_BILL_TOUR = defineTour({
  id: 'form-vendor-bill',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model/:id',
  model: 'vendor-bill',
  perms: ['vendor-bill:read'],
  help: ACC2_HELP.vendors,
  ready: TID.acc.vendorDocPanel,
  steps: [
    { id: 'state', anchors: [TID.acc.vendorDocState, TID.acc.vendorDocPanel], placement: 'bottom' },
    { id: 'vendor', anchors: [TID.acc.vendorDocVendor], placement: 'bottom' },
    { id: 'payments', anchors: [TID.acc.vendorDocAllocations, TID.acc.vendorDocPanel], placement: 'top' },
    { id: 'void', anchors: [TID.acc.vendorDocVoid], perms: ['vendor-bill:delete'], placement: 'bottom' },
  ],
});

/** A vendor payment's record page (/m/vendor-payment/:id): where it was paid from, the bills it paid, «إلغاء». */
export const FORM_VENDOR_PAYMENT_TOUR = defineTour({
  id: 'form-vendor-payment',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/m/:model/:id',
  model: 'vendor-payment',
  perms: ['vendor-payment:read'],
  help: ACC2_HELP.payments,
  ready: TID.acc.vendorDocPanel,
  steps: [
    { id: 'state', anchors: [TID.acc.vendorDocState, TID.acc.vendorDocPanel], placement: 'bottom' },
    { id: 'bills', anchors: [TID.acc.vendorDocAllocations, TID.acc.vendorDocPanel], placement: 'top' },
    { id: 'void', anchors: [TID.acc.vendorDocVoid], perms: ['vendor-payment:delete'], placement: 'bottom' },
  ],
});

/** «أعمار الديون» (/accounting/aging): vendors / students, the buckets, the filters, Excel and print. */
export const ACC_AGING_TOUR = defineTour({
  id: 'acc-aging',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/aging',
  perms: ['acc:read'],
  help: ACC2_HELP.reports,
  ready: TID.acc.agingTab('ap'),
  steps: [
    { id: 'kinds', anchors: [TID.acc.agingTab('ap')], placement: 'bottom' },
    { id: 'buckets', anchors: [TID.acc.agingTotal, TID.acc.aging], placement: 'top' },
    { id: 'students', anchors: [TID.acc.agingTab('ar')], placement: 'bottom' },
    { id: 'export', anchors: [TID.acc.agingExport], placement: 'bottom' },
  ],
});

/** «الميزانية» (/accounting/balance-sheet): the date, the comparison, the result in equity, the check. */
export const ACC_BALANCE_SHEET_TOUR = defineTour({
  id: 'acc-balance-sheet',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/balance-sheet',
  perms: ['acc:read'],
  help: ACC2_HELP.reports,
  ready: TID.acc.bsDate,
  steps: [
    { id: 'date', anchors: [TID.acc.bsDate], placement: 'bottom' },
    { id: 'compare', anchors: [TID.acc.bsCompare], placement: 'bottom' },
    { id: 'balanced', anchors: [TID.acc.bsBalanced], placement: 'bottom' },
    { id: 'result', anchors: [TID.acc.bsResult], placement: 'top' },
    { id: 'export', anchors: [TID.acc.bsExport], placement: 'bottom' },
  ],
});

/** «إقفال الفترة» (/accounting/period-lock): the lock now, locking more, what is left behind, reopening (the owner). */
export const ACC_PERIOD_LOCK_TOUR = defineTour({
  id: 'acc-period-lock',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/period-lock',
  perms: ['acc:close', 'acc:read'],
  help: ACC2_HELP.closing,
  ready: TID.acc.lockCurrent,
  steps: [
    { id: 'current', anchors: [TID.acc.lockCurrent], placement: 'bottom' },
    { id: 'date', anchors: [TID.acc.lockDate], perms: ['acc:close'], placement: 'bottom' },
    { id: 'checks', anchors: [TID.acc.lockChecks], perms: ['acc:close'], placement: 'top' },
    { id: 'unlock', anchors: [TID.acc.lockUnlock], placement: 'top' },
    { id: 'history', anchors: [TID.acc.lockHistory], placement: 'top' },
  ],
});

/** «الأرصدة الافتتاحية» (/accounting/opening): the date, vendors' balances, the other accounts, the difference. */
export const ACC_OPENING_TOUR = defineTour({
  id: 'acc-opening',
  version: 1,
  surface: 'staff',
  kind: 'screen',
  route: '/accounting/opening',
  perms: ['acc:journal'],
  help: ACC2_HELP.closing,
  ready: TID.acc.openingDate,
  steps: [
    { id: 'date', anchors: [TID.acc.openingDate], placement: 'bottom' },
    { id: 'vendors', anchors: [TID.acc.openingAddVendor], placement: 'bottom' },
    { id: 'accounts', anchors: [TID.acc.openingLineAccount(0), TID.acc.openingAddLine], placement: 'bottom' },
    { id: 'balance', anchors: [TID.acc.openingBalance], placement: 'top' },
    { id: 'save', anchors: [TID.acc.openingSave], placement: 'top' },
  ],
});

export const ACCOUNTING_TOURS: readonly TourDef[] = [
  ACC_EXPENSE_NEW_TOUR, ACC_INCOME_NEW_TOUR, FORM_EXPENSE_TOUR, ACC_TREASURIES_TOUR, ACC_JOURNAL_TOUR, ACC_CHART_TOUR, ACC_REPORTS_TOUR,
  ACC_SETTINGS_TOUR,
  // ACC-2
  ACC_VENDORS_TOUR, ACC_VENDOR_TOUR, ACC_VENDOR_BILL_NEW_TOUR, ACC_VENDOR_PAYMENT_NEW_TOUR, FORM_VENDOR_BILL_TOUR, FORM_VENDOR_PAYMENT_TOUR,
  ACC_AGING_TOUR, ACC_BALANCE_SHEET_TOUR, ACC_PERIOD_LOCK_TOUR, ACC_OPENING_TOUR,
];
