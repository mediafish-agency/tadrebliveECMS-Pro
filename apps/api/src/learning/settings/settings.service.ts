/**
 * «إعدادات التعلّم» (L-A1; docs/PHASE9-LMS-PLAN.md §2.1 lrn_settings, §4.2, D3, §10.1). The singleton `lrn_settings`:
 *   read   LrnSettingsDto — the values + `availability` (the platform's `learning` / `learning.video` lists, the portal
 *          open, the processor addendum's current and accepted versions);
 *   write  any subset; switching ON needs the OWNER's acceptance of the CURRENT LEARNING_PROCESSOR_NOTICE (409
 *          learn_processor_notice_required {current}) and the portal OPEN (409 learn_portal_closed) — D3; the DB check
 *          lrn_settings_notice_chk refuses `enabled` without any acceptance too. One transaction, the row locked, one
 *          audit row `lrn-settings` with the changed fields; a change of `enabled` marks the center's website for the
 *          data refresher (its `learn` catalog appears or disappears);
 *   accept the OWNER only (403 learn_owner_only), the current version only (409 learn_processor_notice_required
 *          {current}); accepting the version already accepted changes nothing.
 * The usage meters: storage from `lrn_media` (stored + reserved), this Cairo month's viewing bytes and transcode minutes
 * from the platform's `learning_usage_daily` (P2's data: 0 in P1), each against its limit through LIMITS_RESOLVER.
 * Phase 10 (B2): the storage meter is THE accounting rule (media/storage-quota.ts storageUsed: a video's original upload
 * excluded, live reservations), against the limit with the storage packs in force (source `addon`).
 */
import {
  DEFAULT_LRN_SETTINGS, LEARNING_PROCESSOR_NOTICE, cairoToday, type LrnSettingsDto, type LrnSettingsValues, type LrnUsageDto,
} from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { sameJson } from '../../cms/center/common.js';
import { markSiteDirtyAfterCommit } from '../../cms/center/dirty.js';
import { ctx, runInTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { pgArray } from '../../modules/billing/sql.js';
import { portalState } from '../../portal/portal-state.js';
import type { Changes } from '../../registry/write/audit.js';
import type { LimitsResolver } from '../contracts.js';
import { learnError } from '../learning-http.js';
import { learningAvailability, loadLrnSettings, type LrnSettingsRow } from '../learning-state.js';
import { storageUsed } from '../media/storage-quota.js';
import { actorId, iso, lrnAudit } from './common.js';
import type { LrnSettingsWriteInput } from './schemas.js';

type Tenant = Pick<TenantRecord, 'id' | 'access'>;

/** The editable values of a row (the defaults when the row is missing). */
export function settingsValues(row: LrnSettingsRow | null): LrnSettingsValues {
  if (!row) return structuredClone(DEFAULT_LRN_SETTINGS) as LrnSettingsValues;
  return {
    enabled: row.enabled, studentSignIn: row.studentSignIn, guardiansCanStudy: row.guardiansCanStudy, allowedStatuses: [...row.allowedStatuses],
    deviceLimit: row.deviceLimit, concurrentStreams: row.concurrentStreams, watermark: row.watermark, keepSourceDays: row.keepSourceDays,
    nativeHls: row.nativeHls, resultsToExams: row.resultsToExams, completionPct: row.completionPct,
  };
}

/** LrnSettingsDto of the center (the row as read, or read now). */
export async function settingsDto(conn: TenantConn, tenant: Tenant, row?: LrnSettingsRow | null): Promise<LrnSettingsDto> {
  const r = row === undefined ? await loadLrnSettings(conn) : row;
  const state = ctx().learning;
  const [availability, portal] = await Promise.all([
    state ? Promise.resolve({ available: state.available, video: state.video }) : learningAvailability(tenant.id),
    portalState(conn, tenant),
  ]);
  return {
    ...settingsValues(r),
    // Phase 9b (V1's hunk): «جودة 1080p» only where protected video is on — every other center's answer keeps P1's bytes
    ...(availability.video ? { video1080p: r?.video1080p ?? false } : {}),
    availability: {
      platform: availability.available, video: availability.video, portalOpen: portal.open,
      processorAddendum: { current: LEARNING_PROCESSOR_NOTICE.version, accepted: r?.processorNoticeVersion ?? null, acceptedAt: iso(r?.processorNoticeAcceptedAt) },
    },
    updatedAt: iso(r?.updatedAt) ?? new Date(0).toISOString(),
  };
}

async function lockedRow(tx: TenantConn): Promise<LrnSettingsRow> {
  await tx.execute(sql`insert into lrn_settings (id) values (1) on conflict (id) do nothing`);
  await tx.execute(sql`select 1 from lrn_settings where id = 1 for update`);
  const row = await loadLrnSettings(tx);
  if (!row) throw learnError('learn_disabled');
  return row;
}

/** PUT LEARNING_PATHS.settings (learning:manage; the caller checked canManageLearning). */
export async function saveLrnSettings(tenant: Tenant, body: LrnSettingsWriteInput): Promise<LrnSettingsDto> {
  return runInTx(async (tx) => {
    const row = await lockedRow(tx);
    // Phase 9b (V1's hunk): «جودة 1080p» is written only where protected video is on
    const video = ctx().learning?.video ?? (await learningAvailability(tenant.id)).video;
    if (body.video1080p !== undefined && !video) throw learnError('learn_video_off');
    const before: LrnSettingsValues = { ...settingsValues(row), ...(video ? { video1080p: row.video1080p } : {}) };
    const next: LrnSettingsValues = { ...before, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) } as LrnSettingsValues;
    if (next.enabled && !row.enabled) {
      if (row.processorNoticeVersion !== LEARNING_PROCESSOR_NOTICE.version) {
        throw learnError('learn_processor_notice_required', { current: LEARNING_PROCESSOR_NOTICE.version });
      }
      if (!(await portalState(tx, tenant)).open) throw learnError('learn_portal_closed');
    }
    const changes: Changes = {};
    for (const [k, v] of Object.entries(next)) {
      const b = (before as unknown as Record<string, unknown>)[k];
      if (!sameJson(b, v)) changes[k] = [b ?? null, v];
    }
    if (!Object.keys(changes).length) return settingsDto(tx, tenant, row);
    await tx.execute(sql`
      update lrn_settings set enabled = ${next.enabled}, student_sign_in = ${next.studentSignIn}, guardians_can_study = ${next.guardiansCanStudy},
        allowed_statuses = ${pgArray(next.allowedStatuses)}::text[], device_limit = ${next.deviceLimit}, concurrent_streams = ${next.concurrentStreams},
        watermark = ${JSON.stringify(next.watermark)}::jsonb, keep_source_days = ${next.keepSourceDays}, native_hls = ${next.nativeHls},
        results_to_exams = ${next.resultsToExams}, completion_pct = ${next.completionPct}, video_1080p = ${next.video1080p ?? row.video1080p},
        updated_at = now(), updated_by = ${actorId()}
      where id = 1`);
    await lrnAudit(tx, 'lrn-settings', 1, 'update', changes);
    if ('enabled' in changes) markSiteDirtyAfterCommit(tenant.id, 'learning');
    return settingsDto(tx, tenant);
  });
}

