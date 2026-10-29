/**
 * ACC-2's reports (docs/ACCOUNTING.md §20), from the same ledger (acc_lines) and the subledgers:
 *   «الميزانية»            every balance sheet account as of a date (+ an optional comparison date), the result of the
 *                          revenue and expenses not closed yet shown in equity (this fiscal year's and the years before)
 *   «أعمار ديون الموردين»  open vendor bills per vendor by days past due, less the vendor's advances (Σ = 2101)
 *   «أعمار ديون الطلاب»    due charges per student by days past due, the student's credit beside (Σ = 1105 − 2103)
 * Aging is as of now (the open items today) — ages counted to `asOf` (today; the specs pass fixed dates).
 */
import ExcelJS from 'exceljs';
import { sql } from 'drizzle-orm';
import {
  ACC_FISCAL_YEAR_START_MONTH, ACC_LIMITS, AGING_BUCKETS, agingBucket, cairoToday, round2,
  type AgingBucket, type AgingReport, type AgingRow, type AccType, type BalanceSheet, type BalanceSheetRow, type Lang, type VendorStatement,
} from '@ecms/shared';
import type { TenantConn } from '../db/types.js';
import { HEADER_FILL, HEADER_FONT, sheetViews, safeSheetName, workbookBuffer } from '../import-export/xlsx/styles.js';
import { one, rows } from '../modules/billing/sql.js';

const T = (lang: Lang, ar: string, en: string) => (lang === 'en' ? en : ar);
const zeroBuckets = (): Record<AgingBucket, number> => ({ current: 0, d0_30: 0, d31_60: 0, d61_90: 0, d90: 0 });

/* ------------------------------------------------------------------ «الميزانية» */

/** The first day of the fiscal year `date` falls in. */
export function fiscalYearStart(date: string, month = ACC_FISCAL_YEAR_START_MONTH): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const year = m >= month ? y : y - 1;
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

interface AccountSums {
  id: number;
  code: string;
  name: string;
  type: AccType;
  isGroup: boolean;
  parentId: number | null;
  /** debit − credit up to the date */
  net: number;
  netCompare: number;
}

