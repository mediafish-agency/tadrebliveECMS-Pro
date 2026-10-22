/**
 * The FCM message of one outbox row (P8-A3; docs/PHASE8-APPS-PLAN.md §2.9 «The payload contract»; @ecms/shared PushData):
 *
 *   { token,
 *     data: {v: "1", s: <the device's PUBLIC id>, k: <kind>, r: <route>, id?, sid?},
 *     android: {priority: HIGH | NORMAL, ttl: "<left>s", collapse_key?, notification: {title_loc_key: push_<s|p>_<kind>_t,
 *               body_loc_key: push_<s|p>_<kind>_b, channel_id: ecms_<category>, visibility: PRIVATE, tag?}},
 *     apns: {headers: {apns-priority: 10 | 5, apns-expiration: <epoch s>, apns-push-type: alert, apns-collapse-id?},
 *            payload: {aps: {alert: {title-loc-key, loc-key}, sound: default, thread-id: <s>}}} }
 *
 * LOC-KEYS AND IDS ONLY: no text, no name, no amount, no phone, no code, no URL — the OS renders the text from the
 * strings bundled in the app (scripts/mobile/native-strings.mjs). `s` routes a tap to the right slot (and threads the
 * iOS notifications per slot); `id` / `sid` are internal integers meaningful only with a valid session of that center.
 * The TTL left (the row's expiry − now, at least 0) is both `android.ttl` and `apns-expiration`; the collapse key (a
 * chat's `chat:<conversationId>`) is the Android tag and the APNs collapse id too, so a newer push replaces the older one.
 * pushPrivacyViolations(message) is [] for every message built here (test/push/payload-privacy.spec.ts).
 */
import { PORTAL_PUSH_KINDS, PUSH_ROUTES, STAFF_PUSH_KINDS, pushLocKey, type PushData, type PushKindDef, type PushRouteKey } from '@ecms/shared';

export type PushTarget = 'staff' | 'portal';

/** The kind's definition (channel, TTL, route, priority), or null for a kind this target does not push. */
export function pushKindDef(target: PushTarget, kind: string): PushKindDef | null {
  const table = (target === 'staff' ? STAFF_PUSH_KINDS : PORTAL_PUSH_KINDS) as Record<string, PushKindDef>;
  return Object.prototype.hasOwnProperty.call(table, kind) ? table[kind]! : null;
}

/**
 * Is the row's payload exactly what the producers write (P8-Q: an allowlist at send, not only the specs' checker)? `id` /
 * `sid` internal integers, `r` a PUSH_ROUTES key of the row's target, a collapse key `chat:<id>`, no other data key. A
 * row failing it is dropped (`payload`), never sent.
 */
export function pushRowPayloadOk(row: Pick<PushRowForMessage, 'target' | 'data' | 'collapseKey'>): boolean {
  const int = (v: unknown) => typeof v === 'string' && /^\d{1,19}$/.test(v);
  for (const [k, v] of Object.entries(row.data)) {
    if (k === 'id' || k === 'sid') {
      if (!int(v)) return false;
    } else if (k === 'r') {
      const route = Object.prototype.hasOwnProperty.call(PUSH_ROUTES, String(v)) ? PUSH_ROUTES[v as PushRouteKey] : null;
      if (route?.target !== row.target) return false;
    } else if (k !== 'v' && k !== 'k') return false;
  }
  return row.collapseKey === null || /^chat:\d{1,19}$/.test(row.collapseKey);
}

/** What the message needs of an outbox row. `data` = PushData without `s` (the drain adds the device's public id). */
export interface PushRowForMessage {
  target: PushTarget;
  kind: string;
  data: Record<string, string>;
  collapseKey: string | null;
  /** when the row stops being worth sending (due_at + ttl_sec) */
  expiresAt: Date;
}

/** The FCM `message` for one row to one device (see the module comment). */
export function buildFcmMessage(row: PushRowForMessage, device: { publicId: string; token: string }, now: Date = new Date()): Record<string, unknown> {
  const def = pushKindDef(row.target, row.kind);
  if (!def) throw new Error(`push: ${row.target} kind ${row.kind} has no definition`);
  const left = Math.max(0, Math.floor((row.expiresAt.getTime() - now.getTime()) / 1000));
  const data: PushData = { v: '1', s: device.publicId, k: row.kind, r: (row.data['r'] as PushRouteKey | undefined) ?? def.route };
  if (row.data['id']) data.id = row.data['id'];
  if (row.data['sid']) data.sid = row.data['sid'];
  const high = def.priority === 'high';
  const title = pushLocKey(row.target, row.kind, 't');
  const body = pushLocKey(row.target, row.kind, 'b');
  const androidNotification: Record<string, string> = { title_loc_key: title, body_loc_key: body, channel_id: def.channel, visibility: 'PRIVATE' };
  if (row.collapseKey) androidNotification['tag'] = row.collapseKey;
  const android: Record<string, unknown> = { priority: high ? 'HIGH' : 'NORMAL', ttl: `${left}s`, notification: androidNotification };
  if (row.collapseKey) android['collapse_key'] = row.collapseKey;
  const apnsHeaders: Record<string, string> = {
    'apns-priority': high ? '10' : '5', 'apns-expiration': String(Math.floor(row.expiresAt.getTime() / 1000)), 'apns-push-type': 'alert',
  };
  if (row.collapseKey) apnsHeaders['apns-collapse-id'] = row.collapseKey;
  return {
    token: device.token,
    data: { ...data },
    android,
    apns: { headers: apnsHeaders, payload: { aps: { alert: { 'title-loc-key': title, 'loc-key': body }, sound: 'default', 'thread-id': device.publicId } } },
  };
}
