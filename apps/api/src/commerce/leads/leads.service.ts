/**
 * «العملاء المحتملون» (docs/SAAS-DESIGN.md §2.1, §5.1): leads from the public /demo and /contact forms
 * (POST API.publicSite.leads, JSON, and leadsForm, the no-JS form post), plus the signup flow's (`signup`, then
 * `assisted_signup` or `signup_abandoned`). One lead per phone (`recordLead`, unique `leads_phone_uq`). Public submissions:
 *  - are validated with LeadSchema (the shared LeadRequest), need the privacy consent, and keep the marketing one;
 *  - pass the honeypot (a bot gets the normal answer and nothing is stored) and the signed time trap;
 *  - are limited per ip hash (5 / hour) and per phone (3 / day), counted in the leads' `inbound` activities, so the
 *    limits survive a restart (LEAD_LIMITS).
 */
import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { LEAD_LIMITS, PUBLIC_LEAD_KINDS, STUDENTS_RANGES, type LeadKind, type Lang, type SaasFirstTouch, type SaasUtm, type StudentsRange } from '@ecms/shared';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { apiError } from '../../core/http/errors.js';
import { leadActivities, leads } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { assertHuman, honeypotFilled } from '../common/form-guard.js';
import { ipHash } from '../common/keys.js';
import { saasError } from '../common/messages.js';
import { EgMobileSchema, FirstTouchSchema, GOVERNORATE_VALUES, LangSchema, SourcePathSchema, UtmSchema } from '../common/schemas.js';
import { newLeadEventId } from '../analytics/event-ids.js';

const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

/** The LeadRequest of @ecms/shared commerce.ts, validated (phone → E.164; the privacy consent is required). */
export const LeadSchema = z.object({
  kind: z.enum(PUBLIC_LEAD_KINDS),
  name: z.string().trim().min(2, { error: 'required' }).max(LEAD_LIMITS.nameMax),
  phone: EgMobileSchema,
  email: z.union([z.literal(''), z.email().max(200)]).nullish().transform((v) => (v ? v.toLowerCase() : null)),
  centerName: optText(120),
  governorate: z.enum(GOVERNORATE_VALUES).nullish().transform((v) => v ?? null),
  studentsRange: z.enum(STUDENTS_RANGES).nullish().transform((v): StudentsRange | null => v ?? null),
  message: optText(LEAD_LIMITS.messageMax),
  preferredTime: optText(120),
  sourcePath: SourcePathSchema,
  utm: UtmSchema,
  /** Phase 7: the first touch (`ecms_ft`); the controller keeps it only with the stored analytics consent */
  utmFirst: FirstTouchSchema,
  lang: LangSchema,
  consent: z.object({ privacy: z.literal(true, { error: 'consent_required' }), marketing: z.boolean().default(false) }),
  website: z.string().max(200).nullish(),
  formToken: z.string().max(200).nullish(),
});
export type LeadInput = z.infer<typeof LeadSchema>;

export interface NewLead {
  kind: LeadKind;
  name: string;
  phoneE164: string;
  email?: string | null;
  centerName?: string | null;
  governorate?: string | null;
  studentsRange?: StudentsRange | null;
  message?: string | null;
  preferredTime?: string | null;
  sourcePath?: string | null;
  utm?: SaasUtm | null;
  /** Phase 7: the first touch (analytics consent only) and the generate_lead id */
  utmFirst?: SaasFirstTouch | null;
  eventId?: string | null;
  lang: Lang;
  consent: { privacy?: boolean; marketing?: boolean };
  ipHash?: string | null;
  signupId?: number | null;
  tenantId?: number | null;
}

/**
 * One customer, one lead: every form and signup comes here. A phone already in `leads` is updated and goes back to `new` (a
 * closed lead reopens, with a `status` activity); the name, center and other details take the new value when there is one.
 * Who follows the lead (`assignedTo`, the next follow-up) and its center stay. Each call logs an `inbound` activity, which
 * also keeps the earlier message. Takes the phone's lock until the transaction ends.
 */
