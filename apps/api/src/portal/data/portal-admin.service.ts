/**
 * Staff management of the portal (A7's part of /api/portal-admin; W7 builds the screens): the center's settings
 * «بوابة الطلاب وأولياء الأمور», the processor notice «إشعار معالجة البيانات» (accepted by the center OWNER only), the
 * student page's «البوابة» panel (who can sign in for this student), second guardians «رقم محمول إضافي»
 * (portal_contacts, ≤ PORTAL_LIMITS.maxContactsPerStudent) and blocks «منع الوصول» (portal_blocks, removed by id: a
 * phone never travels in a URL). Staff DTOs show phones (they are the center's to manage); the AUDIT rows of these
 * changes carry them masked (maskPortalPhone) — the audit trail names who changed what, not whose number it was.
 *
 * Every write runs in one transaction with its audit row (audit_log models `portal-settings`, `portal-contact`,
 * `portal-block`). A change of `enabled` marks the center's website for a refresh after the commit (the header's
 * «بوابة أولياء الأمور» link follows the switch). Access takes effect at the guardians' next call: the resolver is live.
 */
import { NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  PORTAL_LIMITS, PORTAL_PHONE_RE, PORTAL_PRIVACY_NOTICE, PORTAL_PROCESSOR_NOTICE, PORTAL_PATHS, PORTAL_SECTIONS, maskPortalPhone, portalSectionsView,
  type PortalBlockDto, type PortalContactDto, type PortalLinkKind, type PortalLinkedPhone, type PortalSettingsDto, type PortalSettingsWrite,
  type PortalStudentAccessDto, type PortalStudentStatus,
} from '@ecms/shared';
import { accessMessage } from '../../auth/subscription-access.js';
import { env, isProd } from '../../config/env.js';
import { apiError } from '../../core/http/errors.js';
import { publicUrl } from '../../core/tenancy/host.js';
import { maybeCtx, runInTx } from '../../core/tenancy/tenant-context.js';
import { auditLog } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { sameJson } from '../../cms/center/common.js';
import { markSiteDirtyAfterCommit } from '../../cms/center/dirty.js';
import { isUniqueViolation, one, pgArray, rows, toIso } from '../../modules/billing/sql.js';
import type { Changes } from '../../registry/write/audit.js';
import { revokePortalDevices } from '../auth/sessions.js';
import type { PortalSettingsRow } from '../contracts.js';
import { portalError } from '../portal-http.js';

/** What the settings DTO needs from outside the center's database. */
export interface PortalSettingsEnv {
  /** platform_settings.otp.budgets.portalPerCenterDaily */
  platformOtpCap: number;
  /** OtpService.deliveryAvailableFor(center) */
  otpAvailable: boolean;
  /** the request's own host (the center subdomain or its verified domain) */
  host: string;
}

/** The acting staff member (audit, added_by / blocked_by / accepted_by). */
export interface PortalActor {
  userId: number;
}

async function audit(conn: TenantConn, actor: PortalActor, model: string, recordId: number | null, action: 'create' | 'update' | 'delete', changes: Changes): Promise<void> {
  await conn.insert(auditLog).values({ userId: actor.userId, model, recordId, action, changes, ip: maybeCtx()?.ip ?? null });
}

/* ------------------------------------------------------------------ settings */

const SETTINGS_COLS = sql`
  ps.id, ps.enabled, ps.allow_guardians as "allowGuardians", ps.allow_students as "allowStudents", ps.allowed_statuses as "allowedStatuses",
  ps.sections, ps.show_money as "showMoney", ps.sms_fallback as "smsFallback", ps.daily_otp_cap as "dailyOtpCap",
  ps.processor_notice_version as "processorNoticeVersion", ps.processor_notice_accepted_at as "processorNoticeAcceptedAt",
  ps.processor_notice_accepted_by as "processorNoticeAcceptedBy", ps.updated_at as "updatedAt", ps.updated_by as "updatedBy"`;

