/**
 * The hashed identifiers the ad networks match on (docs/PHASE7-PLAN.md §B.2; @ecms/shared tracking.ts holds the
 * normalizations, the browser has no sha256 of its own). Only the server hashes, only with the visitor's marketing
 * consent, and only the hash ever leaves: a raw email or phone never reaches Meta or TikTok (relay specs assert it).
 *  - email: trimmed, lowercased, sha256 hex (Meta `em`, TikTok `email`);
 *  - phone: Meta `ph` = sha256 of the E.164 digits without `+`; TikTok `phone` = sha256 of the E.164 with `+`;
 *  - external_id: sha256 of the first-party `_ecms_cid` (Meta and TikTok), never an internal row id.
 */
import { createHash } from 'node:crypto';
import { metaPhoneForHash, normalizeEmailForHash, tiktokPhoneForHash } from '@ecms/shared';

export const sha256Hex = (v: string): string => createHash('sha256').update(v, 'utf8').digest('hex');

/** The hashed identifiers of one person, as each network wants them (absent = unknown). */
export interface HashedIds {
  /** sha256(normalized email) — Meta `em`, TikTok `email` */
  em?: string;
  /** sha256(E.164 digits) — Meta `ph` */
  phMeta?: string;
  /** sha256(+E.164) — TikTok `phone` */
  phTiktok?: string;
  /** sha256(_ecms_cid) — Meta / TikTok `external_id` */
  externalId?: string;
}

/** Hash what is known; an invalid email or phone is left out (never sent unhashed). */
export function hashedIds(p: { email?: string | null; phoneE164?: string | null; cid?: string | null }): HashedIds {
  const out: HashedIds = {};
  const em = normalizeEmailForHash(p.email);
  if (em) out.em = sha256Hex(em);
  const meta = metaPhoneForHash(p.phoneE164);
  if (meta) out.phMeta = sha256Hex(meta);
  const tiktok = tiktokPhoneForHash(p.phoneE164);
  if (tiktok) out.phTiktok = sha256Hex(tiktok);
  const cid = (p.cid ?? '').trim();
  if (cid) out.externalId = sha256Hex(cid);
  return out;
}
