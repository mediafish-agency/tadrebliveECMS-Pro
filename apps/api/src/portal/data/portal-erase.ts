/**
 * «حذف بيانات البوابة لهذا الرقم» — the staff's erasure of ONE mobile number's portal data at this center
 * (POST /api/portal-admin/erase, portal:manage; docs/PORTAL.md §10, docs/CONTRACTS.md «Portal erase action»): what a
 * center does when a guardian (or a student) asks it to erase their portal data. For the number P (E.164), this center
 * only, it deletes in ONE tenant transaction:
 *  - P's portal identity and everything hanging off it: every device row (portal_sessions, every refresh family, live or
 *    not) and every access-log row «سجل الاطلاع» of the identity — the rows the FK cascade would take, deleted one table at
 *    a time so they are counted;
 *  - P's login links (portal_login_links by phone);
 *  - P's sign-in attempts (portal_auth_attempts by phone_hash = phoneHash(P), the HMAC the platform's otp_challenges hold);
 *  - with `contacts` (default true): P's extra-number rows «رقم محمول إضافي» on every student, each audited as a removal
 *    (`portal-contact`, as DELETE contacts/:id does);
 *  - with `block` (default false): a block «منع الوصول» of P on every student the RECORD links P to — the guardian's
 *    mobile, the student's own, an extra number (before those go) —, whatever the settings say now (a later settings
 *    change must not reopen them); each new block audited (`portal-block`), an existing one left as it is.
 * The platform part runs in its OWN platform transaction, committed inside the tenant one just before its commit: P's code
 * challenges in otp_challenges (purpose `portal_login`, this center's tenant_id, phone_hash). So the audit row records
 * its count, and a platform failure rolls the whole erase back (nothing deleted; repeat it). Should the tenant commit
 * fail after it, only the codes are gone (they live 5 minutes and are purged after 7 days anyway) and repeating the erase
 * completes it: the action is idempotent (a second call deletes nothing and answers zero counts).
 *
 * Never touched: the student records (`students.guardian_phone` / `phone` are the center's student data, corrected on the
 * student's page), other numbers, other centers (a database each; the platform delete is scoped by tenant_id), the blocks
 * already there, earlier audit rows (they carry masked numbers only). One audit row `portal-erase` (the number masked,
 * the reason, the options, the counts) — never the number in clear.
 *
 * Live access ends at once: an access token names the identity (its `sub`), which is gone — the guard answers 401
 * `token_invalid` on its next call (and so does the live-family check: no family is left); the refresh cookie names a
 * portal_sessions row, which is gone (401 `refresh_invalid`). The number may sign in again — a NEW identity, the privacy
 * notice shown again — while the live rule still links it to a student, unless `block`: `linkedStudents` says so (Phase 9:
 * the students it follows or, while «التعلّم» is open, studies — a sign-in accepts either).
 * By design the number's sign-in limits at this center start again (its attempts and challenges were what counted them),
 * and the center's daily code budget and the sending addresses' shares give those codes back.
 *
 * Serialized with P's sign-ins and refreshes, never deadlocking with them: the identity row is locked FOR NO KEY UPDATE,
 * then lockIdentitySessions() — the order a sign-in takes (its upsert's row lock, then the session lock). NO KEY UPDATE,
 * not FOR UPDATE: a refresh already holding the session lock inserts its successor session row, whose foreign key takes
 * FOR KEY SHARE on the identity — compatible with NO KEY UPDATE, so that refresh finishes and the erase then deletes its
 * successor too (FOR UPDATE would wait on it while it waits on the erase: a deadlock). A refresh arriving later waits on
 * the session lock and then finds its row gone. The identity's DELETE takes FOR UPDATE at the end, after the readers of
 * the identity (data calls logging their access) have committed. A sign-in that commits after the erase creates a fresh
 * identity: the number was still linked, which is the rule above (with `block`, the resolver refuses it on its first call).
 *
 * Phase 8 (P8-A2): «حذف حسابي في البوابة» — the SELF-erase from the app (POST PORTAL_APP_PATHS.erase, the caller's own
 * identity; Apple 5.1.1(v)) reuses this: `actor.userId` null (no staff), no block, no contacts removal (the center's
 * records), `self` in the audit, and the number's attempts and code challenges KEPT (they count its sign-in limits and
 * the center's daily budget: a self-erase must never give codes back; P8-Q). The identity's app devices (portal_devices)
 * and its notifications (portal_notifications) go with it (the FK cascade). A CODE identity (no phone, Phase 9) erases itself through eraseCodeIdentity(): its
 * sessions, access log, devices and notifications and the identity row — the credential (the PIN) is the center's and
 * stays; a later code sign-in is a new identity.
 */
