/**
 * P8-A3 — the FCM HTTP v1 sender (modules/push/fcm-client.ts) against the fake (test/fakes/fake-fcm.ts), no database:
 *  - the service account's JSON is checked field by field (never echoing a value);
 *  - the OAuth exchange: a RS256 jwt-bearer assertion the fake verifies with the account's key, cached (one exchange for
 *    many sends), refreshed 5 minutes early, one exchange for many concurrent sends;
 *  - a 401 refreshes the token ONCE and sends again (a second 401 is a retry);
 *  - the outcomes: UNREGISTERED / SENDER_ID_MISMATCH / INVALID_ARGUMENT on the token → `unregistered`; INVALID_ARGUMENT on
 *    another field → `failed` (a bad message never clears a token); UNAVAILABLE / INTERNAL / QUOTA_EXCEEDED → `retry`
 *    with Retry-After; a timeout, an unreachable server → `retry`;
 *  - at most 4 sends in flight per process.
 */
import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FcmClient, FcmServiceAccountError, GOOGLE_TOKEN_URI, fcmInFlight, parseServiceAccount, type FcmServiceAccount } from '../../src/modules/push/fcm-client.js';
import { FAKE_FCM_PROJECT, startFakeFcm, type FakeFcm } from '../fakes/fake-fcm.js';

let fake: FakeFcm;
let sa: FcmServiceAccount;
const client = (o: { timeoutMs?: number; now?: () => number } = {}) => new FcmClient(sa, { apiBase: fake.url, ...o });
const msg = (token: string) => ({ token, data: { v: '1', s: '0f6e9b9c-3d2a-4b8e-9c1d-2a3b4c5d6e7f', k: 'announcement', r: 'notifications', id: '17' } });
const fault = (body: Record<string, unknown>) => fetch(`${fake.url}/__faults`, { method: 'POST', body: JSON.stringify(body) });

beforeAll(async () => {
  fake = await startFakeFcm(0);
  sa = parseServiceAccount(JSON.stringify(fake.serviceAccount));
});
afterAll(() => fake.close());
beforeEach(() => fake.reset());

