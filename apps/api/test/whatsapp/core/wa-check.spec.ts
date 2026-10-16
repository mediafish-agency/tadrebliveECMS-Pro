/**
 * wa-check.ts checkWaCredentials over a scripted Graph (no network). The token need NOT be of the configured app (a
 * System User token reaches every asset its system user holds, whichever app it was generated in): the same-app path
 * is one inspection call; when Meta refuses the app token's inspection (#100 for a token of another app), the App
 * Secret is checked on its own (GET /{app}) and the token inspects itself — valid → the phone and WABA checks as ever,
 * with the token's app as INFORMATION (tokenApp, tokenAppMatches, app: names only, never ids). Refusals: a wrong secret
 * (wa_app_secret_invalid), an invalid token (wa_token_invalid, the pause semantics), missing scopes, Meta down at each
 * call (wa_graph_unavailable). Production's case: a «tadreb.live» token with the «mediafish» app's id + secret.
 */
import '../../core/test-env.js';
import { afterAll, describe, expect, it } from 'vitest';
import { WaGraphClient, setWaGraphFactoryForTests } from '../../../src/whatsapp/core/graph.js';
import { checkWaCredentials, toTestResult, type WaCandidate } from '../../../src/whatsapp/core/wa-check.js';

const APP = '1111111111111';
const OTHER_APP = '2222222222222';
const SECRET = 'a'.repeat(32);
const TOKEN = 'EAAtokenOfTheTadrebLiveApp0000000000000000';
const PHONE = '109876543210987';
const WABA = '102030405060708';
const cand: WaCandidate = { phoneNumberId: PHONE, wabaId: WABA, appId: APP, token: TOKEN, appSecret: SECRET };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const err = (status: number, code: number, message = 'refused') => json(status, { error: { message, type: 'OAuthException', code } });
const MISMATCH = () => err(400, 100, '(#100) The App_id in the input_token did not match the Viewing App');

type Route = 'debugApp' | 'debugSelf' | 'app' | 'phone' | 'waba';
/** A scripted Graph: one answer per route (by path and auth); records the routes hit. */
function graph(answers: Partial<Record<Route, () => Response>>) {
  const hits: Route[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const bearer = new Headers(init?.headers).get('authorization');
    const appToken = url.searchParams.get('access_token');
    const path = url.pathname.replace(/^\/v\d+\.\d+\//, '');
    const route: Route = path === 'debug_token' ? (appToken ? 'debugApp' : 'debugSelf') : path === APP ? 'app' : path === PHONE ? 'phone' : 'waba';
    hits.push(route);
    if (route === 'debugApp') expect(appToken).toBe(`${APP}|${SECRET}`);
    if (route === 'app') expect([appToken, url.searchParams.get('fields')]).toEqual([`${APP}|${SECRET}`, 'id,name']);
    if (route === 'debugSelf') expect([bearer, url.searchParams.get('access_token'), url.searchParams.get('input_token')]).toEqual([`Bearer ${TOKEN}`, null, TOKEN]);
    const a = answers[route];
    if (!a) throw new Error(`unexpected call ${route}`);
    return a();
  }) as typeof fetch;
  setWaGraphFactoryForTests((o) => new WaGraphClient({ ...o, baseUrl: 'https://graph.example.test', version: 'v26.0', fetch: fetchImpl }));
  return hits;
}
afterAll(() => setWaGraphFactoryForTests(null));

const SCOPES = ['whatsapp_business_messaging', 'whatsapp_business_management'];
const debug = (appId: string, application: string, o: { valid?: boolean; scopes?: string[] } = {}) => () =>
  json(200, { data: { app_id: appId, application, type: 'SYSTEM_USER', is_valid: o.valid ?? true, expires_at: 0, scopes: o.scopes ?? SCOPES } });
const PHONE_OK = () => json(200, { id: PHONE, display_phone_number: '+20 10', platform_type: 'CLOUD_API' });
const WABA_OK = () => json(200, { data: [{ id: PHONE }] });

