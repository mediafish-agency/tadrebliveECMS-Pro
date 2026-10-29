import type { Routes } from '@angular/router';

/**
 * «الحسابات» pages under /accounting (accounting.ts; app.routes lazy-loads this file). The documents, shifts and journal
 * entries are also the engine's lists (/m/expense, /m/income, /m/cash-transfer, /m/cash-session, /m/acc-entry,
 * /m/acc-line); their record pages carry the actions panel (features/form-extensions.ts) or are FORM_OVERRIDES.
 * Each page checks its own permission (never a teacher-limited user: accounting.ts can* helpers).
 */
export const ACCOUNTING_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'reports' },
  // «مصروف جديد» / «إيراد متنوع جديد» (the lists' «+ جديد»: CREATE_ROUTES)
  { path: 'expenses/new', loadComponent: () => import('./docs/cash-doc-new.page').then((m) => m.CashDocNewPage), data: { kind: 'expense' } },
  { path: 'income/new', loadComponent: () => import('./docs/cash-doc-new.page').then((m) => m.CashDocNewPage), data: { kind: 'income' } },
  // «الخزائن والورديات»: balances, open shifts, «تحويل بين الخزائن», a shift's report
  { path: 'treasuries', loadComponent: () => import('./treasuries/treasuries.page').then((m) => m.TreasuriesPage) },
  { path: 'transfers/new', loadComponent: () => import('./treasuries/transfer-new.page').then((m) => m.TransferNewPage) },
  { path: 'shifts/:id', loadComponent: () => import('./treasuries/shift-report.page').then((m) => m.ShiftReportPage) },
  // «القيود»: the journal of a period, «قيد يدوي جديد», one entry
  { path: 'journal', loadComponent: () => import('./journal/journal.page').then((m) => m.JournalPage) },
  { path: 'journal/new', loadComponent: () => import('./journal/manual-journal.page').then((m) => m.ManualJournalPage) },
  { path: 'entries/:id', loadComponent: () => import('./journal/entry.page').then((m) => m.EntryPage) },
  // «شجرة الحسابات»
  { path: 'chart', loadComponent: () => import('./chart/chart.page').then((m) => m.ChartPage) },
  // «التقارير المالية» ?kind=
  { path: 'reports', loadComponent: () => import('./reports/reports.page').then((m) => m.AccReportsPage) },
  // «إعدادات الحسابات»
  { path: 'settings', loadComponent: () => import('./settings/acc-settings.page').then((m) => m.AccSettingsPage) },
  // ACC-2: «الموردون وفواتيرهم» (a vendor's page = its statement), «فاتورة مورد جديدة», «سداد مورد»
  { path: 'vendors', loadComponent: () => import('./vendors/vendors.page').then((m) => m.VendorsPage) },
  { path: 'vendors/:id', loadComponent: () => import('./vendors/vendor.page').then((m) => m.VendorPage) },
  { path: 'vendor-bills/new', loadComponent: () => import('./vendors/vendor-bill-new.page').then((m) => m.VendorBillNewPage) },
  { path: 'vendor-payments/new', loadComponent: () => import('./vendors/vendor-payment-new.page').then((m) => m.VendorPaymentNewPage) },
  // ACC-2: «أعمار الديون» ?kind=ap|ar, «الميزانية», «إقفال الفترة», «الأرصدة الافتتاحية»
  { path: 'aging', loadComponent: () => import('./aging/aging.page').then((m) => m.AgingPage) },
  { path: 'balance-sheet', loadComponent: () => import('./aging/balance-sheet.page').then((m) => m.BalanceSheetPage) },
  { path: 'period-lock', loadComponent: () => import('./period/period-lock.page').then((m) => m.PeriodLockPage) },
  { path: 'opening', loadComponent: () => import('./period/opening.page').then((m) => m.OpeningPage) },
];
