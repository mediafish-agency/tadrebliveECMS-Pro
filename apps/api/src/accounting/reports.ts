/**
 * «التقارير المالية» (docs/ACCOUNTING.md §12): every report reads the ledger (acc_lines) only — trial balance, account
 * ledger, cash book per treasury, journal, daily cash (all shifts of a day), income statement (a period vs the previous one
 * of the same length), expenses by category, revenue by source (fees by group / teacher / subject, books, other income),
 * and the reconciliation. Each can be sent as an Excel file (reportWorkbook).
 */
import ExcelJS from 'exceljs';
import { sql } from 'drizzle-orm';
import {
  ACC_ERRORS, ACC_LIMITS, DEBIT_NORMAL, TREASURY_KIND_LABELS, addDays, cairoToday, round2,
  type AccDashboard, type AccEntryDto, type AccReportKind, type AccType, type AccountLedger, type AmountRow, type DailyCash, type ExpensesByCategory,
  type IncomeStatement, type IncomeStatementRow, type Lang, type LedgerRow, type RevenueBySource, type TreasuryKind, type TrialBalance, type TrialBalanceRow,
  type AccReconciliation,
} from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import type { TenantConn } from '../db/types.js';
import { HEADER_FILL, HEADER_FONT, sheetViews, safeSheetName, workbookBuffer } from '../import-export/xlsx/styles.js';
import { one, rows } from '../modules/billing/sql.js';
import { listAccounts } from './accounts.js';
import { entryDto, sourceRef } from './journals.js';
import { acc2Workbook, apAging, arAging, balanceSheet } from './reports-acc2.js';
import { loadShift, shiftCash } from './shifts.js';
import { vendorStatement } from './vendors.js';

const err = (code: keyof typeof ACC_ERRORS, details?: Record<string, unknown>) => tableError(ACC_ERRORS, code, details);
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;

export interface Period {
  from: string;
  to: string;
}

/** The period of a report: default this month up to today; at most ACC_LIMITS.reportDaysMax days. */
export function period(q: { from?: string; to?: string }): Period {
  const today = cairoToday();
  const to = q.to ?? today;
  const from = q.from ?? monthStart(to);
  if (from > to) return { from: to, to: from };
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > ACC_LIMITS.reportDaysMax) return { from: addDays(to, -ACC_LIMITS.reportDaysMax), to };
  return { from, to };
}

const nameSql = (lang: Lang, alias = 'a') => sql.raw(lang === 'en' ? `coalesce(${alias}.name_en, ${alias}.name_ar)` : `${alias}.name_ar`);
const sideOf = (type: AccType) => (DEBIT_NORMAL.has(type) ? 1 : -1);

/* ------------------------------------------------------------------ trial balance */

