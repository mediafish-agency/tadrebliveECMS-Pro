/**
 * A student's LMS account (lms_student_accounts, kept outside `students` so teachers and exports never see it).
 *
 * Resolution order for a create (resolveAccount):
 *   1. the manual «رقم حساب المنصة» (always wins, never filled automatically);
 *   2. the cached auto match, while its identifier is still the student's / guardian's mobile and it belongs to the
 *      current environment + instance;
 *   3. get_accounts_by_user(student mobile), role 'students' only;
 *   4. only when that finds nothing: the guardian's mobile (Egyptian mobile, different from the student's).
 *   A candidate whose identification_number contradicts students.national_id is rejected; among several, the one with
 *   the student's national ID wins (source 'nid'); otherwise the result is ambiguous. A unique match is cached.
 *
 * REST: the student tab (GET), the manual number (PUT, audited; re-queues the student's waiting rows) and the lookup
 * (POST: candidates only, nothing stored).
 */
import { NotFoundException } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import {
  normalizeEgMobile, toLatinDigits,
  type LmsAccountCandidate, type LmsAccountSource, type LmsAutoMatch, type LmsEnvironment, type LmsLookupResult, type LmsStudentLms,
} from '@ecms/shared';
import { runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { lmsStudentAccounts } from '../../db/tenant.schema.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { audit } from '../billing/ledger.js';
import { one, toIso } from '../billing/sql.js';
import { afterCommit } from '../notifications/bus.js';
import { LmsTransportError, type LmsAccount, type LmsClient } from './lms-client.js';
import { lmsError, lmsErrorCodeOf, type LmsOutcome } from './lms-errors.js';
import { lmsClient, recordEvents, type ClientContext } from './lms-runtime.js';
import { credentialsOf, loadSettings, scopeOf } from './lms-settings.js';
import { loadRowsOf, rowDto, type SubscriptionRowDb } from './lms-subscriptions.js';
import { lmsWake } from './lms-wake.js';

export interface StudentFacts {
  id: number;
  phone: string | null;
  guardianPhone: string | null;
  nationalId: string | null;
}

export async function studentFacts(conn: TenantConn, studentId: number): Promise<StudentFacts | undefined> {
  return one<StudentFacts>(conn, sql`
    select id, phone, guardian_phone as "guardianPhone", national_id as "nationalId" from students where id = ${studentId}`);
}

export type AccountRow = typeof lmsStudentAccounts.$inferSelect;

export async function accountRow(conn: TenantConn, studentId: number): Promise<AccountRow | undefined> {
  const [r] = await conn.select().from(lmsStudentAccounts).where(eq(lmsStudentAccounts.studentId, studentId)).limit(1);
  return r;
}

const digits = (v: string | null | undefined): string | null => {
  const d = toLatinDigits(v ?? '').replace(/\D/g, '');
  return d || null;
};

/** The phones searched, in order: the student's mobile, then the guardian's (Egyptian mobile, when different). */
export function searchPhones(s: Pick<StudentFacts, 'phone' | 'guardianPhone'>): { phone: string; source: 'phone' | 'guardian' }[] {
  const out: { phone: string; source: 'phone' | 'guardian' }[] = [];
  const own = normalizeEgMobile(s.phone);
  if (own) out.push({ phone: own, source: 'phone' });
  const guardian = normalizeEgMobile(s.guardianPhone);
  if (guardian && guardian !== own) out.push({ phone: guardian, source: 'guardian' });
  return out;
}

/** The auto match cached for this scope, when its identifier is still one of the student's phones. */
export function validAuto(acc: AccountRow | undefined, scope: { environment: LmsEnvironment; instanceId: number }, s: StudentFacts): LmsAutoMatch | null {
  if (!acc?.autoAccountNumber || !acc.autoSource || acc.autoEnvironment !== scope.environment || acc.autoInstanceId !== scope.instanceId) return null;
  if (!searchPhones(s).some((p) => p.phone === acc.autoIdentifier)) return null;
  return { accountNumber: acc.autoAccountNumber, source: acc.autoSource, identifier: acc.autoIdentifier ?? null, checkedAt: toIso(acc.checkedAt) };
}

export type AccountResolution =
  | { kind: 'found'; accountNumber: string; source: LmsAccountSource }
  | { kind: 'none' }
  | { kind: 'ambiguous' }
  /** the lookup itself failed (LMS refusal or transport): retry later */
  | { kind: 'error'; outcome: LmsOutcome | null; transport: LmsTransportError | null };

type Pick1 = { kind: 'one'; account: LmsAccount; byNid: boolean } | { kind: 'none' } | { kind: 'many' };

/** Among the accounts of one identifier: students only, national-ID contradictions out, the NID breaks ties. */
export function pickAccount(accounts: readonly LmsAccount[], nationalId: string | null): Pick1 {
  const nid = digits(nationalId);
  const cands = accounts.filter((a) => a.role === 'students' && !!a.account_number)
    .filter((a) => !(nid && digits(a.identification_number) && digits(a.identification_number) !== nid));
  if (cands.length === 1) return { kind: 'one', account: cands[0]!, byNid: !!nid && digits(cands[0]!.identification_number) === nid };
  if (!cands.length) return { kind: 'none' };
  const byNid = nid ? cands.filter((a) => digits(a.identification_number) === nid) : [];
  return byNid.length === 1 ? { kind: 'one', account: byNid[0]!, byNid: true } : { kind: 'many' };
}

/** The account a create uses (see the file comment). Caches a unique auto match; never throws for LMS failures. */
export async function resolveAccount(
  conn: TenantConn, client: LmsClient, scope: { environment: LmsEnvironment; instanceId: number }, s: StudentFacts,
): Promise<AccountResolution> {
  const acc = await accountRow(conn, s.id);
  if (acc?.manualAccountNumber) return { kind: 'found', accountNumber: acc.manualAccountNumber, source: 'manual' };
  const cached = validAuto(acc, scope, s);
  if (cached) return { kind: 'found', accountNumber: cached.accountNumber, source: cached.source };

  for (const p of searchPhones(s)) {
    let r;
    try {
      r = await client.getAccountsByUser(scope.instanceId, p.phone);
    } catch (e) {
      if (e instanceof LmsTransportError) return { kind: 'error', outcome: null, transport: e };
      throw e;
    }
    if (r.outcome.kind !== 'ok' || !r.data) return { kind: 'error', outcome: r.outcome, transport: null };
    const pick = pickAccount(r.data.accounts, s.nationalId);
    if (pick.kind === 'many') {
      await cacheAuto(conn, s.id, null);
      return { kind: 'ambiguous' };
    }
    if (pick.kind === 'one') {
      const source: LmsAccountSource = pick.byNid ? 'nid' : p.source;
      await cacheAuto(conn, s.id, { accountNumber: pick.account.account_number!, source, identifier: p.phone, ...scope });
      return { kind: 'found', accountNumber: pick.account.account_number!, source };
    }
  }
  await cacheAuto(conn, s.id, null);
  return { kind: 'none' };
}

/** Store (or clear) the auto match; the manual number is never touched. */
export async function cacheAuto(
  conn: TenantConn, studentId: number,
  m: { accountNumber: string; source: Exclude<LmsAccountSource, 'manual'>; identifier: string; environment: LmsEnvironment; instanceId: number } | null,
): Promise<void> {
  await conn.execute(sql`
    insert into lms_student_accounts (student_id, auto_account_number, auto_source, auto_identifier, auto_environment, auto_instance_id, checked_at, updated_at)
    values (${studentId}, ${m?.accountNumber ?? null}, ${m?.source ?? null}, ${m?.identifier ?? null}, ${m?.environment ?? null}, ${m?.instanceId ?? null}::int, now(), now())
    on conflict (student_id) do update set auto_account_number = excluded.auto_account_number, auto_source = excluded.auto_source,
      auto_identifier = excluded.auto_identifier, auto_environment = excluded.auto_environment, auto_instance_id = excluded.auto_instance_id,
      checked_at = excluded.checked_at, updated_at = excluded.updated_at`);
}

const notFound = () => new NotFoundException({ code: 'student_not_found', message: { ar: 'هذا الطالب غير موجود', en: 'Student not found' } });

/** GET API.lms.student(id): account, auto match, effective account, rows of the current scope (newest month first). */
export async function studentLms(conn: TenantConn, studentId: number): Promise<LmsStudentLms> {
  const s = await studentFacts(conn, studentId);
  if (!s) throw notFound();
  const row = await loadSettings(conn);
  const acc = await accountRow(conn, studentId);
  const scope = row.instanceId != null ? { environment: row.environment, instanceId: row.instanceId } : null;
  const auto = scope ? validAuto(acc, scope, s) : null;
  const manual = acc?.manualAccountNumber ?? null;
  const list: SubscriptionRowDb[] = scope ? await loadRowsOf(conn, { studentId, ...scope }) : [];
  return {
    studentId, enabled: row.enabled, environment: row.environment, instanceId: row.instanceId ?? null,
    manualAccountNumber: manual, auto,
    effective: manual ? { accountNumber: manual, source: 'manual' } : auto ? { accountNumber: auto.accountNumber, source: auto.source } : null,
    rows: list.map(rowDto),
  };
}

/** PUT API.lms.studentAccount(id): set / clear the manual number (audited); the waiting rows run again. */
export async function setManualAccount(tenant: TenantRecord, studentId: number, accountNumber: string | null, actor: { userId: number | null; ip: string | null }): Promise<LmsStudentLms> {
  const requeued = await runInTx(async (tx) => {
    if (!(await studentFacts(tx, studentId))) throw notFound();
    const before = await accountRow(tx, studentId);
    await tx.execute(sql`
      insert into lms_student_accounts (student_id, manual_account_number, updated_at, updated_by)
      values (${studentId}, ${accountNumber}, now(), ${actor.userId}::int)
      on conflict (student_id) do update set manual_account_number = excluded.manual_account_number, updated_at = now(), updated_by = excluded.updated_by`);
    if ((before?.manualAccountNumber ?? null) !== accountNumber) {
      await audit(tx, {
        userId: actor.userId, model: 'lms-student-account', recordId: studentId, action: 'update', ip: actor.ip,
        changes: { manualAccountNumber: [before?.manualAccountNumber ?? null, accountNumber] },
      });
    }
    // the rows that waited for an account run again (a leased row is only re-timed: the worker owns its status)
    const r = await tx.execute(sql`
      update lms_subscriptions r set
        status = case when r.locked_until is null or r.locked_until < now() then 'pending' else r.status end,
        status_reason = case when r.locked_until is null or r.locked_until < now() then null else r.status_reason end,
        attempts = 0, next_attempt_at = now(), updated_at = now()
      from lms_settings s
      where s.id = 1 and r.environment = s.environment and r.instance_id = s.instance_id and r.student_id = ${studentId}
        and r.status in ('no_account', 'ambiguous') and r.desired`);
    return r.rowCount ?? 0;
  });
  if (requeued) afterCommit(() => lmsWake(tenant));
  return studentLms(tdb(), studentId);
}

/** POST API.lms.studentLookup(id): candidates of the identifier, or of the student's / guardian's mobile. Stores nothing. */
export async function lookupAccounts(tenant: TenantRecord, studentId: number, identifier: string | undefined): Promise<LmsLookupResult> {
  const conn = tdb();
  const s = await studentFacts(conn, studentId);
  if (!s) throw notFound();
  const row = await loadSettings(conn);
  const scope = scopeOf(row);
  const calls: NonNullable<ClientContext['calls']> = [];
  const client = lmsClient(credentialsOf(row, tenant), { tenant, calls });
  const searches: { identifier: string; matchedBy: LmsAccountCandidate['matchedBy'] }[] = identifier
    ? [{ identifier: normalizeEgMobile(identifier) ?? identifier.trim(), matchedBy: 'identifier' }]
    : searchPhones(s).map((p) => ({ identifier: p.phone, matchedBy: p.source }));
  const nid = digits(s.nationalId);
  const candidates: LmsAccountCandidate[] = [];
  const searched: LmsLookupResult['searched'] = [];
  try {
    for (const q of searches) {
      const r = await client.getAccountsByUser(scope.instanceId, q.identifier);
      if (r.outcome.kind !== 'ok' || !r.data) throw lmsError(lmsErrorCodeOf(r.outcome));
      const found = r.data.accounts.filter((a) => a.role === 'students' && !!a.account_number);
      searched.push({ identifier: q.identifier, matchedBy: q.matchedBy, found: found.length });
      for (const a of found) {
        if (candidates.some((c) => c.accountNumber === a.account_number)) continue;
        const theirs = digits(a.identification_number);
        candidates.push({
          accountNumber: a.account_number!, displayName: a.display_name, educationGrade: a.education_grade, matchedBy: q.matchedBy,
          nidMatch: nid && theirs ? nid === theirs : null,
        });
      }
    }
  } catch (e) {
    if (e instanceof LmsTransportError) throw lmsError('lms_unreachable');
    throw e;
  } finally {
    await recordEvents(conn, calls).catch(() => undefined);
  }
  return { candidates, searched };
}
