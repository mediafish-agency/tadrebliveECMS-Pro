/**
 * The retention job (daily, commerce/jobs.ts; docs/PRIVACY.md §3, docs/SAAS-DESIGN.md §2.1). Rows R1–R13 that the
 * design fixes:
 *  - R1  leads `lost` / `spam`: deleted 24 months after `closed_at` (their activities go with them);
 *  - R4  signups `failed` / `rejected` / `expired`: deleted 90 days after their last change;
 *  - R7  otp_challenges: deleted after 7 days;
 *  - R9  auth_handoffs: deleted 1 day after they expired;
 *  - R13 web_vitals_daily: kept 24 months;
 *  - R30 (Phase 7, P7-B) signups.ad_ctx — the consent and the ad ids kept for the server's conversions: set to NULL
 *        180 days after the signup (TRACKING_CONSENT_MAX_DAYS; the relay stops using it then anyway).
 * `ip_hash` needs no purge: its salt rotates every Cairo day (common/keys.ts). The [owner] proposals R2, R3 and R14 are
 * not implemented until the owner confirms them. Nothing here touches tenants, subscriptions or their events (R10).
 */
import { Injectable } from '@nestjs/common';
import { OTP_LIMITS, TRACKING_CONSENT_MAX_DAYS, addDays, cairoToday } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { platformDb } from '../../db/platform-db.js';
import type { PlatformConn } from '../../db/types.js';

export interface RetentionResult {
  leads: number;
  signups: number;
  otpChallenges: number;
  handoffs: number;
  webVitals: number;
  /** signups whose ad context was cleared (R30) */
  adContexts: number;
  /** copies of merged leads purged (R50) */
  leadsMerged: number;
}

const affected = (r: unknown): number => (r as { rowCount?: number | null }).rowCount ?? 0;

@Injectable()
export class RetentionService {
  async run(now: Date = new Date(), conn: PlatformConn = platformDb()): Promise<RetentionResult> {
    const leads = await conn.execute(sql`delete from leads where status in ('lost', 'spam') and closed_at < ${now}::timestamptz - interval '24 months'`);
    // leads.signup_id is ON DELETE SET NULL: a lead outlives its signup
    const signups = await conn.execute(sql`delete from signups where status in ('failed', 'rejected', 'expired') and updated_at < ${now}::timestamptz - interval '90 days'`);
    const otp = await conn.execute(sql`delete from otp_challenges where created_at < ${now}::timestamptz - make_interval(days => ${OTP_LIMITS.retentionDays})`);
    const handoffs = await conn.execute(sql`delete from auth_handoffs where expires_at < ${now}::timestamptz - interval '1 day'`);
    const vitals = await conn.execute(sql`delete from web_vitals_daily where day < ${addDays(cairoToday(now), -730)}::date`);
    const adCtx = await conn.execute(sql`update signups set ad_ctx = null where ad_ctx is not null and created_at < ${now}::timestamptz - make_interval(days => ${TRACKING_CONSENT_MAX_DAYS})`);
    const merged = await conn.execute(sql`delete from leads_merged where merged_at < ${now}::timestamptz - interval '90 days'`);
    await conn.execute(sql`update lead_activities set ip_hash = null where ip_hash is not null and at < ${now}::timestamptz - interval '2 days'`);
    return {
      leadsMerged: affected(merged),
      leads: affected(leads), signups: affected(signups), otpChallenges: affected(otp), handoffs: affected(handoffs), webVitals: affected(vitals), adContexts: affected(adCtx),
    };
  }
}