export async function recordLead(tx: PlatformConn, v: NewLead, now: Date = new Date()): Promise<{ id: number; number: string; created: boolean }> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`lead:${v.phoneE164}`}))`);
  const [cur] = await tx.select({ id: leads.id, number: leads.number, status: leads.status, name: leads.name, utmFirst: leads.utmFirst })
    .from(leads).where(eq(leads.phoneE164, v.phoneE164)).for('update').limit(1);
  const consent = { ...v.consent, at: now.toISOString() };
  let row: { id: number; number: string };
  if (cur) {
    await tx.update(leads).set({
      kind: v.kind, status: 'new', closedAt: null, name: v.name === NO_NAME ? cur.name : v.name, lang: v.lang, consent, lastInboundAt: now, updatedAt: now,
      utmFirst: cur.utmFirst ?? v.utmFirst ?? null,
      ...given({
        email: v.email, centerName: v.centerName, governorate: v.governorate, studentsRange: v.studentsRange, message: v.message, preferredTime: v.preferredTime,
        sourcePath: v.sourcePath, utm: v.utm, eventId: v.eventId, ipHash: v.ipHash, signupId: v.signupId, tenantId: v.tenantId,
      }),
    }).where(eq(leads.id, cur.id));
    if (cur.status !== 'new') await tx.insert(leadActivities).values({ leadId: cur.id, kind: 'status', body: 'new', at: now });
    row = cur;
  } else {
    [row] = await tx.insert(leads).values({
      kind: v.kind, name: v.name, phoneE164: v.phoneE164, email: v.email ?? null, centerName: v.centerName ?? null, governorate: v.governorate ?? null,
      studentsRange: v.studentsRange ?? null, message: v.message ?? null, preferredTime: v.preferredTime ?? null, sourcePath: v.sourcePath ?? null,
      utm: v.utm ?? null, utmFirst: v.utmFirst ?? null, eventId: v.eventId ?? null, lang: v.lang, consent, lastInboundAt: now,
      ipHash: v.ipHash ?? null, signupId: v.signupId ?? null, tenantId: v.tenantId ?? null,
    }).returning({ id: leads.id, number: leads.number }) as [{ id: number; number: string }];
  }
  await tx.insert(leadActivities).values({
    leadId: row.id, kind: 'inbound', at: now, body: v.message ?? null, leadKind: v.kind, sourcePath: v.sourcePath ?? null, ipHash: v.ipHash ?? null,
  });
  return { id: row.id, number: row.number, created: !cur };
}

/** A signup that has no name yet. */
export const NO_NAME = '—';

/** Only the fields that carry a value: an empty field on a later form never wipes what the lead already has. */
function given<T extends Record<string, unknown>>(fields: T): Partial<T> {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null && v !== undefined)) as Partial<T>;
}

/**
 * «تحويل إلى مركز»: the center `tenantId` (created in this same transaction by TenantsService.create) converts lead
 * `leadId` — `leads.tenant_id` is set and the lead becomes `won` (closed now, with a `status` activity by `adminId`, as
 * the lead hook does for an edit) unless it already is. 422 lead_not_found; 409 lead_converted when the lead already
 * names another center (the whole create rolls back). The row is locked, so two conversions cannot both win.
 */
export async function convertLead(tx: PlatformConn, leadId: number, tenantId: number, adminId: number | null): Promise<void> {
  const [lead] = await tx.select({ id: leads.id, status: leads.status, tenantId: leads.tenantId, closedAt: leads.closedAt })
    .from(leads).where(eq(leads.id, leadId)).for('update').limit(1);
  if (!lead) {
    throw new UnprocessableEntityException({
      code: 'lead_not_found', message: { ar: 'العميل المحتمل غير موجود', en: 'Lead not found' }, issues: [{ path: 'leadId', code: 'lead_not_found' }],
    });
  }
  if (lead.tenantId !== null && lead.tenantId !== tenantId) {
    throw apiError(409, 'lead_converted', { ar: 'هذا العميل المحتمل مرتبط بمركز آخر بالفعل', en: 'This lead is already linked to another center' }, { tenantId: lead.tenantId });
  }
  const won = lead.status !== 'won';
  await tx.update(leads).set({ tenantId, ...(won ? { status: 'won' as const, closedAt: lead.closedAt ?? new Date() } : {}), updatedAt: new Date() })
    .where(eq(leads.id, leadId));
  if (won) await tx.insert(leadActivities).values({ leadId, adminId, kind: 'status', body: 'won' });
}

export type LeadOutcome = 'stored' | 'ignored';

@Injectable()
export class LeadsService {
  /**
   * A public lead. 'ignored' = the honeypot was filled (answered like a success, nothing stored). Throws 422
   * form_rejected (bad time trap) and 429 lead_rate_limited. `eventId` = the lead's generate_lead id (Phase 7; an
   * ignored lead gets one too, so a bot sees the same answer).
   */
  async submit(input: LeadInput, ip: string | null, now: Date = new Date()): Promise<{ outcome: LeadOutcome; eventId: string }> {
    const eventId = newLeadEventId();
    if (honeypotFilled(input.website)) return { outcome: 'ignored', eventId };
    assertHuman(input, now);
    const ih = ipHash(ip, now);
    await runInPlatformTx(async (tx) => {
      // one submission at a time per phone, so two parallel posts cannot both pass the count
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`lead:${input.phone}`}))`);
      const r = await tx.execute(sql`
        select
          count(*) filter (where ${ih}::text is not null and a.ip_hash = ${ih} and a.at > ${now}::timestamptz - interval '1 hour')::int as "perIp",
          count(*) filter (where l.phone_e164 = ${input.phone})::int as "perPhone"
        from lead_activities a join leads l on l.id = a.lead_id
        where a.kind = 'inbound' and a.at > ${now}::timestamptz - interval '1 day' and a.lead_kind in ('demo', 'contact', 'pricing')`);
      const c = r.rows[0] as { perIp: number; perPhone: number };
      if (Number(c.perIp) >= LEAD_LIMITS.perIpPerHour || Number(c.perPhone) >= LEAD_LIMITS.perPhonePerDay) throw saasError('lead_rate_limited');
      await recordLead(tx, {
        kind: input.kind, name: input.name, phoneE164: input.phone, email: input.email, centerName: input.centerName, governorate: input.governorate,
        studentsRange: input.studentsRange, message: input.message, preferredTime: input.preferredTime, sourcePath: input.sourcePath, utm: input.utm,
        utmFirst: input.utmFirst, eventId, lang: input.lang, consent: { privacy: true, marketing: input.consent.marketing }, ipHash: ih,
      }, now);
    });
    return { outcome: 'stored', eventId };
  }
}
