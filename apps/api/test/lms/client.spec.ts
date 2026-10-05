/**
 * lms-client.ts against the in-process fake LMS and hand-made transports: envelope parsing, business errors as
 * outcomes, transport failures (in doubt for writes), redirect / size / timeout guards, idempotency keys on every write,
 * and the secret never leaving the Authorization header.
 */
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import '../core/test-env.js';
import { LmsClient, LmsTransportError, type LmsCallLog } from '../../src/modules/lms/lms-client.js';
import { fakeLms } from './fake-lms.js';

const SECRET = 'sk-test-' + 'S3cr3t'.repeat(6);
const CREDS = { publicKey: 'pk_lmsdev_abcdef0123456789', secret: SECRET, environment: 'test' as const };

type Init = RequestInit & { signal?: AbortSignal };
const rpc = (result: unknown) => Response.json({ jsonrpc: '2.0', id: 1, result });
const client = (fetch: (url: string | URL | Request, init?: Init) => Promise<Response>, extra: Partial<ConstructorParameters<typeof LmsClient>[1]> = {}) =>
  new LmsClient(CREDS, { url: 'http://lms.invalid/lms/api/developer', fetch: fetch as typeof globalThis.fetch, ...extra });

async function transportError(p: Promise<unknown>): Promise<LmsTransportError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof LmsTransportError) return e;
    throw e;
  }
  throw new Error('expected a transport error');
}

