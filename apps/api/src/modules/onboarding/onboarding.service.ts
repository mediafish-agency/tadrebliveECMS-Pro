/**
 * «ابدأ مركزك خطوة بخطوة» (@ecms/shared onboarding.ts; docs/SAAS-DESIGN.md §5.4 step 4): the checklist a new center's
 * owner finds on the home page after the signup handoff. Every step is read from the center's own data in ONE query
 * (a handful of EXISTS probes, each stopping at its first row); its own state lives in
 * `center_settings.extra.onboarding` = {dismissedAt, dismissedBy, cardsPrintedAt, completedAt} (no migration). Whether
 * the center gets the checklist at all comes from the platform: a self-serve center (`tenants.source = 'signup'`) or any
 * center whose subscription is not the free founding one — the founding centers are established, and never pay the
 * probes (their answer is decided before the center's database is read).
 */
import { ONBOARDING_STEPS, onboardingStateOf, type OnboardingFacts, type OnboardingState } from '@ecms/shared';
import { eq, sql } from 'drizzle-orm';
import { saasSubscriptions } from '../../db/platform.schema.js';
import type { PlatformConn, TenantConn, TenantRecord } from '../../db/types.js';
import { one } from '../billing/sql.js';

interface FactsRow {
  logo: boolean;
  teacher: boolean;
  students: boolean;
  group: boolean;
  cards: boolean;
  attendance: boolean;
  payment: boolean;
  dismissed: boolean;
  completed: boolean;
  groupId: number | null;
}

/** The checklist's facts from the center's database (a missing center_settings row = nothing done). */
export async function onboardingFacts(conn: TenantConn): Promise<OnboardingFacts> {
  const r = await one<FactsRow>(conn, sql`
    select
      cs.logo_url is not null as logo,
      exists (select 1 from teachers) as teacher,
      exists (select 1 from students) as students,
      exists (select 1 from class_sessions) as "group",
      coalesce(cs.extra #>> '{onboarding,cardsPrintedAt}', '') <> '' as cards,
      exists (select 1 from attendance) or exists (select 1 from class_sessions where attendance_taken_at is not null) as attendance,
      exists (select 1 from payments where state <> 'void') as payment,
      coalesce(cs.extra #>> '{onboarding,dismissedAt}', '') <> '' as dismissed,
      coalesce(cs.extra #>> '{onboarding,completedAt}', '') <> '' as completed,
      (select g.id from groups g left join enrollments e on e.group_id = g.id and e.state = 'active'
        where g.active group by g.id order by count(e.id) desc, g.id desc limit 1) as "groupId"
    from (select 1) one left join center_settings cs on cs.id = 1`);
  const f = r!;
  return {
    done: {
      logo: !!f.logo, teacher: !!f.teacher, group: !!f.group, students: !!f.students, cards: !!f.cards, attendance: !!f.attendance,
      payment: !!f.payment,
    },
    groupId: f.groupId === null ? null : Number(f.groupId),
    dismissed: !!f.dismissed,
    completed: !!f.completed,
  };
}

/**
 * Whether the center gets the checklist: self-serve, or a subscription that is not free (a console center's trial).
 * The founding centers (billing_mode `free`) and a center without a subscription (pre-0002 data the startup check
 * reports) are established.
 */
export async function onboardingEligible(tenant: Pick<TenantRecord, 'id' | 'source'>, platform: PlatformConn): Promise<boolean> {
  if (tenant.source === 'signup') return true;
  const [s] = await platform.select({ billingMode: saasSubscriptions.billingMode }).from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenant.id)).limit(1);
  return !!s && s.billingMode !== 'free';
}

/** Merge `patch` into center_settings.extra.onboarding (only where `onlyIfUnset` is still unset, when given). */
async function writeOnboarding(conn: TenantConn, patch: Record<string, unknown>, onlyIfUnset?: string): Promise<boolean> {
  const r = await conn.execute(sql`
    update center_settings
       set extra = jsonb_set(extra, '{onboarding}', coalesce(extra -> 'onboarding', '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb)
     where id = 1 ${onlyIfUnset ? sql`and coalesce(extra #>> ${`{onboarding,${onlyIfUnset}}`}::text[], '') = ''` : sql``}`);
  return (r.rowCount ?? 0) > 0;
}

/**
 * GET API.onboarding.state. The first time every step is seen done, `completedAt` is kept: the card stays gone even if
 * data is deleted later.
 */
export async function onboardingState(conn: TenantConn, tenant: Pick<TenantRecord, 'id' | 'source'>, platform: PlatformConn, now: Date = new Date()): Promise<OnboardingState> {
  if (!(await onboardingEligible(tenant, platform))) {
    const none = Object.fromEntries(ONBOARDING_STEPS.map((k) => [k, false])) as OnboardingFacts['done'];
    return onboardingStateOf({ done: none, groupId: null, dismissed: false, completed: false }, false);
  }
  const facts = await onboardingFacts(conn);
  const state = onboardingStateOf(facts, true);
  if (!facts.completed && state.steps.every((s) => s.done)) await writeOnboarding(conn, { completedAt: now.toISOString() }, 'completedAt');
  return state;
}

/** POST API.onboarding.dismiss: «إخفاء القائمة» (the owner; kept with who and when). */
export async function dismissOnboarding(conn: TenantConn, userId: number, now: Date = new Date()): Promise<void> {
  await writeOnboarding(conn, { dismissedAt: now.toISOString(), dismissedBy: userId }, 'dismissedAt');
}

/** POST API.onboarding.cardsPrinted: the cards step, once (later prints change nothing). */
export async function markCardsPrinted(conn: TenantConn, now: Date = new Date()): Promise<void> {
  await writeOnboarding(conn, { cardsPrintedAt: now.toISOString() }, 'cardsPrintedAt');
}
