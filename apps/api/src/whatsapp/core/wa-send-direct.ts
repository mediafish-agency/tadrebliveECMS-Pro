/**
 * OWNER: M1. Readiness and the direct (synchronous) Graph sends of the other work packages:
 *   waReady(conn, tenant)    the center's state (wa-state.ts waState) + the access lock + the daily cap → the send mode of
 *                            each kind (`api` only while active, the kind's Arabic template approved, the center not
 *                            locked and the cap not reached; else `link`);
 *   waSendNow(…)             ONE message sent now, outside the outbox, classified: accepted (a wamid) / refused (Meta said
 *                            no BEFORE accepting: the caller may fall back) / ambiguous (the answer was lost: no fallback).
 *                            M2's OTP sender uses it (the code must go now or fall back to central in the same request);
 *                            a refused token / account pauses the center like the worker does;
 *   sendWaReadReceipt(…)     the read receipt of an inbound message (C1, when `read_receipts` is on), best effort.
 */
import { WA_SEND_KINDS, type WaSendKind, type WaSendMode } from '@ecms/shared';
import { skipsCenterJobs } from '../../auth/subscription-access.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { waState, type WaState } from '../wa-state.js';
import { waGraph, type WaGraphError } from './graph.js';
import { centerCredentials } from './wa-creds.js';
import { notePairCall, type WaGraphMessage } from './wa-outbox.js';
import { pauseWa } from './wa-pause.js';
import { waSentToday } from './wa-sql.js';

export interface WaReadiness extends WaState {
  /** the center may not send now (billing_only, or not an active center) */
  locked: boolean;
  dailyCap: number;
  sentToday: number;
  /** messages left today (≥ 0) */
  capLeft: number;
  /** the send mode of each kind NOW (waSendMode + the lock + the cap) */
  modes: Record<WaSendKind, WaSendMode>;
  mode(kind: WaSendKind): WaSendMode;
}

/** See the file comment. Never throws (a read failure is "not available": every kind `link`). */
export async function waReady(conn: TenantConn, tenant: Pick<TenantRecord, 'id' | 'access' | 'status'>): Promise<WaReadiness> {
  const st = await waState(conn, tenant);
  const locked = tenant.status !== 'active' || skipsCenterJobs(tenant);
  const dailyCap = st.settings?.dailyCap ?? 0;
  const sentToday = st.active ? await waSentToday(conn).catch(() => dailyCap) : 0;
  const capLeft = Math.max(0, dailyCap - sentToday);
  const modes = Object.fromEntries(WA_SEND_KINDS.map((k) => [k, st.active && !locked && capLeft > 0 && st.kinds[k] === 'api' ? 'api' : 'link'])) as Record<WaSendKind, WaSendMode>;
  return { ...st, locked, dailyCap, sentToday, capLeft, modes, mode: (k) => modes[k] ?? 'link' };
}

export type WaDirectSendResult =
  | { kind: 'accepted'; wamid: string }
  /** Meta refused it before accepting (or the center cannot send): nothing went out — a fallback is safe */
  | { kind: 'refused'; code: number | null; reason: string; error: WaGraphError | null }
  /** the answer was lost after the request left: it may have gone — never fall back */
  | { kind: 'ambiguous'; reason: string };

export interface WaDirectSend {
  /** E.164 */
  to: string;
  payload: WaGraphMessage;
  /** biz_opaque_callback_data (e.g. `otp:<challenge>:<n>`), ≤ 512 */
  opaque?: string;
  timeoutMs?: number;
}

/** See the file comment. `tenant` must be the center whose conn this is. */
export async function waSendNow(conn: TenantConn, tenant: Pick<TenantRecord, 'id' | 'dbName' | 'access' | 'status'>, m: WaDirectSend): Promise<WaDirectSendResult> {
  if (!/^\+[1-9]\d{6,14}$/.test(m.to)) return { kind: 'refused', code: null, reason: 'bad_number', error: null };
  const st = await waState(conn, tenant, { withKinds: false });
  if (!st.active) return { kind: 'refused', code: null, reason: st.paused ? 'wa_paused' : 'wa_inactive', error: null };
  if (tenant.status !== 'active' || skipsCenterJobs(tenant)) return { kind: 'refused', code: null, reason: 'locked', error: null };
  const c = await centerCredentials(conn, tenant);
  if (!c.ok) return { kind: 'refused', code: null, reason: c.why === 'key_missing' ? 'wa_server_key_missing' : 'wa_not_configured', error: null };
  const body = {
    ...m.payload, messaging_product: 'whatsapp', recipient_type: 'individual', to: m.to.replace(/^\+/, ''),
    ...(m.opaque ? { biz_opaque_callback_data: m.opaque.slice(0, 512) } : {}),
  };
  const undoPair = notePairCall(tenant.id, m.to);
  const r = await waGraph().call<{ messages?: { id?: string }[] }>('POST', `${c.creds.phoneNumberId}/messages`, {
    auth: { token: c.creds.token }, json: body, write: true, timeoutMs: m.timeoutMs ?? 15_000,
  });
  if (!r.ok && r.error.definite) undoPair();
  if (r.ok) {
    const wamid = r.data.messages?.[0]?.id;
    return typeof wamid === 'string' && wamid ? { kind: 'accepted', wamid } : { kind: 'ambiguous', reason: 'no_message_id' };
  }
  if (!r.error.definite) return { kind: 'ambiguous', reason: r.error.transport ?? `graph_${r.error.code}` };
  if (r.error.pause) await pauseWa(conn, tenant.id, r.error.pause);
  return { kind: 'refused', code: r.error.code, reason: r.error.kind === 'graph' ? `graph_${r.error.code}` : `transport_${r.error.transport}`, error: r.error };
}

/** The read receipt of an inbound message (best effort; false when not sent). */
export async function sendWaReadReceipt(conn: TenantConn, tenant: Pick<TenantRecord, 'id' | 'dbName'>, wamid: string): Promise<boolean> {
  if (!/^[A-Za-z0-9._=:+/-]{1,200}$/.test(wamid)) return false;
  const c = await centerCredentials(conn, tenant);
  if (!c.ok || c.settings.pausedReason) return false;
  const r = await waGraph().call('POST', `${c.creds.phoneNumberId}/messages`, {
    auth: { token: c.creds.token }, json: { messaging_product: 'whatsapp', status: 'read', message_id: wamid }, write: false, timeoutMs: 10_000,
  });
  if (!r.ok && r.error.pause) await pauseWa(conn, tenant.id, r.error.pause);
  return r.ok;
}