/** The singleton (the migration inserts it; a missing row is recreated with the defaults: the portal OFF). */
async function settingsRow(conn: TenantConn, forUpdate: boolean): Promise<PortalSettingsRow> {
  const read = () => one<PortalSettingsRow>(conn, sql`select ${SETTINGS_COLS} from portal_settings ps where ps.id = 1 ${forUpdate ? sql`for update` : sql``}`);
  let row = await read();
  if (!row) {
    await conn.execute(sql`insert into portal_settings (id) values (1) on conflict (id) do nothing`);
    row = await read();
  }
  if (!row) throw new Error('portal_settings: the singleton is missing');
  return row;
}

export async function settingsDto(conn: TenantConn, e: PortalSettingsEnv, row?: PortalSettingsRow): Promise<PortalSettingsDto> {
  const s = row ?? await settingsRow(conn, false);
  const by = s.processorNoticeAcceptedBy == null ? null
    : (await one<{ name: string }>(conn, sql`select name from users where id = ${s.processorNoticeAcceptedBy}`))?.name ?? null;
  const ev = env();
  return {
    available: true,
    enabled: s.enabled,
    allowGuardians: s.allowGuardians,
    allowStudents: s.allowStudents,
    allowedStatuses: [...s.allowedStatuses] as PortalStudentStatus[],
    // every section, a key the stored row lacks read as on (portalSectionsView without the money pair)
    sections: portalSectionsView({ sections: s.sections, showMoney: false }),
    showMoney: s.showMoney,
    smsFallback: s.smsFallback,
    dailyOtpCap: s.dailyOtpCap,
    platformOtpCap: e.platformOtpCap,
    otpAvailable: e.otpAvailable,
    processorNotice: {
      current: PORTAL_PROCESSOR_NOTICE.version, acceptedVersion: s.processorNoticeVersion ?? null,
      acceptedAt: toIso(s.processorNoticeAcceptedAt), acceptedBy: by,
    },
    privacyNoticeVersion: PORTAL_PRIVACY_NOTICE.version,
    portalUrl: `${publicUrl(e.host, isProd(), ev.DEV_WEB_PORT)}${PORTAL_PATHS.home}`,
    updatedAt: toIso(s.updatedAt),
  };
}


/** The settings a PUT can change (the stored row's shape). */
type SettingsValues = Pick<PortalSettingsRow,
  'enabled' | 'allowGuardians' | 'allowStudents' | 'allowedStatuses' | 'sections' | 'showMoney' | 'smsFallback' | 'dailyOtpCap'>;

/**
 * Whether `next` opens the portal WIDER than `row`: switched on, a way to sign in, a status, a section, money or SMS
 * switched on, or a higher daily cap (a section missing from the stored JSON reads as on, as portalSectionsView does).
 * A read_only center may only narrow (review R2: it can always take access away, never give more).
 */
export function settingsWiden(row: SettingsValues, next: SettingsValues): boolean {
  const on = (s: SettingsValues['sections'] | null | undefined, k: (typeof PORTAL_SECTIONS)[number]) => (s as Record<string, unknown> | null | undefined)?.[k] !== false;
  return (next.enabled && !row.enabled) || (next.allowGuardians && !row.allowGuardians) || (next.allowStudents && !row.allowStudents)
    || next.allowedStatuses.some((x) => !row.allowedStatuses.includes(x)) || PORTAL_SECTIONS.some((k) => on(next.sections, k) && !on(row.sections, k))
    || (next.showMoney && !row.showMoney) || (next.smsFallback && !row.smsFallback) || next.dailyOtpCap > row.dailyOtpCap;
}

/**
 * The portal switched off: every identity's token_version + 1 (access tokens die at their next call, older families can
 * never refresh), every live session revoked (refresh dies now) and every live app device ended with the reason
 * `portal_off` (its push token cleared at once; Phase 8 P8-A2 / P8-Q) — in the caller's transaction, with an audit row
 * like the staff's «إنهاء جميع الجلسات» (A6's portal-staff.service.ts endAll).
 */
