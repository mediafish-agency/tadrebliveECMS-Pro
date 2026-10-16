/**
 * wa-check.ts checkWaCredentials over a scripted Graph (no network): when Meta refuses step 1's debug_token (the app
 * token inspecting the token), which part is wrong is FOUND OUT — a wrong secret (GET /{app} refused), a token of
 * ANOTHER app (self-inspection: valid, another app_id → wa_token_other_app with the apps' NAMES only), an invalid token
 * (wa_token_invalid, the pause semantics), Meta down at each fallback (wa_graph_unavailable) — and the success path makes
 * no fallback call. Production's case: a token of the owner's «tadreb.live» app with the «mediafish» app's id + secret.
 */
import '../../core/test-env.js';
import { afterAll, describe, expect, it } from 'vitest';
import { WaGraphClient, setWaGraphFactoryForTests } from '../../../src/whatsapp/core/graph.js';
import { checkWaCredentials, type WaCandidate } from '../../../src/whatsapp/core/wa-check.js';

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

type Route = 'debugApp' | 'debugSelf' | 'app' | 'tokenApp' | 'phone' | 'waba';
/** A scripted Graph: one answer per route (by path and auth); records the routes hit. */
function graph(answers: Partial<Record<Route, () => Response>>) {
  const hits: Route[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const bearer = new Headers(init?.headers).get('authorization');
    const appToken = url.searchParams.get('access_token');
    const path = url.pathname.replace(/^\/v\d+\.\d+\//, '');
    const route: Route = path === 'debug_token' ? (appToken ? 'debugApp' : 'debugSelf')
      : path === APP ? 'app' : path === OTHER_APP ? 'tokenApp' : path === PHONE ? 'phone' : 'waba';
    hits.push(route);
    if (route === 'debugApp') expect(appToken).toBe(`${APP}|${SECRET}`);
    if (route === 'app') expect([appToken, url.searchParams.get('fields')]).toEqual([`${APP}|${SECRET}`, 'id,name']);
    if (route === 'debugSelf' || route === 'tokenApp') expect([bearer, url.searchParams.get('access_token')]).toEqual([`Bearer ${TOKEN}`, null]);
    if (route === 'debugSelf') expect(url.searchParams.get('input_token')).toBe(TOKEN);
    const a = answers[route];
    if (!a) throw new Error(`unexpected call ${route}`);
    return a();
  }) as typeof fetch;
  setWaGraphFactoryForTests((o) => new WaGraphClient({ ...o, baseUrl: 'https://graph.example.test', version: 'v26.0', fetch: fetchImpl }));
  return hits;
}
afterAll(() => setWaGraphFactoryForTests(null));

const SCOPES = ['whatsapp_business_messaging', 'whatsapp_business_management'];
const selfDebug = (appId: string, valid = true) => () => json(200, { data: { app_id: appId, is_valid: valid, expires_at: 0, scopes: SCOPES } });

describe('checkWaCredentials: step 1 refused — which part is wrong', () => {
  it('success: no fallback call at all', async () => {
    const hits = graph({
      debugApp: selfDebug(APP), phone: () => json(200, { id: PHONE, display_phone_number: '+20 10', platform_type: 'CLOUD_API' }),
      waba: () => json(200, { data: [{ id: PHONE }] }),
    });
    expect(await checkWaCredentials(cand)).toMatchObject({ ok: true, code: 'ok' });
    expect(hits).toEqual(['debugApp', 'phone', 'waba']);
  });

  it('a wrong App Secret: GET /{app} refused too (190, or any 4xx) → wa_app_secret_invalid, appSecret ✗', async () => {
    for (const refusal of [() => err(400, 190, 'Invalid OAuth access token signature.'), () => err(400, 100), () => err(403, 10)]) {
      const hits = graph({ debugApp: () => err(400, 190), app: refusal });
      const o = await checkWaCredentials(cand);
      expect(o).toMatchObject({ ok: false, code: 'wa_app_secret_invalid', checks: { appSecret: false, token: false }, pause: null });
      expect(o.details).toBeUndefined();
      expect(hits).toEqual(['debugApp', 'app']);
    }
  });

  it('a token of ANOTHER app (production\'s case): wa_token_other_app with both apps\' NAMES, appSecret ✓ and token ✗, no pause, the phone never asked', async () => {
    const hits = graph({
      debugApp: MISMATCH, app: () => json(200, { id: APP, name: 'mediafish' }), debugSelf: selfDebug(OTHER_APP),
      tokenApp: () => json(200, { id: OTHER_APP, name: 'tadreb.live' }),
    });
    const o = await checkWaCredentials(cand);
    expect(o).toMatchObject({ ok: false, code: 'wa_token_other_app', checks: { appSecret: true, token: false, scopes: false, phone: false, waba: false }, pause: null });
    expect(o.details).toEqual({ tokenApp: 'tadreb.live', app: 'mediafish' });
    expect(hits).toEqual(['debugApp', 'app', 'debugSelf', 'tokenApp']);
    expect(JSON.stringify(o)).not.toContain(OTHER_APP);
    expect(JSON.stringify(o)).not.toContain(TOKEN);
  });

  it('…without the names when Meta does not give them (the token cannot read its app; no name on the given one): null', async () => {
    graph({ debugApp: MISMATCH, app: () => json(200, { id: APP }), debugSelf: selfDebug(OTHER_APP), tokenApp: () => err(400, 100) });
    expect((await checkWaCredentials(cand)).details).toEqual({ tokenApp: null, app: null });
    graph({ debugApp: MISMATCH, app: () => json(200, { id: APP, name: 'mediafish' }), debugSelf: selfDebug(OTHER_APP), tokenApp: () => err(503, 2) });
    expect(await checkWaCredentials(cand)).toMatchObject({ code: 'wa_token_other_app', details: { tokenApp: null, app: 'mediafish' } });
  });

  it('the token invalid by itself (expired, revoked) or its self-inspection refused → wa_token_invalid with the pause semantics; appSecret ✓', async () => {
    for (const debugSelf of [selfDebug(OTHER_APP, false), () => json(200, { data: { is_valid: true } }), () => err(400, 190, 'Error validating access token')]) {
      graph({ debugApp: () => err(400, 100), app: () => json(200, { id: APP, name: 'mediafish' }), debugSelf });
      expect(await checkWaCredentials(cand)).toMatchObject({ ok: false, code: 'wa_token_invalid', pause: 'token_invalid', checks: { appSecret: true, token: false } });
    }
  });

  it('Meta down at each fallback → wa_graph_unavailable (step 1 itself down: no fallback)', async () => {
    let hits = graph({ debugApp: () => err(500, 1) });
    expect((await checkWaCredentials(cand)).code).toBe('wa_graph_unavailable');
    expect(hits).toEqual(['debugApp']);
    hits = graph({ debugApp: MISMATCH, app: () => err(503, 2) });
    expect(await checkWaCredentials(cand)).toMatchObject({ code: 'wa_graph_unavailable', checks: { appSecret: false } });
    hits = graph({ debugApp: MISMATCH, app: () => json(200, { id: APP, name: 'mediafish' }), debugSelf: () => err(502, 2) });
    expect(await checkWaCredentials(cand)).toMatchObject({ code: 'wa_graph_unavailable', checks: { appSecret: true } });
    expect(hits).toEqual(['debugApp', 'app', 'debugSelf']);
  });
});
