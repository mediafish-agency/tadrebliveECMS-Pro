/**
 * The reports, the chart's edits, the options and settings, the vouchers (docs/ACCOUNTING.md §2, §12), on the domain
 * test DB: a small world of this run (a group of its own, receipts, an expense, other income, a transfer, a closed shift),
 * then every report kind (and its Excel file) must answer and agree with the ledger:
 *   trial balance balanced, its closing balances = the accounts' balances; the ledger's running balance; the income
 *   statement's net = revenue − expenses; revenue by group / teacher / subject includes this run's group; expenses by
 *   category; daily cash lists the shift; the reconciliation answers.
 * The chart: a sub-account under a heading (type inherited), a code taken (409), a system account renamed but never moved,
 * archived or deleted, a used account never deleted.
 */
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import ExcelJS from 'exceljs';
import { ACC_REPORTS, round2, type AccountLedger, type DailyCash, type IncomeStatement, type RevenueBySource, type TrialBalance } from '@ecms/shared';
import { tdb } from '../../src/core/tenancy/tenant-context.js';
import { installments } from '../../src/db/tenant.schema.js';
import type { TenantConn } from '../../src/db/types.js';
import { collectPayment } from '../../src/modules/billing/payments.js';
import { accOptions, archiveAccount, createAccount, deleteAccount, listAccounts, loadSettings, updateAccount } from '../../src/accounting/accounts.js';
import { cashVoucher, createExpense, createIncome, createTransfer } from '../../src/accounting/cash-docs.js';
import { dashboard, reportWorkbook, runReport } from '../../src/accounting/reports.js';
import { closeShift, currentShift, openShift } from '../../src/accounting/shifts.js';
import { actor, balance, keys, makeGroup, makeStudent, makeUser, shared as w, tag, today } from './fixtures.js';

const need = (t: TestContext) => { if (!w.up) t.skip(); };
let world: Awaited<ReturnType<typeof makeGroup>>;
let k: Awaited<ReturnType<typeof keys>>;
let shiftId = 0;
let expenseId = 0;

async function failure(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return (e as { getResponse?: () => { code?: string } }).getResponse?.().code;
  }
  throw new Error('expected a failure');
}

beforeAll(async () => {
  if (!w.up) return;
  world = await makeGroup(w);
  k = await keys(w);
  const s = await makeStudent(w, world.gradeId);
  await w.inTx((tx) => tx.insert(installments).values({ studentId: s, kind: 'monthly', dueDate: today, amount: 400, groupId: world.groupId }));
  const u = await makeUser(w, 'كاشير التقارير');
  const drawer = (await w.inTx((tx) => createAccount(tx, { code: `1102${Date.now() % 10_000_000}`.slice(0, 12), nameAr: `صندوق ${tag()}`, parentId: k.drawers, treasuryKind: 'drawer' }, { userId: actor.userId }))).id;
  shiftId = (await w.inTx((tx) => openShift(tx, { drawerId: drawer, openingFloat: 0 }, { userId: u }, 'ar'))).id;
  await w.atPos((tx) => collectPayment(tx, { studentId: s, amount: 400, method: 'cash' }, null, { userId: u, ip: null }));
  const me = { userId: u, ip: null, canApprove: false, canTransfer: false };
  expenseId = (await w.inTx((tx) => createExpense(tx, { categoryId: k.exp_rent, amount: 100, payee: 'المالك' }, `rep-${tag()}`, me))).id;
  await w.inTx((tx) => createIncome(tx, { categoryId: k.misc_income_other, amount: 30 }, `rep-${tag()}`, me));
  await w.inTx((tx) => createTransfer(tx, { kind: 'out', amount: 200 }, `rep-${tag()}`, me));
  await w.inTx((tx) => closeShift(tx, shiftId, { counted: 130 }, { userId: u, canCloseOthers: false }, 'ar'));
  const cur = await w.inTenant(() => currentShift(tdb() as TenantConn, u, 'ar'));
  expect(cur.shift?.id).toBe(shiftId);
  expect(cur.drawers.length).toBeGreaterThan(0);
});
afterAll(async () => {
  await w.end();
});

