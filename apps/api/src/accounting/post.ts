/**
 * The posting core (docs/ACCOUNTING.md §1, §3): one entry = one `acc_entries` row + its `acc_lines`, written by
 * postEntry() only. Lines are given as signed amounts (debit +, credit −), merged per account and dimensions, checked to
 * balance (round2) and written as debit / credit. A document entry is keyed by (source_type, source_id, purpose): a second
 * post of the same key writes nothing (ON CONFLICT DO NOTHING). The database checks the balance again at commit (the
 * deferred constraint trigger acc_entries_balanced) and refuses entries on or before the lock date.
 */
import { sql } from 'drizzle-orm';
import { maybeCtx } from '../core/tenancy/tenant-context.js';
import {
  ACC_ERRORS, ACC_KEYS, addDays, cairoToday, round2,
  type AccEntryKind, type AccKey, type AccPartyType,
} from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import type { TenantConn } from '../db/types.js';
import { one, pgArray, rows } from '../modules/billing/sql.js';

/** What a posting batch needs to know once: the system accounts, the lock date, the method map, `live`. */
export interface PostingContext {
  keys: ReadonlyMap<AccKey, number>;
  /** the active treasuries and their kinds (where new money may go) */
  treasuries: ReadonlyMap<number, string>;
  /** every treasury's kind, the archived ones too (what an old line was: a void of cash taken into a drawer since archived) */
  kinds: ReadonlyMap<number, string>;
  lockDate: string | null;
  methodAccounts: Readonly<Record<string, number>>;
  live: boolean;
  /** the Cairo day the batch runs on */
  today: string;
}

export async function postingContext(conn: TenantConn, today: string = maybeCtx()?.offline?.date ?? cairoToday()): Promise<PostingContext> {
  const accounts = await rows<{ key: AccKey; id: number }>(conn, sql`select system_key as key, id from acc_accounts where system_key is not null`);
  const s = await one<{ lockDate: string | null; methodAccounts: Record<string, number>; live: boolean }>(conn, sql`
    select lock_date as "lockDate", method_accounts as "methodAccounts", live from acc_settings where id = 1`);
  const keys = new Map(accounts.map((a) => [a.key, a.id]));
  for (const k of ACC_KEYS) if (!keys.has(k)) throw new Error(`accounting: system account '${k}' is missing (tenant migration 0025 seeds it)`);
  const t = await rows<{ id: number; kind: string; active: boolean }>(conn, sql`select id, treasury_kind as kind, active from acc_accounts where treasury_kind is not null`);
  return {
    keys, treasuries: new Map(t.filter((x) => x.active).map((x) => [x.id, x.kind])), kinds: new Map(t.map((x) => [x.id, x.kind])),
    lockDate: s?.lockDate ?? null, methodAccounts: s?.methodAccounts ?? {}, live: s?.live ?? true, today,
  };
}

export const acct = (pc: PostingContext, key: AccKey): number => pc.keys.get(key)!;

/**
 * The treasury a method's money goes to: the center's map — or the main treasury when the map names nothing, or an
 * account that is no longer an active treasury (then an alert is recorded: audit_log `acc-alert` / `method_fallback`).
 */
export async function methodTreasury(tx: TenantConn, pc: PostingContext, method: string): Promise<number> {
  const mapped = pc.methodAccounts[method];
  if (mapped && pc.treasuries.has(mapped)) return mapped;
  if (mapped) {
    await tx.execute(sql`
      insert into audit_log (user_id, model, record_id, action, changes)
      values (null, 'acc-alert', ${mapped}, 'method_fallback', ${JSON.stringify({ method, accountId: mapped })}::jsonb)`);
  }
  return acct(pc, 'cash_main');
}

/** A method whose money is cash at the desk (its treasury is a cash box): `cash`, and `other` by default. */
export function isCashMethod(pc: PostingContext, method: string): boolean {
  if (method === 'cash') return true;
  const mapped = pc.methodAccounts[method];
  const kind = mapped ? pc.treasuries.get(mapped) : 'cash';
  return kind === 'cash' || kind === 'drawer';
}

export interface Dims {
  party?: { type: AccPartyType; id: number } | null;
  groupId?: number | null;
  teacherId?: number | null;
  sessionId?: number | null;
  itemId?: number | null;
  memo?: string | null;
}

/** One line: `amount` > 0 debits the account, < 0 credits it. */
export interface Line extends Dims {
  account: number;
  amount: number;
}

export const dr = (account: number, amount: number, dims: Dims = {}): Line => ({ account, amount: round2(amount), ...dims });
export const cr = (account: number, amount: number, dims: Dims = {}): Line => ({ account, amount: round2(-amount), ...dims });

export interface EntrySource {
  type: string;
  id: number;
  purpose: string;
  /** the document's number, shown in the journal */
  ref?: string | null;
}

