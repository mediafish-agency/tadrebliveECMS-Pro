/**
 * Learning devices and the device limit (L-V1; docs/PHASE9-LMS-PLAN.md §6.4; tenant `lrn_devices`):
 *   - a device is, on the web, the portal REFRESH FAMILY the student signed in with (one sign-in on one browser), in the
 *     app Phase 8's `portal_devices` row — stored only as sha256(`web:<family>` | `app:<public id>`) + a label from the
 *     browser («Chrome على Android», the portal's own) or the app — stored in Arabic, read in the reader's language
 *     (Q1: localizeDeviceLabel — the 409's devices here, the staff's student tab and security page);
 *   - a known device (not released) plays and its `last_seen` moves; a NEW one plays while the student's live devices
 *     (not released, used within LEARNING_PLAYBACK.deviceIdleDays = 60 days) are under `lrn_settings.device_limit`
 *     (default 2, 1–5); otherwise 409 learn_device_limit with the devices' labels and last use (+ a `device_limit`
 *     event). Signing out never frees a slot (sign-out / sign-in on many browsers would bypass the limit): the staff do
 *     («إعادة ضبط الأجهزة», L-A1's student tab: released_at). A released device signing in again takes a slot again.
 *   - staff previews never count (no device).
 */
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { LEARNING_PLAYBACK, localizeDeviceLabel } from '@ecms/shared';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import { deviceLabel as portalDeviceLabel } from '../../portal/auth/device.js';
import { learnError } from '../learning-http.js';
import { all, first } from './sql-util.js';

export interface DeviceRef {
  kind: 'web' | 'app';
  refHash: string;
  label: string;
}

/** The device's label: the portal's own («Chrome على Android», portal/auth/device.ts), or the app's. */
export function deviceLabel(ua: string | undefined | null, app?: { platform: string } | null): string {
  if (app) return app.platform === 'ios' ? 'ECMS Pro · iOS' : 'ECMS Pro · Android';
  return portalDeviceLabel(ua, 'ar') ?? 'متصفح';
}

export const deviceRefHash = (kind: 'web' | 'app', ref: string): string => createHash('sha256').update(`${kind}:${ref}`, 'utf8').digest('hex');

/**
 * The device of a play start: its row id. 409 learn_device_limit (details `{limit, devices: [{label, lastSeen}]}`) for
 * a new device past the limit — `onRefused` records the event first.
 */
export async function claimDevice(conn: TenantConn, studentId: number, d: DeviceRef, limit: number, onRefused: () => Promise<void>): Promise<number> {
  const known = await first<{ id: number; released: boolean }>(conn, sql`select id, released_at is not null as released from lrn_devices
    where student_id = ${studentId} and kind = ${d.kind} and ref_hash = ${d.refHash}`);
  if (known && !known.released) {
    await conn.execute(sql`update lrn_devices set last_seen = now(), label = ${d.label} where id = ${known.id}`);
    return Number(known.id);
  }
  // the student's lock: two first plays on two new devices at once cannot both take the last slot
  await conn.execute(sql`select pg_advisory_xact_lock(hashtext('lrn_devices:' || ${studentId}::text))`);
  const live = await all<{ id: number; label: string | null; lastSeen: string }>(conn, sql`select id, label, last_seen as "lastSeen" from lrn_devices
    where student_id = ${studentId} and released_at is null and last_seen > now() - make_interval(days => ${LEARNING_PLAYBACK.deviceIdleDays})
      and not (kind = ${d.kind} and ref_hash = ${d.refHash})
    order by last_seen desc`);
  if (live.length >= limit) {
    await onRefused();
    const lang = maybeCtx()?.lang ?? 'ar';
    throw learnError('learn_device_limit', { limit, devices: live.map((x) => ({ label: localizeDeviceLabel(x.label, lang) ?? '', lastSeen: new Date(x.lastSeen).toISOString() })) });
  }
  if (known) {
    await conn.execute(sql`update lrn_devices set released_at = null, released_by = null, last_seen = now(), label = ${d.label} where id = ${known.id}`);
    return Number(known.id);
  }
  const [row] = await all<{ id: number }>(conn, sql`insert into lrn_devices (student_id, kind, ref_hash, label) values (${studentId}, ${d.kind}, ${d.refHash}, ${d.label})
    on conflict (student_id, kind, ref_hash) do update set last_seen = now(), released_at = null, label = excluded.label returning id`);
  return Number(row!.id);
}
