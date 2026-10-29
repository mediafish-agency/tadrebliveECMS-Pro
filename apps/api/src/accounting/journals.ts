/**
 * «القيود» (docs/ACCOUNTING.md §1, §8): a journal entry with its lines and the document it came from, and the
 * accountant's manual journals MJ-… (acc:journal): balanced, ≥ 2 lines, postable accounts only, dated in an open period;
 * corrected by their reversal, never edited. Automatic entries are corrected by voiding their document.
 */
import { sql } from 'drizzle-orm';
import {
  ACC_ERRORS, ACC_LIMITS, cairoToday, round2,
  type AccEntryDto, type AccEntryKind, type AccLineDto, type AccPartyType, type AccSourceRef, type Lang, type ManualJournalRequest,
} from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import { nextSequence } from '../db/sequences.js';
import type { TenantConn } from '../db/types.js';
import { audit } from '../modules/billing/ledger.js';
import { one, pgArray, rows, toIso } from '../modules/billing/sql.js';
import { postEntry, postingContext, reverseEntry, type Line } from './post.js';
import type { AccActor } from './shifts.js';

const err = (code: keyof typeof ACC_ERRORS, details?: Record<string, unknown>) => tableError(ACC_ERRORS, code, details);

/** A web route that opens the document an entry came from (null when there is none to open). */
export function sourceLink(type: string, id: number): string | null {
  switch (type) {
    case 'payment': return `/m/payment/${id}`;
    case 'refund': return `/m/refund/${id}`;
    case 'student': return `/m/student/${id}`;
    case 'inv_receipt': return `/m/inv-receipt/${id}`;
    case 'inv_order': return `/m/inv-order/${id}`;
    case 'inv_count': return `/books/counts/${id}`;
    case 'inv_item': return `/m/inv-item/${id}`;
    case 'expense': return `/m/expense/${id}`;
    case 'other_income': return `/m/income/${id}`;
    case 'cash_transfer': return `/m/cash-transfer/${id}`;
    case 'cash_session': return `/accounting/shifts/${id}`;
    case 'vendor_bill': return `/m/vendor-bill/${id}`;
    case 'vendor_payment': return `/m/vendor-payment/${id}`;
    case 'opening': return '/accounting/opening';
    default: return null;
  }
}

export const sourceRef = (type: string, id: number, ref: string | null): AccSourceRef => ({ type, id, ref, link: sourceLink(type, id) });

/** GET API.acc.entry(id). */
export async function entryDto(conn: TenantConn, id: number, lang: Lang): Promise<AccEntryDto> {
  const e = await one<{ id: number; date: string; kind: AccEntryKind; purpose: string; memo: string | null; total: number; type: string; sourceId: number; ref: string | null; reversalOf: number | null; reversedBy: number | null; createdAt: Date; createdBy: string | null }>(conn, sql`
    select e.id, e.entry_date as date, e.kind, e.purpose, e.memo, e.total::float8 as total, e.source_type as type, e.source_id as "sourceId",
      e.source_ref as ref, e.reversal_of as "reversalOf", (select r.id from acc_entries r where r.reversal_of = e.id) as "reversedBy",
      e.created_at as "createdAt", u.name as "createdBy"
    from acc_entries e left join users u on u.id = e.created_by where e.id = ${id}`);
  if (!e) throw err('acc_entry_not_found');
  const nm = lang === 'en' ? sql`coalesce(a.name_en, a.name_ar)` : sql`a.name_ar`;
  const lines = await rows<AccLineDto>(conn, sql`
    select l.id, l.account_id as "accountId", a.code as "accountCode", ${nm} as "accountName", l.debit::float8 as debit, l.credit::float8 as credit,
      l.party_type as "partyType", l.party_id as "partyId",
      case l.party_type
        when 'student' then (select ${lang === 'en' ? sql`coalesce(s.name_en, s.name_ar)` : sql`s.name_ar`} from students s where s.id = l.party_id)
        when 'user' then (select u.name from users u where u.id = l.party_id)
        when 'vendor' then (select v.name from inv_suppliers v where v.id = l.party_id)
        when 'teacher' then (select t.name_ar from teachers t where t.id = l.party_id)
      end as "partyName",
      l.group_id as "groupId", l.teacher_id as "teacherId", l.session_id as "sessionId", l.memo
    from acc_lines l join acc_accounts a on a.id = l.account_id where l.entry_id = ${id} order by l.debit desc, l.id`);
  return {
    id: e.id, date: e.date, kind: e.kind, purpose: e.purpose, memo: e.memo, total: e.total, source: sourceRef(e.type, e.sourceId, e.ref),
    reversalOf: e.reversalOf, reversedBy: e.reversedBy, createdAt: toIso(e.createdAt)!, createdBy: e.createdBy, lines,
  };
}

/**
 * Accounts no manual journal may touch: the control accounts whose balance is their subledger's (students, their credit,
 * the stock, goods received, vendors, teachers) and a drawer an open shift is counting.
 */
const CONTROL_KEYS = ['students_ar', 'student_credit', 'inventory', 'grni', 'ap_vendors', 'ap_teachers'];

