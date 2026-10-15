/**
 * OWNER: M1. The four «واتساب للأعمال» notifications (shared notifications.ts NOTIF_KINDS whatsapp.*, params WaNotifParams):
 * ONE per event (never per message), to the center owner and the `whatsapp:manage` holders (never a teacher-limited
 * user), linking the settings section. Delivered with the existing one-statement delivery (deliver.ts) + the live hub,
 * outside any business transaction, idempotent through a dedupe key, best-effort (a failure is logged, never thrown).
 *   whatsapp.paused             once per pause (dedupe `wa-paused:<reason>:<paused_at>`)
 *   whatsapp.template_rejected  once per rejection / category change of a template (dedupe per template + Meta event)
 *   whatsapp.cap_reached        once per Cairo day
 *   whatsapp.quality_low        once per Cairo day and rating
 */
import { Logger } from '@nestjs/common';
import { WA_SETTINGS_SECTION, type NotifParams, type WaNotifParams } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { publish } from '../../modules/notifications/bus.js';
import { deliver } from '../../modules/notifications/deliver.js';

const log = new Logger('WaNotify');

export const WA_SETTINGS_LINK = `/settings/center/${WA_SETTINGS_SECTION}`;

export type WaNotifKind = keyof WaNotifParams;

/** Deliver one whatsapp.* notification (see the file comment). Resolves the number of receipts created. */
export async function waNotify<K extends WaNotifKind>(conn: TenantConn, tenantId: number, kind: K, params: WaNotifParams[K], dedupeKey: string): Promise<number> {
  try {
    const d = await deliver(conn, {
      kind, params: params as unknown as NotifParams, link: WA_SETTINGS_LINK, ref: { whatsapp: kind }, dedupeKey,
      audience: { perms: ['whatsapp:manage'], excludeTeacherLimited: true, excludeActor: false },
    }, null);
    publish(tenantId, d);
    return d.length;
  } catch (e) {
    log.warn({ msg: 'whatsapp notification not delivered', kind, err: e instanceof Error ? e.message.split('\n')[0] : String(e) });
    return 0;
  }
}