export async function balanceSheet(conn: TenantConn, asOf: string, compareTo: string | null, lang: Lang): Promise<BalanceSheet> {
  const nm = lang === 'en' ? sql`coalesce(a.name_en, a.name_ar)` : sql`a.name_ar`;
  const cmp = compareTo ?? asOf;
  const accounts = await rows<AccountSums>(conn, sql`
    select a.id, a.code, ${nm} as name, a.type, a.is_group as "isGroup", a.parent_id as "parentId",
      coalesce(sum(l.debit - l.credit) filter (where l.entry_date <= ${asOf}::date), 0)::float8 as net,
      coalesce(sum(l.debit - l.credit) filter (where l.entry_date <= ${cmp}::date), 0)::float8 as "netCompare"
    from acc_accounts a left join acc_lines l on l.account_id = a.id
    where a.type in ('asset', 'liability', 'equity')
    group by a.id order by a.code`);
  const result = async (date: string) => {
    const fy = fiscalYearStart(date);
    const r = await one<{ prior: number; year: number }>(conn, sql`
      select coalesce(sum(l.credit - l.debit) filter (where l.entry_date < ${fy}::date), 0)::float8 as prior,
        coalesce(sum(l.credit - l.debit) filter (where l.entry_date >= ${fy}::date and l.entry_date <= ${date}::date), 0)::float8 as year
      from acc_lines l join acc_accounts a on a.id = l.account_id where a.type in ('revenue', 'expense') and l.entry_date <= ${date}::date`);
    return { fy, prior: round2(r?.prior ?? 0), year: round2(r?.year ?? 0) };
  };
  const now = await result(asOf);
  const then = compareTo ? await result(compareTo) : null;

  const byId = new Map(accounts.map((a) => [a.id, a]));
  const kids = new Map<number, number[]>();
  for (const a of accounts) if (a.parentId) kids.set(a.parentId, [...(kids.get(a.parentId) ?? []), a.id]);
  const depth = (id: number): number => { const a = byId.get(id); return a?.parentId && byId.has(a.parentId) ? 1 + depth(a.parentId) : 0; };
  const sum = (id: number): { net: number; cmp: number } => {
    const a = byId.get(id)!;
    const s = { net: a.net, cmp: a.netCompare };
    for (const k of kids.get(id) ?? []) {
      const x = sum(k);
      s.net += x.net;
      s.cmp += x.cmp;
    }
    return s;
  };
  const section = (type: 'asset' | 'liability' | 'equity'): BalanceSheetRow[] => {
    const side = type === 'asset' ? 1 : -1;
    const out: BalanceSheetRow[] = [];
    for (const a of accounts) {
      if (a.type !== type) continue;
      const s = sum(a.id);
      const amount = round2(side * s.net);
      const compare = compareTo ? round2(side * s.cmp) : null;
      if (amount === 0 && !compare) continue;
      out.push({ accountId: a.id, key: null, code: a.code, name: a.name, isGroup: a.isGroup, depth: depth(a.id), amount, compare });
    }
    return out;
  };
  const assets = section('asset');
  const liabilities = section('liability');
  const equity = section('equity');
  equity.push(
    { accountId: null, key: 'result_prior', code: '', name: T(lang, 'أرباح (خسائر) سنوات سابقة لم تُرحَّل', 'Earlier years’ result not closed'), isGroup: false, depth: 1, amount: now.prior, compare: then ? then.prior : null },
    { accountId: null, key: 'result_year', code: '', name: T(lang, 'صافي ربح (خسارة) العام حتى التاريخ', 'This year’s result to date'), isGroup: false, depth: 1, amount: now.year, compare: then ? then.year : null },
  );
  const leaves = (xs: BalanceSheetRow[], k: 'amount' | 'compare') => round2(xs.filter((r) => !r.isGroup).reduce((s, r) => s + (r[k] ?? 0), 0));
  const totals = {
    assets: leaves(assets, 'amount'), liabilities: leaves(liabilities, 'amount'), equity: leaves(equity, 'amount'),
    liabilitiesAndEquity: round2(leaves(liabilities, 'amount') + leaves(equity, 'amount')),
    compareAssets: compareTo ? leaves(assets, 'compare') : null, compareLiabilities: compareTo ? leaves(liabilities, 'compare') : null,
    compareEquity: compareTo ? leaves(equity, 'compare') : null,
    compareLiabilitiesAndEquity: compareTo ? round2(leaves(liabilities, 'compare') + leaves(equity, 'compare')) : null,
  };
  const balanced = totals.assets === totals.liabilitiesAndEquity && (!compareTo || totals.compareAssets === totals.compareLiabilitiesAndEquity);
  return { asOf, compareTo, fiscalYearStart: now.fy, assets, liabilities, equity, totals, balanced };
}

/* ------------------------------------------------------------------ aging */

function finish(kind: 'ap' | 'ar', asOf: string, buckets: AgingBucket[], map: Map<number, AgingRow>, ledger: number | null, filters: AgingReport['filters']): AgingReport {
  const all = [...map.values()].map((r) => {
    for (const b of AGING_BUCKETS) r.buckets[b] = round2(r.buckets[b]);
    const total = round2(AGING_BUCKETS.reduce((s, b) => s + r.buckets[b], 0));
    return { ...r, total, credit: round2(r.credit), net: round2(total - r.credit) };
  }).filter((r) => r.total !== 0 || r.credit !== 0)
    .sort((a, b) => b.net - a.net || a.name.localeCompare(b.name));
  const totals = { buckets: zeroBuckets(), total: 0, credit: 0, net: 0 };
  for (const r of all) {
    for (const b of AGING_BUCKETS) totals.buckets[b] = round2(totals.buckets[b] + r.buckets[b]);
    totals.total = round2(totals.total + r.total);
    totals.credit = round2(totals.credit + r.credit);
    totals.net = round2(totals.net + r.net);
  }
  return {
    kind, asOf, buckets, rows: all.slice(0, ACC_LIMITS.reportRowsMax), totals, ledger: ledger === null ? null : round2(ledger), filters,
    truncated: all.length > ACC_LIMITS.reportRowsMax,
  };
}

