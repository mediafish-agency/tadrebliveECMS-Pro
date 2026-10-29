import { TID, type TourDef } from '@ecms/shared';
import { centerStep, defineTour } from './helpers';

/**
 * «الحسابات» (ACC-1; docs/ACCOUNTING.md; help 40–45). Its own pages under /accounting: a new expense / other income,
 * «الخزائن والورديات», «القيود», «شجرة الحسابات», «التقارير المالية» and «إعدادات الحسابات» (the go-live step «بدء
 * الحسابات»); an expense's record page (`form-expense`). The documents' lists are engine lists (`/m/expense`,
 * `/m/income`, … — the `list` tour with each model's line). The reception's shift and «إيرادات ومصروفات أخرى» are steps
 * of the `pos` tour. Never a teacher-limited user's (navCan); each tour carries its route's permissions.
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

export const ACCOUNTING_TOURS: readonly TourDef[] = [
  ACC_EXPENSE_NEW_TOUR, ACC_INCOME_NEW_TOUR, FORM_EXPENSE_TOUR, ACC_TREASURIES_TOUR, ACC_JOURNAL_TOUR, ACC_CHART_TOUR, ACC_REPORTS_TOUR,
  ACC_SETTINGS_TOUR,
];
