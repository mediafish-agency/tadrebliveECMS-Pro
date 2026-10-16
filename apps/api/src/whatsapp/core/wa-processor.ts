/**
 * OWNER: M1. The event processor: the worker drains the center's stored webhook events (wa_webhook_events, oldest
 * first, SKIP LOCKED, ≤ 5 tries each) BEFORE its outbox rows. Each event is applied in a savepoint and marked processed;
 * the effects (notifications, live events, a pause, a phone refresh) run after the commit.
 *
 *   statuses   (field `messages`, value.statuses) — the message's status only moves UP its rank (WA_STATUS_RANK,
 *              greatest()), `failed` is terminal unless a later `delivered` / `read` proves the message arrived; a status
 *              carrying `biz_opaque_callback_data = o:<outboxId>` resolves that outbox row when it is in doubt (Meta took
 *              it: `sent`, no second call) and fills the message's wamid; a `failed` 131047 of a send with a template
 *              variant switches it to the template once; a failed OTP send (wa_otp_sends, no message row) is marked.
 *   inbound    (value.messages) → the registered WaInboundSink (wa-inbound.ts; default: the inbox's rows).
 *   templates  message_template_status_update → wa_templates status / reason / meta id (a NEW rejection notifies once);
 *              template_category_update → category_changed_to (flagged + notified once).
 *   phone      phone_number_quality_update → the tier, then the quality read back from Meta (YELLOW / RED notify once a
 *              day); phone_number_name_update → the verified name once approved.
 *   account    account_update with a ban / disable → paused `account_locked`.
 * Anything else is ignored. Messages / statuses older than WA_LIMITS.webhookMaxAgeDays are ignored (a replay).
 */
import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import {
  WA_LIMITS, WA_STATUS_RANK, WA_TEMPLATE_SET, cairoToday, type WaMessageStatus, type WaPauseReason, type WaQuality, type WaTemplateCategory,
  type WaTemplateKind, type WaTemplateStatus,
} from '@ecms/shared';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { pauseOf, waGraph } from './graph.js';
import { asQuality, WA_PHONE_FIELDS } from './wa-check.js';
import { centerCredentials } from './wa-creds.js';
import { waInboundSink, type WaInboundMessage } from './wa-inbound.js';
import { emitWaCoreEvents, waConfigChanged, type WaCoreEvent } from './wa-listeners.js';
import { waNotify, type WaNotifKind } from './wa-notify.js';
import { publishStatus, switchToAlt } from './wa-outbox.js';
import { pauseWa } from './wa-pause.js';
import { all, first } from './wa-sql.js';

const log = new Logger('WaProcessor');

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, max = 200): string | null => (typeof v === 'string' && v ? v.slice(0, max) : typeof v === 'number' ? String(v) : null);

/** An event is tried this many times before it is left (with its error) for an operator. */
export const WA_EVENT_MAX_ATTEMPTS = 5;
const BATCH = 20;

interface Note {
  kind: WaNotifKind;
  params: Record<string, unknown>;
  dedupe: string;
}

export interface WaEffects {
  status: { messageId: number; conversationId: number; status: WaMessageStatus }[];
  core: WaCoreEvent[];
  notes: Note[];
  pause: WaPauseReason | null;
  config: boolean;
  /** the outbox / media have new work (a 131047 switch, a pending download) */
  wake: boolean;
  refreshPhone: boolean;
}

const emptyEffects = (): WaEffects => ({ status: [], core: [], notes: [], pause: null, config: false, wake: false, refreshPhone: false });

function merge(a: WaEffects, b: WaEffects): void {
  a.status.push(...b.status);
  a.core.push(...b.core);
  a.notes.push(...b.notes);
  a.pause ??= b.pause;
  a.config ||= b.config;
  a.wake ||= b.wake;
  a.refreshPhone ||= b.refreshPhone;
}

export interface WaProcessResult {
  processed: number;
  failed: number;
  /** effects of the processed events (tests) */
  effects: WaEffects;
}