describe('checkWaCredentials: any valid token, the configured app\'s secret', () => {
  it('a token of the configured app: ONE inspection call, then the phone and the WABA; tokenAppMatches', async () => {
    const hits = graph({ debugApp: debug(APP, 'mediafish'), phone: PHONE_OK, waba: WABA_OK });
    const o = await checkWaCredentials(cand);
    expect(o).toMatchObject({ ok: true, code: 'ok', tokenApp: 'mediafish', tokenAppMatches: true, app: 'mediafish', checks: { token: true, appSecret: true } });
    expect(hits).toEqual(['debugApp', 'phone', 'waba']);
    expect(toTestResult(o)).toMatchObject({ tokenApp: 'mediafish', tokenAppMatches: true, app: 'mediafish' });
  });

  it('a token of ANOTHER app (production\'s case) PASSES: the secret on its own, the token inspecting itself, the phone, the WABA — its app as information, names only', async () => {
    const hits = graph({ debugApp: MISMATCH, app: () => json(200, { id: APP, name: 'mediafish' }), debugSelf: debug(OTHER_APP, 'tadreb.live'), phone: PHONE_OK, waba: WABA_OK });
    const o = await checkWaCredentials(cand);
    expect(o).toMatchObject({ ok: true, code: 'ok', pause: null, tokenApp: 'tadreb.live', tokenAppMatches: false, app: 'mediafish' });
    expect(o.checks).toEqual({ token: true, scopes: true, appSecret: true, phone: true, waba: true });
    expect(hits).toEqual(['debugApp', 'app', 'debugSelf', 'phone', 'waba']);
    const r = toTestResult(o);
    expect(r).toMatchObject({ ok: true, tokenApp: 'tadreb.live', tokenAppMatches: false, app: 'mediafish' });
    expect(JSON.stringify(r)).not.toContain(OTHER_APP);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });

  it('…its scopes still count; it must still reach the phone and the WABA', async () => {
    graph({ debugApp: MISMATCH, app: () => json(200, { id: APP, name: 'mediafish' }), debugSelf: debug(OTHER_APP, 'tadreb.live', { scopes: ['whatsapp_business_messaging'] }) });
    expect(await checkWaCredentials(cand)).toMatchObject({ ok: false, code: 'wa_scopes_missing', checks: { token: true, appSecret: true, scopes: false } });
    graph({ debugApp: MISMATCH, app: () => json(200, { id: APP, name: 'mediafish' }), debugSelf: debug(OTHER_APP, 'tadreb.live'), phone: () => err(400, 100) });
    expect(await checkWaCredentials(cand)).toMatchObject({ ok: false, code: 'wa_phone_not_in_waba', checks: { token: true, phone: false } });
  });

  it('a wrong App Secret: GET /{app} refused too (190, or any 4xx) → wa_app_secret_invalid, appSecret ✗; the token not inspected', async () => {
    for (const refusal of [() => err(400, 190, 'Invalid OAuth access token signature.'), () => err(400, 100), () => err(403, 10)]) {
      const hits = graph({ debugApp: () => err(400, 190), app: refusal });
      expect(await checkWaCredentials(cand)).toMatchObject({ ok: false, code: 'wa_app_secret_invalid', checks: { appSecret: false, token: false }, pause: null });
      expect(hits).toEqual(['debugApp', 'app']);
    }
  });

  it('the token invalid (by the app token, or by itself: invalid, no app, refused) → wa_token_invalid with the pause semantics', async () => {
    graph({ debugApp: debug(APP, 'mediafish', { valid: false }) });
    expect(await checkWaCredentials(cand)).toMatchObject({ ok: false, code: 'wa_token_invalid', pause: 'token_invalid', checks: { appSecret: true, token: false } });
    for (const debugSelf of [debug(OTHER_APP, 'tadreb.live', { valid: false }), () => json(200, { data: { is_valid: true } }), () => err(400, 190, 'Error validating access token')]) {
      graph({ debugApp: () => err(400, 100), app: () => json(200, { id: APP, name: 'mediafish' }), debugSelf });
      expect(await checkWaCredentials(cand)).toMatchObject({ ok: false, code: 'wa_token_invalid', pause: 'token_invalid', checks: { appSecret: true, token: false } });
    }
  });

  it('Meta down at each call → wa_graph_unavailable', async () => {
    let hits = graph({ debugApp: () => err(500, 1) });
    expect((await checkWaCredentials(cand)).code).toBe('wa_graph_unavailable');
    expect(hits).toEqual(['debugApp']);
    graph({ debugApp: MISMATCH, app: () => err(503, 2) });
    expect(await checkWaCredentials(cand)).toMatchObject({ code: 'wa_graph_unavailable', checks: { appSecret: false } });
    hits = graph({ debugApp: MISMATCH, app: () => json(200, { id: APP, name: 'mediafish' }), debugSelf: () => err(502, 2) });
    expect(await checkWaCredentials(cand)).toMatchObject({ code: 'wa_graph_unavailable', checks: { appSecret: true } });
    expect(hits).toEqual(['debugApp', 'app', 'debugSelf']);
  });
});