import { PORTAL_PHONE_RE, maskPortalPhone, type PortalEraseResult } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { phoneHash } from '../../commerce/common/keys.js';
import { maybeCtx, runInPlatformTx, runInTx } from '../../core/tenancy/tenant-context.js';
import { auditLog } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { one, rows } from '../../modules/billing/sql.js';
import type { Changes } from '../../registry/write/audit.js';
import { lockIdentitySessions } from '../auth/sessions.js';
import type { PortalAccessResolver } from '../contracts.js';
import { loadPortalSettings } from '../portal-state.js';
import { identityReach } from './access.service.js';

export interface PortalEraseInput {
  /** E.164 (PortalEraseSchema normalized it) */
  phone: string;
  /** trimmed, required */
  reason: string;
  block?: boolean | undefined;
  contacts?: boolean | undefined;
}

const audit = (conn: TenantConn, userId: number | null, model: string, recordId: number | null, action: 'create' | 'delete', changes: Changes) =>
  conn.insert(auditLog).values({ userId, model, recordId, action, changes, ip: maybeCtx()?.ip ?? null });

const affected = (r: { rowCount?: number | null }): number => r.rowCount ?? 0;

/** The erase (see the module comment). `tenantId` scopes the platform's otp_challenges; `resolver` answers `linkedStudents`. */
export async function erasePortalPhone(
  tenantId: number, input: PortalEraseInput, actor: { userId: number | null; self?: boolean }, resolver: PortalAccessResolver,
): Promise<PortalEraseResult> {
  const phone = input.phone;
  if (!PORTAL_PHONE_RE.test(phone)) throw new Error('erasePortalPhone: the phone must be E.164 (PortalEraseSchema)');
  const ph = phoneHash(phone);
  const withBlock = input.block === true;
  const withContacts = input.contacts !== false;
  const masked = maskPortalPhone(phone);

  return runInTx(async (tx) => {
    const identity = await one<{ id: number }>(tx, sql`select id from portal_identities where phone_e164 = ${phone} for no key update`);
    if (identity) await lockIdentitySessions(tx, identity.id);

    // «منع الوصول» on every student the record links the number to — before its extra numbers go
    let blocks = 0;
    if (withBlock) {
      const created = await rows<{ id: number; studentId: number }>(tx, sql`
        insert into portal_blocks (phone_e164, student_id, reason, blocked_by)
        select ${phone}, l.student_id, ${input.reason}, ${actor.userId}
        from (
          select s.id as student_id from students s where s.guardian_phone = ${phone}
          union select s.id from students s where s.phone = ${phone}
          union select c.student_id from portal_contacts c where c.phone_e164 = ${phone}
        ) l
        order by l.student_id
        on conflict (phone_e164, student_id) do nothing
        returning id, student_id as "studentId"`);
      for (const b of created) {
        await audit(tx, actor.userId, 'portal-block', b.id, 'create', { studentId: [null, b.studentId], phone: [null, masked], reason: [null, input.reason] });
      }
      blocks = created.length;
    }

    let contacts = 0;
    if (withContacts) {
      const removed = await rows<{ id: number; studentId: number; relation: string | null }>(tx, sql`
        delete from portal_contacts where phone_e164 = ${phone} returning id, student_id as "studentId", relation`);
      for (const c of removed.sort((a, b) => a.id - b.id)) {
        await audit(tx, actor.userId, 'portal-contact', c.id, 'delete', { studentId: [c.studentId, null], phone: [masked, null], relation: [c.relation ?? null, null] });
      }
      contacts = removed.length;
    }

    let identities = 0;
    let devices = 0;
    let sessions = 0;
    let accessLog = 0;
    if (identity) {
      accessLog = affected(await tx.execute(sql`delete from portal_access_log where identity_id = ${identity.id}`));
      const s = await one<{ rows: number; families: number }>(tx, sql`
        with d as (delete from portal_sessions where identity_id = ${identity.id} returning family_id)
        select count(*)::int as rows, count(distinct family_id)::int as families from d`);
      sessions = s?.rows ?? 0;
      devices = s?.families ?? 0;
      identities = affected(await tx.execute(sql`delete from portal_identities where id = ${identity.id}`));
    }
    const loginLinks = affected(await tx.execute(sql`delete from portal_login_links where phone_e164 = ${phone}`));
    // a SELF-erase keeps what the number's limits count — its attempts and code challenges (HMACs only, purged by
    // retention): otherwise sign in → erase → sign in again would send codes past the number's and the center's daily
    // caps (P8-Q). The staff's erase deletes them as before.
    const attempts = actor.self ? 0 : affected(await tx.execute(sql`delete from portal_auth_attempts where phone_hash = ${ph}`));

    // the platform's part: its own transaction, committed now — before the tenant commit (see the module comment)
    const codes = actor.self ? 0 : await runInPlatformTx(async (ptx) => affected(await ptx.execute(sql`
      delete from otp_challenges where purpose = 'portal_login' and tenant_id = ${tenantId}::int and phone_hash = ${ph}`)));

    const settings = await loadPortalSettings(tx);
    // Phase 9 (p9-int): the number can sign in again while it FOLLOWS or STUDIES a student (identityReach; while «التعلّم»
    // is not open for the center that is the follow scope alone — exactly the count before Phase 9)
    const reach = settings ? await identityReach(tx, resolver, { phoneE164: phone }, settings, tenantId) : { follow: [], study: [] };
    const linkedStudents = new Set([...reach.follow, ...reach.study]).size;
    const result: PortalEraseResult = { identities, devices, sessions, accessLog, loginLinks, attempts, codes, contacts, blocks, linkedStudents };
    await audit(tx, actor.userId, 'portal-erase', identity?.id ?? null, 'delete', {
      phone: [masked, null],
      reason: [null, input.reason],
      options: [null, { block: withBlock, contacts: withContacts, ...(actor.self ? { self: true } : {}) }],
      deleted: [{ identities, devices, sessions, accessLog, loginLinks, attempts, codes, contacts }, null],
      blocks: [null, blocks],
      linkedStudents: [null, linkedStudents],
    });
    return result;
  });
}