async function endEverySession(tx: TenantConn, actor: PortalActor): Promise<void> {
  const now = new Date();
  const r = await tx.execute(sql`update portal_identities set token_version = token_version + 1, updated_at = ${now}::timestamptz`);
  await tx.execute(sql`update portal_sessions set revoked_at = ${now}::timestamptz where revoked_at is null`);
  await revokePortalDevices(tx, undefined, now, 'portal_off');
  await audit(tx, actor, 'portal-identity', null, 'update', { allSessions: ['live', 'ended'], identities: [null, r.rowCount ?? 0], reason: [null, 'portal_off'] });
}

/**
 * PUT settings: any subset. Switching ON (false → true) needs the CURRENT processor notice accepted (409
 * portal_processor_notice_required; the DB check `enabled → accepted` backs it). Switching OFF (true → false) ends every
 * device of every number in the same transaction (Phase 4 final follow-up Q3: every identity's token_version + 1 and
 * every live session revoked, as «إنهاء جميع الجلسات» does), so switching on again signs nobody back in; the platform
 * taking the portal away from the center (its `portal` setting) is only a pause. Nothing changed → no write, no audit.
 * In a `read_only` center (the route is @AllowReadOnly) only a change that narrows is saved — the portal off, a switch
 * off, fewer statuses or sections, a lower cap —; one that opens anything wider is 402 subscription_read_only, as the
 * subscription gate answers every other write there (review R2: the guardians keep reading in read_only, so the center
 * must keep every way to take access away).
 */
export async function saveSettings(
  tenantId: number, body: PortalSettingsWrite, actor: PortalActor & { readOnly?: boolean; isOwner?: boolean }, e: PortalSettingsEnv,
): Promise<PortalSettingsDto> {
  return runInTx(async (tx) => {
    const row = await settingsRow(tx, true);
    if (body.enabled === true && !row.enabled && row.processorNoticeVersion !== PORTAL_PROCESSOR_NOTICE.version) {
      throw portalError('portal_processor_notice_required', { current: PORTAL_PROCESSOR_NOTICE.version });
    }
    const next: SettingsValues = {
      enabled: body.enabled ?? row.enabled,
      allowGuardians: body.allowGuardians ?? row.allowGuardians,
      allowStudents: body.allowStudents ?? row.allowStudents,
      allowedStatuses: body.allowedStatuses ?? row.allowedStatuses,
      // a section the body leaves out reads as on (`books` from a body written before it existed)
      sections: body.sections ? portalSectionsView({ sections: body.sections, showMoney: false }) : row.sections,
      showMoney: body.showMoney ?? row.showMoney,
      smsFallback: body.smsFallback ?? row.smsFallback,
      dailyOtpCap: body.dailyOtpCap ?? row.dailyOtpCap,
    };
    if (actor.readOnly && settingsWiden(row, next)) {
      throw apiError(402, 'subscription_read_only', accessMessage('subscription_read_only', actor.isOwner === true), { access: 'read_only' });
    }
    const changes: Changes = {};
    for (const [k, v] of Object.entries(next)) {
      const before = (row as unknown as Record<string, unknown>)[k];
      if (!sameJson(before, v)) changes[k] = [before ?? null, v];
    }
    if (!Object.keys(changes).length) return settingsDto(tx, e, row);
    await tx.execute(sql`
      update portal_settings set enabled = ${next.enabled}, allow_guardians = ${next.allowGuardians}, allow_students = ${next.allowStudents},
        allowed_statuses = ${pgArray(next.allowedStatuses)}::text[], sections = ${JSON.stringify(next.sections)}::jsonb,
        show_money = ${next.showMoney}, sms_fallback = ${next.smsFallback}, daily_otp_cap = ${next.dailyOtpCap},
        updated_at = now(), updated_by = ${actor.userId}
      where id = 1`);
    await audit(tx, actor, 'portal-settings', 1, 'update', changes);
    if (row.enabled && !next.enabled) await endEverySession(tx, actor);
    if ('enabled' in changes) markSiteDirtyAfterCommit(tenantId, 'portal');
    return settingsDto(tx, e);
  });
}