export async function trialBalance(conn: TenantConn, p: Period, lang: Lang): Promise<TrialBalance> {
  const accounts = await rows<{ id: number; code: string; name: string; type: AccType; isGroup: boolean; parentId: number | null; od: number; oc: number; d: number; c: number }>(conn, sql`
    select a.id, a.code, ${nameSql(lang)} as name, a.type, a.is_group as "isGroup", a.parent_id as "parentId",
      coalesce(sum(l.debit) filter (where l.entry_date < ${p.from}::date), 0)::float8 as od,
      coalesce(sum(l.credit) filter (where l.entry_date < ${p.from}::date), 0)::float8 as oc,
      coalesce(sum(l.debit) filter (where l.entry_date between ${p.from}::date and ${p.to}::date), 0)::float8 as d,
      coalesce(sum(l.credit) filter (where l.entry_date between ${p.from}::date and ${p.to}::date), 0)::float8 as c
    from acc_accounts a left join acc_lines l on l.account_id = a.id and l.entry_date <= ${p.to}::date
    group by a.id order by a.code`);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const kids = new Map<number, number[]>();
  for (const a of accounts) if (a.parentId) kids.set(a.parentId, [...(kids.get(a.parentId) ?? []), a.id]);
  const depth = (id: number): number => { const a = byId.get(id); return a?.parentId ? 1 + depth(a.parentId) : 0; };
  const sumOf = (id: number): { od: number; oc: number; d: number; c: number } => {
    const a = byId.get(id)!;
    const s = { od: a.od, oc: a.oc, d: a.d, c: a.c };
    for (const k of kids.get(id) ?? []) {
      const x = sumOf(k);
      s.od += x.od; s.oc += x.oc; s.d += x.d; s.c += x.c;
    }
    return s;
  };
  const net = (dr: number, cr: number) => { const n = round2(dr - cr); return n >= 0 ? [n, 0] as const : [0, -n] as const; };
  const out: TrialBalanceRow[] = [];
  for (const a of accounts) {
    const s = sumOf(a.id);
    if (!s.od && !s.oc && !s.d && !s.c) continue;
    const [openingDebit, openingCredit] = net(s.od, s.oc);
    const [closingDebit, closingCredit] = net(s.od + s.d, s.oc + s.c);
    out.push({
      accountId: a.id, code: a.code, name: a.name, type: a.type, isGroup: a.isGroup, depth: depth(a.id), parentId: a.parentId,
      openingDebit, openingCredit, debit: round2(s.d), credit: round2(s.c), closingDebit, closingCredit,
    });
  }
  // totals over the posting accounts (a heading repeats its children)
  const leaves = out.filter((r) => !r.isGroup);
  const t = (k: keyof TrialBalanceRow) => round2(leaves.reduce((s, r) => s + (r[k] as number), 0));
  const totals = { openingDebit: t('openingDebit'), openingCredit: t('openingCredit'), debit: t('debit'), credit: t('credit'), closingDebit: t('closingDebit'), closingCredit: t('closingCredit') };
  return { ...p, rows: out, totals, balanced: totals.debit === totals.credit && totals.closingDebit === totals.closingCredit };
}

/* ------------------------------------------------------------------ ledgers */

export async function accountLedger(conn: TenantConn, accountId: number, p: Period, lang: Lang): Promise<AccountLedger> {
  const account = (await listAccounts(conn, true)).find((a) => a.id === accountId);
  if (!account) throw err('acc_account_not_found');
  const side = sideOf(account.type);
  // a heading: the lines of all its sub-accounts
  const ids = sql`(with recursive t as (select id from acc_accounts where id = ${accountId} union all select a.id from acc_accounts a join t on a.parent_id = t.id) select id from t)`;
  const o = await one<{ v: number }>(conn, sql`select coalesce(sum(debit - credit), 0)::float8 as v from acc_lines where account_id in ${ids} and entry_date < ${p.from}::date`);
  const list = await rows<{ lineId: number; entryId: number; date: string; memo: string | null; type: string; sourceId: number; ref: string | null; partyName: string | null; debit: number; credit: number }>(conn, sql`
    select l.id as "lineId", l.entry_id as "entryId", l.entry_date as date, coalesce(l.memo, e.memo) as memo, e.source_type as type, e.source_id as "sourceId",
      e.source_ref as ref,
      case l.party_type when 'student' then (select ${nameSql(lang, 's')} from students s where s.id = l.party_id)
        when 'user' then (select u.name from users u where u.id = l.party_id)
        when 'vendor' then (select v.name from inv_suppliers v where v.id = l.party_id) end as "partyName",
      l.debit::float8 as debit, l.credit::float8 as credit
    from acc_lines l join acc_entries e on e.id = l.entry_id
    where l.account_id in ${ids} and l.entry_date between ${p.from}::date and ${p.to}::date
    order by l.entry_date, l.entry_id, l.id
    limit ${ACC_LIMITS.reportRowsMax + 1}`);
  const truncated = list.length > ACC_LIMITS.reportRowsMax;
  const opening = round2(side * (o?.v ?? 0));
  let bal = opening;
  const ledgerRows: LedgerRow[] = list.slice(0, ACC_LIMITS.reportRowsMax).map((l) => {
    bal = round2(bal + side * (l.debit - l.credit));
    return { lineId: l.lineId, entryId: l.entryId, date: l.date, memo: l.memo, source: sourceRef(l.type, l.sourceId, l.ref), partyName: l.partyName, debit: l.debit, credit: l.credit, balance: bal };
  });
  const totalDebit = round2(ledgerRows.reduce((s, r) => s + r.debit, 0));
  const totalCredit = round2(ledgerRows.reduce((s, r) => s + r.credit, 0));
  return { account, ...p, opening, rows: ledgerRows, closing: bal, totalDebit, totalCredit, truncated };
}

