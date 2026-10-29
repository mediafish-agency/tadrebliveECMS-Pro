/**
 * «الأرصدة الافتتاحية» (docs/ACCOUNTING.md §19; acc:journal): what the center owed and owned before its accounting started
 * that the go-live step does not already hold.
 *   - A vendor's balance (what the center owes it) becomes an OPENING BILL VB-… (Dr 3104 «أرصدة افتتاحية» / Cr 2101 with
 *     the vendor): it is paid, aged, voided and reconciled like any bill.
 *   - Every other balance sheet account: one entry «أرصدة افتتاحية» with the lines as entered and their difference on 3104.
 *     Not offered: headings, treasuries (the go-live step counts them: never twice), the control accounts whose balance is a
 *     subledger's (students, their credit, the stock, goods received, vendors, teachers) and 3104 itself.
 * A vendor's balance is refused while the vendor has goods receipts on account, dated on or before the opening date,
 * that no bill covers yet (422 acc_opening_unbilled_receipts, listed): their value already sits in 2105, so the
 * statement balance entered here plus their later bill would owe it twice. Bill them first (§16.4), then enter the
 * balance less their value.
 * A run is one transaction, refused in a locked period and before the go-live; its Idempotency-Key replays it (another body
 * is 409). A run is never edited: a wrong line is corrected by a manual journal, a wrong vendor balance by voiding its bill.
 */
import { sql } from 'drizzle-orm';
import {
  ACC_ERRORS, ACC_LIMITS, addDays, cairoToday, round2,
  type AccType, type Lang, type OpeningRequest, type OpeningResponse, type OpeningState,
} from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import type { TenantConn } from '../db/types.js';
import { audit } from '../modules/billing/ledger.js';
import { one, pgArray, rows, toIso } from '../modules/billing/sql.js';
import { acct, assertOpen, postEntry, postingContext, type Line } from './post.js';
import { assertLive, type AccActor } from './shifts.js';
import { lockVendor, vendorRow, writeBill } from './vendors.js';

const err = (code: keyof typeof ACC_ERRORS, details?: Record<string, unknown>) => tableError(ACC_ERRORS, code, details);

/** The control accounts (their balance is a subledger's) and the counter account itself: never a line of the wizard. */
const NOT_HERE = ['students_ar', 'student_credit', 'inventory', 'grni', 'ap_vendors', 'ap_teachers', 'opening_balances'];

const accountsSql = (lang: Lang) => sql`
  select a.id, a.code, a.name_ar as ar, ${lang === 'en' ? sql`coalesce(a.name_en, a.name_ar)` : sql`a.name_ar`} as en, a.type
  from acc_accounts a
  where a.type in ('asset', 'liability', 'equity') and not a.is_group and a.active and a.treasury_kind is null
    and (a.system_key is null or a.system_key <> all(${pgArray(NOT_HERE)}::text[]))
  order by a.code`;

