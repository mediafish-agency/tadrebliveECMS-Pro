/**
 * OWNER: M1. The connection test (docs/PHASE5-PLAN.md §A «Test, before anything is sealed»), shared by POST test, the PUT
 * that seals new credentials and the worker's pause probe. In order (the first failing check is the answer's code):
 *   1. the token: GET debug_token?input_token=<token> with the APP token `<appId>|<appSecret>` — it must be valid, not
 *      expired (wa_token_invalid) and carry whatsapp_business_messaging + whatsapp_business_management
 *      (wa_scopes_missing); its expiry (0 = never: a System User token) is kept. The token need NOT be of the
 *      configured app: a System User token calls the Graph API for every asset its system user holds, whichever app
 *      it was generated in (Odoo's WhatsApp sends with such tokens). Only the WEBHOOK is the configured app's (its App
 *      Secret signs the notifications; setupWaWebhook subscribes it). Meta refuses the app token's inspection of a token
 *      of another app (400 #100 «The App_id in the input_token did not match the Viewing App») — and any non-5xx refusal
 *      is resolved, never guessed (resolve):
 *        a. the App Secret: GET /{appId}?fields=id,name with the app token — refused (190, any 4xx) → wa_app_secret_invalid;
 *        b. the token by ITSELF: debug_token with input_token = access_token = the token — refused / invalid / expired →
 *           wa_token_invalid (the pause semantics); then the scopes as above.
 *      The outcome carries, as information only, the token's app NAME (`tokenApp`), whether it is the configured app
 *      (`tokenAppMatches`) and the configured app's name (`app`) — never an id. The same-app success path is one call.
 *   2. GET /{phone}?fields=… — the display number, verified name, quality, tier and the Cloud API registration
 *      (platform_type CLOUD_API); not readable with the token → wa_phone_not_in_waba (401 → wa_token_invalid).
 *   3. GET /{waba}/phone_numbers — the phone must be one of the WABA's (wa_phone_not_in_waba).
 * Meta unreachable / 5xx at any step → wa_graph_unavailable. Nothing here writes or seals anything.
 */
import type { WaQuality, WaTestResult } from '@ecms/shared';
import { waGraph, type WaGraphError } from './graph.js';

export const WA_REQUIRED_SCOPES = ['whatsapp_business_messaging', 'whatsapp_business_management'] as const;
export const WA_PHONE_FIELDS = 'id,display_phone_number,verified_name,quality_rating,messaging_limit_tier,platform_type,code_verification_status';

export interface WaCandidate {
  phoneNumberId: string | null;
  wabaId: string | null;
  appId: string | null;
  token: string | null;
  appSecret: string | null;
}

type DebugData = { app_id?: string; application?: string; is_valid?: boolean; expires_at?: number; scopes?: string[]; type?: string };
const name = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null);

/** The inspection of the token: its data and the configured app's name, or the outcome's code when it cannot be had. */
type Inspection = { ok: true; d: DebugData; appName: string | null } | { ok: false; code: string; secretOk: boolean };

/**
 * The token's debug data (see the file comment): the app token's inspection first (the same-app path: one call); when
 * Meta refuses it (not a 5xx), the App Secret on its own, then the token inspecting itself.
 */
async function inspectToken(c: { appId: string; appSecret: string; token: string }): Promise<Inspection> {
  const g = waGraph();
  const unavailable = (e: WaGraphError) => e.kind === 'transport' || (e.httpStatus ?? 0) >= 500;
  const appAuth = { app: { appId: c.appId, appSecret: c.appSecret } };
  const dbg = await g.call<{ data?: DebugData }>('GET', 'debug_token', { auth: appAuth, query: { input_token: c.token } });
  if (dbg.ok) {
    const d = dbg.data.data ?? {};
    // the app token inspected it: an answer about another app (a fake / an old Graph) counts as that app's
    return { ok: true, d, appName: String(d.app_id ?? '') === c.appId ? name(d.application) : null };
  }
  if (unavailable(dbg.error)) return { ok: false, code: 'wa_graph_unavailable', secretOk: false };
  // a. the App Secret on its own
  const app = await g.call<{ id?: string; name?: string }>('GET', c.appId, { auth: appAuth, query: { fields: 'id,name' } });
  if (!app.ok) return { ok: false, code: unavailable(app.error) ? 'wa_graph_unavailable' : 'wa_app_secret_invalid', secretOk: false };
  // b. the token inspecting itself (whichever app it was generated in)
  const self = await g.call<{ data?: DebugData }>('GET', 'debug_token', { auth: { token: c.token }, query: { input_token: c.token } });
  if (!self.ok) return { ok: false, code: unavailable(self.error) ? 'wa_graph_unavailable' : 'wa_token_invalid', secretOk: true };
  return { ok: true, d: self.data.data ?? {}, appName: name(app.data.name) };
}

export interface WaCheckOutcome extends WaTestResult {
  /** the token's expiry as a Date (null = never) */
  expiresAt: Date | null;
  /** a pause the answer implies for SAVED credentials (the probe) */
  pause: WaGraphError['pause'];
}