/** «أعمار ديون الموردين»: each vendor's open bills by days past due (not due yet: `current`), its advances as credit. */
export async function apAging(conn: TenantConn, asOf: string = cairoToday()): Promise<AgingReport> {
  const bills = await rows<{ vendorId: number; name: string; phone: string | null; due: string; open: number }>(conn, sql`
    select b.vendor_id as "vendorId", v.name, v.phone, b.due_date as due, (b.amount - b.paid_amount)::float8 as open
    from acc_vendor_bills b join inv_suppliers v on v.id = b.vendor_id where b.state = 'posted' and b.paid_amount < b.amount`);
  const adv = await rows<{ vendorId: number; name: string; phone: string | null; v: number }>(conn, sql`
    select p.vendor_id as "vendorId", v.name, v.phone, sum(p.unallocated_amount)::float8 as v
    from acc_vendor_payments p join inv_suppliers v on v.id = p.vendor_id where p.state = 'posted' and p.unallocated_amount > 0 group by p.vendor_id, v.name, v.phone`);
  const map = new Map<number, AgingRow>();
  const row = (id: number, name: string, phone: string | null): AgingRow => {
    let r = map.get(id);
    if (!r) map.set(id, r = { id, code: null, name, phone, buckets: zeroBuckets(), total: 0, credit: 0, net: 0 });
    return r;
  };
  for (const b of bills) {
    const r = row(b.vendorId, b.name, b.phone);
    const k = agingBucket(b.due, asOf);
    r.buckets[k] += b.open;
  }
  for (const a of adv) row(a.vendorId, a.name, a.phone).credit += a.v;
  const l = await one<{ v: number }>(conn, sql`
    select coalesce(sum(l.credit - l.debit), 0)::float8 as v from acc_lines l join acc_accounts a on a.id = l.account_id where a.system_key = 'ap_vendors'`);
  return finish('ap', asOf, [...AGING_BUCKETS], map, l?.v ?? 0, { groupId: null, teacherId: null, gradeId: null });
}

/**
 * «أعمار ديون الطلاب»: each student's due charges (live, due on or before `asOf`, not paid) by days past due — filtered by
 * the charge's group, the group's teacher, the student's grade — and the student's credit (money not applied + paid ahead).
 */