/** Process the center's pending events (see the file comment). Never throws for a bad event. */
export async function processWaEvents(db: TenantConn, tenant: TenantRecord, o: { max?: number; nowMs?: number } = {}): Promise<WaProcessResult> {
  const max = o.max ?? 200;
  const out: WaProcessResult = { processed: 0, failed: 0, effects: emptyEffects() };
  while (out.processed + out.failed < max) {
    const batch = emptyEffects();
    const n = await db.transaction(async (tx) => {
      const conn = tx as unknown as TenantConn;
      const list = await all<{ id: number; payload: unknown }>(conn, sql`select id, payload from wa_webhook_events
        where processed_at is null and attempts < ${WA_EVENT_MAX_ATTEMPTS} order by received_at, id limit ${Math.min(BATCH, max - out.processed - out.failed)}
        for update skip locked`);
      for (const ev of list) {
        const local = emptyEffects();
        try {
          await conn.transaction(async (sp) => {
            await applyPayload(sp as unknown as TenantConn, tenant, ev.payload, local, o.nowMs ?? Date.now());
            await sp.execute(sql`update wa_webhook_events set processed_at = now(), attempts = attempts + 1, error = null where id = ${ev.id}`);
          });
          merge(batch, local);
          out.processed++;
        } catch (e) {
          const msg = e instanceof Error ? e.message.split('\n')[0]!.slice(0, 300) : String(e);
          log.warn({ msg: 'whatsapp event not processed', tenant: tenant.slug, event: ev.id, err: msg });
          await conn.execute(sql`update wa_webhook_events set attempts = attempts + 1, error = ${msg} where id = ${ev.id}`);
          out.failed++;
        }
      }
      return list.length;
    });
    await runEffects(db, tenant, batch);
    merge(out.effects, batch);
    if (n < BATCH) break;
  }
  return out;
}

/** After the commit: live events, notifications, a pause, the phone refresh. */
async function runEffects(db: TenantConn, tenant: TenantRecord, e: WaEffects): Promise<void> {
  for (const s of e.status) await publishStatus(db, tenant.id, s.messageId, s.conversationId, s.status).catch(() => undefined);
  emitWaCoreEvents(e.core);
  for (const n of e.notes) await waNotify(db, tenant.id, n.kind, n.params as never, n.dedupe);
  if (e.pause) await pauseWa(db, tenant.id, e.pause);
  if (e.refreshPhone) await refreshPhone(db, tenant).catch((err: unknown) => log.warn({ msg: 'phone refresh failed', err: err instanceof Error ? err.message : String(err) }));
  if (e.config) waConfigChanged(tenant.id);
}

/** Read the phone's quality / tier back from Meta; a drop to YELLOW / RED notifies once a day. */
async function refreshPhone(db: TenantConn, tenant: TenantRecord): Promise<void> {
  const c = await centerCredentials(db, tenant);
  if (!c.ok) return;
  const r = await waGraph().call<Json>('GET', c.creds.phoneNumberId, { auth: { token: c.creds.token }, query: { fields: WA_PHONE_FIELDS } });
  if (!r.ok) {
    if (r.error.pause) await pauseWa(db, tenant.id, r.error.pause);
    return;
  }
  const quality = asQuality(r.data['quality_rating']);
  const tier = str(r.data['messaging_limit_tier'], 40);
  const before = c.settings.quality as WaQuality | null;
  await db.execute(sql`update wa_settings set quality = ${quality}, tier = coalesce(${tier}, tier) where id = 1`);
  if ((quality === 'YELLOW' || quality === 'RED') && quality !== before) {
    await waNotify(db, tenant.id, 'whatsapp.quality_low', { quality, tier: tier ?? c.settings.tier ?? null }, `wa-quality:${cairoToday()}:${quality}`);
  }
}

/* ------------------------------------------------------------------ one event */

/**
 * A template / account event carries no timestamp of its own, only its entry's `time` (Meta's seconds). O3: one older
 * than WA_LIMITS.webhookMaxAgeDays (a redelivery after the event store forgot it: R26) is ignored like an old message;
 * one older than the state already stored (by more than STALE_SLACK_SEC: Meta's and our clocks) is ignored too — a late
 * PAUSED never undoes a later APPROVED or a sync. Without a `time` the event applies (nothing to judge it by).
 */