const QUALITIES: readonly WaQuality[] = ['GREEN', 'YELLOW', 'RED', 'UNKNOWN'];
export const asQuality = (v: unknown): WaQuality | null => {
  const s = typeof v === 'string' ? v.toUpperCase() : '';
  return (QUALITIES as readonly string[]).includes(s) ? (s as WaQuality) : s ? 'UNKNOWN' : null;
};

const empty = (): WaCheckOutcome => ({
  ok: false, code: 'wa_test_failed', checks: { token: false, scopes: false, appSecret: false, phone: false, waba: false }, scopes: [],
  tokenExpiresAt: null, phone: null, expiresAt: null, pause: null,
});

/** Run the test (see the file comment). Never throws for Meta's answers. */
export async function checkWaCredentials(c: WaCandidate): Promise<WaCheckOutcome> {
  const out = empty();
  if (!c.phoneNumberId || !c.wabaId || !c.appId || !c.token || !c.appSecret) return { ...out, code: 'wa_not_configured' };
  const g = waGraph();
  const unavailable = (e: WaGraphError) => e.kind === 'transport' || (e.httpStatus ?? 0) >= 500;

  // 1. the token (whichever app it was generated in) and the App Secret
  const ins = await inspectToken({ appId: c.appId, appSecret: c.appSecret, token: c.token });
  if (!ins.ok) {
    if (ins.secretOk) out.checks.appSecret = true;
    return { ...out, code: ins.code, ...(ins.code === 'wa_token_invalid' ? { pause: 'token_invalid' as const } : {}) };
  }
  out.checks.appSecret = true;
  const d = ins.d;
  const scopes = Array.isArray(d.scopes) ? d.scopes.filter((s): s is string => typeof s === 'string').slice(0, 50) : [];
  out.scopes = scopes;
  const exp = typeof d.expires_at === 'number' && d.expires_at > 0 ? new Date(d.expires_at * 1000) : null;
  out.expiresAt = exp;
  out.tokenExpiresAt = exp?.toISOString() ?? null;
  const matches = String(d.app_id ?? '') === c.appId;
  out.tokenApp = name(d.application);
  out.tokenAppMatches = matches;
  out.app = ins.appName ?? (matches ? out.tokenApp : null);
  if (d.is_valid !== true || !d.app_id || (exp && exp.getTime() <= Date.now())) {
    return { ...out, code: 'wa_token_invalid', pause: 'token_invalid' };
  }
  out.checks.token = true;
  if (!WA_REQUIRED_SCOPES.every((s) => scopes.includes(s))) return { ...out, code: 'wa_scopes_missing' };
  out.checks.scopes = true;

  // 2. the phone's fields
  const ph = await g.call<Record<string, unknown>>('GET', c.phoneNumberId, { auth: { token: c.token }, query: { fields: WA_PHONE_FIELDS } });
  if (!ph.ok) {
    if (unavailable(ph.error)) return { ...out, code: 'wa_graph_unavailable' };
    if (ph.error.pause === 'token_invalid') return { ...out, code: 'wa_token_invalid', pause: 'token_invalid' };
    return { ...out, code: 'wa_phone_not_in_waba' };
  }
  if (String(ph.data['id'] ?? '') !== c.phoneNumberId) return { ...out, code: 'wa_phone_not_in_waba' };
  out.checks.phone = true;
  out.phone = {
    displayPhone: String(ph.data['display_phone_number'] ?? '').slice(0, 40),
    verifiedName: typeof ph.data['verified_name'] === 'string' ? ph.data['verified_name'].slice(0, 200) : null,
    quality: asQuality(ph.data['quality_rating']),
    tier: typeof ph.data['messaging_limit_tier'] === 'string' ? ph.data['messaging_limit_tier'].slice(0, 40) : null,
    registered: ph.data['platform_type'] === 'CLOUD_API',
  };

  // 3. the phone belongs to the WABA
  const list = await g.call<{ data?: { id?: string }[] }>('GET', `${c.wabaId}/phone_numbers`, { auth: { token: c.token }, query: { fields: 'id', limit: 100 } });
  if (!list.ok) {
    if (unavailable(list.error)) return { ...out, code: 'wa_graph_unavailable' };
    if (list.error.pause === 'token_invalid') return { ...out, code: 'wa_token_invalid', pause: 'token_invalid' };
    return { ...out, code: 'wa_phone_not_in_waba' };
  }
  if (!(list.data.data ?? []).some((p) => String(p?.id ?? '') === c.phoneNumberId)) return { ...out, code: 'wa_phone_not_in_waba' };
  out.checks.waba = true;
  return { ...out, ok: true, code: 'ok' };
}

/** The public answer (WaTestResult) of an outcome. */
export const toTestResult = (o: WaCheckOutcome): WaTestResult => ({
  ok: o.ok, code: o.code, checks: { ...o.checks }, scopes: [...o.scopes], tokenExpiresAt: o.tokenExpiresAt, phone: o.phone ? { ...o.phone } : null,
  ...(o.tokenAppMatches !== undefined ? { tokenApp: o.tokenApp ?? null, tokenAppMatches: o.tokenAppMatches, app: o.app ?? null } : {}),
});