/** The journal of a period: entries with their lines (newest last). */
export async function journal(conn: TenantConn, p: Period, lang: Lang): Promise<{ from: string; to: string; entries: AccEntryDto[]; truncated: boolean }> {
  const ids = await rows<{ id: number }>(conn, sql`
    select id from acc_entries where entry_date between ${p.from}::date and ${p.to}::date order by entry_date, id limit 501`);
  const entries: AccEntryDto[] = [];
  for (const x of ids.slice(0, 500)) entries.push(await entryDto(conn, x.id, lang));
  return { ...p, entries, truncated: ids.length > 500 };
}

/* ------------------------------------------------------------------ cash */

export async function treasuryBalances(conn: TenantConn, asOf: string | null, lang: Lang): Promise<DailyCash['treasuries']> {
  return (await rows<{ id: number; code: string; name: string; kind: TreasuryKind; balance: number }>(conn, sql`
    select a.id, a.code, ${nameSql(lang)} as name, a.treasury_kind as kind,
      coalesce((select sum(l.debit - l.credit) from acc_lines l where l.account_id = a.id ${asOf ? sql`and l.entry_date <= ${asOf}::date` : sql``}), 0)::float8 as balance
    from acc_accounts a where a.treasury_kind is not null and (a.active or exists (select 1 from acc_lines l where l.account_id = a.id))
    order by a.code`)).map((t) => ({ ...t, balance: round2(t.balance) }));
}

/** «تقرير النقدية اليومي»: every shift opened on the day, and the treasuries at its end. */
export async function dailyCash(conn: TenantConn, date: string, lang: Lang): Promise<DailyCash> {
  const shifts = await rows<{ id: number }>(conn, sql`
    select id from cash_sessions
    where opened_at >= (${date}::date::timestamp at time zone 'Africa/Cairo') and opened_at < ((${date}::date + 1)::timestamp at time zone 'Africa/Cairo')
    order by opened_at, id`);
  const out: DailyCash['shifts'] = [];
  for (const s of shifts) {
    const shift = (await loadShift(conn, s.id, lang))!;
    const snap = shift.state === 'closed' ? (await one<{ snap: DailyCash['shifts'][number]['cash'] | null }>(conn, sql`select close_snapshot as snap from cash_sessions where id = ${s.id}`))?.snap : null;
    out.push({ shift, cash: snap ?? (await shiftCash(conn, s.id)) });
  }
  return { date, shifts: out, treasuries: await treasuryBalances(conn, date, lang) };
}

/* ------------------------------------------------------------------ results */

async function amountsByAccount(conn: TenantConn, types: AccType[], p: Period, lang: Lang): Promise<{ accountId: number; code: string; name: string; type: AccType; amount: number }[]> {
  return rows(conn, sql`
    select a.id as "accountId", a.code, ${nameSql(lang)} as name, a.type,
      coalesce(sum(case when a.type in ('asset', 'expense') then l.debit - l.credit else l.credit - l.debit end), 0)::float8 as amount
    from acc_accounts a join acc_lines l on l.account_id = a.id
    where a.type = any(${`{${types.join(',')}}`}::text[]) and l.entry_date between ${p.from}::date and ${p.to}::date
    group by a.id order by a.code`);
}