const STALE_SLACK_SEC = 60;
const entryTimeMs = (entry: Json): number | null => {
  const t = Number(entry['time']);
  return Number.isFinite(t) && t > 0 ? t * 1000 : null;
};
/** SQL: is the stored `col` newer than the event (null time: never)? */
const newerThan = (col: SQL, atMs: number | null): SQL =>
  atMs === null ? sql`false` : sql`coalesce(${col} > to_timestamp(${atMs / 1000}) + make_interval(secs => ${STALE_SLACK_SEC}), false)`;

async function applyPayload(tx: TenantConn, tenant: TenantRecord, payload: unknown, e: WaEffects, nowMs: number): Promise<void> {
  const oldest = nowMs - WA_LIMITS.webhookMaxAgeDays * 86_400_000;
  for (const entry of arr(obj(payload)['entry'])) {
    const at = entryTimeMs(obj(entry));
    const tooOld = at !== null && at < oldest;
    for (const change of arr(obj(entry)['changes'])) {
      const c = obj(change);
      const v = obj(c['value']);
      if (tooOld && c['field'] !== 'messages') continue;
      switch (c['field']) {
        case 'messages': {
          const phoneNumberId = str(obj(v['metadata'])['phone_number_id'], 40) ?? '';
          for (const st of arr(v['statuses'])) await applyStatus(tx, tenant, obj(st), e, oldest);
          const names = new Map<string, string | null>();
          for (const ct of arr(v['contacts'])) names.set(String(obj(ct)['wa_id'] ?? ''), str(obj(obj(ct)['profile'])['name'], 200));
          for (const m of arr(v['messages'])) await applyInbound(tx, tenant, obj(m), names, phoneNumberId, e, oldest);
          break;
        }
        case 'message_template_status_update':
          await applyTemplateStatus(tx, v, e, at);
          break;
        case 'template_category_update':
          await applyTemplateCategory(tx, v, e, at);
          break;
        case 'phone_number_quality_update': {
          const tier = str(v['current_limit'], 40);
          if (tier) await tx.execute(sql`update wa_settings set tier = ${tier} where id = 1`);
          e.refreshPhone = true;
          break;
        }
        case 'phone_number_name_update':
          if (v['decision'] === 'APPROVED' && str(v['requested_verified_name'])) {
            await tx.execute(sql`update wa_settings set verified_name = ${str(v['requested_verified_name'])} where id = 1`);
          }
          break;
        case 'account_update': {
          const ban = str(obj(v['ban_info'])['waba_ban_state'], 40);
          // a ban (or one scheduled); a reinstatement does not pause (the probe un-pauses) — unless a passing connection
          // test came after the event (the stored state is newer: O3)
          if (ban === 'DISABLE' || ban === 'SCHEDULE_FOR_DISABLE' || (v['event'] === 'DISABLED_UPDATE' && !ban)) {
            const later = await first<{ yes: boolean }>(tx, sql`select ${newerThan(sql`last_test_at`, at)} and coalesce(last_test_ok, false) as yes from wa_settings where id = 1`);
            if (!later?.yes) e.pause ??= 'account_locked';
          }
          break;
        }
        default:
          break;
      }
    }
  }
}

const OUT_STATUSES = new Set<WaMessageStatus>(['sent', 'delivered', 'read', 'failed']);

