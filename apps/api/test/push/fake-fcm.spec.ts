/**
 * P8-A3 — the fake FCM itself (test/fakes/fake-fcm.ts): it checks a jwt-bearer assertion as Google does (the signature,
 * iss, scope, aud, the times), refuses a send without a valid access token, records only accepted messages, and its
 * control API (faults, unregistered tokens, reset) behaves as documented.
 */
import { createPrivateKey, sign } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAKE_FCM_PROJECT, startFakeFcm, type FakeFcm } from '../fakes/fake-fcm.js';

let fake: FakeFcm;
beforeAll(async () => {
  fake = await startFakeFcm(0);
});
afterAll(() => fake.close());

function assertion(claims: Record<string, unknown>, key = fake.serviceAccount.private_key): string {
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const head = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc(claims)}`;
  return `${head}.${sign('RSA-SHA256', Buffer.from(head), createPrivateKey(key)).toString('base64url')}`;
}
const exchange = (jwt: string) => fetch(`${fake.url}/token`, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }).toString(),
});

describe('fake FCM', () => {
  const now = () => Math.floor(Date.now() / 1000);
  const good = () => ({
    iss: fake.serviceAccount.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: fake.serviceAccount.token_uri, iat: now(), exp: now() + 3600,
  });

  it('issues an access token for a good assertion only', async () => {
    const ok = await exchange(assertion(good()));
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { access_token: string }).access_token).toMatch(/^ya29\.fake-/);
    for (const [why, claims] of [
      ['iss', { ...good(), iss: 'x@y.iam.gserviceaccount.com' }], ['scope', { ...good(), scope: 'https://www.googleapis.com/auth/cloud-platform.read-only' }],
      ['aud', { ...good(), aud: 'https://oauth2.googleapis.com/token' }], ['exp', { ...good(), iat: now() - 7200, exp: now() - 3600 }],
      ['long', { ...good(), exp: now() + 7200 }],
    ] as const) {
      expect((await exchange(assertion(claims))).status, why).toBe(400);
    }
    const tampered = assertion(good()).replace(/\.[^.]+\./, `.${Buffer.from(JSON.stringify({ ...good(), iss: 'evil' })).toString('base64url')}.`);
    expect((await exchange(tampered)).status).toBe(400);
  });

  it('a send needs a valid access token and the project; records accepted messages and every attempt', async () => {
    fake.reset();
    const token = ((await (await exchange(assertion(good()))).json()) as { access_token: string }).access_token;
    const send = (body: unknown, project = FAKE_FCM_PROJECT, bearer: string | null = token) => fetch(`${fake.url}/v1/projects/${project}/messages:send`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body),
    });
    expect((await send({ message: { token: 'd1', data: { v: '1' } } }, FAKE_FCM_PROJECT, null)).status).toBe(401);
    expect((await send({ message: { token: 'd1', data: { v: '1' } } }, 'other-project')).status).toBe(403);
    expect((await send({ message: { data: { v: '1' } } })).status).toBe(400);
    expect((await send({ message: { token: 'd1', data: { v: 1 } } })).status).toBe(400);
    const ok = await send({ message: { token: 'd1', data: { v: '1' } } });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { name: string }).name).toMatch(new RegExp(`^projects/${FAKE_FCM_PROJECT}/messages/`));
    expect(fake.to('d1')).toHaveLength(1);
    await fetch(`${fake.url}/__unregister`, { method: 'POST', body: JSON.stringify({ token: 'd1' }) });
    const gone = await send({ message: { token: 'd1', data: { v: '1' } } });
    expect(gone.status).toBe(404);
    expect(JSON.stringify(await gone.json())).toContain('UNREGISTERED');
    expect(fake.attempts.map((a) => a.status)).toEqual([401, 403, 400, 400, 200, 404]);
    expect(fake.messages).toHaveLength(1);
  });
});