describe('LmsClient', () => {
  it('calls get_instances / get_catalog / get_accounts_by_user and parses the data', async () => {
    const f = fakeLms();
    const logs: LmsCallLog[] = [];
    const c = new LmsClient(CREDS, { url: f.url, fetch: f.fetch, onCall: (l) => logs.push(l) });
    const inst = await c.getInstances();
    expect(inst.outcome.kind).toBe('ok');
    expect(inst.data!.instances).toEqual([{ id: 1001, name: 'Demo Academy' }, { id: 1002, name: 'Sandbox Campus' }]);
    const all = await c.getCatalogAll(1001);
    expect(all.data!.courses.map((x) => x.id)).toEqual([9001, 9002, 9003, 9004, 9005]);
    expect(all.data!.courses[0]!.groups).toEqual([{ id: 9501, name: 'Group A' }, { id: 9502, name: 'Group B' }]);
    expect(all.data!.truncated).toBe(false);
    const acc = await c.getAccountsByUser(1001, '+201000000001');
    expect(acc.data!.accounts.map((a) => a.account_number)).toEqual(['10000000001', '10000000002']);
    const unknown = await new LmsClient({ ...CREDS, secret: 'wrong-secret' }, { url: f.url, fetch: f.fetch }).getInstances();
    expect(unknown.outcome).toMatchObject({ kind: 'auth', key: 'invalid_credentials', code: 401 });
    expect(logs.map((l) => l.callname)).toEqual(['get_instances', 'get_catalog', 'get_accounts_by_user']);
    expect(logs.every((l) => typeof l.ms === 'number' && l.outcome === 'ok')).toBe(true);
  });

  it('every write carries its idempotency key; a missing key is refused before sending', async () => {
    const f = fakeLms();
    const c = new LmsClient(CREDS, { url: f.url, fetch: f.fetch });
    const created = await c.createSubscription({ instanceId: 1001, accountNumber: '10000000001', courseId: 9001, groupId: 9501, idempotencyKey: 'k-1' });
    expect(created.data).toMatchObject({ subscription_id: 8001, status: 'active', type_of_subscription: 'fixed_duration', group_id: 9501 });
    await c.suspend({ subscriptionId: 8001, idempotencyKey: 'k-2' });
    await c.unsuspend({ subscriptionId: 8001, idempotencyKey: 'k-3' });
    await c.remove({ subscriptionId: 8001, idempotencyKey: 'k-4' });
    expect(f.lms.calls.map((x) => [x.callname, x.data['idempotency_key']])).toEqual([
      ['create_subscription', 'k-1'], ['suspend_subscription', 'k-2'], ['unsuspend_subscription', 'k-3'], ['remove_subscription', 'k-4'],
    ]);
    await expect(c.remove({ subscriptionId: 8001, idempotencyKey: '' })).rejects.toThrow(/idempotency key/);
    expect(f.lms.calls).toHaveLength(4);
    // the same key again replays (nothing runs twice)
    const again = await c.createSubscription({ instanceId: 1001, accountNumber: '10000000001', courseId: 9001, groupId: 9501, idempotencyKey: 'k-1' });
    expect(again.replayed).toBe(true);
    expect(again.data!.subscription_id).toBe(8001);
  });

  it('business errors are outcomes with the raw data (409 conflict)', async () => {
    const f = fakeLms();
    const c = new LmsClient(CREDS, { url: f.url, fetch: f.fetch });
    const r = await c.createSubscription({ instanceId: 1001, accountNumber: '10000000003', courseId: 9003, groupId: 9503, idempotencyKey: 'x' });
    expect(r.outcome).toMatchObject({ kind: 'conflict', key: 'already_subscribed', code: 409 });
    expect(r.data).toBeNull();
    expect(r.raw).toMatchObject({ conflict: { subscription_id: null, course_id: 9003 } });
  });

  it('transport failures: in doubt for writes, not for reads; JSON-RPC errors are never in doubt', async () => {
    const write = (c: LmsClient) => c.createSubscription({ instanceId: 1, accountNumber: '1234567', courseId: 1, groupId: null, idempotencyKey: 'k' });
    const http = client(async () => new Response('bad gateway', { status: 502 }));
    expect((await transportError(write(http))).toJSON()).toMatchObject({ kind: 'http', inDoubt: true, httpStatus: 502 });
    expect(await transportError(http.getInstances())).toMatchObject({ kind: 'http', inDoubt: false });
    const html = client(async () => new Response('<html>', { status: 200 }));
    expect(await transportError(write(html))).toMatchObject({ kind: 'json', inDoubt: true });
    const rpcErr = client(async () => Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32600, message: 'Invalid Request' } }));
    expect(await transportError(write(rpcErr))).toMatchObject({ kind: 'rpc', inDoubt: false });
    const noCode = client(async () => rpc({ status: 'success', data: {} }));
    expect(await transportError(noCode.getInstances())).toMatchObject({ kind: 'envelope' });
    const badData = client(async () => rpc({ code: 200, status: 'success', data: { subscription_id: '8001', status: 'active', account_number: '1', course_id: 1 } }));
    expect(await transportError(write(badData))).toMatchObject({ kind: 'envelope', inDoubt: true });
    const net = client(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await transportError(write(net))).toMatchObject({ kind: 'network', inDoubt: true });
    const redirect = client(async () => {
      throw new TypeError('fetch failed', { cause: new Error('unexpected redirect') });
    });
    expect(await transportError(redirect.getInstances())).toMatchObject({ kind: 'redirect' });
  });

  it('sends redirect: error, caps the body size, times out and stops on shutdown', async () => {
    let seen: Init | undefined;
    const c = client(async (_u, init) => {
      seen = init;
      return rpc({ code: 200, status: 'success', data: { instances: [] } });
    });
    await c.getInstances();
    expect(seen?.redirect).toBe('error');
    expect(seen?.method).toBe('POST');

    const big = client(async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { code: 200, status: 'success', data: { pad: 'x'.repeat(5000) } } })), { maxBytes: 1000 });
    expect(await transportError(big.getInstances())).toMatchObject({ kind: 'size' });

    const hang = (_u: string | URL | Request, init?: Init) => new Promise<Response>((_r, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
    });
    const slow = client(hang, { readTimeoutMs: 30, writeTimeoutMs: 30 });
    expect(await transportError(slow.getInstances())).toMatchObject({ kind: 'timeout', inDoubt: false });
    expect(await transportError(slow.suspend({ subscriptionId: 1, idempotencyKey: 'k' }))).toMatchObject({ kind: 'timeout', inDoubt: true });

    const stop = new AbortController();
    const stopping = client(hang, { signal: stop.signal });
    const p = transportError(stopping.remove({ subscriptionId: 1, idempotencyKey: 'k' }));
    stop.abort();
    expect(await p).toMatchObject({ kind: 'aborted', inDoubt: true });
  });

  it('the secret only travels in the Authorization header', async () => {
    const f = fakeLms();
    const logs: LmsCallLog[] = [];
    const c = new LmsClient(CREDS, { url: f.url, fetch: f.fetch, onCall: (l) => logs.push(l) });
    await c.getInstances();
    await c.createSubscription({ instanceId: 1001, accountNumber: '10000000001', courseId: 9001, groupId: 9501, idempotencyKey: 'k' });
    expect(f.authHeaders.every((h) => h === `Bearer ${SECRET}`)).toBe(true);
    expect(JSON.stringify(f.lms.calls)).not.toContain(SECRET);
    expect(JSON.stringify(c)).not.toContain(SECRET);
    expect(inspect(c, { showHidden: true, depth: 5 })).not.toContain(SECRET);
    expect(JSON.stringify(logs)).not.toContain(SECRET);
    const failing = new LmsClient(CREDS, { url: f.url, fetch: (async () => { throw new TypeError('fetch failed'); }) as typeof fetch });
    const e = await transportError(failing.getInstances());
    expect(`${String(e)} ${JSON.stringify(e)} ${e.stack} ${inspect(e)}`).not.toContain(SECRET);
    expect(JSON.stringify(c)).toContain('pk_lmsdev_…6789');
  });
});