export async function arAging(
  conn: TenantConn, asOf: string, f: { groupId?: number; teacherId?: number; gradeId?: number }, lang: Lang,
): Promise<AgingReport> {
  const name = lang === 'en' ? sql`coalesce(s.name_en, s.name_ar)` : sql`s.name_ar`;
  const byCharge = !!(f.groupId || f.teacherId);
  const charges = await rows<{ studentId: number; code: string; name: string; phone: string | null; due: string; open: number }>(conn, sql`
    select i.student_id as "studentId", s.code, ${name} as name, s.phone, i.due_date as due,
      (i.amount - i.discount_amount - coalesce((select sum(pa.amount) from payment_allocations pa where pa.installment_id = i.id), 0))::float8 as open
    from installments i join students s on s.id = i.student_id
    ${f.teacherId ? sql`join groups g on g.id = i.group_id` : sql``}
    where i.state in ('open', 'paid') and i.due_date <= ${asOf}::date and i.amount - i.discount_amount > 0
      ${f.groupId ? sql`and i.group_id = ${f.groupId}` : sql``}
      ${f.teacherId ? sql`and g.teacher_id = ${f.teacherId}` : sql``}
      ${f.gradeId ? sql`and s.grade_id = ${f.gradeId}` : sql``}`);
  // the students' credit: their unallocated money and what they paid ahead (charges not due yet) — 2103's subledger
  const credit = await rows<{ studentId: number; code: string; name: string; phone: string | null; v: number }>(conn, sql`
    select x.sid as "studentId", s.code, ${name} as name, s.phone, sum(x.v)::float8 as v from (
      select p.student_id as sid, p.unallocated_amount as v from payments p where p.state = 'posted' and p.unallocated_amount > 0
      union all
      select i.student_id, pa.amount from payment_allocations pa join installments i on i.id = pa.installment_id
      where i.state in ('open', 'paid') and i.due_date > ${asOf}::date
    ) x join students s on s.id = x.sid
    ${f.gradeId ? sql`where s.grade_id = ${f.gradeId}` : sql``}
    group by x.sid, s.code, ${name}, s.phone`);
  const map = new Map<number, AgingRow>();
  for (const c of charges) {
    if (!(round2(c.open) > 0)) continue;
    let r = map.get(c.studentId);
    if (!r) map.set(c.studentId, r = { id: c.studentId, code: c.code, name: c.name, phone: c.phone, buckets: zeroBuckets(), total: 0, credit: 0, net: 0 });
    r.buckets[agingBucket(c.due, asOf)] += c.open;
  }
  for (const c of credit) {
    const r = map.get(c.studentId);
    if (r) r.credit += c.v;
    // a student with credit only: listed when no group / teacher filter applies (the credit is the student's, not a group's)
    else if (!byCharge) map.set(c.studentId, { id: c.studentId, code: c.code, name: c.name, phone: c.phone, buckets: zeroBuckets(), total: 0, credit: c.v, net: 0 });
  }
  let ledger: number | null = null;
  if (!f.groupId && !f.teacherId && !f.gradeId) {
    const l = await one<{ v: number }>(conn, sql`
      select coalesce(sum(l.debit - l.credit), 0)::float8 as v from acc_lines l join acc_accounts a on a.id = l.account_id
      where a.system_key in ('students_ar', 'student_credit')`);
    ledger = l?.v ?? 0;
  }
  return finish('ar', asOf, ['d0_30', 'd31_60', 'd61_90', 'd90'], map, ledger, { groupId: f.groupId ?? null, teacherId: f.teacherId ?? null, gradeId: f.gradeId ?? null });
}

/* ------------------------------------------------------------------ Excel */

const BUCKET_LABEL: Record<AgingBucket, [string, string]> = {
  current: ['غير مستحق بعد', 'Not due yet'], d0_30: ['0–30 يومًا', '0–30 days'], d31_60: ['31–60 يومًا', '31–60 days'],
  d61_90: ['61–90 يومًا', '61–90 days'], d90: ['أكثر من 90 يومًا', 'Over 90 days'],
};