/**
 * POST settings/accept-notice — the center OWNER accepts the processor notice of `version` (= the current one, else
 * 409 portal_processor_notice_required with `details.current`). Accepting the version already accepted changes nothing
 * (the first acceptance's time and person stay).
 */
export async function acceptProcessorNotice(version: number, actor: PortalActor & { isOwner: boolean }, e: PortalSettingsEnv): Promise<PortalSettingsDto> {
  if (!actor.isOwner) throw portalError('portal_owner_only');
  if (version !== PORTAL_PROCESSOR_NOTICE.version) throw portalError('portal_processor_notice_required', { current: PORTAL_PROCESSOR_NOTICE.version });
  return runInTx(async (tx) => {
    const row = await settingsRow(tx, true);
    if (row.processorNoticeVersion === version) return settingsDto(tx, e, row);
    await tx.execute(sql`
      update portal_settings set processor_notice_version = ${version}, processor_notice_accepted_at = now(),
        processor_notice_accepted_by = ${actor.userId}, updated_at = now(), updated_by = ${actor.userId}
      where id = 1`);
    await audit(tx, actor, 'portal-settings', 1, 'update', { processorNoticeVersion: [row.processorNoticeVersion ?? null, version] });
    return settingsDto(tx, e);
  });
}

/* ------------------------------------------------------------------ the student panel */

interface StudentFacts {
  id: number;
  phone: string | null;
  guardianPhone: string | null;
  guardianRelation: string | null;
  active: boolean;
  status: string;
}

async function studentFacts(conn: TenantConn, studentId: number, lock = false): Promise<StudentFacts> {
  const s = await one<StudentFacts>(conn, sql`
    select id, phone, guardian_phone as "guardianPhone", guardian_relation as "guardianRelation", active, status
    from students where id = ${studentId} ${lock ? sql`for key share` : sql``}`);
  if (!s) throw portalError('portal_student_not_found');
  return s;
}

const VIA_ORDER: readonly PortalLinkKind[] = ['guardian', 'student', 'contact'];

const viaAllowed = (via: PortalLinkKind, s: Pick<PortalSettingsRow, 'allowGuardians' | 'allowStudents'>): boolean =>
  via === 'guardian' ? s.allowGuardians : via === 'student' ? s.allowStudents : true;

/**
 * GET students/:id — every phone that can (or could) see the student: the guardian's mobile, the student's own, the
 * second guardians; `eligible` = the live rule for this pair right now (the settings' allow switches, the student
 * active with an allowed status, no block — the center's on / off switch is `enabled`). A phone reached several ways
 * shows its strongest way the rule allows (guardian > student > contact), and its contact row when it has one.
 * A landline (or anything not an E.164 Egyptian mobile) never signs in, so it is not listed.
 */
