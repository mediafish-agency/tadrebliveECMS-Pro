/**
 * The go-live step «بدء الحسابات» (owner decision 2026-10-29; docs/ACCOUNTING.md §10). A center with history is not live
 * after 0025: its history is backfilled (stage `history`, automatically), then (stage `opening`) the owner or accountant
 * enters the real balance of every treasury — the cash box, the drawers, the bank, the wallets. In one transaction:
 *   1. everything still queued is posted (the operations recorded since the backfill: dated as history),
 *   2. each treasury's difference (real − ledger) posts against 3102 «جاري المالك» (what the owner took or added over the
 *      years and never recorded), one entry «أرصدة الخزائن عند بدء الحسابات»,
 *   3. the center goes live (stage `live`): from now on every operation posts at once, shifts and cash documents work.
 */
import { sql } from 'drizzle-orm';
import { ACC_ERRORS, round2, type AccBackfillStatus, type AccGoLiveRequest, type AccGoLiveState, type TreasuryKind } from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import type { TenantConn } from '../db/types.js';
import { audit } from '../modules/billing/ledger.js';
import { one, rows } from '../modules/billing/sql.js';
import { acct, postEntry, postingContext } from './post.js';
import { processRows, checkBalancedNow, type QueueRow } from './queue.js';
import type { AccActor } from './shifts.js';

const err = (code: keyof typeof ACC_ERRORS, details?: Record<string, unknown>) => tableError(ACC_ERRORS, code, details);

/** GET API.acc.goLive: the stage and every active treasury with its ledger balance. */
export async function goLiveState(conn: TenantConn): Promise<AccGoLiveState> {
  const s = await one<{ live: boolean; backfilledAt: Date | null; backfill: AccBackfillStatus | null }>(conn, sql`
    select live, backfilled_at as "backfilledAt", backfill from acc_settings where id = 1`);
  const t = await rows<{ id: number; code: string; ar: string; en: string | null; kind: TreasuryKind; ledger: number }>(conn, sql`
    select a.id, a.code, a.name_ar as ar, a.name_en as en, a.treasury_kind as kind,
      coalesce((select sum(l.debit - l.credit) from acc_lines l where l.account_id = a.id), 0)::float8 as ledger
    from acc_accounts a where a.treasury_kind is not null and a.active order by a.code`);
  return {
    stage: s?.live ? 'live' : s?.backfilledAt ? 'opening' : 'history',
    backfill: s?.backfill ?? null,
    treasuries: t.map((x) => ({ id: x.id, code: x.code, name: { ar: x.ar, en: x.en ?? x.ar }, kind: x.kind, ledger: round2(x.ledger) })),
  };
}

/** POST API.acc.goLive (acc:journal). Returns the entry posted (null when every balance already matched). */
export async function goLive(tx: TenantConn, req: AccGoLiveRequest, actor: AccActor): Promise<number | null> {
  const s = await one<{ live: boolean; backfilledAt: Date | null }>(tx, sql`select live, backfilled_at as "backfilledAt" from acc_settings where id = 1 for update`);
  if (s?.live) throw err('acc_already_live');
  if (!s?.backfilledAt) throw err('acc_not_ready');
  const pc = await postingContext(tx);
  // 1. what is still queued (operations since the backfill), as history
  for (let round = 0; round < 1000; round++) {
    const list = await rows<QueueRow>(tx, sql`select kind, ref_id as "refId" from acc_queue order by queued_at limit 500 for update skip locked`);
    if (!list.length) break;
    const done = await processRows(tx, pc, list, { mode: 'backfill', skipLocked: false });
    await tx.execute(sql`
      delete from acc_queue q using unnest(${sql.param(done.map((d) => d.kind))}::text[], ${sql.param(done.map((d) => d.refId))}::bigint[]) as d(kind, ref_id)
      where q.kind = d.kind and q.ref_id = d.ref_id`);
    if (done.length < list.length) break;
  }
  // 2. each treasury's real balance against its ledger: the difference against «جاري المالك»
  const seen = new Set<number>();
  const lines = [];
  for (const b of req.balances) {
    if (seen.has(b.accountId)) continue;
    seen.add(b.accountId);
    const a = await one<{ kind: string | null; active: boolean; ledger: number }>(tx, sql`
      select treasury_kind as kind, active,
        coalesce((select sum(l.debit - l.credit) from acc_lines l where l.account_id = ${b.accountId}), 0)::float8 as ledger
      from acc_accounts where id = ${b.accountId}`);
    if (!a?.kind || !a.active) throw err('acc_not_treasury', { accountId: b.accountId });
    const diff = round2(round2(b.amount) - round2(a.ledger));
    if (diff !== 0) lines.push({ account: b.accountId, amount: diff }, { account: acct(pc, 'owner_current'), amount: -diff });
  }
  const entryId = await postEntry(tx, pc, {
    // one go-live per center (the settings row's lock and `live`); the id tells a test DB's runs apart
    date: pc.today, kind: 'auto', source: { type: 'go_live', id: Math.floor(Date.now() / 1000), purpose: 'opening' }, createdBy: actor.userId, dating: 'clamp',
    memo: `أرصدة الخزائن عند بدء الحسابات${req.note?.trim() ? ` — ${req.note.trim()}` : ''}`, lines,
  });
  await checkBalancedNow(tx);
  // 3. live
  await tx.execute(sql`update acc_settings set live = true, went_live_at = now(), went_live_by = ${actor.userId}, updated_at = now(), updated_by = ${actor.userId} where id = 1`);
  await audit(tx, { userId: actor.userId, model: 'acc-settings', recordId: 1, action: 'go_live', ip: actor.ip, changes: { balances: req.balances, entryId } });
  return entryId;
}
