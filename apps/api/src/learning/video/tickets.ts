/**
 * Playlist tickets (L-V1; docs/PHASE9-LMS-PLAN.md §4.5): every URL a session's playlists name carries `?t=<ticket>` =
 * base64url(HMAC-SHA256(K_play, sid ‖ kind ‖ group)[0..16]), K_play = HKDF-SHA256(ECMS_SECRET_KEY, info
 * 'ecms:lrn-play') — or a random key of this process when ECMS_SECRET_KEY is unset (development: tickets then die with
 * the process). A ticket proves the URL came from THIS session's playlist (a native-HLS iPhone cannot send a bearer);
 * the session's liveness is the real gate (the key route's rules, §6.3). Kinds: `m` the master, `r:<rendition>` a media
 * playlist, `k` a key (with its group). Compared in constant time; never logged (request-log.ts scrubs `t=` and the sid).
 */
import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { LEARNING_PLAYBACK } from '@ecms/shared';
import { env } from '../../config/env.js';

export type TicketKind = 'm' | `r:${string}` | 'k';

let processKey: Buffer | null = null;
let cached: { secret: string; key: Buffer } | null = null;

function playKey(): Buffer {
  const secret = env().ECMS_SECRET_KEY;
  if (!secret) return (processKey ??= randomBytes(32));
  if (cached?.secret !== secret) {
    cached = { secret, key: Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'base64'), Buffer.alloc(0), Buffer.from(LEARNING_PLAYBACK.ticketKeyInfo, 'utf8'), 32)) };
  }
  return cached.key;
}

const mac = (sid: string, kind: TicketKind, group: number): Buffer =>
  createHmac('sha256', playKey()).update(`${sid}|${kind}|${group}`, 'utf8').digest().subarray(0, LEARNING_PLAYBACK.ticketBytes);

/** The ticket of one URL of a session (`group` only for keys; -1 otherwise). */
export function playTicket(sid: string, kind: TicketKind, group = -1): string {
  return mac(sid, kind, group).toString('base64url');
}

/** Is `t` the ticket of (sid, kind, group)? */
export function verifyPlayTicket(sid: string, kind: TicketKind, group: number, t: unknown): boolean {
  if (typeof t !== 'string' || t.length > 64 || !/^[A-Za-z0-9_-]+$/.test(t)) return false;
  const got = Buffer.from(t, 'base64url');
  const want = mac(sid, kind, group);
  return got.length === want.length && timingSafeEqual(got, want);
}