export async function incomeStatement(conn: TenantConn, p: Period, lang: Lang): Promise<IncomeStatement> {
  const days = Math.round((Date.parse(p.to) - Date.parse(p.from)) / 86_400_000);
  const prev = { from: addDays(p.from, -(days + 1)), to: addDays(p.from, -1) };
  const cur = await amountsByAccount(conn, ['revenue', 'expense'], p, lang);
  const old = await amountsByAccount(conn, ['revenue', 'expense'], prev, lang);
  const ids = [...new Set([...cur, ...old].map((a) => a.accountId))];
  const all = [...cur, ...old];
  const rowsOut: IncomeStatementRow[] = ids.map((id) => {
    const a = all.find((x) => x.accountId === id)!;
    return {
      accountId: id, code: a.code, name: a.name, type: a.type as 'revenue' | 'expense',
      current: round2(cur.find((x) => x.accountId === id)?.amount ?? 0), previous: round2(old.find((x) => x.accountId === id)?.amount ?? 0),
    };
  }).sort((a, b) => a.code.localeCompare(b.code));
  const revenue = rowsOut.filter((r) => r.type === 'revenue');
  const expenses = rowsOut.filter((r) => r.type === 'expense');
  const s = (xs: IncomeStatementRow[], k: 'current' | 'previous') => round2(xs.reduce((t, r) => t + r[k], 0));
  return {
    ...p, previousFrom: prev.from, previousTo: prev.to, revenue, expenses,
    totals: {
      revenue: s(revenue, 'current'), expenses: s(expenses, 'current'), net: round2(s(revenue, 'current') - s(expenses, 'current')),
      previousRevenue: s(revenue, 'previous'), previousExpenses: s(expenses, 'previous'), previousNet: round2(s(revenue, 'previous') - s(expenses, 'previous')),
    },
  };
}

export async function expensesByCategory(conn: TenantConn, p: Period, lang: Lang): Promise<ExpensesByCategory> {
  const r = await rows<AmountRow>(conn, sql`
    select a.code as key, a.id, ${nameSql(lang)} as name, coalesce(sum(l.debit - l.credit), 0)::float8 as amount, count(distinct l.entry_id)::int as count
    from acc_accounts a join acc_lines l on l.account_id = a.id
    where a.type = 'expense' and l.entry_date between ${p.from}::date and ${p.to}::date
    group by a.id order by amount desc, a.code`);
  const pending = await one<{ v: number }>(conn, sql`select coalesce(sum(amount), 0)::float8 as v from acc_expenses where state = 'pending' and date between ${p.from}::date and ${p.to}::date`);
  const list = r.map((x) => ({ ...x, amount: round2(x.amount) })).filter((x) => x.amount !== 0);
  return { ...p, rows: list, total: round2(list.reduce((s, x) => s + x.amount, 0)), pending: round2(pending?.v ?? 0) };
}

export async function revenueBySource(conn: TenantConn, p: Period, by: 'group' | 'teacher' | 'subject', lang: Lang): Promise<RevenueBySource> {
  const credit = sql`(l.credit - l.debit)`;
  const fees = sql`a.system_key in ('rev_tuition', 'rev_registration', 'rev_sessions', 'rev_other')`;
  const inPeriod = sql`l.entry_date between ${p.from}::date and ${p.to}::date`;
  const grouped = by === 'group'
    ? sql`select coalesce(g.code, '—') as key, l.group_id as id, coalesce(g.name, ${lang === 'en' ? 'No group' : 'بدون مجموعة'}) as name,
          sum(${credit})::float8 as amount, count(distinct l.party_id)::int as count
        from acc_lines l join acc_accounts a on a.id = l.account_id left join groups g on g.id = l.group_id
        where ${fees} and ${inPeriod} group by l.group_id, g.code, g.name`
    : by === 'teacher'
      ? sql`select coalesce(t.code, '—') as key, l.teacher_id as id, coalesce(${nameSql(lang, 't')}, ${lang === 'en' ? 'No teacher' : 'بدون مدرس'}) as name,
            sum(${credit})::float8 as amount, count(distinct l.party_id)::int as count
          from acc_lines l join acc_accounts a on a.id = l.account_id left join teachers t on t.id = l.teacher_id
          where ${fees} and ${inPeriod} group by l.teacher_id, t.code, t.name_ar, t.name_en`
      : sql`select coalesce(s.code, '—') as key, s.id, coalesce(${nameSql(lang, 's')}, ${lang === 'en' ? 'No subject' : 'بدون مادة'}) as name,
            sum(${credit})::float8 as amount, count(distinct l.party_id)::int as count
          from acc_lines l join acc_accounts a on a.id = l.account_id left join groups g on g.id = l.group_id left join subjects s on s.id = g.subject_id
          where ${fees} and ${inPeriod} group by s.id, s.code, s.name_ar, s.name_en`;
  const feeRows = (await rows<AmountRow>(conn, sql`select * from (${grouped}) x where amount <> 0 order by amount desc`)).map((x) => ({ ...x, amount: round2(x.amount) }));
  const books = await one<{ v: number }>(conn, sql`
    select coalesce(sum(${credit}), 0)::float8 as v from acc_lines l join acc_accounts a on a.id = l.account_id where a.system_key = 'rev_books' and ${inPeriod}`);
  const other = (await rows<AmountRow>(conn, sql`
    select a.code as key, a.id, ${nameSql(lang)} as name, sum(${credit})::float8 as amount, count(distinct l.entry_id)::int as count
    from acc_lines l join acc_accounts a on a.id = l.account_id join acc_accounts p on p.id = a.parent_id
    where p.system_key = 'misc_income' and ${inPeriod} group by a.id order by a.code`)).map((x) => ({ ...x, amount: round2(x.amount) }));
  const total = round2(feeRows.reduce((s, x) => s + x.amount, 0) + (books?.v ?? 0) + other.reduce((s, x) => s + x.amount, 0));
  return { ...p, by, fees: feeRows, books: round2(books?.v ?? 0), other, total };
}

