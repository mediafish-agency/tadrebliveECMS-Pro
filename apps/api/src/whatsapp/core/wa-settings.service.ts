/**
 * OWNER: M1. «واتساب للأعمال» — the center's connection (wa-settings.controller.ts is the HTTP contract; the
 * modules/lms/lms-settings.ts test-then-seal pattern):
 *   - the token and the App Secret are WRITE-ONLY: the DTO says hasToken / tokenHint (its last 4 characters) /
 *     appSecretSet; the audit row says `secretChanged: true`, never a value;
 *   - new credentials are TESTED (wa-check.ts) before anything is sealed; a failing test stores nothing;
 *   - the token is sealed in the center's wa_settings (AAD waTokenAad(db)), the App Secret + ids in the PLATFORM's
 *     wa_routes (AAD waAppSecretAad(tenantId)): ONE tenant transaction with the platform transaction committed inside it
 *     just before its own commit (the portal-erase pattern: a platform failure rolls everything back);
 *   - phone_number_id is unique among active routes (409 wa_phone_in_use, checked first and backed by the index); so is
 *     the Meta app (409 wa_app_in_use, R5 Q5: one app has one webhook address — checked once the test passed, then
 *     again under a per-app advisory lock in the platform transaction);
 *   - 503 wa_server_key_missing without ECMS_SECRET_KEY when something must be sealed;
 *   - a read_only center saves only a NARROWING (enabled off, a toggle off, a lower cap): anything else 402;
 *   - every change tells the listeners (OTP readiness, the webhook route cache) after the commit.
 */