export interface EntryInput {
  date: string;
  kind: AccEntryKind;
  source: EntrySource;
  memo?: string | null;
  reversalOf?: number | null;
  createdBy?: number | null;
  lines: readonly Line[];
  /**
   * `clamp` (automatic postings): a date on or before the lock date moves to the first open day; `strict` (a document the
   * user dated): 422 acc_period_locked.
   */
  dating: 'clamp' | 'strict';
}

/** The first open day: the lock date + 1 (null lock = any date). */
export function openDate(pc: Pick<PostingContext, 'lockDate'>, date: string): string {
  if (pc.lockDate && date <= pc.lockDate) return addDays(pc.lockDate, 1);
  return date;
}

/** The journal's lock trigger (acc_entries_lock, migration 0025) refused an entry. */
export function isLockViolation(x: unknown): boolean {
  const e = ((x as { cause?: unknown })?.cause ?? x) as { code?: string; message?: string };
  return e?.code === '23514' && /in the locked period/.test(e.message ?? '');
}

export function assertOpen(pc: Pick<PostingContext, 'lockDate'>, date: string): void {
  if (pc.lockDate && date <= pc.lockDate) throw tableError(ACC_ERRORS, 'acc_period_locked', { lockDate: pc.lockDate });
}

const dimKey = (l: Line) => [l.account, l.party?.type ?? '', l.party?.id ?? '', l.groupId ?? '', l.teacherId ?? '', l.sessionId ?? '', l.itemId ?? '', l.memo ?? ''].join('|');

/** Merge the lines per account and dimensions; zero lines dropped. Throws when they do not balance. */
export function mergeLines(lines: readonly Line[]): Line[] {
  const m = new Map<string, Line>();
  for (const l of lines) {
    if (!Number.isFinite(l.amount)) throw new Error(`accounting: a line of account ${l.account} is not a number`);
    const k = dimKey(l);
    const cur = m.get(k);
    if (cur) cur.amount = round2(cur.amount + l.amount);
    else m.set(k, { ...l, amount: round2(l.amount) });
  }
  const out = [...m.values()].filter((l) => l.amount !== 0);
  const sum = round2(out.reduce((s, l) => s + l.amount, 0));
  if (sum !== 0) throw new Error(`accounting: an entry does not balance (Σ ${sum}): ${JSON.stringify(out)}`);
  return out;
}

/**
 * Write one entry (inside the caller's transaction). Returns its id, or null when nothing was written: no line left
 * after merging, or a document entry with this key exists already (then `existing` says which).
 */
export async function postEntry(tx: TenantConn, pc: PostingContext, e: EntryInput): Promise<number | null> {
  const lines = mergeLines(e.lines);
  if (!lines.length) return null;
  if (e.dating === 'strict') assertOpen(pc, e.date);
  const date = openDate(pc, e.date);
  const total = round2(lines.reduce((s, l) => s + (l.amount > 0 ? l.amount : 0), 0));
  const head = await one<{ id: number }>(tx, sql`
    insert into acc_entries (entry_date, kind, source_type, source_id, purpose, source_ref, memo, reversal_of, total, created_by)
    values (${date}, ${e.kind}, ${e.source.type}, ${e.source.id}, ${e.source.purpose}, ${e.source.ref ?? null}, ${e.memo ?? null},
      ${e.reversalOf ?? null}, ${total}, ${e.createdBy ?? null})
    on conflict (source_type, source_id, purpose) where kind <> 'sync' do nothing
    returning id`).catch((x: unknown) => {
    // the lock date moved forward after this batch read it (ACC-2 «إقفال الفترة»): the trigger acc_entries_lock refused
    // the entry — the user's answer is 422, never a 500 (an automatic posting's savepoint keeps its queue row for later)
    if (isLockViolation(x)) throw tableError(ACC_ERRORS, 'acc_period_locked', { lockDate: pc.lockDate });
    throw x;
  });
  if (!head) return null;
  await insertLines(tx, head.id, date, lines);
  return head.id;
}

async function insertLines(tx: TenantConn, entryId: number, date: string, lines: readonly Line[]): Promise<void> {
  const col = <T>(f: (l: Line) => T) => pgArray(lines.map(f));
  await tx.execute(sql`
    insert into acc_lines (entry_id, account_id, entry_date, debit, credit, party_type, party_id, group_id, teacher_id, session_id, item_id, memo)
    select ${entryId}::int, u.account, ${date}::date, greatest(u.amount, 0), greatest(-u.amount, 0), u.ptype, u.pid, u.gid, u.tid, u.sid, u.iid, u.memo
    from unnest(${col((l) => l.account)}::int[], ${col((l) => l.amount)}::numeric[], ${col((l) => l.party?.type ?? null)}::text[],
      ${col((l) => l.party?.id ?? null)}::int[], ${col((l) => l.groupId ?? null)}::int[], ${col((l) => l.teacherId ?? null)}::int[],
      ${col((l) => l.sessionId ?? null)}::int[], ${col((l) => l.itemId ?? null)}::int[], ${col((l) => l.memo ?? null)}::text[])
      with ordinality as u(account, amount, ptype, pid, gid, tid, sid, iid, memo, n)
    order by u.n`);
}