async function applyStatus(tx: TenantConn, tenant: TenantRecord, st: Json, e: WaEffects, oldest: number): Promise<void> {
  const wamid = str(st['id'], 200);
  const status = String(st['status'] ?? '') as WaMessageStatus;
  if (!wamid || !OUT_STATUSES.has(status)) return;
  const tsMs = Number(st['timestamp']) * 1000;
  if (Number.isFinite(tsMs) && tsMs < oldest) return;
  const at = Number.isFinite(tsMs) && tsMs > 0 ? new Date(tsMs) : new Date();
  const err = obj(arr(st['errors'])[0]);
  const code = typeof err['code'] === 'number' ? err['code'] : null;
  const title = str(err['title'] ?? err['message'], 200);
  const opaque = /^o:(\d{1,10})$/.exec(String(st['biz_opaque_callback_data'] ?? ''));

  type Msg = { id: number; conversation_id: number; outbox_id: number | null };
  let msg = await first<Msg>(tx, sql`select id, conversation_id, outbox_id from wa_messages where wamid = ${wamid} and direction = 'out'`);
  type Ob = { id: number; message_id: number | null; status: string; alt_payload: Record<string, unknown> | null; lock_token: string | null };
  let ob: Ob | undefined;
  if (opaque) {
    ob = await first<Ob>(tx, sql`select id, message_id, status, alt_payload, lock_token from wa_outbox where id = ${Number(opaque[1])}`);
    if (ob && (ob.status === 'in_doubt' || ob.status === 'failed_unknown')) {
      // Meta took the in-doubt send: resolved, never sent a second time
      await tx.execute(sql`update wa_outbox set status = 'sent', sent_at = coalesce(sent_at, ${at}), in_doubt_at = null, last_error = null,
        lease_until = null, lock_token = null, updated_at = now() where id = ${ob.id} and status in ('in_doubt', 'failed_unknown')`);
    }
    if (!msg && ob?.message_id) {
      msg = await first<Msg>(tx, sql`update wa_messages set wamid = ${wamid} where id = ${ob.message_id} and wamid is null and direction = 'out'
        returning id, conversation_id, outbox_id`);
    }
  }
  if (!msg) {
    // an OTP send (M2: wa_otp_sends, no message row) that failed after Meta accepted it
    if (status === 'failed') {
      await tx.execute(sql`update wa_otp_sends set status = 'failed', error_code = ${code} where wamid = ${wamid} and status in ('pending', 'accepted')`);
    }
    return;
  }
  if (status === 'failed') {
    const p = pauseOf(null, code);
    if (p === 'account_locked') e.pause ??= p;
    if (code === 131047 && msg.outbox_id) {
      ob = ob && ob.id === msg.outbox_id ? ob : await first<Ob>(tx, sql`select id, message_id, status, alt_payload, lock_token from wa_outbox where id = ${msg.outbox_id}`);
      if (ob?.alt_payload && !ob.lock_token && (await switchToAlt(tx, tenant.id, ob, null))) {
        e.wake = true;
        e.status.push({ messageId: msg.id, conversationId: msg.conversation_id, status: 'pending' });
        return;
      }
    }
  }
  const rank = WA_STATUS_RANK[status];
  const r = await first<{ status: WaMessageStatus }>(tx, sql`update wa_messages set status = ${status}, status_rank = ${rank}, status_at = ${at},
      error_code = ${status === 'failed' ? code : sql`error_code`}, error_title = ${status === 'failed' ? title : sql`case when status = 'failed' then null else error_title end`}
    where id = ${msg.id} and (
      (status = 'failed' and error_title = 'failed_unknown')
      or (status = 'failed' and ${status} in ('delivered', 'read'))
      or (status <> 'failed' and status_rank < ${rank} and not (${status} = 'failed' and status in ('delivered', 'read')))
    ) returning status`);
  if (r) e.status.push({ messageId: msg.id, conversationId: msg.conversation_id, status: r.status });
}

async function applyInbound(tx: TenantConn, tenant: TenantRecord, m: Json, names: Map<string, string | null>, phoneNumberId: string, e: WaEffects, oldest: number): Promise<void> {
  const wamid = str(m['id'], 200);
  const from = String(m['from'] ?? '').replace(/\D/g, '');
  if (!wamid || !from) return;
  const tsMs = Number(m['timestamp']) * 1000;
  if (Number.isFinite(tsMs) && tsMs < oldest) return;
  const msg: WaInboundMessage = {
    wamid, fromE164: `+${from}`, waId: from, profileName: names.get(from) ?? null, at: Number.isFinite(tsMs) && tsMs > 0 ? new Date(tsMs) : new Date(),
    type: String(m['type'] ?? 'unsupported'), raw: m, phoneNumberId,
  };
  const r = await waInboundSink().store(tx, msg);
  if (r?.messageId) {
    e.core.push({ type: 'inbound', tenantId: tenant.id, conversationId: r.conversationId, messageId: r.messageId, kind: r.kind });
    if (r.mediaId) e.wake = true;
  }
}