import { sql } from 'drizzle-orm';
import {
  WA_HOOK_PATH_PREFIX, WA_LIMITS, WHATSAPP_PROCESSOR_NOTICE, waHookUrl, type WaErrorCode, type WaQuality, type WaSettingsDto, type WaSettingsWrite, type WaTestRequest,
  type WaTestResult, type WaWebhookSetupResult,
} from '@ecms/shared';
import { accessMessage } from '../../auth/subscription-access.js';
import { env, isProd } from '../../config/env.js';
import { secretBox } from '../../core/crypto/secret-box.js';
import { apiError } from '../../core/http/errors.js';
import { publicUrl } from '../../core/tenancy/host.js';
import { runInPlatformTx, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { audit } from '../../modules/billing/ledger.js';
import { isUniqueViolation, toIso } from '../../modules/billing/sql.js';
import { afterCommit } from '../../modules/notifications/bus.js';
import { waAppSecretAad, waTokenAad } from '../contracts.js';
import { waError } from '../wa-http.js';
import { loadWaSettings, type WaSettingsRow } from '../wa-state.js';
import { waGraph, type WaGraphError } from './graph.js';
import { checkWaCredentials, toTestResult, type WaCandidate, type WaCheckOutcome } from './wa-check.js';
import { loadRoute, newHookKey, newVerifyToken, openAppSecret, openToken, type WaRouteRow } from './wa-creds.js';
import { waConfigChanged } from './wa-listeners.js';
import { waSentToday } from './wa-sql.js';
import { waWake } from './wa-wake.js';

export interface WaActor {
  userId: number | null;
  ip: string | null;
  isOwner: boolean;
  /** the center is read_only (the route is @AllowReadOnly): only a narrowing is saved */
  readOnly: boolean;
}

/** The fields Meta subscribes the app to («ضبط الاستقبال تلقائيًا»). */
export const WA_WEBHOOK_FIELDS = [
  'messages', 'message_template_status_update', 'template_category_update', 'message_template_quality_update', 'phone_number_quality_update',
  'phone_number_name_update', 'account_update',
] as const;

let hookOriginOverride: string | null = null;
/** The origin of the webhook URL: the PLATFORM host (https in production; the dev web server otherwise). */
export const waHookOrigin = (): string => hookOriginOverride ?? publicUrl(env().PLATFORM_HOST, isProd(), env().DEV_WEB_PORT);
/** Tests only: where Meta (the fake) reaches the API. */
export function setWaHookOriginForTests(origin: string | null): void {
  hookOriginOverride = origin;
}

/** The singleton (inserted by migration 0015; recreated defensively). */
export async function ensureWaSettings(conn: TenantConn): Promise<WaSettingsRow> {
  const row = await loadWaSettings(conn);
  if (row) return row;
  await conn.execute(sql`insert into wa_settings (id) values (1) on conflict (id) do nothing`);
  return (await loadWaSettings(conn))!;
}

const hint = (token: string): string => token.slice(-WA_LIMITS.tokenHintChars);
const configured = (s: WaSettingsRow, r: WaRouteRow | null): boolean => !!(s.tokenEnc && s.phoneNumberId && s.wabaId && r?.appSecretEnc && r.appId);

/** WaSettingsDto of the stored row (+ the route). Never a token or a secret. */
export async function waSettingsDto(conn: TenantConn, tenant: Pick<TenantRecord, 'id'>, viewer: { isOwner: boolean }): Promise<WaSettingsDto> {
  const s = await ensureWaSettings(conn);
  const r = await loadRoute(platformDb(), tenant.id);
  const by = s.noticeAcceptedBy
    ? ((await conn.execute(sql`select name from users where id = ${s.noticeAcceptedBy}`)).rows[0] as { name?: string } | undefined)?.name ?? null
    : null;
  const lastTest = s.lastTestAt ? { at: toIso(s.lastTestAt)!, ok: s.lastTestOk === true, code: s.lastTestCode ?? 'wa_test_failed' } : null;
  return {
    configured: configured(s, r),
    enabled: s.enabled,
    active: s.enabled && s.noticeVersion !== null && s.pausedReason === null,
    phoneNumberId: s.phoneNumberId ?? null,
    wabaId: s.wabaId ?? null,
    appId: s.appId ?? r?.appId ?? null,
    hasToken: !!s.tokenEnc,
    tokenHint: s.tokenEnc ? (s.tokenHint ?? null) : null,
    tokenExpiresAt: toIso(s.tokenExpiresAt),
    appSecretSet: !!r?.appSecretEnc,
    displayPhone: s.displayPhone ?? null,
    verifiedName: s.verifiedName ?? null,
    quality: (s.quality as WaQuality | null) ?? null,
    tier: s.tier ?? null,
    registered: s.registered ?? null,
    webhook: {
      url: r ? waHookUrl(waHookOrigin(), r.hookKey) : null,
      verifyToken: r?.verifyToken ?? null,
      verifiedAt: toIso(r?.verifiedAt),
      subscribedAt: toIso(r?.subscribedAt),
      lastEventAt: toIso(r?.lastEventAt),
    },
    otpEnabled: s.otpEnabled,
    autoAbsence: s.autoAbsence,
    autoAbsenceDelayMin: s.autoAbsenceDelayMin,
    autoResults: s.autoResults,
    autoResultsDelayMin: s.autoResultsDelayMin,
    autoExams: s.autoExams,
    autoToStudents: s.autoToStudents,
    chatEnabled: s.chatEnabled,
    readReceipts: s.readReceipts,
    dailyCap: s.dailyCap,
    sentToday: await waSentToday(conn),
    notice: { version: s.noticeVersion ?? null, current: WHATSAPP_PROCESSOR_NOTICE.version, acceptedAt: toIso(s.noticeAcceptedAt), acceptedBy: by },
    canAcceptNotice: viewer.isOwner,
    pausedReason: s.pausedReason ?? null,
    pausedAt: toIso(s.pausedAt),
    lastTest,
  };
}

/* ------------------------------------------------------------------ the candidate credentials */

const CRED_KEYS = ['phoneNumberId', 'wabaId', 'appId', 'token', 'appSecret'] as const;
const hasCreds = (b: WaTestRequest): boolean => CRED_KEYS.some((k) => b[k] !== undefined);

interface Candidate extends WaCandidate {
  /** the stored token / secret no longer opens (another key): it must be entered again */
  tokenUnreadable: boolean;
  secretUnreadable: boolean;
  tokenNeedsReseal: boolean;
  secretNeedsReseal: boolean;
}

function candidateOf(b: WaTestRequest, s: WaSettingsRow, r: WaRouteRow | null, tenant: Pick<TenantRecord, 'id' | 'dbName'>): Candidate {
  const tok = b.token === undefined ? openToken(s, tenant.dbName) : null;
  const sec = b.appSecret === undefined ? openAppSecret(r, tenant.id) : null;
  return {
    phoneNumberId: b.phoneNumberId ?? s.phoneNumberId ?? null,
    wabaId: b.wabaId ?? s.wabaId ?? null,
    appId: b.appId ?? s.appId ?? r?.appId ?? null,
    token: b.token ?? (tok?.ok ? tok.value : null),
    appSecret: b.appSecret ?? (sec?.ok ? sec.value : null),
    tokenUnreadable: !!tok && !tok.ok && tok.why !== 'missing',
    secretUnreadable: !!sec && !sec.ok && sec.why !== 'missing',
    tokenNeedsReseal: !!tok?.ok && tok.needsReseal,
    secretNeedsReseal: !!sec?.ok && sec.needsReseal,
  };
}

const missingOf = (c: WaCandidate): string[] => CRED_KEYS.filter((k) => !c[k]);

/** The HTTP error of a failed test (the specific code; 503 when Meta was unreachable). */
function testError(o: WaCheckOutcome): never {
  const code = (['wa_token_invalid', 'wa_scopes_missing', 'wa_app_secret_invalid', 'wa_phone_not_in_waba', 'wa_graph_unavailable', 'wa_not_configured'] as const)
    .find((c) => c === o.code) ?? 'wa_test_failed';
  throw waError(code as WaErrorCode, { code: o.code, checks: o.checks });
}

/**
 * 409 wa_app_in_use when another center's ACTIVE route uses the same Meta app (R5 Q5 / O1): an app has ONE webhook
 * subscription (its callback URL), so a second center's «ضبط الاستقبال تلقائيًا» would move the first center's events to
 * its own hook. Checked once the credentials passed the test (the App Secret proven: no oracle for an app id) and again
 * under a lock in the platform transaction.
 */
async function assertAppFree(conn: Pick<ReturnType<typeof platformDb>, 'execute'>, tenantId: number, appId: string): Promise<void> {
  const r = await conn.execute(sql`select 1 from wa_routes where app_id = ${appId} and status = 'active' and tenant_id <> ${tenantId} limit 1`);
  if (r.rows.length) throw waError('wa_app_in_use');
}

/** 409 wa_phone_in_use when another center's ACTIVE route holds the number. */
async function assertPhoneFree(tenantId: number, phoneNumberId: string): Promise<void> {
  const r = await platformDb().execute(sql`select 1 from wa_routes where phone_number_id = ${phoneNumberId} and status = 'active' and tenant_id <> ${tenantId} limit 1`);
  if (r.rows.length) throw waError('wa_phone_in_use');
}

const readOnlyRefusal = (isOwner: boolean) =>
  apiError(402, 'subscription_read_only', accessMessage('subscription_read_only', isOwner), { access: 'read_only' });

type Toggles = Pick<WaSettingsRow, 'enabled' | 'otpEnabled' | 'autoAbsence' | 'autoAbsenceDelayMin' | 'autoResults' | 'autoResultsDelayMin' | 'autoExams'
  | 'autoToStudents' | 'chatEnabled' | 'readReceipts' | 'dailyCap'>;
const SWITCHES = ['enabled', 'otpEnabled', 'autoAbsence', 'autoResults', 'autoExams', 'autoToStudents', 'chatEnabled', 'readReceipts'] as const;

/** Whether `next` gives more than `cur` (a switch on, a higher cap, another delay): refused in read_only. */
export function waSettingsWiden(cur: Toggles, next: Toggles): boolean {
  return SWITCHES.some((k) => next[k] && !cur[k]) || next.dailyCap > cur.dailyCap
    || next.autoAbsenceDelayMin !== cur.autoAbsenceDelayMin || next.autoResultsDelayMin !== cur.autoResultsDelayMin;
}

/* ------------------------------------------------------------------ PUT */

/** PUT WA_PATHS.settings (see the file comment and the controller's contract). */
export async function saveWaSettings(tenant: TenantRecord, body: WaSettingsWrite, actor: WaActor): Promise<WaSettingsDto> {
  const db = tdb();
  const cur = await ensureWaSettings(db);
  const route = await loadRoute(platformDb(), tenant.id);
  const credsGiven = hasCreds(body);
  const next: Toggles = {
    enabled: body.enabled ?? cur.enabled,
    otpEnabled: body.otpEnabled ?? cur.otpEnabled,
    autoAbsence: body.autoAbsence ?? cur.autoAbsence,
    autoAbsenceDelayMin: body.autoAbsenceDelayMin ?? cur.autoAbsenceDelayMin,
    autoResults: body.autoResults ?? cur.autoResults,
    autoResultsDelayMin: body.autoResultsDelayMin ?? cur.autoResultsDelayMin,
    autoExams: body.autoExams ?? cur.autoExams,
    autoToStudents: body.autoToStudents ?? cur.autoToStudents,
    chatEnabled: body.chatEnabled ?? cur.chatEnabled,
    readReceipts: body.readReceipts ?? cur.readReceipts,
    dailyCap: body.dailyCap ?? cur.dailyCap,
  };
  if (actor.readOnly && (credsGiven || waSettingsWiden(cur, next))) throw readOnlyRefusal(actor.isOwner);

  let checked: WaCheckOutcome | null = null;
  let cand: Candidate | null = null;
  let tokenEnc = cur.tokenEnc ?? null;
  let secretEnc = route?.appSecretEnc ?? null;
  const box = secretBox();
  if (credsGiven) {
    if (!box.ready) throw waError('wa_server_key_missing');
    cand = candidateOf(body, cur, route, tenant);
    const missing = missingOf(cand);
    if (missing.length) throw waError('wa_not_configured', { missing, unreadable: cand.tokenUnreadable || cand.secretUnreadable });
    await assertPhoneFree(tenant.id, cand.phoneNumberId!);
    checked = await checkWaCredentials(cand);
    if (!checked.ok) testError(checked);
    // after the test: only someone holding the app's own secret learns that another center uses it (no oracle)
    await assertAppFree(platformDb(), tenant.id, cand.appId!);
    if (body.token !== undefined || cand.tokenNeedsReseal) tokenEnc = box.seal(cand.token!, waTokenAad(tenant.dbName));
    if (body.appSecret !== undefined || cand.secretNeedsReseal || !route) secretEnc = box.seal(cand.appSecret!, waAppSecretAad(tenant.id));
  }

  const phoneNumberId = cand?.phoneNumberId ?? cur.phoneNumberId ?? null;
  const wabaId = cand?.wabaId ?? cur.wabaId ?? null;
  const appId = cand?.appId ?? cur.appId ?? null;
  const registered = checked?.phone ? checked.phone.registered : (cur.registered ?? null);
  if (next.enabled && !cur.enabled) {
    if (cur.noticeVersion === null) throw waError('wa_notice_required', { current: WHATSAPP_PROCESSOR_NOTICE.version });
    if (!tokenEnc || !phoneNumberId || !wabaId || !secretEnc) throw waError('wa_not_configured');
    if (registered === false) throw waError('wa_phone_unregistered');
  }
  const wabaChanged = !!cur.wabaId && wabaId !== cur.wabaId;
  const appChanged = !!route?.appId && appId !== route.appId;

  const changes: Record<string, unknown> = {};
  for (const k of Object.keys(next) as (keyof Toggles)[]) if (next[k] !== cur[k]) changes[k] = [cur[k], next[k]];
  if (phoneNumberId !== (cur.phoneNumberId ?? null)) changes['phoneNumberId'] = [cur.phoneNumberId ?? null, phoneNumberId];
  if (wabaId !== (cur.wabaId ?? null)) changes['wabaId'] = [cur.wabaId ?? null, wabaId];
  if (appId !== (cur.appId ?? null)) changes['appId'] = [cur.appId ?? null, appId];
  if (body.token !== undefined || body.appSecret !== undefined) changes['secretChanged'] = true;
  if (credsGiven && cur.pausedReason) changes['unpaused'] = cur.pausedReason;
  if (!Object.keys(changes).length && !credsGiven) return waSettingsDto(db, tenant, actor);

  const p = checked?.phone ?? null;
  await runInTx(async (tx) => {
    await tx.execute(sql`update wa_settings set
      enabled = ${next.enabled}, otp_enabled = ${next.otpEnabled}, auto_absence = ${next.autoAbsence}, auto_absence_delay_min = ${next.autoAbsenceDelayMin},
      auto_results = ${next.autoResults}, auto_results_delay_min = ${next.autoResultsDelayMin}, auto_exams = ${next.autoExams},
      auto_to_students = ${next.autoToStudents}, chat_enabled = ${next.chatEnabled}, read_receipts = ${next.readReceipts}, daily_cap = ${next.dailyCap},
      phone_number_id = ${phoneNumberId}, waba_id = ${wabaId}, app_id = ${appId}, token_enc = ${tokenEnc}
      ${body.token !== undefined ? sql`, token_hint = ${hint(cand!.token!)}, token_updated_at = now()` : sql``}
      ${checked ? sql`, token_expires_at = ${checked.expiresAt}, display_phone = ${p?.displayPhone ?? null}, verified_name = ${p?.verifiedName ?? null},
        quality = ${p?.quality ?? null}, tier = ${p?.tier ?? null}, registered = ${p?.registered ?? null},
        last_test_at = now(), last_test_ok = true, last_test_code = 'ok', paused_reason = null, paused_at = null` : sql``},
      updated_at = now(), updated_by = ${actor.userId}
      where id = 1`);
    // another WABA: its templates (Meta's mirror) are not this one's
    if (wabaChanged) await tx.execute(sql`delete from wa_templates`);
    await audit(tx, { userId: actor.userId, model: 'wa-settings', recordId: 1, action: 'update', changes, ip: actor.ip });
    if (credsGiven) {
      // the platform part, committed inside the tenant transaction (a failure rolls both back)
      await runInPlatformTx(async (ptx) => {
        // one app, one center: serialized per app id, then checked again (a concurrent save of the same app)
        if (appId) {
          await ptx.execute(sql`select pg_advisory_xact_lock(hashtext(${`ecms:wa_app:${appId}`}))`);
          await assertAppFree(ptx, tenant.id, appId);
        }
        try {
          if (route) {
            await ptx.execute(sql`update wa_routes set app_id = ${appId}, app_secret_enc = ${secretEnc}, waba_id = ${wabaId}, phone_number_id = ${phoneNumberId},
              status = 'active', updated_at = now()
              ${appChanged ? sql`, verified_at = null, subscribed_at = null` : wabaChanged ? sql`, subscribed_at = null` : sql``}
              where tenant_id = ${tenant.id}`);
          } else {
            await ptx.execute(sql`insert into wa_routes (tenant_id, mode, hook_key, verify_token, app_id, app_secret_enc, waba_id, phone_number_id, status)
              values (${tenant.id}, 'byo', ${newHookKey()}, ${newVerifyToken()}, ${appId}, ${secretEnc}, ${wabaId}, ${phoneNumberId}, 'active')`);
          }
        } catch (e) {
          if (isUniqueViolation(e, 'wa_routes_phone_active_uq')) throw waError('wa_phone_in_use');
          throw e;
        }
      });
    }
  });
  afterCommit(() => {
    waConfigChanged(tenant.id);
    if (next.enabled) waWake(tenant);
  });
  return waSettingsDto(db, tenant, actor);
}

/* ------------------------------------------------------------------ test */

/**
 * POST WA_PATHS.test: the given credentials over the saved ones; nothing is sealed. Only a test of the SAVED credentials
 * is remembered (last_test_*, the phone's fields) — and a passing one un-pauses.
 */
export async function testWaSettings(tenant: TenantRecord, body: WaTestRequest): Promise<WaTestResult> {
  const db = tdb();
  const cur = await ensureWaSettings(db);
  const route = await loadRoute(platformDb(), tenant.id);
  const cand = candidateOf(body, cur, route, tenant);
  const saved = !hasCreds(body);
  if (saved && (!secretBox().ready) && (cur.tokenEnc || route?.appSecretEnc)) {
    return { ok: false, code: 'wa_server_key_missing', checks: { token: false, scopes: false, appSecret: false, phone: false, waba: false }, scopes: [], tokenExpiresAt: null, phone: null };
  }
  const o = await checkWaCredentials(cand);
  if (saved && o.code !== 'wa_not_configured') {
    const p = o.phone;
    const r = await db.execute(sql`update wa_settings set last_test_at = now(), last_test_ok = ${o.ok}, last_test_code = ${o.code}
      ${o.ok ? sql`, token_expires_at = ${o.expiresAt}, display_phone = ${p?.displayPhone ?? null}, verified_name = ${p?.verifiedName ?? null},
        quality = ${p?.quality ?? null}, tier = ${p?.tier ?? null}, registered = ${p?.registered ?? null}, paused_reason = null, paused_at = null` : sql``}
      where id = 1 returning enabled`);
    const enabled = (r.rows[0] as { enabled?: boolean } | undefined)?.enabled === true;
    if (o.ok && cur.pausedReason) {
      waConfigChanged(tenant.id);
      if (enabled) waWake(tenant);
    }
  }
  return toTestResult(o);
}

/* ------------------------------------------------------------------ webhook setup, rotate, register, notice, disconnect */

/** The configured credentials + route + opened secrets, or the error to answer. */
async function usable(tenant: TenantRecord): Promise<{ s: WaSettingsRow; r: WaRouteRow; token: string; appSecret: string }> {
  const db = tdb();
  const s = await ensureWaSettings(db);
  const r = await loadRoute(platformDb(), tenant.id);
  if (!configured(s, r)) throw waError('wa_not_configured');
  const tok = openToken(s, tenant.dbName);
  const sec = openAppSecret(r, tenant.id);
  if ((!tok.ok && tok.why === 'key_missing') || (!sec.ok && sec.why === 'key_missing')) throw waError('wa_server_key_missing');
  if (!tok.ok || !sec.ok) throw waError('wa_not_configured', { unreadable: true });
  return { s, r: r!, token: tok.value, appSecret: sec.value };
}

/** Is a callback URL one of OURS — the platform hook origin + WA_HOOK_PATH_PREFIX, any key (an older one after
 * «تغيير الرابط», a re-run)? */
export function isOurHookUrl(callback: string, origin = waHookOrigin()): boolean {
  try {
    const u = new URL(callback);
    return u.origin === new URL(origin).origin && u.pathname.startsWith(WA_HOOK_PATH_PREFIX);
  } catch {
    return false;
  }
}

/** The hostname of a callback URL (never its path or query); '-' when it is not a URL. */
const hostOf = (callback: string): string => {
  try {
    return new URL(callback).hostname || '-';
  } catch {
    return '-';
  }
};

/** A Graph refusal of the app's subscriptions (GET or POST) as the setup's code. */
const subscriptionError = (e: WaGraphError): string =>
  e.kind === 'transport' || (e.httpStatus ?? 0) >= 500 ? 'wa_graph_unavailable' : e.code === 190 ? 'wa_app_secret_invalid' : 'wa_test_failed';

/**
 * POST WA_PATHS.webhook «ضبط الاستقبال تلقائيًا»: subscribe the app (the handshake hits our URL) and the WABA. FIRST the
 * app's current subscriptions (GET /{app}/subscriptions): an ACTIVE `whatsapp_business_account` one whose callback is
 * not ours (another system: an Odoo, another platform) is never replaced without `replace: true` — the answer is
 * `wa_app_webhook_in_use` with {host} (its hostname only). Another CENTER on the same app is refused at save already
 * (`wa_app_in_use`). A replacement is audited with the host it replaced. Then the WABA: with a token of the configured
 * app, POST /{waba}/subscribed_apps (it subscribes the token's app); with a token of ANOTHER app (allowed: it sends
 * fine), the configured app must already be in GET /{waba}/subscribed_apps — else `wa_app_not_subscribed` {app: its
 * name}. «Subscribed» is recorded on success only.
 */
export async function setupWaWebhook(tenant: TenantRecord, actor: WaActor, o: { replace?: boolean } = {}): Promise<WaWebhookSetupResult> {
  const { s, r, token, appSecret } = await usable(tenant);
  const url = waHookUrl(waHookOrigin(), r.hookKey);
  const g = waGraph();
  const appAuth = { app: { appId: r.appId!, appSecret } };
  const result = async (code: string, details?: { host?: string; app?: string | null }): Promise<WaWebhookSetupResult> => {
    const now = await loadRoute(platformDb(), tenant.id);
    return { ok: code === 'ok', code, ...(details ? { details } : {}), url, subscribedAt: toIso(now?.subscribedAt), verifiedAt: toIso(now?.verifiedAt) };
  };
  const current = await g.call<{ data?: { object?: unknown; callback_url?: unknown; active?: unknown }[] }>('GET', `${r.appId}/subscriptions`, { auth: appAuth });
  if (!current.ok) return result(subscriptionError(current.error));
  const foreign = (Array.isArray(current.data.data) ? current.data.data : []).find((x) =>
    x && x.object === 'whatsapp_business_account' && x.active !== false && typeof x.callback_url === 'string' && x.callback_url && !isOurHookUrl(x.callback_url));
  const replaced = foreign ? hostOf(foreign.callback_url as string) : null;
  if (replaced && o.replace !== true) return result('wa_app_webhook_in_use', { host: replaced });
  const app = await g.call('POST', `${r.appId}/subscriptions`, {
    auth: appAuth, write: false,
    json: { object: 'whatsapp_business_account', callback_url: url, verify_token: r.verifyToken, fields: WA_WEBHOOK_FIELDS.join(',') },
  });
  if (!app.ok) return result(subscriptionError(app.error));
  // the WABA: POST /{waba}/subscribed_apps subscribes the app of the TOKEN making the call — right when that is the
  // configured (webhook) app; a token of another app must find the configured app subscribed already (a POST would
  // subscribe the token's app, whose notifications are signed with a secret we do not hold)
  const wabaError = (e: WaGraphError): string =>
    e.kind === 'transport' || (e.httpStatus ?? 0) >= 500 ? 'wa_graph_unavailable' : e.pause === 'token_invalid' ? 'wa_token_invalid' : 'wa_test_failed';
  const self = await g.call<{ data?: { app_id?: unknown; is_valid?: unknown } }>('GET', 'debug_token', { auth: { token }, query: { input_token: token } });
  if (!self.ok) return result(self.error.kind === 'transport' || (self.error.httpStatus ?? 0) >= 500 ? 'wa_graph_unavailable' : 'wa_token_invalid');
  if (self.data.data?.is_valid !== true) return result('wa_token_invalid');
  if (String(self.data.data?.app_id ?? '') === r.appId) {
    const waba = await g.call('POST', `${s.wabaId}/subscribed_apps`, { auth: { token }, write: false });
    if (!waba.ok) return result(wabaError(waba.error));
  } else {
    const list = await g.call<{ data?: { whatsapp_business_api_data?: { id?: unknown } }[] }>('GET', `${s.wabaId}/subscribed_apps`, { auth: { token } });
    if (!list.ok) return result(wabaError(list.error));
    const subscribed = (Array.isArray(list.data.data) ? list.data.data : []).some((x) => String(x?.whatsapp_business_api_data?.id ?? '') === r.appId);
    if (!subscribed) {
      // its name only (best effort), never its id
      const named = await g.call<{ name?: unknown }>('GET', r.appId!, { auth: appAuth, query: { fields: 'name' } });
      const appName = named.ok && typeof named.data.name === 'string' && named.data.name.trim() ? named.data.name.trim().slice(0, 120) : null;
      return result('wa_app_not_subscribed', { app: appName });
    }
  }
  await runInTx(async (tx) => {
    await audit(tx, {
      userId: actor.userId, model: 'wa-settings', recordId: 1, action: 'update', changes: { webhookSubscribed: true, ...(replaced ? { replacedHost: replaced } : {}) }, ip: actor.ip,
    });
    await runInPlatformTx((ptx) => ptx.execute(sql`update wa_routes set subscribed_at = now(), updated_at = now() where tenant_id = ${tenant.id}`));
  });
  return result('ok');
}

/** POST WA_PATHS.rotateHook: a new key and verify token — the old URL stops at once; Meta must be subscribed again. */
export async function rotateWaHook(tenant: TenantRecord, actor: WaActor): Promise<WaSettingsDto> {
  const route = await loadRoute(platformDb(), tenant.id);
  if (!route) throw waError('wa_not_configured');
  await runInTx(async (tx) => {
    await audit(tx, { userId: actor.userId, model: 'wa-settings', recordId: 1, action: 'update', changes: { hookRotated: true }, ip: actor.ip });
    await runInPlatformTx((ptx) => ptx.execute(sql`update wa_routes set hook_key = ${newHookKey()}, verify_token = ${newVerifyToken()},
      verified_at = null, subscribed_at = null, updated_at = now() where tenant_id = ${tenant.id}`));
  });
  waConfigChanged(tenant.id);
  return waSettingsDto(tdb(), tenant, actor);
}

/** POST WA_PATHS.register «تسجيل الرقم»: the two-step PIN, used once (never stored, logged or audited). */
export async function registerWaPhone(tenant: TenantRecord, pin: string, actor: WaActor): Promise<WaSettingsDto> {
  const { s, token } = await usable(tenant);
  const r = await waGraph().call('POST', `${s.phoneNumberId}/register`, { auth: { token }, json: { messaging_product: 'whatsapp', pin } });
  if (!r.ok) {
    const e = r.error;
    if (e.kind === 'transport' || (e.httpStatus ?? 0) >= 500) throw waError('wa_graph_unavailable');
    if (e.pause === 'token_invalid') throw waError('wa_token_invalid');
    throw waError('wa_register_failed', { metaCode: e.code });
  }
  await runInTx(async (tx) => {
    await tx.execute(sql`update wa_settings set registered = true, updated_at = now(), updated_by = ${actor.userId} where id = 1`);
    await audit(tx, { userId: actor.userId, model: 'wa-settings', recordId: 1, action: 'update', changes: { registered: [s.registered ?? null, true] }, ip: actor.ip });
  });
  afterCommit(() => waConfigChanged(tenant.id));
  return waSettingsDto(tdb(), tenant, actor);
}

/** POST WA_PATHS.acceptNotice (the center owner): this version of WHATSAPP_PROCESSOR_NOTICE. */
export async function acceptWaNotice(tenant: TenantRecord, version: number, actor: WaActor): Promise<WaSettingsDto> {
  if (version !== WHATSAPP_PROCESSOR_NOTICE.version) throw waError('wa_notice_outdated', { current: WHATSAPP_PROCESSOR_NOTICE.version });
  await runInTx(async (tx) => {
    const cur = await ensureWaSettings(tx);
    await tx.execute(sql`update wa_settings set notice_version = ${version}, notice_accepted_at = now(), notice_accepted_by = ${actor.userId},
      updated_at = now(), updated_by = ${actor.userId} where id = 1`);
    await audit(tx, { userId: actor.userId, model: 'wa-settings', recordId: 1, action: 'update', changes: { noticeVersion: [cur.noticeVersion ?? null, version] }, ip: actor.ip });
  });
  afterCommit(() => waConfigChanged(tenant.id));
  return waSettingsDto(tdb(), tenant, actor);
}

/**
 * DELETE WA_PATHS.settings «إلغاء الربط»: the credentials (token, ids, the phone's fields, the pause), the platform route
 * (the hook URL stops at once) and the templates' mirror go; queued sends are cancelled (their messages failed). The
 * notice, the toggles and the conversations stay (the conversations until retention).
 */
export async function disconnectWa(tenant: TenantRecord, actor: WaActor): Promise<void> {
  await runInTx(async (tx) => {
    const cur = await ensureWaSettings(tx);
    await tx.execute(sql`update wa_settings set enabled = false, phone_number_id = null, waba_id = null, app_id = null, token_enc = null,
      token_hint = null, token_expires_at = null, token_updated_at = null, display_phone = null, verified_name = null, quality = null, tier = null,
      registered = null, paused_reason = null, paused_at = null, last_test_at = null, last_test_ok = null, last_test_code = null,
      updated_at = now(), updated_by = ${actor.userId} where id = 1`);
    await tx.execute(sql`delete from wa_templates`);
    await tx.execute(sql`with c as (update wa_outbox set status = 'cancelled', last_error = 'wa_disconnected', lease_until = null, lock_token = null,
        updated_at = now() where status = 'queued' returning message_id)
      update wa_messages m set status = 'failed', status_rank = 60, status_at = now(), error_title = 'wa_disconnected'
      from c where m.id = c.message_id and m.status in ('pending')`);
    await audit(tx, {
      userId: actor.userId, model: 'wa-settings', recordId: 1, action: 'update', ip: actor.ip,
      changes: { disconnected: true, ...(cur.tokenEnc ? { secretChanged: true } : {}), enabled: [cur.enabled, false], phoneNumberId: [cur.phoneNumberId ?? null, null] },
    });
    await runInPlatformTx((ptx) => ptx.execute(sql`delete from wa_routes where tenant_id = ${tenant.id}`));
  });
  afterCommit(() => waConfigChanged(tenant.id));
}