/** GET API.acc.dashboard: this month's result and the cash position. */
export async function dashboard(conn: TenantConn, lang: Lang): Promise<AccDashboard> {
  const today = cairoToday();
  const p = { from: monthStart(today), to: today };
  const is = await incomeStatement(conn, p, lang);
  const cash = (await treasuryBalances(conn, null, lang)).map((t) => ({ id: t.id, name: t.name, kind: t.kind, balance: t.balance }));
  const pending = await one<{ v: number }>(conn, sql`select coalesce(sum(amount), 0)::float8 as v from acc_expenses where state = 'pending'`);
  const live = await one<{ live: boolean }>(conn, sql`select live from acc_settings where id = 1`);
  // ACC-2: what the center owes its vendors (2101), and the part of the open bills due today or earlier
  const ap = await one<{ total: number; due: number }>(conn, sql`
    select coalesce((select sum(l.credit - l.debit) from acc_lines l join acc_accounts a on a.id = l.account_id where a.system_key = 'ap_vendors'), 0)::float8 as total,
      coalesce((select sum(amount - paid_amount) from acc_vendor_bills where state = 'posted' and due_date <= ${today}::date), 0)::float8 as due`);
  return {
    month: p.from, revenue: is.totals.revenue, expenses: is.totals.expenses, net: is.totals.net, cash,
    cashTotal: round2(cash.reduce((s, c) => s + c.balance, 0)), pendingExpenses: round2(pending?.v ?? 0),
    payables: round2(ap?.total ?? 0), payablesDue: round2(ap?.due ?? 0), live: live?.live ?? true,
  };
}

/* ------------------------------------------------------------------ dispatch + Excel */

export interface ReportQuery {
  from?: string;
  to?: string;
  accountId?: number;
  by?: 'group' | 'teacher' | 'subject';
  date?: string;
  compare?: string;
  vendorId?: number;
  groupId?: number;
  teacherId?: number;
  gradeId?: number;
}

