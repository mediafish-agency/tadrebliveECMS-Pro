/**
 * The «حسب الباقة» switch (learning.byPlan) never cuts a center with no notice (the second Phase 10 review, HIGH; fix
 * group F2). When a save of the platform setting `learning` takes «التعلّم» from a center ONLY because the plans now
 * decide — available under the previous setting without counting its grace, available under the new one read without
 * `byPlan`, and under the new one available by its grace at most (core/limits learningOnSql, THE rule's SQL twin: the
 * plan in standing, the pending plan, the grace, the lists) — and its grace (if any) ends before the notice's last day
 * (the re-review's #1: a running grace of 2 days is extended too; a save that changes nothing by plan — byPlan already on,
 * the center already depending on its grace — touches nothing), the same transaction gives its subscription a notice:
 *
 *   learning_grace_until = max(its grace, its trial's end (a trial — kept on Basic by migration 0018, or a Basic trial),
 *                              the switch's Cairo day + LEARNING_FLIP_NOTICE_DAYS (14))
 *
 * — a `note` event `learning_grace_by_plan` {until, before, day} on its timeline, one `learning.grace.by_plan` console
 * audit row per center, its cached limits dropped after the commit. The grace is the ordinary one: the owner's page shows
 * it («يستمر التعلّم في باقتك حتى»), the lifecycle sends the T-14 / T-3 reminders (reminder-plan.ts), the tick marks the
 * site at its end, the console's `learning-grace` override edits it. A center whose subscription has `ended` (no access
 * left to lose) and a center without a subscription (none in production) get nothing: the console's count of the switch's
 * confirmation leaves them out the same way (admin/settings learning-availability.ts lossDomain).
 */
import { SAAS_LEARNING_FLIP_NOTICE_DAYS, addDays, cairoToday, type LearningPlatformSetting, type SubscriptionState } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { writeEvent } from '../../commerce/subscriptions/subscriptions.service.js';
import { bumpTenantLimits, learningOnSql } from '../../core/limits/limits.js';
import { queueAfterCommit } from '../../core/tenancy/tenant-context.js';
import type { PlatformConn } from '../../db/types.js';
import { consoleAudit } from '../admin-actions/console-audit.js';

/** The notice the switch gives a center it takes «التعلّم» from (days after the switch's Cairo day, inclusive). */
export const LEARNING_FLIP_NOTICE_DAYS = SAAS_LEARNING_FLIP_NOTICE_DAYS;

export interface FlipGrace {
  tenantId: number;
  subscriptionId: number;
  until: string;
  before: string | null;
}

type Availability = Pick<LearningPlatformSetting, 'allCenters' | 'tenantIds' | 'byPlan'>;

/** The latest of some Cairo dates (ISO strings compare as dates). */
const latest = (...days: (string | null | undefined)[]): string => days.filter((d): d is string => !!d).sort().at(-1)!;

/**
 * Inside the setting's transaction (`tx`), BEFORE the published sites are marked (the granted centers keep «التعلّم»,
 * so their sites have nothing to drop): the notice periods of the centers this change takes «التعلّم» from by plan.
 * `actorId` = the console user who saved. Returns what it granted (none when the change does not go by plan).
 */
export async function grantFlipGrace(tx: PlatformConn, before: Availability, after: Availability, actorId: number, today: string = cairoToday()): Promise<FlipGrace[]> {
  if (!after.byPlan || !after.allCenters) return [];
  const minimum = addDays(today, LEARNING_FLIP_NOTICE_DAYS);
  const r = await tx.execute(sql`
    select s.id, s.tenant_id as "tenantId", s.state, s.trial_ends_at::text as "trialEndsAt", s.learning_grace_until::text as "graceUntil"
      from tenants t join subscriptions s on s.tenant_id = t.id
      left join plans p on p.id = s.plan_id left join plans pp on pp.id = s.pending_plan_id
     where s.state <> 'ended'
       and ${learningOnSql(before, today, { grace: false })}
       and ${learningOnSql({ ...after, byPlan: false }, today)}
       and not ${learningOnSql(after, today, { grace: false })}
       and (s.learning_grace_until is null or s.learning_grace_until < ${minimum}::date)
     order by s.id
       for update of s`);
  const out: FlipGrace[] = [];
  for (const row of r.rows as { id: number; tenantId: number; state: string; trialEndsAt: string | null; graceUntil: string | null }[]) {
    const until = latest(row.graceUntil, row.state === 'trialing' ? row.trialEndsAt : null, minimum);
    await tx.execute(sql`update subscriptions set learning_grace_until = ${until}::date, version = version + 1, updated_at = now() where id = ${row.id}`);
    const g: FlipGrace = { tenantId: Number(row.tenantId), subscriptionId: Number(row.id), until, before: row.graceUntil ?? null };
    await writeEvent(tx, { id: g.subscriptionId, tenantId: g.tenantId }, {
      kind: 'note', from: row.state as SubscriptionState, to: row.state as SubscriptionState, actor: `admin:${actorId}`, reason: 'learning_grace_by_plan',
      details: { until, before: g.before, day: today },
    });
    await consoleAudit(tx, 'learning.grace.by_plan', { until, before: g.before, day: today, noticeDays: LEARNING_FLIP_NOTICE_DAYS }, g.tenantId);
    const bump = () => bumpTenantLimits(g.tenantId);
    if (!queueAfterCommit(bump)) bump();
    out.push(g);
  }
  return out;
}
