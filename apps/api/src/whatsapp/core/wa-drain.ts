/**
 * OWNER: M1. One pass of a center's WhatsApp worker — drainWaCenter(db, tenant), registered with wa-wake.ts:
 *   1. the stored webhook events (wa-processor.ts) — ALWAYS, whatever the center's state: inbound is kept;
 *   2. housekeeping: a `sending` row whose lease ran out (a crash mid-call) is in doubt; a QUEUED row still holding a
 *      dead pass's claim (its lease ran out: the process died between the claim and the send) is freed, so the pre-send
 *      check sees it (Q5-S1); an in-doubt row older than
 *      WA_LIMITS.inDoubtResolveMin becomes `failed_unknown` (its message failed); a queued row due more than 24 h ago
 *      expires (a locked center's automatic sends — WA_LIMITS.autoExpireHours — and anything a long pause held back);
 *   3. a paused connection is probed every WA_PAUSE_PROBE_MIN minutes (the connection test of the saved credentials);
 *   4. pending inbound media downloads (≤ 5 a pass) while the credentials work;
 *   5. the outbox — only while WhatsApp is ACTIVE (available + the notice + enabled + not paused) and the center may run
 *      jobs (status active, not billing_only): rows claimed SKIP LOCKED with a lease + a token (an automatic row only
 *      when this pass's pre-send check cleared it), sent ONE AT A TIME
 *      (serial per center), at most 10 a second (WA_MIN_SEND_GAP_MS), the pair spacing and the daily cap per row
 *      (wa-outbox.ts sendOutboxRow).
 * Budget: WA_DRAIN_BUDGET_MS / WA_DRAIN_MAX_SENDS per pass; the result says when the next row falls due (the idle
 * center's timer).
 */
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { WA_LIMITS, WA_STATUS_RANK } from '@ecms/shared';
import { skipsCenterJobs } from '../../auth/subscription-access.js';
import { platformDb } from '../../db/platform-db.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { waState } from '../wa-state.js';
import { checkWaCredentials } from './wa-check.js';
import { centerCredentials, loadRoute, openAppSecret } from './wa-creds.js';
import { downloadPendingWaMedia } from './wa-media.js';
import { newLockToken, publishStatus, sendOutboxRow, type OutboxRow, type SendContext } from './wa-outbox.js';
import { WA_PAUSE_PROBE_MIN, unpauseWa } from './wa-pause.js';
import { processWaEvents } from './wa-processor.js';
import { all, first, waSentToday } from './wa-sql.js';
import { registerWaDrainer } from './wa-wake.js';

const log = new Logger('WaDrain');

/**
 * A check run right before a center's sends, inside the drain (serial per center: no send of this pass is claimed before
 * it returns). M2 registers the automatic sends' re-check (whatsapp/send/wa-auto.ts waAutoPreSend); null = none.
 * It resolves the ids of the AUTOMATIC rows (`source = 'auto'`) it cleared: the pass claims no other automatic row — a
 * check that throws, finds the center unavailable, or did not see a row (queued during the pass, its budget spent) sends
 * none of them (Q5-S2 / S3: never sent unchecked; the next pass checks them).
 */
export interface WaPreSendResult {
  /** the automatic rows this check cleared to go now */
  cleared: readonly number[];
}
export type WaPreSend = (db: TenantConn, tenant: TenantRecord) => Promise<WaPreSendResult | void>;
let preSend: WaPreSend | null = null;
/** Register (or clear) the pre-send check; returns the one it replaces. */
export function registerWaPreSend(fn: WaPreSend | null): WaPreSend | null {
  const prev = preSend;
  preSend = fn;
  return prev;
}

export const WA_DRAIN_BUDGET_MS = 60_000;
export const WA_DRAIN_MAX_SENDS = 300;
/** at most 10 messages a second per center */
export const WA_MIN_SEND_GAP_MS = 100;
const CLAIM_BATCH = 10;
/** a pass that did nothing waits at least this long before the next timed wake-up (no busy loop) */
export const WA_NO_PROGRESS_MIN_MS = 30_000;

export interface WaDrainOptions {
  budgetMs?: number;
  maxSends?: number;
  /** probe a paused connection now (instead of every 30 minutes) */
  probe?: boolean;
  /** the gap between two sends (tests) */
  minGapMs?: number;
}

