/**
 * Verifying Odoo's doorbell (docs/ODOO-ECMS-API.md v1.1 §11) — pure, unit-tested:
 *  - the three headers X-ECMS-Event-Id, X-ECMS-Timestamp (Unix seconds, a decimal string), X-ECMS-Signature (`v1=` +
 *    64 lowercase hex) are present and well formed;
 *  - the timestamp is within ±ODOO_CALLBACK_SKEW_SEC (300 s) of ECMS's clock;
 *  - the signature equals HMAC-SHA256(key = the callback secret's UTF-8 TEXT, `<timestamp>.` + the raw body bytes),
 *    compared in constant time (timingSafeEqual over the decoded digests);
 *  - only then is the body parsed (OdooCallbackBody, compact JSON) and its `event_id` must equal the header's; `data`
 *    carries `ecms_invoice_ref` and/or (v1.2, an order event) `ecms_order_ref` — at least one of them.
 * The body is never re-serialized: the HMAC covers the exact bytes received (`req.rawBody`).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ODOO_CALLBACK_HEADERS, ODOO_CALLBACK_SKEW_SEC, ODOO_ENVIRONMENTS, ODOO_SIGNATURE_PREFIX, SAAS_INVOICE_REF_RE, type OdooEnvironment } from '@ecms/shared';
import { z } from 'zod';

export type CallbackHeaders = Record<string, string | string[] | undefined>;

export type CallbackCheck =
  | { ok: true; eventId: string; timestamp: number }
  | { ok: false; reason: 'missing_headers' | 'bad_timestamp' | 'skew' | 'bad_signature' };

const header = (h: CallbackHeaders, name: string): string | null => {
  const v = h[name];
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === 'string' ? s.trim() : null;
};

const SIG_RE = /^v1=([0-9a-f]{64})$/;
const EVENT_ID_RE = /^[A-Za-z0-9-]{1,64}$/;

/** `v1=<hex>` of a body (the signer's side: tests, the smoke script). */
export function odooCallbackSignature(secret: string, timestamp: string, rawBody: Buffer | string): string {
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  const mac = createHmac('sha256', Buffer.from(secret, 'utf8')).update(Buffer.from(`${timestamp}.`, 'utf8')).update(body).digest('hex');
  return `${ODOO_SIGNATURE_PREFIX}${mac}`;
}

/** The headers, the clock window and the HMAC — in that order (the first failure is answered). */
export function verifyOdooCallback(h: CallbackHeaders, rawBody: Buffer, secret: string, nowSec: number = Math.floor(Date.now() / 1000)): CallbackCheck {
  const eventId = header(h, ODOO_CALLBACK_HEADERS.eventId);
  const ts = header(h, ODOO_CALLBACK_HEADERS.timestamp);
  const sig = header(h, ODOO_CALLBACK_HEADERS.signature);
  if (!eventId || !ts || !sig || !EVENT_ID_RE.test(eventId)) return { ok: false, reason: 'missing_headers' };
  if (!/^\d{1,12}$/.test(ts)) return { ok: false, reason: 'bad_timestamp' };
  const timestamp = Number(ts);
  if (Math.abs(nowSec - timestamp) > ODOO_CALLBACK_SKEW_SEC) return { ok: false, reason: 'skew' };
  const m = SIG_RE.exec(sig.toLowerCase());
  if (!m) return { ok: false, reason: 'bad_signature' };
  const expected = Buffer.from(odooCallbackSignature(secret, ts, rawBody).slice(ODOO_SIGNATURE_PREFIX.length), 'hex');
  const given = Buffer.from(m[1]!, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: 'bad_signature' };
  return { ok: true, eventId, timestamp };
}

const CallbackBodySchema = z.object({
  event_id: z.string().regex(EVENT_ID_RE),
  // a doorbell: any type is pulled the same way (an unknown future type never blocks it)
  type: z.string().min(1).max(64),
  occurred_at: z.string().max(40),
  environment: z.enum(ODOO_ENVIRONMENTS),
  data: z.object({ ecms_invoice_ref: z.string().regex(SAAS_INVOICE_REF_RE).optional(), ecms_order_ref: z.string().regex(SAAS_INVOICE_REF_RE).optional() })
    .refine((d) => !!d.ecms_invoice_ref || !!d.ecms_order_ref),
});

export interface ParsedCallback {
  eventId: string;
  type: string;
  occurredAt: Date | null;
  environment: OdooEnvironment;
  /** null only for an order event without its invoice ref (Odoo always sends it, F6) */
  invoiceRef: string | null;
  /** v1.2: the order of an order event */
  orderRef: string | null;
}

/** The body as OdooCallbackBody (after the signature passed), or null when it does not parse. */
export function parseOdooCallbackBody(rawBody: Buffer): ParsedCallback | null {
  let json: unknown;
  try {
    json = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return null;
  }
  const r = CallbackBodySchema.safeParse(json);
  if (!r.success) return null;
  const at = Date.parse(r.data.occurred_at);
  return {
    eventId: r.data.event_id, type: r.data.type, occurredAt: Number.isFinite(at) ? new Date(at) : null, environment: r.data.environment,
    invoiceRef: r.data.data.ecms_invoice_ref ?? null, orderRef: r.data.data.ecms_order_ref ?? null,
  };
}
