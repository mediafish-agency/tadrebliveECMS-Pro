/**
 * OWNER: M1. Meta's webhook (wa-hook.controller.ts is the HTTP contract):
 *   verify   the GET handshake — `hub.mode=subscribe`, the route's verify token compared in constant time, a challenge of
 *            at most 64 digits — answers the challenge as text/plain and marks the route verified («تم التحقق»); 403 else.
 *   receive  the POST — the X-Hub-Signature-256 HMAC-SHA256 of the RAW body with the route's App Secret is checked
 *            FIRST (missing / bad: 401, the route's forged counter + an ops alert, nothing stored); then the body's
 *            entries whose WABA id / phone_number_id are not the route's are DROPPED (no cross-center injection), and
 *            messages / statuses older than WA_LIMITS.webhookMaxAgeDays are dropped (a replay); what is left is stored
 *            raw in the center's wa_webhook_events, deduplicated by the SHA-256 of the raw body (a replayed delivery is
 *            a no-op), and the center's worker is woken after the commit. Always stored, whatever the center's access
 *            (inbound is kept; nothing goes out of a locked center).
 * The key (and the verify token in the query) are redacted in the API log (request-log.ts).
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { WA_LIMITS } from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';
import { platformDb } from '../../db/platform-db.js';
import { tenantPools } from '../../db/tenant-pools.js';
import type { TenantConn } from '../../db/types.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { openAppSecret } from './wa-creds.js';
import { waRouteByKey, type WaHookRoute } from './wa-routes.js';
import { waWake } from './wa-wake.js';

const log = new Logger('WaHook');

const notFound = () => apiError(404, 'not_found', { ar: 'غير موجود', en: 'Not found' });
const forbidden = () => apiError(403, 'forbidden', { ar: 'غير مسموح', en: 'Forbidden' });
const invalidSignature = () => apiError(401, 'invalid_signature', { ar: 'توقيع غير صالح', en: 'Invalid signature' });
const invalidBody = () => apiError(400, 'invalid_body', { ar: 'طلب غير صالح', en: 'Invalid body' });
const unavailable = () => apiError(503, 'wa_hook_unavailable', { ar: 'الخدمة غير متاحة الآن', en: 'Temporarily unavailable' });

/** Constant-time equality of two strings (any lengths: the lengths are not secret, the contents are). */
export function safeEqual(a: string, b: string): boolean {
  const x = createHash('sha256').update(a, 'utf8').digest();
  const y = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(x, y) && a.length === b.length;
}

/** `sha256=<hex>` of a raw body with an App Secret (Meta's signature). */
export const metaSignature = (appSecret: string, raw: Buffer): string => `sha256=${createHmac('sha256', appSecret).update(raw).digest('hex')}`;