export async function studentAccess(conn: TenantConn, studentId: number, settings: PortalSettingsRow, o: { otpAvailable: boolean; canManage: boolean }): Promise<PortalStudentAccessDto> {
  const s = await studentFacts(conn, studentId);
  const [contacts, blocks] = await Promise.all([
    rows<{ id: number; phone: string; relation: string | null }>(conn, sql`
      select id, phone_e164 as phone, relation from portal_contacts where student_id = ${studentId} order by id`),
    rows<{ id: number; phone: string; reason: string | null; at: Date | string }>(conn, sql`
      select id, phone_e164 as phone, reason, blocked_at as at from portal_blocks where student_id = ${studentId}`),
  ]);
  interface Entry { phone: string; vias: Set<PortalLinkKind>; contact: { id: number; relation: string | null } | null }
  const byPhone = new Map<string, Entry>();
  const add = (phone: string | null, via: PortalLinkKind, contact: Entry['contact'] = null) => {
    if (!phone || !PORTAL_PHONE_RE.test(phone)) return;
    let e = byPhone.get(phone);
    if (!e) byPhone.set(phone, (e = { phone, vias: new Set(), contact: null }));
    e.vias.add(via);
    if (contact && !e.contact) e.contact = contact;
  };
  add(s.guardianPhone, 'guardian');
  add(s.phone, 'student');
  for (const c of contacts) add(c.phone, 'contact', { id: c.id, relation: c.relation });

  const phones = [...byPhone.keys()];
  const identities = phones.length ? await rows<{ id: number; phone: string; status: 'active' | 'disabled'; lastLoginAt: Date | string | null; sessions: number }>(conn, sql`
    select i.id, i.phone_e164 as phone, i.status, i.last_login_at as "lastLoginAt",
      (select count(distinct ps.family_id)::int from portal_sessions ps
        where ps.identity_id = i.id and ps.revoked_at is null and ps.expires_at > now()) as sessions
    from portal_identities i where i.phone_e164 = any(${pgArray(phones)}::text[])`) : [];
  const identityOf = new Map(identities.map((i) => [i.phone, i]));
  const blockOf = new Map(blocks.map((b) => [b.phone, b]));
  const studentOk = s.active && (settings.allowedStatuses as readonly string[]).includes(s.status);

  const out: PortalLinkedPhone[] = [...byPhone.values()].map((e) => {
    const vias = VIA_ORDER.filter((v) => e.vias.has(v));
    const allowed = vias.filter((v) => viaAllowed(v, settings));
    const via = allowed[0] ?? vias[0]!;
    const block = blockOf.get(e.phone);
    const identity = identityOf.get(e.phone);
    return {
      phone: e.phone,
      via,
      contactId: e.contact?.id ?? null,
      relation: via === 'guardian' ? s.guardianRelation ?? null : e.contact?.relation ?? null,
      block: block ? { id: block.id, reason: block.reason ?? null, at: toIso(block.at)! } : null,
      eligible: studentOk && !block && allowed.length > 0,
      identity: identity ? { id: identity.id, status: identity.status, lastLoginAt: toIso(identity.lastLoginAt), sessions: identity.sessions } : null,
    };
  });
  return { studentId, enabled: settings.enabled, otpAvailable: o.otpAvailable, phones: out, canManage: o.canManage };
}

/* ------------------------------------------------------------------ second guardians */

const contactCols = sql`c.id, c.student_id as "studentId", c.phone_e164 as phone, c.relation, u.name as "addedBy", c.created_at as "createdAt"`;

function contactDto(r: { id: number; studentId: number; phone: string; relation: string | null; addedBy: string | null; createdAt: Date | string }): PortalContactDto {
  return { id: r.id, studentId: r.studentId, phone: r.phone, relation: r.relation ?? null, addedBy: r.addedBy ?? null, createdAt: toIso(r.createdAt)! };
}

/**
 * POST contacts — a second guardian for a student: 404 portal_student_not_found; 409 portal_contact_exists when the
 * number already reaches the student (its contact, its guardian's mobile or its own); 422 portal_contacts_full at
 * PORTAL_LIMITS.maxContactsPerStudent. Serialized per student (an advisory lock) so the limit holds under races.
 */
