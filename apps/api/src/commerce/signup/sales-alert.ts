/**
 * The new-trial alert (@ecms/shared sales.ts; owner decision 2026-10-24): when a signup reaches `done`
 * (SignupService.markDone — instant, or an approved assisted one), ONE WhatsApp-or-SMS message to the sales phone so
 * sales can call the new center within 24 h. It goes through B1's SaasInvoiceIssuer.queueNotification: a
 * `send_notification` op of mediafish's «ECMS Notification Template» `sales_new_trial` (lang `ar`, WhatsApp first, then
 * SMS; the worker's retries; the finished op loses its phone and params after 30 days — billing-retention.ts), dedupe
 * `<tenantId>.sales_new_trial` (one alert per center, however often it is asked).
 *
 * Platform setting `sales.trialAlert` (off by default). Nothing is queued — and the caller logs why at debug level —
 * when the switch is off, there is no phone, the billing module is not loaded (`no_issuer`) or queueNotification
 * declines (`declined`: mediafish not connected or its OTP bridge missing, the template known missing — mediafish
 * answers `template_not_found` until mf_ecms_billing_otp 19.0.1.6.0 is installed —, a center outside the test
 * allowlist while a production deployment runs the test environment).
 */
import {
  GOVERNORATES, SALES_NEW_TRIAL_TEMPLATE, e164ToLocal, type SalesNewTrialParams,
} from '@ecms/shared';
import { eq } from 'drizzle-orm';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { saasPlans, saasSubscriptions, signups } from '../../db/platform.schema.js';
import type { PlatformConn, TenantRecord } from '../../db/types.js';
import type { SaasInvoiceIssuer } from '../billing/contracts.js';
import { planByCode } from '../plans/plans.service.js';
import { getSetting } from '../settings/platform-settings.js';

type SignupRow = typeof signups.$inferSelect;

export type SalesAlertOutcome = 'queued' | 'off' | 'no_phone' | 'no_issuer' | 'declined';

/** A param when the signup has no value (mediafish refuses an empty one: the template lists every param). */
const NONE = '—';
/** The source of a signup without a campaign. */
export const DIRECT_SOURCE = 'مباشر';

const short = (v: string | null | undefined, max: number): string => {
  const s = (v ?? '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : NONE;
};

/** The signup's campaign source: utm source / content (the first touch when the signup has none), else «مباشر». */
export function signupSource(s: Pick<SignupRow, 'utm' | 'utmFirst'>): string {
  const u = s.utm ?? s.utmFirst ?? null;
  const parts = [u?.source, u?.content].map((p) => (p ?? '').trim()).filter(Boolean);
  return parts.length ? parts.join(' / ').slice(0, 60) : DIRECT_SOURCE;
}

/** The template's params, short strings (sales.ts SALES_NEW_TRIAL_PARAMS). */
export function salesTrialParams(s: SignupRow, t: Pick<TenantRecord, 'nameAr' | 'ownerName'>, planName: string | null): SalesNewTrialParams {
  return {
    center: short(t.nameAr || s.centerNameAr, 60),
    owner_name: short(s.ownerName ?? t.ownerName, 40),
    owner_phone: e164ToLocal(s.phoneE164) || NONE,
    governorate: GOVERNORATES.find((g) => g.value === s.governorate)?.label.ar ?? NONE,
    plan: short(planName, 40),
    source: signupSource(s),
  };
}

/** The chosen plan's Arabic name: the signup's preference (`?plan=`), else the center's subscription plan. */
async function planNameOf(conn: PlatformConn, s: SignupRow, tenantId: number): Promise<string | null> {
  const preferred = s.planCode ? await planByCode(s.planCode, conn) : null;
  if (preferred) return preferred.name.ar;
  const [p] = await conn.select({ name: saasPlans.name }).from(saasSubscriptions).innerJoin(saasPlans, eq(saasPlans.id, saasSubscriptions.planId))
    .where(eq(saasSubscriptions.tenantId, tenantId)).limit(1);
  return p?.name.ar ?? null;
}

/**
 * Queue the alert of signup `s`, whose center `t` is now active: one short platform transaction of its own (call it
 * after the `done` update committed). Throws only on a database failure (the caller swallows it).
 */
export async function queueSalesTrialAlert(issuer: SaasInvoiceIssuer | null, s: SignupRow, t: TenantRecord): Promise<SalesAlertOutcome> {
  const { trialAlert } = await getSetting('sales');
  if (!trialAlert.enabled) return 'off';
  if (!trialAlert.phone) return 'no_phone';
  if (!issuer) return 'no_issuer';
  const phone = trialAlert.phone;
  const queued = await runInPlatformTx(async (tx) => issuer.queueNotification({
    tenantId: t.id, phone, templateCode: SALES_NEW_TRIAL_TEMPLATE, lang: 'ar',
    params: salesTrialParams(s, t, await planNameOf(tx, s, t.id)), dedupeKey: `${t.id}.${SALES_NEW_TRIAL_TEMPLATE}`,
  }, tx));
  return queued ? 'queued' : 'declined';
}
