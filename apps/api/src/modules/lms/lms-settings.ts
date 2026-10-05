/**
 * The center's LMS connection (lms_settings, singleton row 1): read, DTO, save, connection test, status.
 *
 * Rules (shared lms.ts LmsSettingsUpdate):
 * - the secret is write-only: sealed with the secret box (AAD bound to the center's DB name), never returned, logged
 *   or audited (the audit entry says `secretChanged: true`); every save reseals with the current key;
 * - without ECMS_SECRET_KEY the PUT answers 503 lms_server_key_missing (nothing can be sealed);
 * - enabling (or saving while enabled), choosing an instance, or changing keys / environment while an instance is set
 *   needs working credentials and the instance among get_instances: the LMS call runs first, then the transaction;
 * - switching to production needs confirmProduction; changing the environment without an instanceId clears the
 *   instance and disables the integration;
 * - a successful save un-pauses; the first enable without syncFromMonth takes the current Cairo month;
 * - enabling (or a new environment / instance / earlier sync month while enabled) queues every settled month from
 *   syncFromMonth plus the scope's existing rows, so reconcile derives them; disabling marks the untouched rows
 *   `disabled` (integration_disabled), re-derived on the next enable.
 */
import { eq, sql } from 'drizzle-orm';
import {
  LMS_ATTENTION_STATUSES, LMS_ERRORS, cairoToday, firstOfMonth, isLmsSyncStatus, lmsPublicKeyHint,
  type LmsErrorCode, type LmsInstance, type LmsPausedReason, type LmsSettingsDto, type LmsStatus, type LmsSyncStatus,
  type LmsTestResult,
} from '@ecms/shared';
import { lmsSecretAad, secretBox, SecretBoxError } from '../../core/crypto/secret-box.js';
import { runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { lmsSettings } from '../../db/tenant.schema.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { audit } from '../billing/ledger.js';
import { rows, toIso } from '../billing/sql.js';
import { afterCommit } from '../notifications/bus.js';
import { LmsTransportError, type LmsCredentials } from './lms-client.js';
import { lmsError, lmsErrorCodeOf } from './lms-errors.js';
import { REVOCATION_SQL, lmsClient, noteEnabled, recordEvents, type ClientContext } from './lms-runtime.js';
import type { LmsSettingsUpdateBody, LmsTestRequestBody } from './lms.schemas.js';
import { lmsWake } from './lms-wake.js';

export type LmsSettingsRow = typeof lmsSettings.$inferSelect;

/** The singleton row (inserted by migration 0006; recreated defensively). */
export async function loadSettings(conn: TenantConn): Promise<LmsSettingsRow> {
  const [row] = await conn.select().from(lmsSettings).where(eq(lmsSettings.id, 1)).limit(1);
  if (row) return row;
  await conn.execute(sql`insert into lms_settings (id) values (1) on conflict (id) do nothing`);
  const [again] = await conn.select().from(lmsSettings).where(eq(lmsSettings.id, 1)).limit(1);
  return again!;
}

const PAUSED: ReadonlySet<string> = new Set<LmsPausedReason>(['lms_auth_failed', 'lms_forbidden', 'lms_secret_unreadable']);
const pausedReason = (v: string | null): LmsPausedReason | null => (v && PAUSED.has(v) ? (v as LmsPausedReason) : null);

export function settingsDto(row: LmsSettingsRow): LmsSettingsDto {
  return {
    enabled: row.enabled,
    environment: row.environment,
    publicKeyHint: lmsPublicKeyHint(row.publicKey),
    hasSecret: !!row.secretEnc,
    secretUpdatedAt: toIso(row.secretUpdatedAt),
    instanceId: row.instanceId ?? null,
    instanceName: row.instanceName ?? null,
    syncFromMonth: row.syncFromMonth ?? null,
    paused: !!row.pausedReason,
    pausedReason: pausedReason(row.pausedReason),
    pausedAt: toIso(row.pausedAt),
    lastTestAt: toIso(row.lastTestAt),
    lastTestOk: row.lastTestOk ?? null,
    lastTestCode: (row.lastTestCode as LmsSettingsDto['lastTestCode']) ?? null,
    updatedAt: toIso(row.updatedAt),
    serverKeyReady: secretBox().ready,
  };
}

/**
 * The saved secret in clear (only to build a client; never returned or logged). Errors: 503 lms_server_key_missing
 * without ECMS_SECRET_KEY; 409 lms_not_configured when none is saved or it does not open (another center's value, a
 * removed key: it must be entered again).
 */
export function openSecret(row: Pick<LmsSettingsRow, 'secretEnc'>, tenant: Pick<TenantRecord, 'dbName'>): { secret: string; needsReseal: boolean } {
  if (!row.secretEnc) throw lmsError('lms_not_configured', { missing: 'secret' });
  const box = secretBox();
  if (!box.ready) throw lmsError('lms_server_key_missing');
  try {
    const r = box.open(row.secretEnc, lmsSecretAad(tenant.dbName));
    return { secret: r.plain, needsReseal: r.needsReseal };
  } catch (e) {
    if (e instanceof SecretBoxError && e.code === 'key_missing') throw lmsError('lms_server_key_missing');
    throw lmsError('lms_not_configured', { missing: 'secret', reason: 'unreadable' });
  }
}

/** The saved credentials without throwing: why they are not usable when they are not. */
export function tryCredentials(row: LmsSettingsRow, tenant: Pick<TenantRecord, 'dbName'>):
  { ok: true; creds: LmsCredentials } | { ok: false; why: 'missing' | 'unreadable' | 'key_missing' } {
  if (!row.publicKey || !row.secretEnc) return { ok: false, why: 'missing' };
  const box = secretBox();
  if (!box.ready) return { ok: false, why: 'key_missing' };
  try {
    return { ok: true, creds: { publicKey: row.publicKey, secret: box.open(row.secretEnc, lmsSecretAad(tenant.dbName)).plain, environment: row.environment } };
  } catch {
    return { ok: false, why: 'unreadable' };
  }
}

/** Credentials of the saved settings (409 lms_not_configured without a public key / secret). */
export function credentialsOf(row: LmsSettingsRow, tenant: Pick<TenantRecord, 'dbName'>): LmsCredentials {
  if (!row.publicKey) throw lmsError('lms_not_configured', { missing: 'publicKey' });
  return { publicKey: row.publicKey, secret: openSecret(row, tenant).secret, environment: row.environment };
}

/** Saved credentials + instance, or 409 lms_not_configured. */
export function scopeOf(row: LmsSettingsRow): { environment: LmsSettingsRow['environment']; instanceId: number } {
  if (row.instanceId == null) throw lmsError('lms_not_configured', { missing: 'instanceId' });
  return { environment: row.environment, instanceId: row.instanceId };
}

/** The current Cairo month 'YYYY-MM-01'. */
export const currentMonth = (): string => firstOfMonth(cairoToday())!;

interface InstancesCheck {
  instances: LmsInstance[];
}

/** get_instances with these credentials; LMS refusals → API errors (422 / 502). */
async function fetchInstances(creds: LmsCredentials, c: ClientContext): Promise<InstancesCheck> {
  try {
    const r = await lmsClient(creds, c).getInstances();
    if (r.outcome.kind !== 'ok' || !r.data) throw lmsError(lmsErrorCodeOf(r.outcome));
    return { instances: r.data.instances };
  } catch (e) {
    if (e instanceof LmsTransportError) throw lmsError('lms_unreachable');
    throw e;
  }
}

/**
 * Queue (student, month) pairs of a scope for reconcile: every settled monthly installment from `fromMonth`, plus the
 * pairs of the scope's existing rows (so disabled / frozen rows are re-derived). Returns the number queued.
 */
export async function requeueScope(tx: TenantConn, scope: { environment: string; instanceId: number }, fromMonth: string): Promise<number> {
  const r = await tx.execute(sql`
    insert into lms_queue (student_id, period_month, due_at)
    select student_id, period_month, now() from (
      select i.student_id, i.period_month from installments i
      where i.kind = 'monthly' and i.period_month >= ${fromMonth}::date and i.state in ('open', 'paid') and i.residual <= 0
      union
      select r.student_id, r.period_month from lms_subscriptions r
      where r.environment = ${scope.environment} and r.instance_id = ${scope.instanceId} and r.status <> 'removed'
    ) x
    order by student_id, period_month
    on conflict (student_id, period_month) do update set due_at = excluded.due_at`);
  return r.rowCount ?? 0;
}

/** PUT API.lms.settings. */
export async function saveSettings(tenant: TenantRecord, body: LmsSettingsUpdateBody, actor: { userId: number | null; ip: string | null }): Promise<LmsSettingsDto> {
  const box = secretBox();
  if (!box.ready) throw lmsError('lms_server_key_missing');
  const aad = lmsSecretAad(tenant.dbName);
  const cur = await loadSettings(tdb());

  const environment = body.environment ?? cur.environment;
  const envChanged = environment !== cur.environment;
  if (envChanged && environment === 'production' && body.confirmProduction !== true) throw lmsError('lms_confirm_production');

  const publicKey = body.publicKey ?? cur.publicKey ?? null;
  let secret: string | null = body.secret ?? null;
  if (secret === null && cur.secretEnc) {
    try {
      secret = box.open(cur.secretEnc, aad).plain;
    } catch {
      secret = null; // unreadable: must be entered again (any check below answers lms_not_configured)
    }
  }

  let instanceId: number | null = body.instanceId !== undefined ? body.instanceId : envChanged ? null : (cur.instanceId ?? null);
  let enabled = body.enabled ?? cur.enabled;
  if (instanceId === null && enabled) {
    if (body.enabled === true) throw lmsError('lms_not_configured', { missing: 'instanceId' });
    enabled = false; // the environment changed without an instance: the integration stops
  }
  // the current scope still owes the LMS a remove / suspend (or holds a write in doubt): it would be frozen
  const scopeChanging = envChanged || instanceId !== (cur.instanceId ?? null);
  if (scopeChanging && cur.instanceId != null && body.confirmPendingRevocations !== true) {
    const left = await rows<{ n: number }>(tdb(), sql`select count(*)::int as n from lms_subscriptions r
      where r.environment = ${cur.environment} and r.instance_id = ${cur.instanceId} and ${REVOCATION_SQL}`);
    if (left[0]?.n) throw lmsError('lms_pending_revocations', { count: left[0].n });
  }
  const keysChanged = body.publicKey !== undefined || body.secret !== undefined;
  const needsCheck = enabled || (instanceId !== null && (instanceId !== cur.instanceId || keysChanged || envChanged));

  let instanceName: string | null = instanceId === null ? null : instanceId === cur.instanceId && !envChanged ? (cur.instanceName ?? null) : null;
  let tested = false;
  const calls: ClientContext['calls'] = [];
  if (needsCheck) {
    if (!publicKey || !secret) throw lmsError('lms_not_configured', { missing: !publicKey ? 'publicKey' : 'secret' });
    try {
      const { instances } = await fetchInstances({ publicKey, secret, environment }, { tenant, calls });
      const found = instances.find((i) => i.id === instanceId);
      if (!found) throw lmsError('lms_instance_not_found');
      instanceName = found.name;
      tested = true;
    } finally {
      await recordEvents(tdb(), calls).catch(() => undefined);
    }
  }

  let syncFrom = body.syncFromMonth !== undefined ? body.syncFromMonth : (cur.syncFromMonth ?? null);
  if (enabled && !syncFrom) syncFrom = currentMonth();

  const sealedNew = body.secret !== undefined ? box.seal(body.secret, aad) : null;
  // every save reseals a value still on an old key
  const resealed = !sealedNew && cur.secretEnc && secret && box.needsReseal(cur.secretEnc) ? box.seal(secret, aad) : null;
  const secretEnc = sealedNew ?? resealed ?? cur.secretEnc ?? null;

  const scopeChanged = envChanged || instanceId !== cur.instanceId;
  const out = await runInTx(async (tx) => {
    const [row] = await tx.update(lmsSettings).set({
      enabled, environment, publicKey, secretEnc, instanceId, instanceName, syncFromMonth: syncFrom,
      ...(sealedNew ? { secretUpdatedAt: new Date() } : {}),
      // a successful save un-pauses
      pausedReason: null, pausedAt: null,
      ...(tested ? { lastTestAt: new Date(), lastTestOk: true, lastTestCode: 'ok' } : {}),
      updatedAt: new Date(), updatedBy: actor.userId,
    }).where(eq(lmsSettings.id, 1)).returning();

    if (enabled && instanceId !== null && syncFrom && (!cur.enabled || scopeChanged || (cur.syncFromMonth ?? '') > syncFrom)) {
      await requeueScope(tx, { environment, instanceId }, syncFrom);
    }
    if (cur.enabled && cur.instanceId != null && (!enabled || scopeChanged)) {
      // the old scope stops: rows that never reached the LMS wait as disabled (re-derived when it is enabled again)
      await tx.execute(sql`
        update lms_subscriptions set status = 'disabled', status_reason = 'integration_disabled', next_attempt_at = null, updated_at = now()
        where environment = ${cur.environment} and instance_id = ${cur.instanceId} and subscription_id is null and not in_doubt
          and status in ('pending', 'no_mapping', 'no_account', 'ambiguous', 'failed')`);
    }

    const changes: Record<string, unknown> = {};
    if (body.publicKey !== undefined && body.publicKey !== cur.publicKey) changes['publicKeyHint'] = [lmsPublicKeyHint(cur.publicKey), lmsPublicKeyHint(body.publicKey)];
    if (sealedNew) changes['secretChanged'] = true;
    if (envChanged) changes['environment'] = [cur.environment, environment];
    if (instanceId !== cur.instanceId) changes['instanceId'] = [cur.instanceId, instanceId];
    if (enabled !== cur.enabled) changes['enabled'] = [cur.enabled, enabled];
    if (syncFrom !== (cur.syncFromMonth ?? null)) changes['syncFromMonth'] = [cur.syncFromMonth ?? null, syncFrom];
    if (cur.pausedReason) changes['unpaused'] = cur.pausedReason;
    if (scopeChanging && body.confirmPendingRevocations) changes['confirmPendingRevocations'] = true;
    await audit(tx, { userId: actor.userId, model: 'lms-settings', recordId: 1, action: 'update', changes, ip: actor.ip });
    return row!;
  });
  noteEnabled(tenant.id, out.enabled);
  if (out.enabled) afterCommit(() => lmsWake(tenant));
  return settingsDto(out);
}

/** POST API.lms.settingsTest: get_instances with the given (else saved) values. Never throws for an LMS refusal. */
export async function testSettings(tenant: TenantRecord, body: LmsTestRequestBody): Promise<LmsTestResult> {
  const db = tdb();
  const cur = await loadSettings(db);
  const environment = body.environment ?? cur.environment;
  const publicKey = body.publicKey ?? cur.publicKey ?? null;
  const testedAt = new Date().toISOString();
  const result = (code: 'ok' | LmsErrorCode, instances: LmsInstance[] = []): LmsTestResult => ({
    ok: code === 'ok', code, message: code === 'ok' ? null : LMS_ERRORS[code].message, environment, instances, testedAt,
  });

  let secret: string | null = body.secret ?? null;
  if (!secret && cur.secretEnc) {
    try {
      secret = openSecret(cur, tenant).secret;
    } catch (e) {
      const code = (e as { getResponse?: () => { code?: string } }).getResponse?.()?.code;
      return result(code === 'lms_server_key_missing' ? 'lms_server_key_missing' : 'lms_not_configured');
    }
  }
  if (!publicKey || !secret) return result('lms_not_configured');

  const calls: ClientContext['calls'] = [];
  let out: LmsTestResult;
  try {
    const r = await lmsClient({ publicKey, secret, environment }, { tenant, calls }).getInstances();
    out = r.outcome.kind === 'ok' && r.data ? result('ok', r.data.instances) : result(lmsErrorCodeOf(r.outcome));
  } catch (e) {
    if (!(e instanceof LmsTransportError)) throw e;
    out = result('lms_unreachable');
  }
  await recordEvents(db, calls).catch(() => undefined);

  // only a test of the saved credentials is remembered (and un-pauses)
  const saved = body.publicKey === undefined && body.secret === undefined && environment === cur.environment;
  if (saved) {
    await db.update(lmsSettings).set({
      lastTestAt: new Date(testedAt), lastTestOk: out.ok, lastTestCode: out.code,
      ...(out.ok ? { pausedReason: null, pausedAt: null } : {}),
    }).where(eq(lmsSettings.id, 1));
    if (out.ok && cur.pausedReason && cur.enabled) lmsWake(tenant);
  }
  return out;
}

/** GET API.lms.status. */
export async function lmsStatus(conn: TenantConn): Promise<LmsStatus> {
  const row = await loadSettings(conn);
  const counts: Partial<Record<LmsSyncStatus, number>> = {};
  if (row.instanceId != null) {
    const list = await rows<{ status: string; n: number }>(conn, sql`
      select status, count(*)::int as n from lms_subscriptions
      where environment = ${row.environment} and instance_id = ${row.instanceId} group by status`);
    for (const r of list) if (isLmsSyncStatus(r.status)) counts[r.status] = r.n;
  }
  const attention = LMS_ATTENTION_STATUSES.reduce((n, s) => n + (counts[s] ?? 0), 0);
  return {
    configured: !!row.publicKey && !!row.secretEnc && row.instanceId != null,
    enabled: row.enabled,
    environment: row.environment,
    instanceId: row.instanceId ?? null,
    instanceName: row.instanceName ?? null,
    paused: !!row.pausedReason,
    pausedReason: pausedReason(row.pausedReason),
    attention,
    counts,
    serverKeyReady: secretBox().ready,
  };
}