export async function addContact(body: { studentId: number; phone: string; relation?: string | null }, actor: PortalActor): Promise<PortalContactDto> {
  return runInTx(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('ecms:portal_contacts'), ${body.studentId}::int)`);
    const s = await studentFacts(tx, body.studentId, true);
    if (body.phone === s.guardianPhone || body.phone === s.phone) throw portalError('portal_contact_exists');
    const existing = await rows<{ phone: string }>(tx, sql`select phone_e164 as phone from portal_contacts where student_id = ${body.studentId}`);
    if (existing.some((c) => c.phone === body.phone)) throw portalError('portal_contact_exists');
    if (existing.length >= PORTAL_LIMITS.maxContactsPerStudent) throw portalError('portal_contacts_full', { max: PORTAL_LIMITS.maxContactsPerStudent });
    let id: number;
    try {
      const r = await one<{ id: number }>(tx, sql`
        insert into portal_contacts (student_id, phone_e164, relation, added_by)
        values (${body.studentId}, ${body.phone}, ${body.relation ?? null}, ${actor.userId}) returning id`);
      id = r!.id;
    } catch (err) {
      if (isUniqueViolation(err, 'portal_contacts_student_phone_uq')) throw portalError('portal_contact_exists');
      throw err;
    }
    await audit(tx, actor, 'portal-contact', id, 'create', {
      studentId: [null, body.studentId], phone: [null, maskPortalPhone(body.phone)], relation: [null, body.relation ?? null],
    });
    const row = await one<Parameters<typeof contactDto>[0]>(tx, sql`select ${contactCols} from portal_contacts c left join users u on u.id = c.added_by where c.id = ${id}`);
    return contactDto(row!);
  });
}

/** DELETE contacts/:id — 404 when there is none; the number loses the student at its next call. */
export async function removeContact(id: number, actor: PortalActor): Promise<void> {
  await runInTx(async (tx) => {
    const r = await one<{ studentId: number; phone: string; relation: string | null }>(tx, sql`
      delete from portal_contacts where id = ${id} returning student_id as "studentId", phone_e164 as phone, relation`);
    if (!r) throw notFound();
    await audit(tx, actor, 'portal-contact', id, 'delete', {
      studentId: [r.studentId, null], phone: [maskPortalPhone(r.phone), null], relation: [r.relation ?? null, null],
    });
  });
}

/* ------------------------------------------------------------------ blocks */

const blockCols = sql`b.id, b.student_id as "studentId", b.phone_e164 as phone, b.reason, u.name as by, b.blocked_at as at`;

function blockDto(r: { id: number; studentId: number; phone: string; reason: string | null; by: string | null; at: Date | string }): PortalBlockDto {
  return { id: r.id, studentId: r.studentId, phone: r.phone, reason: r.reason ?? null, by: r.by ?? null, at: toIso(r.at)! };
}

/**
 * POST blocks — «منع الوصول»: this phone never sees this student, whatever links them (at its next call). Idempotent:
 * an existing block of the pair is returned as it is. Any Egyptian mobile may be blocked (also before it is linked).
 */
export async function addBlock(body: { studentId: number; phone: string; reason?: string | null }, actor: PortalActor): Promise<PortalBlockDto> {
  return runInTx(async (tx) => {
    await studentFacts(tx, body.studentId, true);
    const created = await one<{ id: number }>(tx, sql`
      insert into portal_blocks (phone_e164, student_id, reason, blocked_by)
      values (${body.phone}, ${body.studentId}, ${body.reason ?? null}, ${actor.userId})
      on conflict (phone_e164, student_id) do nothing returning id`);
    if (created) {
      await audit(tx, actor, 'portal-block', created.id, 'create', {
        studentId: [null, body.studentId], phone: [null, maskPortalPhone(body.phone)], reason: [null, body.reason ?? null],
      });
    }
    const row = await one<Parameters<typeof blockDto>[0]>(tx, sql`
      select ${blockCols} from portal_blocks b left join users u on u.id = b.blocked_by
      where b.phone_e164 = ${body.phone} and b.student_id = ${body.studentId}`);
    return blockDto(row!);
  });
}

/** DELETE blocks/:id — 404 when there is none. */
export async function removeBlock(id: number, actor: PortalActor): Promise<void> {
  await runInTx(async (tx) => {
    const r = await one<{ studentId: number; phone: string; reason: string | null }>(tx, sql`
      delete from portal_blocks where id = ${id} returning student_id as "studentId", phone_e164 as phone, reason`);
    if (!r) throw notFound();
    await audit(tx, actor, 'portal-block', id, 'delete', {
      studentId: [r.studentId, null], phone: [maskPortalPhone(r.phone), null], reason: [r.reason ?? null, null],
    });
  });
}

/** A contact / block id that does not exist (any more). */
const notFound = () => new NotFoundException({ code: 'not_found', message: { ar: 'هذا السجل غير موجود.', en: 'Not found.' } });