describe('parseServiceAccount', () => {
  it('takes the downloaded JSON key; refuses each missing or wrong field by name, never echoing a value', () => {
    expect(sa).toMatchObject({ projectId: FAKE_FCM_PROJECT, clientEmail: fake.serviceAccount.client_email, tokenUri: `${fake.url}/token` });
    const good = fake.serviceAccount as unknown as Record<string, unknown>;
    const bad: [unknown, string][] = [
      ['not json', 'not JSON'],
      [{ ...good, type: 'authorized_user' }, '`type`'],
      [{ ...good, project_id: undefined }, '`project_id` is missing'],
      [{ ...good, project_id: 'Not A Project!' }, '`project_id`'],
      [{ ...good, client_email: 'someone@gmail.com' }, '`client_email`'],
      [{ ...good, private_key: '-----BEGIN PRIVATE KEY-----\nnope\n-----END PRIVATE KEY-----\n' }, '`private_key`'],
      [{ ...good, token_uri: 'http://oauth2.googleapis.com/token' }, '`token_uri` must be https'],
    ];
    for (const [v, why] of bad) {
      const text = typeof v === 'string' ? v : JSON.stringify(v);
      let err: unknown;
      try {
        parseServiceAccount(text);
      } catch (e) {
        err = e;
      }
      expect(err, why).toBeInstanceOf(FcmServiceAccountError);
      expect((err as Error).message, why).toContain(why);
      expect((err as Error).message, why).not.toContain('BEGIN');
    }
    // the real Google endpoint is https
    expect(parseServiceAccount(JSON.stringify({ ...good, token_uri: 'https://oauth2.googleapis.com/token' })).tokenUri).toBe('https://oauth2.googleapis.com/token');
  });

  it('in production only Google\'s token endpoint: the signed assertion never goes to a host the JSON names (P8-Q)', () => {
    const good = fake.serviceAccount as unknown as Record<string, unknown>;
    const before = process.env['NODE_ENV'];
    process.env['NODE_ENV'] = 'production';
    try {
      for (const uri of [`${fake.url}/token`, 'https://evil.example/token', 'https://oauth2.googleapis.com.evil.example/token']) {
        expect(() => parseServiceAccount(JSON.stringify({ ...good, token_uri: uri })), uri).toThrow(/must be Google's in production/);
      }
      expect(parseServiceAccount(JSON.stringify({ ...good, token_uri: GOOGLE_TOKEN_URI })).tokenUri).toBe(GOOGLE_TOKEN_URI);
    } finally {
      process.env['NODE_ENV'] = before;
    }
  });
});

describe('FcmClient against the fake FCM', () => {
  it('sends with a verified OAuth token, cached across sends (one exchange for many, concurrent ones too)', async () => {
    const c = client();
    const outs = await Promise.all(Array.from({ length: 6 }, (_, i) => c.send(msg(`tok-${i}`))));
    expect(outs.every((o) => o.kind === 'sent')).toBe(true);
    expect(fake.stats.tokenExchanges).toBe(1);
    expect(c.exchanges).toBe(1);
    expect((await c.send(msg('tok-7'))).kind).toBe('sent');
    expect(fake.stats.tokenExchanges).toBe(1);
    expect(fake.messages.map((m) => m.message['token']).sort()).toEqual(['tok-0', 'tok-1', 'tok-2', 'tok-3', 'tok-4', 'tok-5', 'tok-7']);
  });

  it('a token from another key is refused by the fake (the assertion is really checked)', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const c = new FcmClient({ ...sa, privateKey: other }, { apiBase: fake.url });
    expect(await c.send(msg('tok-x'))).toEqual({ kind: 'retry', code: 'OAUTH', retryAfterMs: null });
    expect(fake.messages).toEqual([]);
  });

  it('renews the access token 5 minutes before it expires', async () => {
    let now = Date.now();
    const c = client({ now: () => now });
    const first = await c.accessToken();
    now += 3599_000 - 6 * 60_000; // more than 5 minutes left: the same token
    expect(await c.accessToken()).toBe(first);
    expect(c.exchanges).toBe(1);
    now += 2 * 60_000; // inside the last 5 minutes: a new exchange (the fake refuses this clock's iat — the attempt is what counts)
    await c.accessToken().catch(() => null);
    expect(c.exchanges).toBe(2);
  });

  it('a 401 refreshes the access token once and sends again; a second 401 is a retry', async () => {
    const c = client();
    await c.send(msg('a'));
    await fetch(`${fake.url}/__expire-access`, { method: 'POST' });
    expect((await c.send(msg('b'))).kind).toBe('sent');
    expect(c.exchanges).toBe(2);
    await fault({ kind: 'unauthenticated', times: 2 });
    expect(await c.send(msg('c'))).toEqual({ kind: 'retry', code: 'UNAUTHENTICATED', retryAfterMs: null });
  });

  it('maps every FCM answer: unregistered, retry (with Retry-After), failed', async () => {
    const c = client();
    await fetch(`${fake.url}/__unregister`, { method: 'POST', body: JSON.stringify({ token: 'gone' }) });
    expect(await c.send(msg('gone'))).toEqual({ kind: 'unregistered', code: 'UNREGISTERED' });
    await fault({ kind: 'sender_mismatch' });
    expect(await c.send(msg('x'))).toEqual({ kind: 'unregistered', code: 'SENDER_ID_MISMATCH' });
    await fault({ kind: 'invalid_token' });
    expect(await c.send(msg('x'))).toEqual({ kind: 'unregistered', code: 'INVALID_ARGUMENT' });
    // a bad MESSAGE never clears a token
    await fault({ kind: 'invalid_message' });
    expect(await c.send(msg('x'))).toEqual({ kind: 'failed', code: 'INVALID_ARGUMENT' });
    await fault({ kind: 'unavailable', retryAfterSec: 30 });
    expect(await c.send(msg('x'))).toEqual({ kind: 'retry', code: 'UNAVAILABLE', retryAfterMs: 30_000 });
    await fault({ kind: 'internal' });
    expect(await c.send(msg('x'))).toEqual({ kind: 'retry', code: 'INTERNAL', retryAfterMs: null });
    await fault({ kind: 'quota', retryAfterSec: 5 });
    expect(await c.send(msg('x'))).toEqual({ kind: 'retry', code: 'QUOTA_EXCEEDED', retryAfterMs: 5000 });
    // a fault for one token leaves the others alone
    await fault({ kind: 'internal', token: 'only-me' });
    expect((await c.send(msg('other'))).kind).toBe('sent');
    expect((await c.send(msg('only-me'))).kind).toBe('retry');
  });

  it('at most 4 sends in flight in the process', async () => {
    const c = client();
    await c.accessToken();
    await fetch(`${fake.url}/__delay`, { method: 'POST', body: JSON.stringify({ ms: 80 }) });
    const outs = await Promise.all(Array.from({ length: 16 }, (_, i) => c.send(msg(`p-${i}`))));
    expect(outs.every((o) => o.kind === 'sent')).toBe(true);
    expect(fake.stats.inFlightMax).toBe(4);
    expect(fcmInFlight()).toBe(0);
  });
  it('a timeout and an unreachable server are retries', async () => {
    await fault({ kind: 'timeout' });
    const c = client({ timeoutMs: 300 });
    await c.accessToken();
    expect(await c.send(msg('slow'))).toEqual({ kind: 'retry', code: 'TIMEOUT', retryAfterMs: null });
    const dead = new FcmClient(sa, { apiBase: 'http://127.0.0.1:9', tokenUrl: 'http://127.0.0.1:9/token', timeoutMs: 1000 });
    expect(await dead.send(msg('x'))).toEqual({ kind: 'retry', code: 'OAUTH', retryAfterMs: null });
  });

});
