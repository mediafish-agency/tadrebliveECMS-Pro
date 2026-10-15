/**
 * Is WhatsApp Business on for this center? (wa-0, the lead's; docs/CONTRACTS.md «Phase 5 — step 0 wa-0»)
 *   available = the platform made it available to the center (platform setting `whatsapp`, whatsappAvailableFor);
 *   active    = available + the processor notice accepted (any version: P decides whether a new one asks again) +
 *               `enabled` + not paused;
 *   chat      = available + the notice + `enabled` + `chat_enabled` (it stays on while paused: reading, assigning);
 *   kinds[k]  = `api` while active and the kind's ARABIC template is APPROVED (any set version: an approved older set
 *               keeps sending until the new one is approved), else `link`.
 * The daily cap is NOT in the flags (M2's send answers 409 wa_use_link once it is reached; the web falls back to wa.me).
 * Read per boot and per gated request (nothing cached: removing a center from the platform setting takes effect on the
 * next call). Fail-closed: any read error, or a missing row, is "not available".
 */
import { WA_SEND_KINDS, waAllLink, whatsappAvailableFor, type WaBootFlags, type WaSendKind, type WaSendMode } from '@ecms/shared';
import { and, eq } from 'drizzle-orm';
import { getSetting } from '../commerce/settings/platform-settings.js';
import { waSettings, waTemplates } from '../db/tenant.schema.js';
import type { TenantConn, TenantRecord } from '../db/types.js';

export type WaSettingsRow = typeof waSettings.$inferSelect;

export interface WaState {
  available: boolean;
  active: boolean;
  paused: boolean;
  chat: boolean;
  kinds: Record<WaSendKind, WaSendMode>;
  /** null when not available (never read) or missing */
  settings: WaSettingsRow | null;
}

const OFF: WaState = { available: false, active: false, paused: false, chat: false, kinds: waAllLink(), settings: null };

/** The center's wa_settings row (the singleton), or null. */
export async function loadWaSettings(conn: TenantConn): Promise<WaSettingsRow | null> {
  const [row] = await conn.select().from(waSettings).where(eq(waSettings.id, 1)).limit(1);
  return row ?? null;
}

/** Is the platform's `whatsapp` setting listing this center (one platform read; false on any failure)? */
export async function waAvailable(tenantId: number): Promise<boolean> {
  try {
    return whatsappAvailableFor(await getSetting('whatsapp'), tenantId);
  } catch {
    return false;
  }
}

/** The state of a center (see the module comment). Never throws. `withKinds: false` skips the templates read (the gate). */
export async function waState(conn: TenantConn, tenant: Pick<TenantRecord, 'id'>, opts: { withKinds?: boolean } = {}): Promise<WaState> {
  try {
    if (!(await waAvailable(tenant.id))) return { ...OFF, kinds: waAllLink() };
    const settings = await loadWaSettings(conn);
    if (!settings) return { ...OFF, available: true, kinds: waAllLink() };
    const on = settings.enabled && settings.noticeVersion !== null;
    const paused = on && settings.pausedReason !== null;
    const active = on && !paused;
    const kinds = waAllLink();
    if (active && opts.withKinds !== false) {
      const approved = await conn.selectDistinct({ kind: waTemplates.kind }).from(waTemplates)
        .where(and(eq(waTemplates.language, 'ar'), eq(waTemplates.status, 'approved')));
      for (const { kind } of approved) if ((WA_SEND_KINDS as readonly string[]).includes(kind)) kinds[kind as WaSendKind] = 'api';
    }
    return { available: true, active, paused, chat: on && settings.chatEnabled, kinds, settings };
  } catch {
    return { ...OFF, kinds: waAllLink() };
  }
}

/** BootResponse.whatsapp: absent (undefined) while not available. */
export function waBootFlags(s: WaState): WaBootFlags | undefined {
  if (!s.available) return undefined;
  return { available: true, active: s.active, paused: s.paused, chat: s.chat, kinds: s.kinds };
}