/** Does the header carry the right signature of `raw`? (constant time over the decoded digests) */
export function verifyMetaSignature(header: string | string[] | undefined, raw: Buffer, appSecret: string): boolean {
  const h = Array.isArray(header) ? header[0] : header;
  const m = /^sha256=([0-9a-f]{64})$/i.exec((h ?? '').trim());
  if (!m) return false;
  const given = Buffer.from(m[1]!.toLowerCase(), 'hex');
  const expected = createHmac('sha256', appSecret).update(raw).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/* ------------------------------------------------------------------ GET: the handshake */

/** The GET handshake: the challenge to answer (text/plain), or throws 404 / 403. */
export async function verifyWaHook(key: string, query: Record<string, unknown>): Promise<string> {
  const hit = await waRouteByKey(key);
  if (!hit) throw notFound();
  const mode = typeof query['hub.mode'] === 'string' ? query['hub.mode'] : '';
  const token = typeof query['hub.verify_token'] === 'string' ? query['hub.verify_token'] : '';
  const challenge = typeof query['hub.challenge'] === 'string' ? query['hub.challenge'] : '';
  if (mode !== 'subscribe' || !token || !safeEqual(token, hit.route.verifyToken) || !/^\d{1,64}$/.test(challenge)) throw forbidden();
  await platformDb().execute(sql`update wa_routes set verified_at = now(), updated_at = now() where id = ${hit.route.id} and hook_key = ${key}`);
  return challenge;
}

/* ------------------------------------------------------------------ POST: the events */

const FORGED_ALERT_EVERY = 10;

async function onForged(hit: WaHookRoute, reason: string): Promise<void> {
  try {
    const r = await platformDb().execute(sql`update wa_routes set forged_count = forged_count + 1, forged_at = now() where id = ${hit.route.id}
      returning forged_count`);
    const n = Number((r.rows[0] as { forged_count?: number } | undefined)?.forged_count ?? 0);
    log.warn({ msg: 'whatsapp webhook refused', reason, tenant: hit.tenant.slug, forged: n });
    // the first one, then every 10th: an alert per center, never one per request
    if (n === 1 || n % FORGED_ALERT_EVERY === 0) {
      await raiseOpsAlert({ kind: 'whatsapp_webhook_forged', severity: n >= FORGED_ALERT_EVERY ? 'critical' : 'warning', subject: `tenant:${hit.tenant.id}`, details: { reason, forged: n } });
    }
  } catch (e) {
    log.warn({ msg: 'forged counter not recorded', err: e instanceof Error ? e.message : String(e) });
  }
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The body kept for a route: only entries of its WABA, only changes of its phone (a change without metadata — template,
 * account updates — is the WABA's), only messages / statuses newer than WA_LIMITS.webhookMaxAgeDays, and only other
 * changes whose entry `time` (kept) is not older than that (O3: a redelivery after the event store forgot it).
 * null = nothing left.
 */
export function filterForRoute(body: unknown, route: { wabaId: string | null; phoneNumberId: string | null }, nowMs = Date.now()): Json | null {
  if (!isObj(body) || body['object'] !== 'whatsapp_business_account' || !Array.isArray(body['entry'])) return null;
  const oldest = nowMs / 1000 - WA_LIMITS.webhookMaxAgeDays * 86_400;
  const fresh = (x: unknown) => isObj(x) && Number(x['timestamp'] ?? nowMs / 1000) >= oldest;
  const entries: Json[] = [];
  for (const e of body['entry']) {
    if (!isObj(e) || !route.wabaId || String(e['id'] ?? '') !== route.wabaId || !Array.isArray(e['changes'])) continue;
    // the entry's own time (Meta's seconds): the only timestamp a template / account event has (O3)
    const time = Number(e['time']);
    const timed = Number.isFinite(time) && time > 0;
    const changes: Json[] = [];
    for (const c of e['changes']) {
      if (!isObj(c) || !isObj(c['value'])) continue;
      if (c['field'] !== 'messages' && timed && time < oldest) continue;
      const v = { ...(c['value'] as Json) };
      const meta = v['metadata'];
      if (isObj(meta) && String(meta['phone_number_id'] ?? '') !== route.phoneNumberId) continue;
      if (c['field'] === 'messages' && !isObj(meta)) continue;
      if (Array.isArray(v['messages'])) v['messages'] = v['messages'].filter(fresh);
      if (Array.isArray(v['statuses'])) v['statuses'] = v['statuses'].filter(fresh);
      if (c['field'] === 'messages' && !(v['messages'] as unknown[] | undefined)?.length && !(v['statuses'] as unknown[] | undefined)?.length
        && !(v['errors'] as unknown[] | undefined)?.length) continue;
      changes.push({ field: c['field'], value: v });
    }
    if (changes.length) entries.push({ id: e['id'], ...(timed ? { time } : {}), changes });
  }
  return entries.length ? { object: 'whatsapp_business_account', entry: entries } : null;
}

/** Run `fn` on the center's database (its pool, as a request would). */
async function onCenter<T>(dbName: string, fn: (db: TenantConn) => Promise<T>): Promise<T> {
  const lease = tenantPools().lease(dbName);
  try {
    return await fn(lease.db as unknown as TenantConn);
  } finally {
    lease.release();
  }
}

let storeOverride: ((hit: WaHookRoute, fn: (db: TenantConn) => Promise<unknown>) => Promise<unknown>) | null = null;
/** Tests only: the center connection the webhook stores through (the specs' own pools). */
export function setWaHookStoreForTests(f: typeof storeOverride): void {
  storeOverride = f;
}

/** The POST (see the file comment). Resolves what happened (for the log / tests). */
export async function receiveWaHook(key: string, headers: Record<string, string | string[] | undefined>, raw: Buffer | undefined): Promise<'stored' | 'duplicate' | 'ignored'> {
  const hit = await waRouteByKey(key);
  if (!hit) throw notFound();
  const secret = openAppSecret(hit.route, hit.tenant.id);
  if (!secret.ok) {
    if (secret.why === 'key_missing') throw unavailable(); // Meta retries for 7 days
    await onForged(hit, 'secret_unreadable');
    throw invalidSignature();
  }
  if (!raw?.length) throw invalidBody();
  if (!verifyMetaSignature(headers['x-hub-signature-256'], raw, secret.value)) {
    await onForged(hit, headers['x-hub-signature-256'] ? 'bad_signature' : 'missing_signature');
    throw invalidSignature();
  }
  let body: unknown;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    throw invalidBody();
  }
  const kept = filterForRoute(body, hit.route);
  if (!kept) return 'ignored';
  const sha = createHash('sha256').update(raw).digest('hex');
  const store = async (db: TenantConn) => {
    const r = await db.execute(sql`insert into wa_webhook_events (body_sha256, payload) values (${sha}, ${JSON.stringify(kept)}::jsonb)
      on conflict (body_sha256) do nothing returning id`);
    return (r.rowCount ?? 0) > 0;
  };
  const inserted = (storeOverride ? await storeOverride(hit, store) : await onCenter(hit.tenant.dbName, store)) as boolean;
  // the newest authentic event (at most one write a minute)
  await platformDb().execute(sql`update wa_routes set last_event_at = now() where id = ${hit.route.id}
    and (last_event_at is null or last_event_at < now() - interval '1 minute')`).catch(() => undefined);
  if (!inserted) return 'duplicate';
  waWake(hit.tenant, { interactive: true });
  return 'stored';
}