/** GET API.acc.opening. */
export async function openingState(conn: TenantConn, lang: Lang): Promise<OpeningState> {
  const s = await one<{ live: boolean; wentLiveAt: Date | null; lockDate: string | null }>(conn, sql`
    select live, went_live_at as "wentLiveAt", lock_date as "lockDate" from acc_settings where id = 1`);
  const accounts = await rows<{ id: number; code: string; ar: string; en: string; type: AccType }>(conn, accountsSql(lang));
  const vendors = await rows<{ id: number; name: string; balance: number }>(conn, sql`
    select v.id, v.name, coalesce((select sum(l.credit - l.debit) from acc_lines l join acc_accounts a on a.id = l.account_id
      where a.system_key = 'ap_vendors' and l.party_type = 'vendor' and l.party_id = v.id), 0)::float8 as balance
    from inv_suppliers v where v.active order by v.name, v.id`);
  const unbilled = await rows<{ vendorId: number; id: number; no: string; date: string }>(conn, sql`
    select r.supplier_id as "vendorId", r.id, r.receipt_no as no, r.receipt_date as date from inv_receipts r
    where r.supplier_id is not null and r.paid_account_id is null
      and not exists (select 1 from acc_vendor_bill_receipts l where l.receipt_id = r.id and l.active)
    order by r.receipt_date, r.id`);
  const runs = await rows<{ id: number; date: string; memo: string | null; entryId: number | null; bills: number; total: number; createdAt: Date; createdBy: string | null }>(conn, sql`
    select o.id, o.date, o.memo, o.entry_id as "entryId", (select count(*)::int from acc_vendor_bills b where b.opening_id = o.id) as bills,
      (coalesce((select e.total from acc_entries e where e.id = o.entry_id), 0)
        + coalesce((select sum(b.amount) from acc_vendor_bills b where b.opening_id = o.id), 0))::float8 as total,
      o.created_at as "createdAt", u.name as "createdBy"
    from acc_openings o left join users u on u.id = o.created_by order by o.id desc limit 50`);
  const today = cairoToday();
  const live = s?.wentLiveAt ? cairoToday(new Date(s.wentLiveAt)) : null;
  return {
    live: s?.live ?? false,
    defaultDate: live ? (addDays(live, -1) > (s?.lockDate ?? '') ? addDays(live, -1) : today) : today,
    lockDate: s?.lockDate ?? null,
    accounts: accounts.map((a) => ({ id: a.id, code: a.code, name: { ar: a.ar, en: a.en }, type: a.type })),
    vendors: vendors.map((v) => ({
      ...v, balance: round2(v.balance), unbilled: unbilled.filter((r) => r.vendorId === v.id).map(({ id, no, date }) => ({ id, no, date })),
    })),
    runs: runs.map((r) => ({ ...r, total: round2(r.total), createdAt: toIso(r.createdAt)! })),
  };
}

function fingerprint(req: OpeningRequest): Record<string, unknown> {
  return {
    date: req.date, memo: req.memo?.trim() || null,
    vendors: (req.vendors ?? []).map((v) => [v.vendorId, round2(v.amount), v.dueDate ?? null, v.reference?.trim() || null]),
    lines: (req.lines ?? []).map((l) => [l.accountId, round2(l.debit ?? 0), round2(l.credit ?? 0), l.memo?.trim() || null]),
  };
}

/** A body's canonical text (jsonb stores an object's keys in its own order: compare key-sorted). */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) =>
  x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : x);

/** The vendor's goods receipts on account (not paid at receipt) dated on or before `date` that no live bill covers. */
export async function unbilledThrough(conn: TenantConn, vendorId: number, date: string): Promise<{ id: number; no: string; date: string }[]> {
  return rows(conn, sql`
    select r.id, r.receipt_no as no, r.receipt_date as date from inv_receipts r
    where r.supplier_id = ${vendorId} and r.paid_account_id is null and r.receipt_date <= ${date}::date
      and not exists (select 1 from acc_vendor_bill_receipts l where l.receipt_id = r.id and l.active)
    order by r.receipt_date, r.id limit 50`);
}

async function replay(tx: TenantConn, id: number, entryId: number | null): Promise<OpeningResponse> {
  const bills = await rows<OpeningResponse['bills'][number]>(tx, sql`
    select id, bill_no as no, vendor_id as "vendorId", amount::float8 as amount from acc_vendor_bills where opening_id = ${id} order by id`);
  return { id, entryId, bills };
}