export interface WaDrainResult {
  events: number;
  eventErrors: number;
  media: number;
  sent: number;
  failed: number;
  retried: number;
  inDoubt: number;
  deferred: number;
  switched: number;
  capped: number;
  /** queued sends cancelled because the number opted out meanwhile (wa-outbox.ts optOutStops) */
  optedOut: number;
  /** in-doubt rows that became failed_unknown this pass */
  unknown: number;
  expired: number;
  paused: boolean;
  /** why the sends did not run (null: they ran) */
  skipped: null | 'inactive' | 'locked' | 'not_configured' | 'key_missing' | 'unreadable' | 'paused';
  nextDueInMs: number | null;
}

const lastProbe = new Map<number, number>();
/** Tests: forget the probe times. */
export function resetWaDrainStateForTests(): void {
  lastProbe.clear();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The housekeeping of step 2; resolves {unknown, expired}. */
async function housekeeping(db: TenantConn, tenantId: number): Promise<{ unknown: number; expired: number }> {
  // a dead pass's claim on a row it never sent: freed, so this pass's pre-send check sees it (never sent unchecked)
  await db.execute(sql`update wa_outbox set lease_until = null, lock_token = null
    where status = 'queued' and lock_token is not null and lease_until < now()`);
  // the intent was written, the answer never came (a crash, a lease run out): in doubt — never resent blindly
  await db.execute(sql`update wa_outbox set status = 'in_doubt', lease_until = null, lock_token = null, updated_at = now(),
    last_error = coalesce(last_error, 'interrupted'), in_doubt_at = coalesce(in_doubt_at, now())
    where status = 'sending' and lease_until < now()`);
  const unknown = await all<{ id: number; conversation_id: number }>(db, sql`
    with u as (update wa_outbox set status = 'failed_unknown', updated_at = now()
      where status = 'in_doubt' and in_doubt_at < now() - make_interval(mins => ${WA_LIMITS.inDoubtResolveMin}) returning id, message_id)
    update wa_messages m set status = 'failed', status_rank = ${WA_STATUS_RANK.failed}, status_at = now(), error_title = 'failed_unknown'
    from u where m.id = u.message_id and m.status in ('pending', 'accepted') returning m.id, m.conversation_id`);
  const expired = await all<{ id: number; conversation_id: number }>(db, sql`
    with u as (update wa_outbox set status = 'expired', lease_until = null, lock_token = null, updated_at = now(), last_error = 'expired'
      where status = 'queued' and due_at < now() - make_interval(hours => ${WA_LIMITS.autoExpireHours}) and (lease_until is null or lease_until < now())
      returning message_id)
    update wa_messages m set status = 'failed', status_rank = ${WA_STATUS_RANK.failed}, status_at = now(), error_title = 'expired'
    from u where m.id = u.message_id and m.status = 'pending' returning m.id, m.conversation_id`);
  for (const m of [...unknown, ...expired]) await publishStatus(db, tenantId, m.id, m.conversation_id, 'failed').catch(() => undefined);
  return { unknown: unknown.length, expired: expired.length };
}

/** Claim the next due rows; an automatic row only when this pass's pre-send check cleared it (`autoCleared`). */
async function claim(db: TenantConn, token: string, autoCleared: readonly number[]): Promise<(OutboxRow & { due_at: Date })[]> {
  const got = await all<OutboxRow & { due_at: Date }>(db, sql`
    update wa_outbox set lease_until = now() + make_interval(secs => ${WA_LIMITS.outboxLeaseSec}), lock_token = ${token}
    where id in (select id from wa_outbox where status = 'queued' and due_at <= now() and (lease_until is null or lease_until < now())
        and (source <> 'auto' or id = any(${sql.param([...autoCleared])}::int[]))
      order by due_at, id limit ${CLAIM_BATCH} for update skip locked)
    returning id, idem_key, kind, source, phone_e164, conversation_id, message_id, payload, alt_payload, status, attempts, due_at`);
  return got.sort((a, b) => new Date(a.due_at).getTime() - new Date(b.due_at).getTime() || a.id - b.id);
}

async function release(db: TenantConn, token: string, ids: readonly number[]): Promise<void> {
  if (!ids.length) return;
  await db.execute(sql`update wa_outbox set lease_until = null, lock_token = null where id = any(${sql.param(ids)}::int[]) and lock_token = ${token}`);
}

/** Milliseconds until the next thing this center has to do (database clock); null = nothing. */
async function nextDueIn(db: TenantConn, sendable: boolean, mediaOk: boolean): Promise<number | null> {
  const r = await first<{ ms: number | null }>(db, sql`select (extract(epoch from (least(
      (select min(due_at) from wa_outbox where status = 'queued' and ${sendable}),
      (select min(due_at) + make_interval(hours => ${WA_LIMITS.autoExpireHours}) from wa_outbox where status = 'queued' and not ${sendable}),
      (select min(in_doubt_at) + make_interval(mins => ${WA_LIMITS.inDoubtResolveMin}) from wa_outbox where status = 'in_doubt'),
      (select min(lease_until) from wa_outbox where status = 'sending'),
      (select min(coalesce(next_attempt_at, created_at)) from wa_media where status = 'pending' and direction = 'in' and ${mediaOk}),
      (select min(received_at) from wa_webhook_events where processed_at is null and attempts < 5)
    ) - now())) * 1000)::float8 as ms`);
  const v = r?.ms;
  return v === null || v === undefined ? null : Number(v);
}

/** Is there WhatsApp work in this center now? (the sweep's one cheap statement) */
export async function hasWaWork(db: TenantConn): Promise<boolean> {
  const r = await first<{ work: boolean }>(db, sql`select
      exists (select 1 from wa_webhook_events where processed_at is null and attempts < 5)
      or exists (select 1 from wa_outbox where status in ('queued', 'sending', 'in_doubt') and (
        (status = 'queued' and due_at <= now()) or (status = 'sending' and lease_until < now())
        or (status = 'in_doubt' and in_doubt_at < now() - make_interval(mins => ${WA_LIMITS.inDoubtResolveMin}))))
      or exists (select 1 from wa_media where status = 'pending' and direction = 'in' and (next_attempt_at is null or next_attempt_at <= now()))
      or exists (select 1 from wa_settings where id = 1 and paused_reason is not null and paused_at < now() - make_interval(mins => ${WA_PAUSE_PROBE_MIN}))
    as work`);
  return r?.work === true;
}

/** Probe a paused connection (the saved credentials' test): un-pause when it passes. Resolves whether it is still paused. */
async function probe(db: TenantConn, tenant: TenantRecord, pausedAt: Date | null, force: boolean): Promise<boolean> {
  const since = Math.max(lastProbe.get(tenant.id) ?? 0, pausedAt ? new Date(pausedAt).getTime() : 0);
  if (!force && Date.now() < since + WA_PAUSE_PROBE_MIN * 60_000) return true;
  lastProbe.set(tenant.id, Date.now());
  const c = await centerCredentials(db, tenant);
  const route = await loadRoute(platformDb(), tenant.id);
  const secret = openAppSecret(route, tenant.id);
  if (!c.ok || !secret.ok) return true;
  const o = await checkWaCredentials({ phoneNumberId: c.creds.phoneNumberId, wabaId: c.creds.wabaId, appId: route?.appId ?? c.creds.appId, token: c.creds.token, appSecret: secret.value });
  await db.execute(sql`update wa_settings set last_test_at = now(), last_test_ok = ${o.ok}, last_test_code = ${o.code} where id = 1`);
  if (!o.ok) return true;
  await unpauseWa(db, tenant.id);
  log.log(`whatsapp resumed for ${tenant.slug}`);
  return false;
}

/** One pass (see the file comment). Never throws for Meta / the network. */
export async function drainWaCenter(db: TenantConn, tenant: TenantRecord, o: WaDrainOptions = {}): Promise<WaDrainResult> {
  const out: WaDrainResult = {
    events: 0, eventErrors: 0, media: 0, sent: 0, failed: 0, retried: 0, inDoubt: 0, deferred: 0, switched: 0, capped: 0, optedOut: 0, unknown: 0, expired: 0,
    paused: false, skipped: null, nextDueInMs: null,
  };
  const ev = await processWaEvents(db, tenant);
  out.events = ev.processed;
  out.eventErrors = ev.failed;
  const hk = await housekeeping(db, tenant.id);
  out.unknown = hk.unknown;
  out.expired = hk.expired;

  const state = await waState(db, tenant, { withKinds: false });
  const s = state.settings;
  const c = await centerCredentials(db, tenant);
  let mediaOk = false;
  let sendable = false;
  if (!c.ok) {
    out.skipped = c.why === 'missing' ? 'not_configured' : c.why;
  } else {
    let paused = !!c.settings.pausedReason;
    if (paused && state.available) paused = await probe(db, tenant, c.settings.pausedAt ?? null, o.probe === true);
    out.paused = paused;
    mediaOk = !paused;
    if (mediaOk) out.media = await downloadPendingWaMedia(db, tenant, c.creds).catch(() => 0);
    const active = state.available && !!s?.enabled && s.noticeVersion !== null && !paused;
    const locked = tenant.status !== 'active' || skipsCenterJobs(tenant);
    sendable = active && !locked;
    if (paused) out.skipped = 'paused';
    else if (!active) out.skipped = 'inactive';
    else if (locked) out.skipped = 'locked';
    if (sendable) {
      // the automatic rows go only once checked by this pass (none without a pre-send check, none when it fails)
      let autoCleared: readonly number[] = [];
      if (preSend) {
        const r = await preSend(db, tenant).catch((e: unknown) => {
          log.warn({ msg: 'pre-send check failed', tenant: tenant.slug, err: e instanceof Error ? e.message.split('\n')[0] : String(e) });
          return undefined;
        });
        if (r && Array.isArray(r.cleared)) autoCleared = r.cleared.filter((id) => Number.isSafeInteger(id));
      }
      await sendLoop(db, tenant, c.creds, c.settings.dailyCap, o, out, autoCleared);
    }
  }
  let next = out.paused ? WA_PAUSE_PROBE_MIN * 60_000 : await nextDueIn(db, sendable, mediaOk);
  const progressed = out.events + out.sent + out.failed + out.retried + out.inDoubt + out.switched + out.optedOut + out.media + out.unknown + out.expired > 0;
  if (next !== null && !progressed) next = Math.max(next, WA_NO_PROGRESS_MIN_MS);
  out.nextDueInMs = next;
  return out;
}

async function sendLoop(
  db: TenantConn, tenant: TenantRecord, creds: SendContext['creds'], dailyCap: number, o: WaDrainOptions, out: WaDrainResult, autoCleared: readonly number[],
): Promise<void> {
  const token = newLockToken();
  const ctx: SendContext = { db, tenant, creds, token: creds.token, sentToday: await waSentToday(db), dailyCap, paused: false, capNotified: false };
  const started = Date.now();
  const budget = o.budgetMs ?? WA_DRAIN_BUDGET_MS;
  const maxSends = o.maxSends ?? WA_DRAIN_MAX_SENDS;
  const gap = o.minGapMs ?? WA_MIN_SEND_GAP_MS;
  let calls = 0;
  let lastCall = 0;
  const stop = () => ctx.paused || Date.now() - started >= budget || calls >= maxSends;
  outer: while (!stop()) {
    const rows = await claim(db, token, autoCleared);
    if (!rows.length) break;
    for (let i = 0; i < rows.length; i++) {
      if (stop()) {
        await release(db, token, rows.slice(i).map((r) => r.id));
        break outer;
      }
      const wait = lastCall + gap - Date.now();
      if (wait > 0) await sleep(wait);
      let r: Awaited<ReturnType<typeof sendOutboxRow>>;
      try {
        r = await sendOutboxRow(ctx, rows[i]!, token);
      } catch (e) {
        log.warn({ msg: 'outbox row failed', tenant: tenant.slug, row: rows[i]!.id, err: e instanceof Error ? e.message.split('\n')[0] : String(e) });
        await db.execute(sql`update wa_outbox set lease_until = null, lock_token = null, due_at = now() + interval '60 seconds'
          where id = ${rows[i]!.id} and lock_token = ${token} and status = 'queued'`).catch(() => undefined);
        continue;
      }
      if (r === 'sent' || r === 'failed' || r === 'retry' || r === 'in_doubt' || r === 'switched' || r === 'paused') {
        calls++;
        lastCall = Date.now();
      }
      if (r === 'sent') out.sent++;
      else if (r === 'failed') out.failed++;
      else if (r === 'retry') out.retried++;
      else if (r === 'in_doubt') out.inDoubt++;
      else if (r === 'deferred') out.deferred++;
      else if (r === 'switched') out.switched++;
      else if (r === 'capped') out.capped++;
      else if (r === 'opted_out') out.optedOut++;
      if (ctx.paused) {
        out.paused = true;
        await release(db, token, rows.slice(i + 1).map((x) => x.id));
        break outer;
      }
    }
  }
}

registerWaDrainer((db, tenant) => drainWaCenter(db, tenant));