/** What a manual journal request says (its Idempotency-Key replays only the same body). */
function fingerprint(req: ManualJournalRequest): Record<string, unknown> {
  return {
    date: req.date, memo: req.memo.trim(),
    lines: req.lines.map((l) => [l.accountId, round2(l.debit ?? 0), round2(l.credit ?? 0), l.partyType ?? null, l.partyId ?? null, l.memo?.trim() || null]),
  };
}

/**
 * A manual journal. Its Idempotency-Key is locked first (an advisory lock held to the commit): a second request with the
 * key waits for the first and answers its entry — with the same body; another body is 409 acc_idempotency_mismatch.
 */
export async function createJournal(tx: TenantConn, req: ManualJournalRequest, key: string | null, actor: AccActor, lang: Lang): Promise<AccEntryDto> {
  const fp = fingerprint(req);
  if (key) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('acc-doc-key'), hashtext(${`acc_journal_keys:${key}`}))`);
    const prev = await one<{ id: number; fp: Record<string, unknown> | null }>(tx, sql`select entry_id as id, fingerprint as fp from acc_journal_keys where key = ${key}`);
    if (prev) {
      if (prev.fp && JSON.stringify(prev.fp) !== JSON.stringify(fp)) {
        const no = await one<{ ref: string | null }>(tx, sql`select source_ref as ref from acc_entries where id = ${prev.id}`);
        throw err('acc_idempotency_mismatch', { no: no?.ref ?? null });
      }
      return entryDto(tx, prev.id, lang);
    }
  }
  const pc = await postingContext(tx);
  if (req.date > cairoToday()) throw err('acc_date_future');
  if (!req.lines || req.lines.length < 2 || req.lines.length > ACC_LIMITS.journalLinesMax) throw err('acc_journal_lines');
  const lines: Line[] = [];
  for (const l of req.lines) {
    const d = round2(l.debit ?? 0);
    const c = round2(l.credit ?? 0);
    if (d < 0 || c < 0 || (d > 0) === (c > 0)) throw err('acc_journal_lines');
    lines.push({
      account: l.accountId, amount: d > 0 ? d : -c, memo: l.memo?.trim() || null,
      party: l.partyType && l.partyId ? { type: l.partyType as AccPartyType, id: l.partyId } : null,
    });
  }
  if (round2(lines.reduce((s, l) => s + l.amount, 0)) !== 0) throw err('acc_journal_unbalanced');
  const accounts = await rows<{ id: number; isGroup: boolean; active: boolean; key: string | null; inShift: boolean }>(tx, sql`
    select a.id, a.is_group as "isGroup", a.active, a.system_key as key,
      exists (select 1 from cash_sessions s where s.drawer_id = a.id and s.state = 'open') as "inShift"
    from acc_accounts a where a.id = any(${pgArray([...new Set(lines.map((l) => l.account))])}::int[])`);
  for (const l of lines) {
    const a = accounts.find((x) => x.id === l.account);
    if (!a) throw err('acc_account_not_found', { accountId: l.account });
    if (a.isGroup) throw err('acc_account_group', { accountId: l.account });
    if (!a.active) throw err('acc_account_inactive', { accountId: l.account });
    if ((a.key && CONTROL_KEYS.includes(a.key)) || a.inShift) throw err('acc_control_account', { accountId: l.account });
  }
  const [no] = await nextSequence(tx, 'acc_journal');
  const seq = Number(no!.split('-').at(-1));
  const year = Number(no!.split('-')[1]);
  const id = await postEntry(tx, pc, {
    date: req.date, kind: 'manual', source: { type: 'manual', id: year * 1_000_000 + seq, purpose: 'post', ref: no }, memo: req.memo.trim(),
    createdBy: actor.userId, lines, dating: 'strict',
  });
  if (!id) throw err('acc_journal_lines');
  if (key) await tx.execute(sql`insert into acc_journal_keys (key, entry_id, fingerprint) values (${key}, ${id}, ${JSON.stringify(fp)}::jsonb)`);
  await audit(tx, { userId: actor.userId, model: 'acc-journal', recordId: id, action: 'create', ip: actor.ip, changes: { no, date: req.date, lines: req.lines.length, key } });
  return entryDto(tx, id, lang);
}

/** POST API.acc.reverseJournal(id) (acc:journal): a manual journal's reversal, dated today. */
export async function reverseJournal(tx: TenantConn, id: number, reason: string, actor: AccActor, lang: Lang): Promise<AccEntryDto> {
  const e = await one<{ kind: string; sourceId: number; ref: string | null }>(tx, sql`
    select kind, source_id as "sourceId", source_ref as ref from acc_entries where id = ${id} for share`);
  if (!e) throw err('acc_entry_not_found');
  if (e.kind !== 'manual') throw err('acc_entry_not_manual');
  if (await one(tx, sql`select 1 from acc_entries where reversal_of = ${id}`)) throw err('acc_entry_reversed');
  const pc = await postingContext(tx);
  const rid = await reverseEntry(tx, pc, id, {
    date: pc.today, source: { type: 'manual', id: e.sourceId, purpose: 'reverse', ref: e.ref }, memo: `عكس القيد ${e.ref ?? id}: ${reason.trim()}`,
    createdBy: actor.userId,
  });
  if (!rid) throw err('acc_entry_reversed');
  await audit(tx, { userId: actor.userId, model: 'acc-journal', recordId: id, action: 'reverse', ip: actor.ip, changes: { reversal: rid, reason } });
  return entryDto(tx, rid, lang);
}