/** POST API.acc.opening (acc:journal). */
export async function postOpening(tx: TenantConn, req: OpeningRequest, key: string | null, actor: AccActor): Promise<OpeningResponse> {
  const fp = fingerprint(req);
  if (key) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('acc-doc-key'), hashtext(${`acc_openings:${key}`}))`);
    const prev = await one<{ id: number; entryId: number | null; fp: Record<string, unknown> | null }>(tx, sql`
      select id, entry_id as "entryId", fingerprint as fp from acc_openings where idempotency_key = ${key}`);
    if (prev) {
      if (prev.fp && canon(prev.fp) !== canon(fp)) throw err('acc_idempotency_mismatch', { openingId: prev.id });
      return replay(tx, prev.id, prev.entryId);
    }
  }
  await assertLive(tx);
  const pc = await postingContext(tx);
  if (req.date > cairoToday()) throw err('acc_date_future');
  assertOpen(pc, req.date);
  const vendors = (req.vendors ?? []).map((v) => ({ ...v, amount: round2(v.amount), reference: v.reference?.trim() || null })).filter((v) => v.amount !== 0);
  const lines: Line[] = [];
  for (const l of req.lines ?? []) {
    const d = round2(l.debit ?? 0);
    const c = round2(l.credit ?? 0);
    if (d < 0 || c < 0 || (d > 0 && c > 0)) throw err('acc_journal_lines');
    if (d === 0 && c === 0) continue;
    lines.push({ account: l.accountId, amount: d > 0 ? d : -c, memo: l.memo?.trim() || null });
  }
  if (!vendors.length && !lines.length) throw err('acc_opening_empty');
  if (vendors.length > ACC_LIMITS.openingVendorsMax || lines.length > ACC_LIMITS.openingLinesMax) throw err('acc_journal_lines');
  for (const v of vendors) {
    if (!(v.amount > 0)) throw err('acc_amount_positive', { vendorId: v.vendorId });
    if (v.dueDate && v.dueDate < req.date) throw err('acc_due_before_date', { vendorId: v.vendorId });
  }
  // every line's account takes an opening balance here
  if (lines.length) {
    const ok = new Set((await rows<{ id: number }>(tx, accountsSql('ar'))).map((a) => a.id));
    for (const l of lines) if (!ok.has(l.account)) throw err('acc_opening_account', { accountId: l.account });
  }
  const id = (await one<{ id: number }>(tx, sql`
    insert into acc_openings (date, memo, idempotency_key, fingerprint, created_by)
    values (${req.date}, ${req.memo?.trim() || null}, ${key}, ${JSON.stringify(fp)}::jsonb, ${actor.userId}) returning id`))!.id;
  // the vendors' opening bills (each under its vendor's lock)
  const bills: OpeningResponse['bills'] = [];
  for (const v of [...vendors].sort((a, b) => a.vendorId - b.vendorId)) {
    const vendor = await vendorRow(tx, v.vendorId);
    await lockVendor(tx, vendor.id);
    // its goods received on account up to the opening date and not billed: their value is in 2105 already (bill them first)
    const notBilled = await unbilledThrough(tx, vendor.id, req.date);
    if (notBilled.length) throw err('acc_opening_unbilled_receipts', { vendorId: vendor.id, receipts: notBilled });
    const b = await writeBill(tx, pc, {
      vendor, kind: 'opening', date: req.date, dueDate: v.dueDate ?? req.date, amount: v.amount, grni: 0, reference: v.reference,
      note: req.memo?.trim() || null, attachmentId: null, openingId: id, key: null, lines: [], receipts: [], counter: acct(pc, 'opening_balances'),
    }, actor);
    bills.push({ id: b.id, no: b.no, vendorId: vendor.id, amount: v.amount });
  }
  // the other accounts: as entered, their difference on 3104
  let entryId: number | null = null;
  if (lines.length) {
    const sum = round2(lines.reduce((s, l) => s + l.amount, 0));
    entryId = await postEntry(tx, pc, {
      date: req.date, kind: 'auto', source: { type: 'opening', id, purpose: 'post', ref: null }, createdBy: actor.userId, dating: 'strict',
      memo: `أرصدة افتتاحية${req.memo?.trim() ? ` — ${req.memo.trim()}` : ''}`,
      lines: [...lines, { account: acct(pc, 'opening_balances'), amount: -sum }],
    });
    await tx.execute(sql`update acc_openings set entry_id = ${entryId} where id = ${id}`);
  }
  await audit(tx, {
    userId: actor.userId, model: 'acc-opening', recordId: id, action: 'create', ip: actor.ip ?? null,
    changes: { date: req.date, vendors: vendors.length, lines: lines.length, entryId, bills: bills.map((b) => b.no) },
  });
  return { id, entryId, bills };
}
