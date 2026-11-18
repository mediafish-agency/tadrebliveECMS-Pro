/**
 * The LMS daily pass of a center, run by the monthly-billing job right after its daily notifications, on the job's
 * own short-lived pool (registerDailyCenterHook). Database work only, then a wake-up:
 *   - safety net: queue every (student, month) from max(syncFromMonth, last month) on where the settled installments
 *     and the rows disagree (a settled month without a wanted row, a wanted row without a settled month, or an
 *     untouched row whose source group moved to another grade / subject);
 *   - re-arm: rows whose LMS side still differs from the month and have no next attempt (also while disabled);
 *   - lms.mapping_missing: grades with active monthly plans but no mapping for (grade, subject) this month — and next
 *     month from the 20th;
 *   - lms_events retention (LMS_TIMING.eventsRetentionDays), in batches.
 * Best-effort: every step logs its own failure. A center whose access is `billing_only` («اشتراك المركز» locked / ended,
 * docs/SAAS-DESIGN.md §4.3) gets what a disabled integration gets: retention and the revocation re-arm only.
 */
import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { LMS_TIMING, firstOfMonth, shiftMonth, type L } from '@ecms/shared';
import { skipsCenterJobs } from '../../auth/subscription-access.js';
import type { TenantConn, TenantDb, TenantRecord } from '../../db/types.js';
import { rows } from '../billing/sql.js';
import { notifyMappingMissing } from './lms-notify.js';
import { heldSql } from './lms-runtime.js';
import { loadSettings } from './lms-settings.js';
import { lmsWake } from './lms-wake.js';

const log = new Logger('LmsDaily');
const PURGE_BATCH = 5000;
const PURGE_MAX_BATCHES = 100;

export interface LmsDailyResult {
  queued: number;
  /** rows given a next attempt again */
  rearmed: number;
  mappingMissing: number;
  purged: number;
}

export async function lmsDaily(db: TenantDb | TenantConn, tenant: TenantRecord, asOf: string): Promise<LmsDailyResult> {
  const conn = db as TenantConn;
  const out: LmsDailyResult = { queued: 0, rearmed: 0, mappingMissing: 0, purged: 0 };
  const step = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      log.warn(`lms daily (${tenant.slug}) ${name}: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
    }
  };

  await step('retention', async () => {
    for (let i = 0; i < PURGE_MAX_BATCHES; i++) {
      const r = await conn.execute(sql`
        delete from lms_events where id in (select id from lms_events where at < now() - make_interval(days => ${LMS_TIMING.eventsRetentionDays})
          order by id limit ${PURGE_BATCH})`);
      out.purged += r.rowCount ?? 0;
      if ((r.rowCount ?? 0) < PURGE_BATCH) break;
    }
  });

  const s = await loadSettings(conn);
  if (s.instanceId == null) return out;
  const scope = { environment: s.environment, instanceId: s.instanceId };
  // the sync proper runs only while enabled and the center is not locked / ended (revocations always)
  const working = s.enabled && !skipsCenterJobs(tenant);

  // re-arm every row whose LMS side still differs from the month and that has no next attempt (a lost timer, an old
  // version, a restart): a remove / suspend / unsuspend / re-create to do, or a write in doubt (a create only within
  // the 20 h it may be resent automatically). Also while disabled: revocations must still happen.
  await step('re-arm', async () => {
    const r = await conn.execute(sql`
      update lms_subscriptions r set next_attempt_at = now(), updated_at = now()
      where r.environment = ${scope.environment} and r.instance_id = ${scope.instanceId} and r.next_attempt_at is null
        and (r.locked_until is null or r.locked_until < now()) and r.status <> 'failed'
        and ((r.in_doubt and r.op is not null and (r.op <> 'create' or r.doubt_since > now() - make_interval(hours => ${LMS_TIMING.inDoubtConfirmHours})))
          or (not r.in_doubt and ((not r.desired and r.status in ('active', 'removing'))
            or (r.desired and r.status = 'active' and r.subscription_id is not null and ${heldSql('r')})
            or (r.desired and r.status in ('suspended', 'removing', 'removed') and ${working}))))`);
    out.rearmed = r.rowCount ?? 0;
  });
  if (!working) {
    lmsWake(tenant);
    return out;
  }
  const thisMonth = firstOfMonth(asOf)!;
  const from = [s.syncFromMonth ?? thisMonth, shiftMonth(thisMonth, -1)].sort().at(-1)!;

  await step('safety net', async () => {
    const r = await conn.execute(sql`
      insert into lms_queue (student_id, period_month, due_at)
      select student_id, period_month, now() from (
        select i.student_id, i.period_month from installments i
        where i.kind = 'monthly' and i.period_month >= ${from}::date and i.state in ('open', 'paid') and i.residual <= 0
          and not exists (select 1 from lms_subscriptions r where r.student_id = i.student_id and r.period_month = i.period_month
            and r.environment = ${scope.environment} and r.instance_id = ${scope.instanceId} and r.desired)
        union
        select r.student_id, r.period_month from lms_subscriptions r
        where r.environment = ${scope.environment} and r.instance_id = ${scope.instanceId} and r.period_month >= ${from}::date and r.desired
          and not exists (select 1 from installments i where i.student_id = r.student_id and i.period_month = r.period_month
            and i.kind = 'monthly' and i.state in ('open', 'paid') and i.residual <= 0)
        union
        select r.student_id, r.period_month from lms_subscriptions r
        join groups g on g.id = any(r.source_group_ids)
        where r.environment = ${scope.environment} and r.instance_id = ${scope.instanceId} and r.period_month >= ${from}::date
          and r.subscription_id is null and not r.in_doubt and r.status in ('pending', 'no_mapping', 'no_account', 'ambiguous', 'failed', 'disabled')
          and (g.grade_id is distinct from r.grade_id or (r.subject_id is not null and g.subject_id is distinct from r.subject_id))
      ) x
      order by student_id, period_month
      on conflict (student_id, period_month) do update set due_at = excluded.due_at`);
    out.queued = r.rowCount ?? 0;
  });

  const day = Number(asOf.slice(8, 10));
  const months = day >= 20 ? [thisMonth, shiftMonth(thisMonth, 1)] : [thisMonth];
  for (const month of months) {
    if (s.syncFromMonth && month < s.syncFromMonth) continue;
    await step(`mapping missing ${month}`, async () => {
      const missing = await rows<{ gradeId: number; nameAr: string; nameEn: string | null }>(conn, sql`
        select distinct g.grade_id as "gradeId", gr.name_ar as "nameAr", gr.name_en as "nameEn", gr.sequence
        from student_plans sp
        join enrollments e on e.id = sp.enrollment_id and e.state = 'active'
        join groups g on g.id = e.group_id and g.active and g.state = 'active'
        join grades gr on gr.id = g.grade_id
        where sp.state = 'active' and sp.type = 'monthly'
          and sp.start_date < (${month}::date + interval '1 month') and (sp.end_date is null or sp.end_date >= ${month}::date)
          and not exists (select 1 from lms_course_map m where m.environment = ${scope.environment} and m.instance_id = ${scope.instanceId}
            and m.period_month = ${month}::date and m.grade_id = g.grade_id and (m.subject_id is null or m.subject_id = g.subject_id))
        order by gr.sequence, 1`);
      if (!missing.length) return;
      const grades: L = { ar: missing.map((g) => g.nameAr).join('، '), en: missing.map((g) => g.nameEn || g.nameAr).join(', ') };
      out.mappingMissing += await notifyMappingMissing(conn, tenant, { ...scope, month, count: missing.length, grades });
    });
  }

  lmsWake(tenant);
  return out;
}
