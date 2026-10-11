/**
 * Is the portal open for this center? (p4-0, the lead's; docs/CONTRACTS.md «Phase 4 (portal) — step 0 p4-0»)
 *   available = the platform made it available to the center (platform setting `portal`, portalAvailableFor);
 *   enabled   = available and the center switched it on (`portal_settings.enabled`, which needs the processor notice);
 *   open      = enabled and the center is not `billing_only` (a locked center's portal is closed like its app).
 * Read on every portal request (nothing cached: switching the portal off takes effect on the next call). Fail-closed:
 * a read error, or a missing row, is "closed".
 */
import { portalAvailableFor } from '@ecms/shared';
import { eq } from 'drizzle-orm';
import { accessModeOf } from '../auth/subscription-access.js';
import { getSetting } from '../commerce/settings/platform-settings.js';
import { portalSettings } from '../db/tenant.schema.js';
import type { TenantConn, TenantRecord } from '../db/types.js';
import type { PortalSettingsRow } from './contracts.js';

export interface PortalState {
  available: boolean;
  enabled: boolean;
  open: boolean;
  /** null when not available (never read) or missing */
  settings: PortalSettingsRow | null;
}

const CLOSED: PortalState = { available: false, enabled: false, open: false, settings: null };

/** The center's portal_settings row (the singleton), or null. */
export async function loadPortalSettings(conn: TenantConn): Promise<PortalSettingsRow | null> {
  const [row] = await conn.select().from(portalSettings).where(eq(portalSettings.id, 1)).limit(1);
  return row ?? null;
}

/** The portal's state for a center (see the module comment). Never throws: any failure reads as closed. */
export async function portalState(conn: TenantConn, tenant: Pick<TenantRecord, 'id' | 'access'>): Promise<PortalState> {
  try {
    const available = portalAvailableFor(await getSetting('portal'), tenant.id);
    if (!available) return CLOSED;
    const settings = await loadPortalSettings(conn);
    const enabled = settings?.enabled === true;
    return { available, enabled, open: enabled && accessModeOf(tenant) !== 'billing_only', settings };
  } catch {
    return CLOSED;
  }
}