export async function runReport(conn: TenantConn, kind: AccReportKind, q: ReportQuery, lang: Lang): Promise<unknown> {
  const p = period(q);
  switch (kind) {
    case 'trial-balance': return trialBalance(conn, p, lang);
    case 'ledger':
    case 'cash-book': {
      if (!q.accountId) throw err('acc_account_not_found');
      if (kind === 'cash-book') {
        const t = await one<{ kind: string | null }>(conn, sql`select treasury_kind as kind from acc_accounts where id = ${q.accountId}`);
        if (!t?.kind) throw err('acc_not_treasury');
      }
      return accountLedger(conn, q.accountId, p, lang);
    }
    case 'journal': return journal(conn, p, lang);
    case 'daily-cash': return dailyCash(conn, q.date ?? cairoToday(), lang);
    case 'income-statement': return incomeStatement(conn, p, lang);
    case 'expenses-by-category': return expensesByCategory(conn, p, lang);
    case 'revenue-by-source': return revenueBySource(conn, p, q.by ?? 'group', lang);
    // the last stored run (POST API.acc.reconcile or the daily pass); never run by a GET
    case 'reconciliation': return (await one<{ r: AccReconciliation | null }>(conn, sql`select reconcile as r from acc_settings where id = 1`))?.r ?? null;
    // ACC-2
    case 'balance-sheet': {
      const asOf = q.date ?? cairoToday();
      return balanceSheet(conn, asOf, q.compare && q.compare !== asOf ? q.compare : null, lang);
    }
    case 'ap-aging': return apAging(conn, cairoToday());
    case 'ar-aging': return arAging(conn, cairoToday(), { groupId: q.groupId, teacherId: q.teacherId, gradeId: q.gradeId }, lang);
    case 'vendor-statement': {
      if (!q.vendorId) throw err('acc_vendor_not_found');
      return vendorStatement(conn, q.vendorId, p);
    }
  }
}

const T = (lang: Lang, ar: string, en: string) => (lang === 'en' ? en : ar);