/**
 * Phase 8 (P8-A2): a CODE identity's own erase (see the module comment) — in one transaction under its session lock:
 * its access log, sessions (every family), the identity (its app devices and notifications by the cascade); one audit row
 * `portal-erase` (`self`, the counts). Idempotent (an identity already gone: zeros).
 */
export async function eraseCodeIdentity(identityId: number): Promise<{ identities: number; devices: number; sessions: number; accessLog: number }> {
  return runInTx(async (tx) => {
    const identity = await one<{ id: number }>(tx, sql`select id from portal_identities where id = ${identityId} and kind = 'code' for no key update`);
    if (!identity) return { identities: 0, devices: 0, sessions: 0, accessLog: 0 };
    await lockIdentitySessions(tx, identity.id);
    const accessLog = affected(await tx.execute(sql`delete from portal_access_log where identity_id = ${identity.id}`));
    const s = await one<{ rows: number; families: number }>(tx, sql`
      with d as (delete from portal_sessions where identity_id = ${identity.id} returning family_id)
      select count(*)::int as rows, count(distinct family_id)::int as families from d`);
    const identities = affected(await tx.execute(sql`delete from portal_identities where id = ${identity.id}`));
    const counts = { identities, devices: s?.families ?? 0, sessions: s?.rows ?? 0, accessLog };
    await audit(tx, null, 'portal-erase', identity.id, 'delete', { options: [null, { self: true, kind: 'code' }], deleted: [counts, null] });
    return counts;
  });
}