describe('reports', () => {
  it('every kind answers (and as an Excel file); the trial balance balances and agrees with the accounts', async (t) => {
    need(t);
    for (const kind of ACC_REPORTS) {
      const q = kind === 'ledger' ? { accountId: k.students_ar } : kind === 'cash-book' ? { accountId: k.cash_main } : {};
      const data = await w.inTenant(() => runReport(tdb() as TenantConn, kind, q, 'ar'));
      const f = await reportWorkbook(kind, data, 'ar');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(f.buffer as unknown as ArrayBuffer);
      expect(wb.worksheets[0]!.rowCount, kind).toBeGreaterThan(0);
    }
    const tb = await w.inTenant(() => runReport(tdb() as TenantConn, 'trial-balance', { from: '2000-01-01', to: today }, 'ar')) as TrialBalance;
    expect(tb.balanced).toBe(true);
    const rent = tb.rows.find((r) => r.accountId === k.exp_rent)!;
    expect(round2(rent.closingDebit - rent.closingCredit)).toBe(await balance(w, 'exp_rent'));
  });

  it('the ledger runs its balance; the income statement nets; revenue by source finds this run\'s group, teacher and subject', async (t) => {
    need(t);
    const led = await w.inTenant(() => runReport(tdb() as TenantConn, 'ledger', { accountId: k.exp_rent, from: '2000-01-01', to: today }, 'ar')) as AccountLedger;
    expect(led.closing).toBe(round2(led.opening + led.totalDebit - led.totalCredit));
    expect(led.rows.some((r) => r.source.type === 'expense' && r.source.id === expenseId)).toBe(true);
    const is = await w.inTenant(() => runReport(tdb() as TenantConn, 'income-statement', {}, 'ar')) as IncomeStatement;
    expect(is.totals.net).toBe(round2(is.totals.revenue - is.totals.expenses));
    for (const by of ['group', 'teacher', 'subject'] as const) {
      const r = await w.inTenant(() => runReport(tdb() as TenantConn, 'revenue-by-source', { by }, 'ar')) as RevenueBySource;
      const id = by === 'group' ? world.groupId : by === 'teacher' ? world.teacherId : world.subjectId;
      expect(r.fees.find((x) => x.id === id)?.amount, by).toBe(400);
    }
    const dc = await w.inTenant(() => runReport(tdb() as TenantConn, 'daily-cash', { date: today }, 'ar')) as DailyCash;
    const mine = dc.shifts.find((s) => s.shift.id === shiftId)!;
    expect(mine.cash).toMatchObject({ receipts: 400, expenses: 100, otherIncome: 30, cashOut: 200, expected: 130 });
    expect(mine.shift.variance).toBe(0);
    const dash = await w.inTenant(() => dashboard(tdb() as TenantConn, 'ar'));
    expect(dash.net).toBe(round2(dash.revenue - dash.expenses));
    const v = await w.inTenant(() => cashVoucher(tdb() as TenantConn, 'expense', expenseId, 'ar'));
    expect(v).toMatchObject({ kind: 'expense', amount: 100, party: 'المالك', state: 'posted' });
  });
});

describe('the chart, the options, the settings', () => {
  it('adds, edits, archives and deletes the center\'s own accounts; system accounts are renamed only', async (t) => {
    need(t);
    const code = `5210${Date.now() % 10_000_000}`.slice(0, 12);
    const cat = await w.inTx((tx) => createAccount(tx, { code, nameAr: `بند ${tag()}`, parentId: k.expenses, category: 'expense', posVisible: true }, { userId: actor.userId }));
    expect(cat).toMatchObject({ type: 'expense', category: 'expense', posVisible: true, isGroup: false });
    expect(await failure(w.inTx((tx) => createAccount(tx, { code, nameAr: 'مكرر', parentId: k.expenses }, { userId: actor.userId })))).toBe('acc_code_taken');
    expect(await failure(w.inTx((tx) => createAccount(tx, { code: `${code}9`.slice(0, 12), nameAr: 'تحت حساب فرعي', parentId: k.exp_rent }, { userId: actor.userId })))).toBe('acc_parent_invalid');
    expect(await failure(w.inTx((tx) => createAccount(tx, { code: `${code}8`.slice(0, 12), nameAr: 'خزينة مصروفات', parentId: k.expenses, treasuryKind: 'cash' }, { userId: actor.userId })))).toBe('acc_parent_invalid');
    const opts = await w.inTenant(() => accOptions(tdb() as TenantConn, 'ar', { userId: actor.userId, canApprove: true }));
    expect(opts.expenseCategories.find((o) => o.id === cat.id)?.pos).toBe(true);
    await w.inTx((tx) => updateAccount(tx, cat.id, { nameAr: 'بند معدل' }, { userId: actor.userId }));
    await w.inTx((tx) => archiveAccount(tx, cat.id, false, { userId: actor.userId }));
    expect((await w.inTenant(() => accOptions(tdb() as TenantConn, 'ar', { userId: actor.userId, canApprove: true }))).expenseCategories.find((o) => o.id === cat.id)).toBeUndefined();
    await w.inTx((tx) => deleteAccount(tx, cat.id, { userId: actor.userId }));
    expect((await w.inTenant(() => listAccounts(tdb() as TenantConn, false))).find((a) => a.id === cat.id)).toBeUndefined();
    // the system accounts
    await w.inTx((tx) => updateAccount(tx, k.exp_rent, { nameAr: 'الإيجار' }, { userId: actor.userId }));
    expect(await failure(w.inTx((tx) => updateAccount(tx, k.exp_rent, { parentId: k.revenue }, { userId: actor.userId })))).toBe('acc_account_system');
    expect(await failure(w.inTx((tx) => archiveAccount(tx, k.exp_rent, false, { userId: actor.userId })))).toBe('acc_account_system');
    expect(await failure(w.inTx((tx) => deleteAccount(tx, k.exp_rent, { userId: actor.userId })))).toBe('acc_account_system');
    const s = await w.inTenant(() => loadSettings(tdb() as TenantConn));
    expect(s.methodAccounts['vodafone_cash']).toBe(k.wallet_main);
    const tree = await w.inTenant(() => listAccounts(tdb() as TenantConn, true));
    const assets = tree.find((a) => a.id === k.assets)!;
    expect(assets.balance).not.toBeNull();
  });
});
