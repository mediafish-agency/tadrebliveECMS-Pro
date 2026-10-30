/**
 * Platform settings and secrets from /admin/settings (docs/SAAS-DESIGN.md §2.1 `platform_settings` / `platform_secrets`,
 * §5.6 «الإعدادات»; owner only: settings:platform, secrets:manage).
 *
 * Settings: one jsonb row per key, validated with the key's zod schema (platform-settings.ts) on every write; a missing
 * or invalid row reads as its default. Writes carry the version the editor loaded (409 setting_stale otherwise), bump
 * it, are audited with `{field: [old, new]}` (settings hold no secret: ecms_site_ro reads this table), and bump the
 * platform site epoch in the same transaction when the marketing site renders the key (SITE_SETTING_KEYS). Saving
 * `portal` (Phase 4) marks, after the commit, the published center sites whose portal availability changed: their
 * header link «بوابة أولياء الأمور» (CenterSitePayload.portalOpen) follows within the refresher's minute. Saving `learning`
 * so that the plans take «التعلّم» from a center («حسب الباقة» switched on) gives that center a notice period in the same
 * transaction (learning-flip.ts: its grace ≥ 14 days, a trial until its end — the second Phase 10 review, F2).
 *
 * Secrets are write-only: sealed with the secret box (AES-256-GCM, AAD `ecms:platform-secret:<key>`), never returned,
 * never logged, never in an error or an audit row; the API only says whether a value is set. From /admin only the
 * analytics keys (ADMIN_SETTABLE_SECRET_KEYS); the Odoo ones come from the CLI over stdin.
 */
import { Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import {
  ADMIN_SETTABLE_SECRET_KEYS, DEFAULT_PLATFORM_SETTINGS, EDITABLE_PLATFORM_SETTING_KEYS, PLATFORM_SECRET_KEYS, PLATFORM_SETTINGS_SCHEMAS,
  PLATFORM_SETTING_KEYS, learningAvailableFor, parsePlatformSetting, portalAvailableFor, type LearningPlatformSetting,
  type PlatformSecretKey, type PortalPlatformSetting, type PlatformSecretStatus, type PlatformSettingDto, type PlatformSettingKey, type PlatformSettings,
} from '@ecms/shared';
import { z } from 'zod';
import { invalidateRelayConfig } from '../../commerce/analytics/relay.js';
import { invalidateAppsSetting } from '../../auth/apps-state.js';
import { invalidateDesktopReleaseSetting } from '../../auth/desktop-state.js';
import { tenantsEntitlements } from '../../core/limits/limits.js';
import { invalidateLearningSetting } from '../../learning/learning-state.js';
import { platformSecretAad, secretBox } from '../../core/crypto/secret-box.js';
import { apiError } from '../../core/http/errors.js';
import { findPgError } from '../../core/http/error-mapping.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { assertCan, currentUser, pconn, runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { markSiteDirtyAfterCommit } from '../../cms/center/dirty.js';
import { platformSecrets, platformSettings, sitePublications } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { diffChanges } from '../../registry/write/audit.js';
import { consoleAudit } from '../admin-actions/console-audit.js';
import { applyBillingModeSwitch, assertBillingModeSwitch, assertBillingWrite, billingEnableChecked, billingModeGiven } from './billing-rule.js';
import { grantFlipGrace } from './learning-flip.js';
import { bumpPlatformSiteEpoch } from './site-epoch.js';

export const SETTINGS_PERM = 'settings:platform';
export const SECRETS_PERM = 'secrets:manage';

/** Keys the marketing site renders (site-kit SiteSettingsView: brand, signup mode, lifecycle timers, analytics → collect). */
export const SITE_SETTING_KEYS: ReadonlySet<PlatformSettingKey> = new Set<PlatformSettingKey>(['brand', 'signup', 'lifecycle', 'analytics']);

const MAX_SECRET_LEN = 1024;

export const settingsErrors = {
  notFound: () => apiError(404, 'setting_not_found', { ar: 'هذا الإعداد غير موجود', en: 'Unknown setting' }),
  readOnly: () => apiError(403, 'setting_read_only', { ar: 'هذا الإعداد للقراءة فقط', en: 'This setting is read-only' }),
  stale: (version: number) =>
    apiError(409, 'setting_stale', { ar: 'عدّل مستخدم آخر هذا الإعداد بعد فتحه. حدّث الصفحة ثم أعد التعديل.', en: 'Someone else changed this setting; reload and try again' }, { version }),
  secretNotFound: () => apiError(404, 'secret_not_found', { ar: 'هذا المفتاح السري غير موجود', en: 'Unknown secret' }),
  secretCliOnly: () =>
    apiError(403, 'secret_cli_only', { ar: 'يُضبط هذا المفتاح من سطر الأوامر على الخادم فقط', en: 'This secret is set from the server command line only' }),
  serverKeyMissing: () =>
    apiError(503, 'secret_server_key_missing', { ar: 'مفتاح التشفير غير مضبوط على الخادم، ولا يمكن حفظ المفاتيح السرية', en: 'The server encryption key is not configured' }),
};

const isSettingKey = (k: string): k is PlatformSettingKey => (PLATFORM_SETTING_KEYS as readonly string[]).includes(k);
const isSecretKey = (k: string): k is PlatformSecretKey => (PLATFORM_SECRET_KEYS as readonly string[]).includes(k);

/**
 * PUT body of a key: `{value, version}` with `value` checked by the key's schema (422 `validation`, issues `value.…`).
 * `billing` also takes `force` (cart payments, B4: a cart → invoice switch while attempts are live cancels them).
 */
const putSchemaFor = (key: PlatformSettingKey) => key === 'billing'
  ? z.object({ value: PLATFORM_SETTINGS_SCHEMAS[key], version: z.number().int().min(0), force: z.boolean().optional() }).strict()
  : z.object({ value: PLATFORM_SETTINGS_SCHEMAS[key], version: z.number().int().min(0) }).strict();

/** PUT API.platform.secret(key): printable ASCII without spaces (API secrets and access tokens). */
export const PlatformSecretWriteSchema = z.object({ value: z.string().trim().min(8).max(MAX_SECRET_LEN).regex(/^[\x21-\x7e]+$/, 'secret_format') }).strict();

/** `{field: [old, new]}` of a settings change (a scalar value — `enforcement` — is `{value: [old, new]}`). */
function settingChanges(prev: unknown, next: unknown): Record<string, unknown> {
  const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  return isObj(prev) && isObj(next) ? diffChanges(prev, next) : diffChanges({ value: prev ?? null }, { value: next });
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The published center sites whose portal availability differs between `before` and `after`: a dirty mark each, after the commit. */
async function markPortalSites(tx: PlatformConn, before: PortalPlatformSetting, after: PortalPlatformSetting): Promise<void> {
  const published = await tx.select({ id: sitePublications.tenantId }).from(sitePublications).where(eq(sitePublications.published, true));
  for (const { id } of published) if (portalAvailableFor(before, id) !== portalAvailableFor(after, id)) markSiteDirtyAfterCommit(id, 'portal');
}

/**
 * Phase 9 (p9-int): the published center sites whose «التعلّم» availability differs between `before` and `after` — a
 * dirty mark each, after the commit (the snapshot's `learn` catalog, cms/center/public-learn.ts, follows like the
 * portal's header link). Phase 10 (B2): availability is THE rule (learning-state.ts): when either side goes by plan
 * (`byPlan` — switching «حسب الباقة» itself is such an edge), the published centers' entitlements are read in ONE query
 * (core/limits tenantsEntitlements, in this transaction) and each side is decided with them; otherwise nothing is read.
 */
async function markLearningSites(tx: PlatformConn, before: LearningPlatformSetting, after: LearningPlatformSetting): Promise<void> {
  const published = await tx.select({ id: sitePublications.tenantId }).from(sitePublications).where(eq(sitePublications.published, true));
  const ents = before.byPlan || after.byPlan ? await tenantsEntitlements(published.map((p) => p.id), tx) : null;
  for (const { id } of published) {
    const ent = ents?.get(id) ?? null;
    if (learningAvailableFor(before, id, ent) !== learningAvailableFor(after, id, ent)) markSiteDirtyAfterCommit(id, 'learning');
  }
}

@Injectable()
export class PlatformSettingsService {
  async get(key: string): Promise<PlatformSettingDto> {
    assertCan(SETTINGS_PERM);
    if (!isSettingKey(key)) throw settingsErrors.notFound();
    const [row] = await pconn().select().from(platformSettings).where(eq(platformSettings.key, key)).limit(1);
    const value = (row ? parsePlatformSetting(key, row.value) : null) ?? this.defaultOf(key);
    return { key, value, version: row?.version ?? 0, updatedAt: row?.updatedAt.toISOString() ?? null };
  }

  async put(key: string, body: unknown): Promise<PlatformSettingDto> {
    assertCan(SETTINGS_PERM);
    if (!isSettingKey(key)) throw settingsErrors.notFound();
    if (!(EDITABLE_PLATFORM_SETTING_KEYS as readonly string[]).includes(key)) throw settingsErrors.readOnly();
    const { value, version, force } = new ZodPipe(putSchemaFor(key)).transform(body) as { value: PlatformSettings[typeof key]; version: number; force?: boolean };
    const user = currentUser();
    // `billing` (B1, billing-rule.ts): testTenantIds owner-only; enabling in production needs the readiness checklist,
    // which calls Odoo — so it runs here, before the transaction opens; so does the mode switch's precheck (B4)
    let billingChecked = false;
    let modeChecked = false;
    // a `billing` body without `mode` keeps the stored mode (the schema's default would read it as `invoice`)
    const keepMode = key === 'billing' && !billingModeGiven(body);
    if (key === 'billing') {
      const [stored] = await pconn().select().from(platformSettings).where(eq(platformSettings.key, key)).limit(1);
      const prev = (stored ? parsePlatformSetting('billing', stored.value) : null) ?? DEFAULT_PLATFORM_SETTINGS.billing;
      if (keepMode) (value as PlatformSettings['billing']).mode = prev.mode;
      billingChecked = await assertBillingWrite(prev, value as PlatformSettings['billing'], user);
      modeChecked = await assertBillingModeSwitch(prev, value as PlatformSettings['billing'], { force: force === true });
    }
    const out = await runInPlatformTx(async (tx) => {
      const [cur] = await tx.select().from(platformSettings).where(eq(platformSettings.key, key)).for('update');
      const curVersion = cur?.version ?? 0;
      if (version !== curVersion) throw settingsErrors.stale(curVersion);
      const before = cur ? (parsePlatformSetting(key, cur.value) ?? cur.value) : this.defaultOf(key);
      if (keepMode) (value as PlatformSettings['billing']).mode = (before as PlatformSettings['billing']).mode;
      if (key === 'billing' && !billingEnableChecked(before as PlatformSettings['billing'], value as PlatformSettings['billing'], billingChecked)) throw settingsErrors.stale(curVersion);
      // the mode switch was prechecked for THIS change: a mode that moved meanwhile is stale too
      if (key === 'billing' && (before as PlatformSettings['billing']).mode !== (value as PlatformSettings['billing']).mode && !modeChecked) throw settingsErrors.stale(curVersion);
      // both sides come out of the key's schema, so their keys are in the same order (jsonb reorders the stored ones)
      if (cur && sameJson(before, value)) return { key, value, version: curVersion, updatedAt: cur.updatedAt.toISOString() };
      const [saved] = cur
        ? await tx.update(platformSettings).set({ value, version: sql`${platformSettings.version} + 1`, updatedAt: sql`now()`, updatedBy: user.id })
          .where(eq(platformSettings.key, key)).returning()
        : await tx.insert(platformSettings).values({ key, value, version: 1, updatedBy: user.id }).returning();
      await consoleAudit(tx, 'settings.updated', { key, version: saved!.version, changes: settingChanges(before, value) });
      // cart payments (B4): the mode switch's voids, in this transaction (rolled back with it on a refusal)
      if (key === 'billing') {
        await applyBillingModeSwitch(tx, before as PlatformSettings['billing'], value as PlatformSettings['billing'], { force: force === true, actor: `admin:${user.id}` });
      }
      if (SITE_SETTING_KEYS.has(key)) await bumpPlatformSiteEpoch(tx);
      if (key === 'portal') await markPortalSites(tx, before as PortalPlatformSetting, value as PortalPlatformSetting);
      if (key === 'learning') {
        // the second Phase 10 review: «حسب الباقة» never cuts a center with no notice — the centers it takes «التعلّم» from
        // get a grace (14 days at least; a trial until its end) in this transaction, BEFORE the sites are weighed
        await grantFlipGrace(tx, before as LearningPlatformSetting, value as LearningPlatformSetting, user.id);
        await markLearningSites(tx, before as LearningPlatformSetting, value as LearningPlatformSetting);
      }
      return { key, value, version: saved!.version, updatedAt: saved!.updatedAt.toISOString() };
    }).catch((e: unknown) => {
      // two first writes of a key that has no row yet: the loser hits the primary key
      if (findPgError(e)?.code === '23505') throw settingsErrors.stale(1);
      throw e;
    });
    // P7-Q: the server relay reads the new ids / switches at its next event (not up to a minute later)
    if (key === 'analytics') invalidateRelayConfig();
    // Phase 8: the app's gate and live checks read `apps` at once in this process (others within their 60 s cache)
    if (key === 'apps') invalidateAppsSetting();
    if (key === 'desktop_release') invalidateDesktopReleaseSetting();
    // Phase 9b (item 6): «التعلّم»'s availability, video list and worker controls at once in this process (others ≤ 60 s)
    if (key === 'learning') invalidateLearningSetting();
    return out;
  }

  /** GET API.platform.secrets: whether each secret is set, never its value. */
  async secrets(): Promise<PlatformSecretStatus[]> {
    assertCan(SECRETS_PERM);
    const rows = await pconn().select({ key: platformSecrets.key, updatedAt: platformSecrets.updatedAt }).from(platformSecrets);
    const byKey = new Map(rows.map((r) => [r.key, r.updatedAt]));
    return PLATFORM_SECRET_KEYS.map((key) => ({ key, set: byKey.has(key), updatedAt: byKey.get(key)?.toISOString() ?? null }));
  }

  /** PUT API.platform.secret(key): seal and store; answers the status only. */
  async putSecret(key: string, body: unknown): Promise<PlatformSecretStatus> {
    assertCan(SECRETS_PERM);
    if (!isSecretKey(key)) throw settingsErrors.secretNotFound();
    if (!(ADMIN_SETTABLE_SECRET_KEYS as readonly string[]).includes(key)) throw settingsErrors.secretCliOnly();
    const { value } = new ZodPipe(PlatformSecretWriteSchema).transform(body);
    const box = secretBox();
    if (!box.ready) throw settingsErrors.serverKeyMissing();
    const sealed = box.seal(value, platformSecretAad(key));
    const user = currentUser();
    const status = await runInPlatformTx(async (tx) => {
      const [row] = await tx.insert(platformSecrets).values({ key, sealed, kid: box.currentKid, updatedBy: user.id })
        .onConflictDoUpdate({ target: platformSecrets.key, set: { sealed, kid: box.currentKid, updatedAt: sql`now()`, updatedBy: user.id } })
        .returning({ updatedAt: platformSecrets.updatedAt });
      await consoleAudit(tx, 'secret.set', { key, kid: box.currentKid });
      return { key, set: true, updatedAt: row!.updatedAt.toISOString() };
    });
    // P7-Q: a vendor's API secret / token reaches the relay at its next event
    if (key === 'ga4.api_secret' || key === 'meta.capi_token' || key === 'tiktok.events_token') invalidateRelayConfig();
    return status;
  }

  private defaultOf<K extends PlatformSettingKey>(key: K): PlatformSettings[K] {
    if (key === 'founding_cutoff') throw settingsErrors.notFound(); // written once by 0002; no default
    return DEFAULT_PLATFORM_SETTINGS[key as Exclude<K, 'founding_cutoff'>] as unknown as PlatformSettings[K];
  }
}