/** POST LEARNING_PATHS.acceptNotice (learning:manage + the center OWNER). */
export async function acceptProcessorAddendum(tenant: Tenant, version: number, isOwner: boolean): Promise<LrnSettingsDto> {
  if (!isOwner) throw learnError('learn_owner_only');
  if (version !== LEARNING_PROCESSOR_NOTICE.version) throw learnError('learn_processor_notice_required', { current: LEARNING_PROCESSOR_NOTICE.version });
  return runInTx(async (tx) => {
    const row = await lockedRow(tx);
    if (row.processorNoticeVersion === version) return settingsDto(tx, tenant, row);
    await tx.execute(sql`
      update lrn_settings set processor_notice_version = ${version}, processor_notice_accepted_at = now(), processor_notice_accepted_by = ${actorId()},
        updated_at = now(), updated_by = ${actorId()}
      where id = 1`);
    await lrnAudit(tx, 'lrn-settings', 1, 'update', { processorNoticeVersion: [row.processorNoticeVersion ?? null, version] });
    return settingsDto(tx, tenant);
  });
}

/** The first day of the Cairo month of `today` ('YYYY-MM-01'). */
export const cairoMonthStart = (today: string = cairoToday()): string => `${today.slice(0, 7)}-01`;

/** GET LEARNING_PATHS.usage (learning:teach). */
export async function learningUsage(conn: TenantConn, tenantId: number, limits: LimitsResolver): Promise<LrnUsageDto> {
  const month = cairoMonthStart();
  const [storage, platform, all] = await Promise.all([
    storageUsed(conn),
    platformDb().execute(sql`
      select
        (select coalesce(sum(egress_bytes), 0)::bigint from learning_usage_daily where tenant_id = ${tenantId} and day >= ${month}::date) as egress,
        (select coalesce(sum(transcode_seconds), 0)::bigint from learning_usage_daily where tenant_id = ${tenantId} and day >= ${month}::date) as transcode,
        (select count(*)::int from learning_jobs where tenant_id = ${tenantId} and status in ('queued', 'leased')) as queued`),
    limits.all(tenantId),
  ]);
  const s = storage;
  const p = platform.rows[0] as { egress: number | string; transcode: number | string; queued: number };
  return {
    storage: { used: Number(s.used), reserved: Number(s.reserved), limit: all.learningStorageBytes.value, source: all.learningStorageBytes.source },
    bandwidth: { used: Number(p.egress), limit: all.learningBandwidthBytes.value, source: all.learningBandwidthBytes.source },
    transcodeMinutes: { used: Math.ceil(Number(p.transcode) / 60), limit: all.learningTranscodeMinutes.value, source: all.learningTranscodeMinutes.source },
    queue: { items: Number(p.queued), etaSec: null },
  };
}
