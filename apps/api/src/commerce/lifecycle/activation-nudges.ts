/**
 * The getting-started messages (@ecms/shared sales.ts; owner decision 2026-10-30): most new trials never add a student,
 * so at most TWO WhatsApp-or-SMS messages go to the owner of a self-serve trial who ticked the marketing consent, while
 * the center has not taken attendance:
 *
 *  | template              | when (the center's facts from tenant_activity)                                     |
 *  |-----------------------|------------------------------------------------------------------------------------|
 *  | activation_students   | no student, FIRST_AFTER_HOURS after the center's creation                          |
 *  | activation_attendance | students, no attendance, ATTENDANCE_AFTER_HOURS after the creation and at least    |
 *  |                       | FIRST_AFTER_HOURS after the first student                                          |
 *
 * Each template goes once per center, at least MIN_GAP_HOURS apart, between 10:00 and 20:00 Cairo, never in the trial's
 * last day (subscription.trial_ending speaks then) and never on activity older than MAX_ACTIVITY_AGE_HOURS. It goes
 * through B1's queueNotification, dedupe `<tenantId>.<template>`: the `billing_ops` row is also the record of what was
 * sent (a declined one leaves none, so the next tick tries again). Platform setting `sales.activationNudges`: off by
 * default; at most MAX_PER_TICK per tick, so switching it on never sends to every center at once.
 */
import { addDays, cairoToday, type ActivationNudgeTemplate, type Lang } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { env, isProd } from '../../config/env.js';
import { primaryDomainFor, publicUrl } from '../../core/tenancy/host.js';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import type { SaasInvoiceIssuer } from '../billing/contracts.js';
import { currentBillingEnv } from '../billing/deployment.js';
import { getSetting } from '../settings/platform-settings.js';

const FIRST_AFTER_HOURS = 24;
const ATTENDANCE_AFTER_HOURS = 48;
const MIN_GAP_HOURS = 48;
const MAX_ACTIVITY_AGE_HOURS = 3;
const MAX_PER_TICK = 10;
const SEND_FROM_HOUR = 10;
const SEND_UNTIL_HOUR = 20;
const HOUR_MS = 3_600_000;

const CAIRO_HOUR = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hourCycle: 'h23' });

/** Whether a message may go out now: never at night. */
export function inSendingHours(now: Date): boolean {
  const h = Number(CAIRO_HOUR.format(now));
  return h >= SEND_FROM_HOUR && h < SEND_UNTIL_HOUR;
}

export interface NudgeFacts {
  createdAt: Date;
  /** the first day without the trial */
  trialEndsAt: string;
  firstStudentAt: Date | null;
  firstAttendanceAt: Date | null;
  /** tenant_activity's last read of the center's database */
  computedAt: Date;
  sent: readonly { template: ActivationNudgeTemplate; at: Date }[];
}

/** The message due now for one center, or null (pure; the sending hours are checked by the run). */
export function dueNudge(f: NudgeFacts, now: Date): ActivationNudgeTemplate | null {
  if (f.firstAttendanceAt) return null;
  if (now.getTime() - f.computedAt.getTime() > MAX_ACTIVITY_AGE_HOURS * HOUR_MS) return null;
  if (cairoToday(now) >= addDays(f.trialEndsAt, -1)) return null;
  if (f.sent.some((s) => now.getTime() - s.at.getTime() < MIN_GAP_HOURS * HOUR_MS)) return null;
  const hoursSince = (d: Date): number => (now.getTime() - d.getTime()) / HOUR_MS;
  const wasSent = (t: ActivationNudgeTemplate): boolean => f.sent.some((s) => s.template === t);
  if (!f.firstStudentAt) return !wasSent('activation_students') && hoursSince(f.createdAt) >= FIRST_AFTER_HOURS ? 'activation_students' : null;
  return !wasSent('activation_attendance') && hoursSince(f.createdAt) >= ATTENDANCE_AFTER_HOURS && hoursSince(f.firstStudentAt) >= FIRST_AFTER_HOURS
    ? 'activation_attendance' : null;
}

interface CandidateRow {
  id: number;
  slug: string;
  name_ar: string;
  name_en: string | null;
  phone: string | null;
  lang: string | null;
  created_at: string | Date;
  trial_ends_at: string;
  first_student_at: string | Date | null;
  first_attendance_at: string | Date | null;
  computed_at: string | Date;
}

const toDate = (v: string | Date): Date => (v instanceof Date ? v : new Date(v));
const toDateOrNull = (v: string | Date | null): Date | null => (v === null ? null : toDate(v));

/** The tick: answers how many messages were queued. */
export async function runActivationNudges(issuer: SaasInvoiceIssuer | null, now: Date = new Date()): Promise<number> {
  const conn = platformDb();
  const { activationNudges } = await getSetting('sales', conn);
  if (!activationNudges.enabled || !issuer || !inSendingHours(now)) return 0;
  const r = await conn.execute(sql`
    select t.id, t.slug, t.name_ar, t.name_en, coalesce(t.owner_phone, u.phone_e164) as phone, u.lang, t.created_at, s.trial_ends_at,
           a.first_student_at, a.first_attendance_at, a.computed_at
      from tenants t
      join subscriptions s on s.tenant_id = t.id
      join signups u on u.id = t.signup_id
      join tenant_activity a on a.tenant_id = t.id
     where t.status = 'active' and t.source = 'signup' and s.state = 'trialing' and s.billing_mode = 'invoice' and s.trial_ends_at is not null
       and a.first_attendance_at is null and u.consents->>'marketing' = 'true'
     order by t.id`);
  const rows = r.rows as unknown as CandidateRow[];
  if (!rows.length) return 0;
  const ops = await conn.execute(sql`
    select tenant_id, params->>'template_code' as template, created_at from billing_ops
     where kind = 'send_notification' and environment = ${currentBillingEnv()} and tenant_id = any(${sql.param(rows.map((x) => x.id))}::int[])
       and params->>'template_code' in ('activation_students', 'activation_attendance')`);
  const sentOf = new Map<number, { template: ActivationNudgeTemplate; at: Date }[]>();
  for (const o of ops.rows as { tenant_id: number; template: ActivationNudgeTemplate; created_at: string | Date }[]) {
    const id = Number(o.tenant_id);
    sentOf.set(id, [...(sentOf.get(id) ?? []), { template: o.template, at: toDate(o.created_at) }]);
  }
  let queued = 0;
  for (const c of rows) {
    if (queued >= MAX_PER_TICK) break;
    const template = dueNudge({
      createdAt: toDate(c.created_at), trialEndsAt: c.trial_ends_at, firstStudentAt: toDateOrNull(c.first_student_at), firstAttendanceAt: toDateOrNull(c.first_attendance_at),
      computedAt: toDate(c.computed_at), sent: sentOf.get(Number(c.id)) ?? [],
    }, now);
    if (!template || !c.phone) continue;
    const lang: Lang = c.lang === 'en' ? 'en' : 'ar';
    const root = publicUrl(primaryDomainFor(c.slug, env().TENANT_BASE_DOMAIN), isProd(), env().DEV_WEB_PORT);
    const ok = await runInPlatformTx((tx) => issuer.queueNotification({
      tenantId: Number(c.id), phone: c.phone!, templateCode: template, lang, params: { center: lang === 'en' ? (c.name_en ?? c.name_ar) : c.name_ar, link: `${root}/admin/login` },
      dedupeKey: `${c.id}.${template}`,
    }, tx));
    // declined: mediafish not connected or the template missing, the same for every center
    if (!ok) break;
    queued++;
  }
  return queued;
}
