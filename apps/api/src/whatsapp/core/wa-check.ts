/**
 * OWNER: M1. The connection test (docs/PHASE5-PLAN.md §A «Test, before anything is sealed»), shared by POST test, the PUT
 * that seals new credentials and the worker's pause probe. In order (the first failing check is the answer's code):
 *   1. GET debug_token?input_token=<token> with the APP token `<appId>|<appSecret>` — Meta answers only when the App
 *      Secret is right (a wrong one: OAuth 190 → wa_app_secret_invalid); the token must be valid, of THIS app, not
 *      expired (wa_token_invalid) and carry whatsapp_business_messaging + whatsapp_business_management
 *      (wa_scopes_missing). Its expiry (0 = never: a System User token) is kept.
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

  // 1. debug_token: the App Secret, the token, its scopes
  const dbg = await g.call<{ data?: { app_id?: string; is_valid?: boolean; expires_at?: number; scopes?: string[] } }>('GET', 'debug_token', {
    auth: { app: { appId: c.appId, appSecret: c.appSecret } }, query: { input_token: c.token },
  });
  if (!dbg.ok) {
    if (unavailable(dbg.error)) return { ...out, code: 'wa_graph_unavailable' };
    return { ...out, code: 'wa_app_secret_invalid' };
  }
  out.checks.appSecret = true;
  const d = dbg.data.data ?? {};
  const scopes = Array.isArray(d.scopes) ? d.scopes.filter((s): s is string => typeof s === 'string').slice(0, 50) : [];
  out.scopes = scopes;
  const exp = typeof d.expires_at === 'number' && d.expires_at > 0 ? new Date(d.expires_at * 1000) : null;
  out.expiresAt = exp;
  out.tokenExpiresAt = exp?.toISOString() ?? null;
  if (d.is_valid !== true || String(d.app_id ?? '') !== c.appId || (exp && exp.getTime() <= Date.now())) {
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
});
