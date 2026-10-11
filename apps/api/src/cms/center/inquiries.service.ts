/**
 * «طلبات الالتحاق» — the website's inquiry / registration intake (POST API.publicSite.inquiries[/form] on the CENTER
 * host; docs/SAAS-DESIGN.md §6 «Inquiries») and what the staff inbox needs around the engine model `site-inquiry`.
 *
 * Intake (public, no sign-in; the only public site path that opens a tenant pool):
 *  - bots get the SAME answer as a person and nothing is stored: a filled honeypot `website`, a forged time-trap token
 *    or one posted faster than FORM_TOKEN_MIN_SEC (commerce/common/form-guard.ts); an EXPIRED token (a person who left
 *    the page open for hours) is refused with 400 form_rejected (`reason: 'expired'`) so the page can fetch a new one;
 *    a JSON post WITHOUT a token is refused the same way (`reason: 'missing'`: the JSON intake is site.js's, which
 *    fetches a token first and posts once more with a fresh one); the no-JS form post has no token and is accepted
 *    without one (the honeypot and the DB-counted limits still apply);
 *  - open only while the center's public site is live (site_publications.published, and the site available: not the
 *    503 page of a locked / suspended center); otherwise 400 form_rejected (`reason: 'site_off'`) and nothing is
 *    stored — a center without a website has no public form, so its host never takes requests that notify its staff;
 *  - consent «أوافق على أن يتواصل معي المركز بخصوص هذا الطلب» is required (422 inquiry_invalid);
 *  - limits COUNTED IN THE DATABASE (site_inquiries itself, so they survive restarts and hold across API processes):
 *    SITE_INQUIRY_LIMITS.perHostIpPerHour per daily-salted ip hash within this center ("per host": the center's own
 *    database; all its hosts share it) and perPhonePerDay per mobile — both answer the same 429 inquiry_rate_limited,
 *    so a caller cannot tell which one it hit (an IPv6 address counts by its /64: limitAddress); one submission per
 *    address and per phone at a time (advisory locks); past CENTER_HOURLY_CAP requests an hour (a flood from many
 *    addresses) the rest are kept as «غير جاد» without a notification, and past CENTER_HOURLY_STORE_CAP none is kept
 *    (the same answer);
 *  - a course is named by its public slug (never a group id); an unknown slug, grade or subject is dropped silently
 *    (the answer never says what exists);
 *  - the row, an audit row (no personal data in it) and the `inquiry.new` notification (users with
 *    site-inquiry:read, never a teacher-limited user) commit together; the menu badge count is refreshed after.
 *
 * Staff side: the engine model's update hook keeps `closed_at` («تاريخ الإغلاق»: set when the request is closed, marked
 * not serious or registered; cleared when reopened) and refreshes the badge; prefill() gives the student form's values
 * for «تسجيل طالب جديد بهذه البيانات» (nothing is created automatically); purgeOldInquiries() is the retention: ANY
 * request 12 months after its last update (daily, per center; docs/PRIVACY.md R19).
 */
import { Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { SITE_INQUIRY_LIMITS, type SiteInquiryKind, type SiteInquiryStudentPrefill } from '@ecms/shared';
import { checkFormToken, honeypotFilled } from '../../commerce/common/form-guard.js';
import { ipHash } from '../../commerce/common/keys.js';
import { currentTenant, pconn, queueAfterCommit, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { sitePublications } from '../../db/platform.schema.js';
import type { TenantConn } from '../../db/types.js';
import { one, rows } from '../../modules/billing/sql.js';
import { invalidateBadgeCache } from '../../modules/notifications/badge-cache.js';
import { notify } from '../../modules/notifications/bus.js';
import { registerHooks, type Values } from '../../registry/hooks.js';
import { cmsError } from '../errors.js';
import { centerSiteAvailability } from './availability.js';
import { siteAudit } from './common.js';
import { siteError } from './errors.js';
import type { InquiryInput } from './schemas.js';

export type InquiryOutcome = 'stored' | 'ignored';

/** How a request came in: site.js's JSON post (a time-trap token required) or the no-JS form post (none possible). */
export type InquiryChannel = 'json' | 'form';

/** Statuses that close a request (closed_at set). */
const CLOSING = new Set(['closed', 'spam', 'enrolled']);


/** Requests a center takes per hour before the rest of the hour's are kept as «غير جاد» without a notification. */
export const CENTER_HOURLY_CAP = 60;

/**
 * Requests a center STORES per hour at most: past it (a flood from many addresses and made-up mobiles, which the
 * per-address and per-phone limits do not bound) a request is answered like any other and nothing is kept, so the
 * table — on the shared database server — cannot be grown without bound.
 */
export const CENTER_HOURLY_STORE_CAP = 300;

/**
 * The address the per-address limit counts: an IPv4 address as it is, an IPv6 one by its /64 (one subscriber's block:
 * a client rotating addresses inside it is still one client). null without an address.
 */
export function limitAddress(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const raw = ip.trim().replace(/%.*$/, '');
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(raw);
  if (mapped) return mapped[1]!;
  if (!raw.includes(':')) return raw;
  const [head, tail] = raw.split('::') as [string, string | undefined];
  const h = head ? head.split(':') : [];
  const t = tail === undefined ? [] : tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${groups.slice(0, 4).map((g) => (parseInt(g || '0', 16) || 0).toString(16)).join(':')}::/64`;
}

/** Whether the center's public site is live (platform `site_publications.published`). */
async function sitePublished(tenantId: number): Promise<boolean> {
  const [row] = await pconn().select({ published: sitePublications.published }).from(sitePublications).where(eq(sitePublications.tenantId, tenantId)).limit(1);
  return row?.published === true;
}

/** Refresh the «طلبات الالتحاق» badge counts of `tenantId` once the current transaction committed. */
function badgesAfterCommit(tenantId: number): void {
  const run = () => invalidateBadgeCache(tenantId);
  if (!queueAfterCommit(run)) run();
}

@Injectable()
export class SiteInquiriesService {
  /**
   * A public inquiry (the caller checked the Origin). 'ignored' = a bot (honeypot / time trap): answered like a success,
   * nothing stored. Throws 400 form_rejected (an expired time trap; a JSON post without one) and 429
   * inquiry_rate_limited.
   */
  async submit(input: InquiryInput, ip: string | null, via: InquiryChannel, now: Date = new Date()): Promise<InquiryOutcome> {
    if (honeypotFilled(input.website)) return 'ignored';
    const verdict = checkFormToken(input.formToken, now);
    if (verdict === 'invalid' || verdict === 'too_fast') return 'ignored';
    if (verdict === 'expired') throw siteError('form_rejected', { reason: 'expired' });
    if (verdict === 'missing' && via === 'json') throw siteError('form_rejected', { reason: 'missing' });
    const t = currentTenant();
    // the intake is open exactly while the public site is: a center that never published one (or took it down), or
    // whose site answers the 503 page, has no form anywhere — its host must not take requests that notify its staff
    if (!centerSiteAvailability(t).available || !(await sitePublished(t.id))) throw siteError('form_rejected', { reason: 'site_off' });
    const ih = ipHash(limitAddress(ip), now);
    const stored = await runInTx(async (tx): Promise<boolean> => {
      // one submission at a time per address and per phone (always in this order: no deadlock), so parallel posts
      // cannot both pass a count
      if (ih) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`site_inquiry_ip:${ih}`}))`);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`site_inquiry:${input.phone}`}))`);
      const c = await one<{ perIp: number; perPhone: number; perCenter: number }>(tx, sql`
        select
          count(*) filter (where ${ih}::text is not null and ip_hash = ${ih} and created_at > ${now}::timestamptz - interval '1 hour')::int as "perIp",
          count(*) filter (where phone_e164 = ${input.phone} and created_at > ${now}::timestamptz - interval '1 day')::int as "perPhone",
          count(*) filter (where created_at > ${now}::timestamptz - interval '1 hour')::int as "perCenter"
        from site_inquiries where created_at > ${now}::timestamptz - interval '1 day'`);
      if (Number(c?.perIp ?? 0) >= SITE_INQUIRY_LIMITS.perHostIpPerHour || Number(c?.perPhone ?? 0) >= SITE_INQUIRY_LIMITS.perPhonePerDay) {
        throw siteError('inquiry_rate_limited');
      }
      // a flood from many addresses: past the center's hourly cap, requests are kept as «غير جاد» (closed now, so the
      // retention purges them) and nobody is notified; past the storage cap none is kept — the answer stays the same
      if (Number(c?.perCenter ?? 0) >= CENTER_HOURLY_STORE_CAP) return false;
      const flood = Number(c?.perCenter ?? 0) >= CENTER_HOURLY_CAP;
      const refs = await this.resolveRefs(tx, input);
      const row = await one<{ id: number }>(tx, sql`
        insert into site_inquiries (kind, status, closed_at, student_name, guardian_name, phone_e164, guardian_phone_e164, grade_id, subject_id, group_id,
          message, source_path, utm, consent, ip_hash, lang, created_at, updated_at)
        values (${input.kind}, ${flood ? 'spam' : 'new'}, ${flood ? now : null}::timestamptz, ${input.studentName}, ${input.guardianName}, ${input.phone},
          ${input.guardianPhone}, ${refs.gradeId}::int, ${refs.subjectId}::int, ${refs.groupId}::int, ${input.message}, ${input.sourcePath},
          ${input.utm ? JSON.stringify(input.utm) : null}::jsonb, ${JSON.stringify({ contact: true, at: now.toISOString(), lang: input.lang })}::jsonb,
          ${ih}, ${input.lang}, ${now}, ${now})
        returning id`);
      const id = Number(row!.id);
      await siteAudit(tx, 'site-inquiry', id, 'create', { kind: [null, input.kind], sourcePath: [null, input.sourcePath], ...(flood ? { status: [null, 'spam'] as [unknown, unknown] } : {}) });
      if (flood) return true;
      await notify({
        kind: 'inquiry.new', params: { inquiryId: id, name: input.studentName, kind: input.kind satisfies SiteInquiryKind }, link: `/m/site-inquiry/${id}`,
        ref: { inquiryId: id }, audience: { perms: ['site-inquiry:read'], excludeTeacherLimited: true }, actorId: null,
      });
      badgesAfterCommit(t.id);
      return true;
    });
    return stored ? 'stored' : 'ignored';
  }

  /** The course / grade / subject a request names, only when they exist (a published course's slug → its group). */
  private async resolveRefs(tx: TenantConn, input: InquiryInput): Promise<{ groupId: number | null; gradeId: number | null; subjectId: number | null }> {
    let groupId: number | null = null;
    let gradeId: number | null = null;
    let subjectId: number | null = null;
    if (input.courseSlug) {
      const g = await one<{ id: number; gradeId: number; subjectId: number }>(tx, sql`
        select g.id, g.grade_id as "gradeId", g.subject_id as "subjectId" from groups g left join group_public gp on gp.group_id = g.id
        where g.active and g.state <> 'closed' and (gp.slug = ${input.courseSlug} or (gp.group_id is null and 'group-' || g.id = ${input.courseSlug}))
          and coalesce(gp.visible, (select auto_publish_groups from site_settings where id = 1) and g.state = 'active')
        limit 1`);
      if (g) [groupId, gradeId, subjectId] = [Number(g.id), Number(g.gradeId), Number(g.subjectId)];
    }
    if (input.gradeId && !gradeId) gradeId = (await one<{ id: number }>(tx, sql`select id from grades where id = ${input.gradeId}`))?.id ?? null;
    if (input.subjectId && !subjectId) subjectId = (await one<{ id: number }>(tx, sql`select id from subjects where id = ${input.subjectId}`))?.id ?? null;
    return { groupId, gradeId, subjectId };
  }

  /** GET …/inquiries/:id/prefill: the student form's values for «تسجيل طالب جديد بهذه البيانات». */
  async prefill(id: number): Promise<SiteInquiryStudentPrefill> {
    const r = await one<{
      id: number; studentName: string; guardianName: string | null; phone: string; guardianPhone: string | null; gradeId: number | null;
      groupId: number | null; subjectId: number | null; message: string | null; kind: string;
    }>(tdb(), sql`
      select i.id, i.student_name as "studentName", i.guardian_name as "guardianName", i.phone_e164 as phone, i.guardian_phone_e164 as "guardianPhone",
        (select id from grades where id = i.grade_id) as "gradeId", (select id from groups where id = i.group_id) as "groupId",
        (select id from subjects where id = i.subject_id) as "subjectId", i.message, i.kind
      from site_inquiries i where i.id = ${id}`);
    if (!r) throw cmsError('cms_not_found');
    const label = r.kind === 'registration' ? 'طلب تسجيل' : 'استفسار';
    return {
      inquiryId: Number(r.id),
      values: {
        nameAr: r.studentName,
        phone: r.phone,
        guardianName: r.guardianName,
        guardianPhone: r.guardianPhone && r.guardianPhone !== r.phone ? r.guardianPhone : null,
        gradeId: r.gradeId === null ? null : Number(r.gradeId),
        source: 'other',
        notes: `${label} من الموقع الإلكتروني رقم ${r.id}${r.message ? `: ${r.message}` : ''}`.slice(0, 2000),
      },
      groupId: r.groupId === null ? null : Number(r.groupId),
      subjectId: r.subjectId === null ? null : Number(r.subjectId),
    };
  }
}

/**
 * Retention (docs/PRIVACY.md R19): ANY request — new, contacted, enrolled, closed or spam — SITE_INQUIRY_LIMITS
 * .purgeAfterMonths after its last update (the daily center pass). A request somebody still works on keeps moving its
 * clock; one left alone leaves the center's database within a year.
 */
export async function purgeOldInquiries(conn: TenantConn): Promise<number> {
  const r = await conn.execute(sql`
    delete from site_inquiries where updated_at < now() - make_interval(months => ${SITE_INQUIRY_LIMITS.purgeAfterMonths})`);
  return r.rowCount ?? 0;
}

/** «طلبات الالتحاق» with status `new` (the menu badge NavBadges.inquiriesNew). */
export async function newInquiriesCount(conn: TenantConn): Promise<number> {
  return (await rows<{ n: number }>(conn, sql`select count(*)::int as n from site_inquiries where status = 'new'`))[0]?.n ?? 0;
}

let hooksRegistered = false;

/**
 * The engine hooks of `site-inquiry` (follow-up by the front desk): `closed_at` follows the status (set when it closes,
 * cleared when it is reopened), and the menu badge is refreshed after the commit when the status changed.
 */
export function registerInquiryHooks(): void {
  if (hooksRegistered) return;
  hooksRegistered = true;
  registerHooks('site-inquiry', {
    async beforeUpdate(id: number, values: Values, tx: TenantConn): Promise<Values> {
      if (typeof values['status'] !== 'string') return values;
      const old = await one<{ status: string; closedAt: Date | null }>(tx, sql`select status, closed_at as "closedAt" from site_inquiries where id = ${id}`);
      const closing = CLOSING.has(values['status']);
      // a request that stays closed keeps its closing date (the retention clock); a reopened one loses it
      const closedAt = closing ? (old && CLOSING.has(old.status) && old.closedAt ? old.closedAt : new Date()) : null;
      return { ...values, closedAt };
    },
    afterUpdate(_row, changed): void {
      if ('status' in changed) {
        const t = currentTenant();
        badgesAfterCommit(t.id);
      }
    },
  });
}