/** A report as one Excel sheet (RTL in Arabic, the header row frozen). */
export async function reportWorkbook(kind: AccReportKind, data: unknown, lang: Lang): Promise<{ buffer: Buffer; fileName: string }> {
  if (kind === 'balance-sheet' || kind === 'ap-aging' || kind === 'ar-aging' || kind === 'vendor-statement') return acc2Workbook(kind, data, lang);
  const wb = new ExcelJS.Workbook();
  const titles: Record<Exclude<AccReportKind, 'balance-sheet' | 'ap-aging' | 'ar-aging' | 'vendor-statement'>, [string, string]> = {
    'trial-balance': ['ميزان المراجعة', 'Trial balance'], ledger: ['دفتر الأستاذ', 'Account ledger'], 'cash-book': ['دفتر النقدية', 'Cash book'],
    journal: ['القيود', 'Journal'], 'daily-cash': ['تقرير النقدية اليومي', 'Daily cash'], 'income-statement': ['قائمة الدخل', 'Income statement'],
    'expenses-by-category': ['المصروفات حسب البند', 'Expenses by category'], 'revenue-by-source': ['الإيرادات حسب المصدر', 'Revenue by source'],
    reconciliation: ['مطابقة الحسابات', 'Reconciliation'],
  };
  const title = T(lang, ...titles[kind]);
  const ws = wb.addWorksheet(safeSheetName(title), { views: sheetViews(lang) });
  const head = (cols: { header: string; key: string; width: number }[]) => {
    ws.columns = cols;
    ws.getRow(1).font = HEADER_FONT;
    ws.getRow(1).eachCell((c) => { c.fill = HEADER_FILL; });
  };
  const money = (keys: string[]) => keys.forEach((k) => { ws.getColumn(k).numFmt = '#,##0.00'; });
  switch (kind) {
    case 'trial-balance': {
      const d = data as TrialBalance;
      head([{ header: T(lang, 'رقم الحساب', 'Code'), key: 'code', width: 12 }, { header: T(lang, 'الحساب', 'Account'), key: 'name', width: 34 },
        { header: T(lang, 'رصيد أول المدة مدين', 'Opening Dr'), key: 'openingDebit', width: 16 }, { header: T(lang, 'رصيد أول المدة دائن', 'Opening Cr'), key: 'openingCredit', width: 16 },
        { header: T(lang, 'حركة مدين', 'Debit'), key: 'debit', width: 14 }, { header: T(lang, 'حركة دائن', 'Credit'), key: 'credit', width: 14 },
        { header: T(lang, 'رصيد آخر المدة مدين', 'Closing Dr'), key: 'closingDebit', width: 16 }, { header: T(lang, 'رصيد آخر المدة دائن', 'Closing Cr'), key: 'closingCredit', width: 16 }]);
      for (const r of d.rows) ws.addRow({ ...r, name: `${'  '.repeat(r.depth)}${r.name}` }).font = r.isGroup ? { bold: true } : {};
      ws.addRow({ name: T(lang, 'الإجمالي', 'Total'), ...d.totals }).font = { bold: true };
      money(['openingDebit', 'openingCredit', 'debit', 'credit', 'closingDebit', 'closingCredit']);
      break;
    }
    case 'ledger':
    case 'cash-book': {
      const d = data as AccountLedger;
      head([{ header: T(lang, 'التاريخ', 'Date'), key: 'date', width: 12 }, { header: T(lang, 'القيد', 'Entry'), key: 'entryId', width: 8 },
        { header: T(lang, 'المستند', 'Document'), key: 'ref', width: 18 }, { header: T(lang, 'البيان', 'Description'), key: 'memo', width: 40 },
        { header: T(lang, 'الطرف', 'Party'), key: 'partyName', width: 22 }, { header: T(lang, 'مدين', 'Debit'), key: 'debit', width: 14 },
        { header: T(lang, 'دائن', 'Credit'), key: 'credit', width: 14 }, { header: T(lang, 'الرصيد', 'Balance'), key: 'balance', width: 14 }]);
      ws.addRow({ memo: T(lang, 'رصيد أول المدة', 'Opening balance'), balance: d.opening }).font = { bold: true };
      for (const r of d.rows) ws.addRow({ ...r, ref: r.source.ref ?? '' });
      ws.addRow({ memo: T(lang, 'رصيد آخر المدة', 'Closing balance'), debit: d.totalDebit, credit: d.totalCredit, balance: d.closing }).font = { bold: true };
      money(['debit', 'credit', 'balance']);
      break;
    }
    case 'journal': {
      const d = data as { entries: AccEntryDto[] };
      head([{ header: T(lang, 'القيد', 'Entry'), key: 'id', width: 8 }, { header: T(lang, 'التاريخ', 'Date'), key: 'date', width: 12 },
        { header: T(lang, 'المستند', 'Document'), key: 'ref', width: 18 }, { header: T(lang, 'الحساب', 'Account'), key: 'account', width: 32 },
        { header: T(lang, 'البيان', 'Description'), key: 'memo', width: 36 }, { header: T(lang, 'مدين', 'Debit'), key: 'debit', width: 14 },
        { header: T(lang, 'دائن', 'Credit'), key: 'credit', width: 14 }]);
      for (const e of d.entries) {
        for (const l of e.lines) ws.addRow({ id: e.id, date: e.date, ref: e.source.ref ?? '', account: `${l.accountCode} ${l.accountName}`, memo: l.memo ?? e.memo ?? '', debit: l.debit || null, credit: l.credit || null });
      }
      money(['debit', 'credit']);
      break;
    }
    case 'daily-cash': {
      const d = data as DailyCash;
      head([{ header: T(lang, 'الوردية', 'Shift'), key: 'shiftNo', width: 16 }, { header: T(lang, 'الصندوق', 'Drawer'), key: 'drawer', width: 20 },
        { header: T(lang, 'الكاشير', 'Cashier'), key: 'user', width: 18 }, { header: T(lang, 'رصيد البداية', 'Float'), key: 'float', width: 12 },
        { header: T(lang, 'المتوقع', 'Expected'), key: 'expected', width: 12 }, { header: T(lang, 'المعدود', 'Counted'), key: 'counted', width: 12 },
        { header: T(lang, 'الفرق', 'Over / short'), key: 'variance', width: 12 }]);
      for (const s of d.shifts) ws.addRow({ shiftNo: s.shift.shiftNo, drawer: s.shift.drawerName, user: s.shift.userName, float: s.cash.openingFloat, expected: s.cash.expected, counted: s.shift.counted, variance: s.shift.variance });
      ws.addRow({});
      for (const t of d.treasuries) ws.addRow({ shiftNo: t.code, drawer: t.name, user: T(lang, TREASURY_KIND_LABELS[t.kind].ar, TREASURY_KIND_LABELS[t.kind].en), expected: t.balance });
      money(['float', 'expected', 'counted', 'variance']);
      break;
    }
    case 'income-statement': {
      const d = data as IncomeStatement;
      head([{ header: T(lang, 'رقم الحساب', 'Code'), key: 'code', width: 12 }, { header: T(lang, 'الحساب', 'Account'), key: 'name', width: 34 },
        { header: `${d.from} → ${d.to}`, key: 'current', width: 18 }, { header: `${d.previousFrom} → ${d.previousTo}`, key: 'previous', width: 18 }]);
      ws.addRow({ name: T(lang, 'الإيرادات', 'Revenue') }).font = { bold: true };
      for (const r of d.revenue) ws.addRow(r);
      ws.addRow({ name: T(lang, 'إجمالي الإيرادات', 'Total revenue'), current: d.totals.revenue, previous: d.totals.previousRevenue }).font = { bold: true };
      ws.addRow({ name: T(lang, 'المصروفات', 'Expenses') }).font = { bold: true };
      for (const r of d.expenses) ws.addRow(r);
      ws.addRow({ name: T(lang, 'إجمالي المصروفات', 'Total expenses'), current: d.totals.expenses, previous: d.totals.previousExpenses }).font = { bold: true };
      ws.addRow({ name: T(lang, 'صافي الربح', 'Net profit'), current: d.totals.net, previous: d.totals.previousNet }).font = { bold: true };
      money(['current', 'previous']);
      break;
    }
    case 'expenses-by-category': {
      const d = data as ExpensesByCategory;
      head([{ header: T(lang, 'رقم الحساب', 'Code'), key: 'key', width: 12 }, { header: T(lang, 'البند', 'Category'), key: 'name', width: 34 },
        { header: T(lang, 'عدد القيود', 'Entries'), key: 'count', width: 10 }, { header: T(lang, 'المبلغ', 'Amount'), key: 'amount', width: 16 }]);
      for (const r of d.rows) ws.addRow(r);
      ws.addRow({ name: T(lang, 'الإجمالي', 'Total'), amount: d.total }).font = { bold: true };
      ws.addRow({ name: T(lang, 'مصروفات في انتظار الاعتماد', 'Awaiting approval'), amount: d.pending });
      money(['amount']);
      break;
    }
    case 'revenue-by-source': {
      const d = data as RevenueBySource;
      head([{ header: T(lang, 'الكود', 'Code'), key: 'key', width: 12 }, { header: T(lang, 'المصدر', 'Source'), key: 'name', width: 34 },
        { header: T(lang, 'العدد', 'Count'), key: 'count', width: 10 }, { header: T(lang, 'المبلغ', 'Amount'), key: 'amount', width: 16 }]);
      ws.addRow({ name: T(lang, 'الرسوم', 'Fees') }).font = { bold: true };
      for (const r of d.fees) ws.addRow(r);
      ws.addRow({ name: T(lang, 'مبيعات الكتب والمذكرات', 'Book sales'), amount: d.books }).font = { bold: true };
      ws.addRow({ name: T(lang, 'إيرادات متنوعة', 'Other income') }).font = { bold: true };
      for (const r of d.other) ws.addRow(r);
      ws.addRow({ name: T(lang, 'الإجمالي', 'Total'), amount: d.total }).font = { bold: true };
      money(['amount']);
      break;
    }
    case 'reconciliation': {
      const d = (data as AccReconciliation | null) ?? { checks: [] as AccReconciliation['checks'] };
      head([{ header: T(lang, 'البند', 'Check'), key: 'key', width: 20 }, { header: T(lang, 'الدفاتر', 'Ledger'), key: 'ledger', width: 16 },
        { header: T(lang, 'السجلات', 'Subledger'), key: 'subledger', width: 16 }, { header: T(lang, 'الفرق', 'Difference'), key: 'diff', width: 14 },
        { header: T(lang, 'مطابق', 'OK'), key: 'ok', width: 8 }]);
      for (const c of d.checks) ws.addRow({ ...c, ok: c.ok ? '✓' : '✗' });
      money(['ledger', 'subledger', 'diff']);
      break;
    }
  }
  return { buffer: await workbookBuffer(wb), fileName: `${title}.xlsx` };
}