/** ACC-2's reports as one Excel sheet each (RTL in Arabic, the header row frozen). */
export async function acc2Workbook(kind: 'balance-sheet' | 'ap-aging' | 'ar-aging' | 'vendor-statement', data: unknown, lang: Lang): Promise<{ buffer: Buffer; fileName: string }> {
  const titles: Record<typeof kind, [string, string]> = {
    'balance-sheet': ['الميزانية', 'Balance sheet'], 'ap-aging': ['أعمار ديون الموردين', 'Payables aging'],
    'ar-aging': ['أعمار ديون الطلاب', 'Receivables aging'], 'vendor-statement': ['كشف حساب مورد', 'Vendor statement'],
  };
  const title = T(lang, ...titles[kind]);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(safeSheetName(title), { views: sheetViews(lang) });
  const head = (cols: { header: string; key: string; width: number }[]) => {
    ws.columns = cols;
    ws.getRow(1).font = HEADER_FONT;
    ws.getRow(1).eachCell((c) => { c.fill = HEADER_FILL; });
  };
  const money = (keys: string[]) => keys.forEach((k) => { ws.getColumn(k).numFmt = '#,##0.00'; });
  switch (kind) {
    case 'balance-sheet': {
      const d = data as BalanceSheet;
      head([{ header: T(lang, 'رقم الحساب', 'Code'), key: 'code', width: 12 }, { header: T(lang, 'الحساب', 'Account'), key: 'name', width: 40 },
        { header: d.asOf, key: 'amount', width: 18 }, ...(d.compareTo ? [{ header: d.compareTo, key: 'compare', width: 18 }] : [])]);
      const part = (label: [string, string], xs: BalanceSheet['assets'], total: number, compare: number | null) => {
        ws.addRow({ name: T(lang, ...label) }).font = { bold: true };
        for (const r of xs) ws.addRow({ code: r.code, name: `${'  '.repeat(r.depth)}${r.name}`, amount: r.amount, compare: r.compare }).font = r.isGroup ? { bold: true } : {};
        ws.addRow({ name: T(lang, `إجمالي ${label[0]}`, `Total ${label[1].toLowerCase()}`), amount: total, compare }).font = { bold: true };
      };
      part(['الأصول', 'Assets'], d.assets, d.totals.assets, d.totals.compareAssets);
      part(['الخصوم', 'Liabilities'], d.liabilities, d.totals.liabilities, d.totals.compareLiabilities);
      part(['حقوق الملكية', 'Equity'], d.equity, d.totals.equity, d.totals.compareEquity);
      ws.addRow({ name: T(lang, 'إجمالي الخصوم وحقوق الملكية', 'Total liabilities and equity'), amount: d.totals.liabilitiesAndEquity, compare: d.totals.compareLiabilitiesAndEquity }).font = { bold: true };
      money(['amount', ...(d.compareTo ? ['compare'] : [])]);
      break;
    }
    case 'ap-aging':
    case 'ar-aging': {
      const d = data as AgingReport;
      head([
        ...(d.kind === 'ar' ? [{ header: T(lang, 'الكود', 'Code'), key: 'code', width: 12 }] : []),
        { header: d.kind === 'ar' ? T(lang, 'الطالب', 'Student') : T(lang, 'المورد', 'Vendor'), key: 'name', width: 30 },
        { header: T(lang, 'رقم المحمول', 'Mobile'), key: 'phone', width: 16 },
        ...d.buckets.map((b) => ({ header: T(lang, ...BUCKET_LABEL[b]), key: b, width: 16 })),
        { header: T(lang, 'الإجمالي', 'Total'), key: 'total', width: 16 },
        { header: d.kind === 'ar' ? T(lang, 'رصيد دائن للطالب', 'Student credit') : T(lang, 'دفعات مقدمة', 'Advances'), key: 'credit', width: 16 },
        { header: T(lang, 'الصافي', 'Net'), key: 'net', width: 16 },
      ]);
      for (const r of d.rows) ws.addRow({ code: r.code, name: r.name, phone: r.phone, ...r.buckets, total: r.total, credit: r.credit, net: r.net });
      ws.addRow({ name: T(lang, 'الإجمالي', 'Total'), ...d.totals.buckets, total: d.totals.total, credit: d.totals.credit, net: d.totals.net }).font = { bold: true };
      money([...d.buckets, 'total', 'credit', 'net']);
      break;
    }
    case 'vendor-statement': {
      const d = data as VendorStatement;
      head([{ header: T(lang, 'التاريخ', 'Date'), key: 'date', width: 12 }, { header: T(lang, 'المستند', 'Document'), key: 'ref', width: 18 },
        { header: T(lang, 'البيان', 'Description'), key: 'memo', width: 44 }, { header: T(lang, 'مدين', 'Debit'), key: 'debit', width: 14 },
        { header: T(lang, 'دائن', 'Credit'), key: 'credit', width: 14 }, { header: T(lang, 'الرصيد المستحق للمورد', 'Balance owed'), key: 'balance', width: 18 }]);
      ws.addRow({ memo: `${d.vendor.name} — ${T(lang, 'رصيد أول المدة', 'Opening balance')}`, balance: d.opening }).font = { bold: true };
      for (const r of d.rows) ws.addRow({ date: r.date, ref: r.source.ref ?? '', memo: r.memo ?? '', debit: r.debit || null, credit: r.credit || null, balance: r.balance });
      ws.addRow({ memo: T(lang, 'رصيد آخر المدة', 'Closing balance'), debit: d.totalDebit, credit: d.totalCredit, balance: d.closing }).font = { bold: true };
      money(['debit', 'credit', 'balance']);
      break;
    }
  }
  return { buffer: await workbookBuffer(wb), fileName: `${title}.xlsx` };
}