/** postEntry, or the id of the entry that already holds this key (a replay); null when there was nothing to post. */
export async function postOrFind(tx: TenantConn, pc: PostingContext, e: EntryInput): Promise<number | null> {
  return (await postEntry(tx, pc, e)) ?? (e.kind === 'sync' ? null : entryOf(tx, e.source));
}

/** The id of a document entry, or null. */
export async function entryOf(conn: TenantConn, source: Omit<EntrySource, 'ref'>): Promise<number | null> {
  const r = await one<{ id: number }>(conn, sql`
    select id from acc_entries where source_type = ${source.type} and source_id = ${source.id} and purpose = ${source.purpose} and kind <> 'sync'`);
  return r?.id ?? null;
}

/** The lines of an entry as signed lines (to reverse them). */
export async function linesOf(conn: TenantConn, entryId: number): Promise<Line[]> {
  const r = await rows<{ account: number; amount: number; ptype: AccPartyType | null; pid: number | null; gid: number | null; tid: number | null; sid: number | null; iid: number | null; memo: string | null }>(conn, sql`
    select account_id as account, (debit - credit)::float8 as amount, party_type as ptype, party_id as pid, group_id as gid, teacher_id as tid,
      session_id as sid, item_id as iid, memo
    from acc_lines where entry_id = ${entryId} order by id`);
  return r.map((l) => ({
    account: l.account, amount: l.amount, party: l.ptype && l.pid != null ? { type: l.ptype, id: l.pid } : null,
    groupId: l.gid, teacherId: l.tid, sessionId: l.sid, itemId: l.iid, memo: l.memo,
  }));
}

/**
 * Post the exact reversal of `entryId` (every line's side swapped) as the document's `purpose` (e.g. 'void'), dated
 * `date` (moved past the lock date when needed). Returns the reversal's id, or null when it exists already.
 */
export async function reverseEntry(
  tx: TenantConn, pc: PostingContext, entryId: number,
  r: { date: string; source: EntrySource; memo?: string | null; createdBy?: number | null; kind?: AccEntryKind; remap?: (l: Line) => Promise<Line> | Line },
): Promise<number | null> {
  const lines = (await linesOf(tx, entryId)).map((l) => ({ ...l, amount: -l.amount }));
  const mapped = r.remap ? await Promise.all(lines.map((l) => r.remap!(l))) : lines;
  return postEntry(tx, pc, {
    date: r.date, kind: r.kind ?? 'reversal', source: r.source, memo: r.memo ?? null, reversalOf: entryId, createdBy: r.createdBy ?? null,
    lines: mapped, dating: 'clamp',
  });
}

/** Where a void's cash goes: a shift (its drawer) or a treasury without one. */
export interface VoidTarget {
  sessionId: number | null;
  accountId: number;
}

/**
 * Where the cash of a void goes (docs/ACCOUNTING.md §5), decided in the voiding request itself: the drawer of the shift the
 * document was taken in while that shift is still open; otherwise the voiding user's open shift (whatever the screen);
 * otherwise `fallback` (the method's treasury, the main one for cash) — never a closed shift. The shift rows are read
 * FOR SHARE: a close waits for the void, or the void sees the shift closed.
 */
export async function voidTargetNow(tx: TenantConn, original: number | null, voider: number | null, fallback: () => Promise<number> | number): Promise<VoidTarget> {
  if (original) {
    const s = await one<{ drawerId: number }>(tx, sql`select drawer_id as "drawerId" from cash_sessions where id = ${original} and state = 'open' for share`);
    if (s) return { sessionId: original, accountId: s.drawerId };
  }
  if (voider != null) {
    const s = await one<{ id: number; drawerId: number }>(tx, sql`select id, drawer_id as "drawerId" from cash_sessions where user_id = ${voider} and state = 'open' for share`);
    if (s) return { sessionId: s.id, accountId: s.drawerId };
  }
  return { sessionId: null, accountId: await fallback() };
}

/**
 * The cash side of a void: a line on a drawer (any drawer, an archived one too) goes to `target`; other lines are kept
 * as they are. `target` is what the voiding request decided (voidTargetNow) — a posting that runs later (the sweep)
 * reads it from the document, never from the shifts as they are by then.
 */
export function voidCashSide(pc: PostingContext, target: VoidTarget): (l: Line) => Line {
  return (l) => {
    if (pc.kinds.get(l.account) !== 'drawer') return l;
    if (l.account === target.accountId && l.sessionId === target.sessionId) return l;
    return { ...l, account: target.accountId, sessionId: target.sessionId };
  };
}

/** A timestamp's Cairo date. */
export const cairoDateOf = (v: Date | string): string => cairoToday(v instanceof Date ? v : new Date(v));
