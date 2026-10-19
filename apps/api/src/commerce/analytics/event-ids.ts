/**
 * Event ids (docs/PHASE7-PLAN.md §B.2): the browser and the server name one conversion with one `event_id`, so Meta and
 * TikTok keep one of the two.
 *  - a lead's id is random (`ld.` + 16 random bytes, base64url): the API answers it, site.js reuses it;
 *  - a server event's id is an HMAC-SHA256 of `<kind>:<subject>` keyed with HKDF(ECMS_SECRET_KEY,
 *    `ecms:tracking-event-id`), its first 16 bytes base64url: deterministic (a retry, a second sweep or a repeated
 *    `complete` names the same event) and opaque (no row id, uuid or invoice reference ever leaves the system).
 */
import { createHmac, randomBytes } from 'node:crypto';
import type { TrackingIdPrefix } from '@ecms/shared';
import { derivedKey } from '../common/keys.js';

export const EVENT_ID_KEY_INFO = 'ecms:tracking-event-id';

/** `ld.<22 base64url>` — a lead's generate_lead id. */
export const newLeadEventId = (): string => `ld.${randomBytes(16).toString('base64url')}`;

/** `<prefix>.<22 base64url>` — the server event `prefix` of `subject` (a signup's public id, an invoice ref …). */
export function serverEventId(prefix: Extract<TrackingIdPrefix, 'su' | 'tr' | 'pu' | 'sb'>, subject: string): string {
  const mac = createHmac('sha256', derivedKey(EVENT_ID_KEY_INFO)).update(`${prefix}:${subject}`, 'utf8').digest();
  return `${prefix}.${mac.subarray(0, 16).toString('base64url')}`;
}
