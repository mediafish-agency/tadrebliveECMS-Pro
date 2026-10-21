/**
 * Is «التعلّم» on for this center? (p9-0, the lead's; docs/CONTRACTS.md «Phase 9 — step 0»; @ecms/shared
 * learning/availability.ts)
 *   available = the platform setting `learning` lists the center (learningAvailableFor);
 *   video     = available and `learning.video` lists it too (protected video, P2);
 *   enabled   = available and `lrn_settings.enabled` (which needs the owner's processor addendum: a DB check);
 *   open      = enabled and the portal OPEN (portal-state.ts: available + enabled + not billing_only) — learners see it.
 * Read per boot and per gated request (nothing cached: removing a center from the platform setting takes effect on the
 * next call). Fail-closed: any read error, or a missing row, is "not available" / "closed".
 */
import { learningAvailableFor, learningVideoFor, type LearningBootFlags, type LearningPlatformSetting } from '@ecms/shared';
import { eq } from 'drizzle-orm';
import { getSetting } from '../commerce/settings/platform-settings.js';
import { lrnSettings } from '../db/tenant.schema.js';
import type { TenantConn, TenantRecord } from '../db/types.js';
import { portalState, type PortalState } from '../portal/portal-state.js';

export type LrnSettingsRow = typeof lrnSettings.$inferSelect;

export interface LearningAvailability {
  available: boolean;
  video: boolean;
}

export interface LearningState extends LearningAvailability {
  enabled: boolean;
  open: boolean;
  /** null when not available (never read) or missing */
  settings: LrnSettingsRow | null;
  /** the portal's state as read for this decision (null when not available: never read) */
  portal: PortalState | null;
}

const OFF: LearningState = { available: false, video: false, enabled: false, open: false, settings: null, portal: null };

/** The platform's availability of learning for a center (ONE platform read; both false on any failure). */
export async function learningAvailability(tenantId: number): Promise<LearningAvailability> {
  try {
    const s = (await getSetting('learning')) as LearningPlatformSetting;
    return { available: learningAvailableFor(s, tenantId), video: learningVideoFor(s, tenantId) };
  } catch {
    return { available: false, video: false };
  }
}

/** The center's lrn_settings row (the singleton), or null. */
export async function loadLrnSettings(conn: TenantConn): Promise<LrnSettingsRow | null> {
  const [row] = await conn.select().from(lrnSettings).where(eq(lrnSettings.id, 1)).limit(1);
  return row ?? null;
}

/** The state of a center (see the module comment). Never throws. */
export async function learningState(conn: TenantConn, tenant: Pick<TenantRecord, 'id' | 'access'>): Promise<LearningState> {
  try {
    const a = await learningAvailability(tenant.id);
    if (!a.available) return OFF;
    const settings = await loadLrnSettings(conn);
    const enabled = settings?.enabled === true;
    const portal = enabled ? await portalState(conn, tenant) : null;
    return { ...a, enabled, open: enabled && portal?.open === true, settings, portal };
  } catch {
    return OFF;
  }
}

/** BootResponse.learning: absent (undefined) while not available, so the boot is byte for byte the one before Phase 9. */
export function learningBootFlags(s: LearningState): LearningBootFlags | undefined {
  if (!s.available) return undefined;
  return { available: true, video: s.video, app: s.open };
}