/** Meta's template statuses → wa_templates.status. */
export const TEMPLATE_STATUS: Record<string, WaTemplateStatus> = {
  APPROVED: 'approved', REJECTED: 'rejected', PENDING: 'pending', PAUSED: 'paused', DISABLED: 'disabled', FLAGGED: 'approved', REINSTATED: 'approved',
  IN_APPEAL: 'pending', PENDING_DELETION: 'disabled', DELETED: 'disabled', ARCHIVED: 'disabled', LIMIT_EXCEEDED: 'rejected',
};

/** The set's kind of a template name (`ecms_<kind>_v<n>`), or null (not ours). */
export function templateKindOf(name: string): WaTemplateKind | null {
  for (const def of Object.values(WA_TEMPLATE_SET)) if (def.name === name) return def.kind;
  const m = /^ecms_([a-z_]+)_v\d+$/.exec(name);
  return m && m[1]! in WA_TEMPLATE_SET ? (m[1] as WaTemplateKind) : null;
}

async function applyTemplateStatus(tx: TenantConn, v: Json, e: WaEffects, at: number | null = null): Promise<void> {
  const name = str(v['message_template_name'], 512);
  const language = str(v['message_template_language'], 10);
  const status = TEMPLATE_STATUS[String(v['event'] ?? '')];
  if (!name || !language || !status || (language !== 'ar' && language !== 'en')) return;
  const reason = status === 'rejected' && v['reason'] && v['reason'] !== 'NONE' ? str(v['reason'], 300) : null;
  const metaId = str(v['message_template_id'], 40);
  const r = await first<{ kind: WaTemplateKind; before: WaTemplateStatus; category: WaTemplateCategory; submitted: number | null }>(tx, sql`
    with old as (select id, status from wa_templates where name = ${name} and language = ${language} and not ${newerThan(sql`updated_at`, at)} for update)
    update wa_templates t set status = ${status}, reason = ${reason}, meta_id = coalesce(${metaId === '0' ? null : metaId}, t.meta_id), updated_at = now()
    from old where t.id = old.id
    returning t.kind, old.status as before, t.category, (extract(epoch from t.submitted_at))::bigint as submitted`);
  if (!r) return;
  e.config = true;
  if (status === 'rejected' && r.before !== 'rejected') {
    e.notes.push({
      kind: 'whatsapp.template_rejected', params: { kind: r.kind, name, reason, category: null },
      dedupe: `wa-tpl-rejected:${name}:${language}:${r.submitted ?? 0}`,
    });
  }
}

async function applyTemplateCategory(tx: TenantConn, v: Json, e: WaEffects, at: number | null = null): Promise<void> {
  const name = str(v['message_template_name'], 512);
  const language = str(v['message_template_language'], 10);
  const next = String(v['new_category'] ?? '').toUpperCase() as WaTemplateCategory;
  if (!name || !language || !['UTILITY', 'AUTHENTICATION', 'MARKETING'].includes(next)) return;
  const r = await first<{ kind: WaTemplateKind; category: WaTemplateCategory; before: WaTemplateCategory | null }>(tx, sql`
    with old as (select id, category_changed_to from wa_templates where name = ${name} and language = ${language} and not ${newerThan(sql`updated_at`, at)} for update)
    update wa_templates t set category_changed_to = case when t.category = ${next} then null else ${next} end, updated_at = now()
    from old where t.id = old.id returning t.kind, t.category, old.category_changed_to as before`);
  if (!r) return;
  e.config = true;
  if (next !== r.category && next !== r.before) {
    e.notes.push({ kind: 'whatsapp.template_rejected', params: { kind: r.kind, name, reason: null, category: next }, dedupe: `wa-tpl-category:${name}:${language}:${next}` });
  }
}
