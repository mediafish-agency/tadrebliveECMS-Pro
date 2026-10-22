/**
 * Is «التعلّم» on for this center? (p9-0, the lead's; docs/CONTRACTS.md «Phase 9 — step 0»; @ecms/shared
 * learning/availability.ts)
 *   available = the platform setting `learning` lists the center (learningAvailableFor);
 *   video     = available and `learning.video` lists it too (protected video, P2);
 *   enabled   = available and `lrn_settings.enabled` (which needs the owner's processor addendum: a DB check);
 *   open      = enabled and the portal OPEN (portal-state.ts: available + enabled + not billing_only) — learners see it.
 * Read per boot and per gated request. Phase 9b (item 6, video-core): the PLATFORM setting `learning` is cached in this
 * process LEARNING_SETTING_CACHE_MS (60 s) like Phase 8's `apps` (auth/apps-state.ts) — every portal call (the guard's
 * study scope), every learning route and the worker's calls read it — and the console's save drops the cache at once
 * (platform/settings/platform-settings.service.ts → invalidateLearningSetting()): unlisting a center reaches the saving
 * process immediately and any other within a minute. Fail-closed: a read error reads as "not available" and is NOT
 * cached (the next call reads again). The center's own `lrn_settings` row is never cached. Under the test runner
 * (VITEST) the cache starts OFF — the existing specs write the row directly (putSetting / SQL) and read it back at once;
 * a spec turns it on with setLearningSettingCacheMsForTests().
 */
import { DEFAULT_PLATFORM_SETTINGS, learningAvailableFor, learningVideoFor, type LearningBootFlags, type LearningPlatformSetting } from '@ecms/shared';
import { eq } from 'drizzle-orm';
import { getSetting } from '../commerce/settings/platform-settings.js';
import { platformDb } from '../db/platform-db.js';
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

/** How long this process reuses the platform setting `learning` (item 6; 0 = read every time). */
export const LEARNING_SETTING_CACHE_MS = 60_000;
let cacheMs = process.env['VITEST'] ? 0 : LEARNING_SETTING_CACHE_MS;
let cached: { at: number; value: LearningPlatformSetting } | null = null;
let inflight: Promise<LearningPlatformSetting> | null = null;

/**
 * The platform setting `learning` (cached LEARNING_SETTING_CACHE_MS; one read in flight at a time). Throws on a read
 * error (callers are fail-closed) — an error is never cached.
 */
export async function learningSetting(): Promise<LearningPlatformSetting> {
  if (cached && cacheMs > 0 && Date.now() - cached.at < cacheMs) return cached.value;
  inflight ??= getSetting('learning', platformDb())
    .then((value) => {
      const v = value as LearningPlatformSetting;
      if (cacheMs > 0) cached = { at: Date.now(), value: v };
      return v;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Drop the cached value (the console saved `learning`; tests). */
export function invalidateLearningSetting(): void {
  cached = null;
}

/** Tests only: the cache's life (ms; 0 = off) — the cache is dropped too. */
export function setLearningSettingCacheMsForTests(ms: number): void {
  cacheMs = ms;
  cached = null;
}

/** The default (nothing listed): what a failed read means. */
export const LEARNING_SETTING_OFF: LearningPlatformSetting = DEFAULT_PLATFORM_SETTINGS.learning as LearningPlatformSetting;

/** The platform's availability of learning for a center (the cached setting; both false on any failure). */
export async function learningAvailability(tenantId: number): Promise<LearningAvailability> {
  try {
    const s = await learningSetting();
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
