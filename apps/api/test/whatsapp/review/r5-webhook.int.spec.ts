/**
 * R5 review (adversarial) of Meta's webhook /api/public/wa/hook/<key> over real HTTP (wa-world.ts):
 *   - a LARGE authentic delivery: Meta's webhook payloads can be up to 3 MB (Meta batches up to 1000 updates in one
 *     POST). The API's global JSON limit is 1 MB: a bigger signed batch was answered 413 before the HMAC was even
 *     looked at, Meta retried the same body for 7 days and the inbound messages / statuses in it were lost;
 *   - what an attacker who knows a key can and cannot do (no signature, two signature headers, a body over the limit).
 */
import { connect, openWaWorld, resetWa, rowsOf, type WaWorld } from '../core/wa-world.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { drainWaCenter } from '../../../src/whatsapp/core/wa-drain.js';
import { FAKE_META_ACCOUNT as A, signMetaWebhook } from '../../fakes/fake-meta-graph.js';

const w: WaWorld = await openWaWorld();

beforeEach(async () => {
  if (w.up) await resetWa(w);
});
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const keyOf = (dto: { webhook: { url: string } }) => dto.webhook.url.split('/').pop()!;
const events = async () => rowsOf(w.a, sql`select id from wa_webhook_events order by id`);
const post = (key: string, raw: string, headers: Record<string, string> = { 'x-hub-signature-256': signMetaWebhook(A.appSecret, raw) }) =>
  fetch(`${w.base}/api/public/wa/hook/${key}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: raw });

/** One signed delivery of `n` inbound text messages of `size` characters each (Meta batches). */
function batch(n: number, size: number): string {
  const now = Math.floor(Date.now() / 1000);
  const messages = Array.from({ length: n }, (_, i) => ({
    from: `2010${String(10_000_000 + i).slice(-8)}`, id: `wamid.R5BIG${i}`, timestamp: String(now), type: 'text', text: { body: 'م'.repeat(size) },
  }));
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: A.wabaId, changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '201000000001', phone_number_id: A.phoneNumberId }, messages } }] }],
  });
}

describe.skipIf(!w.up)('R5: the webhook takes what Meta may send', () => {
  it('an authentic 2.5 MB batch (within Meta\'s 3 MB) is stored and processed, not refused 413', async () => {
    const key = keyOf(await connect(w));
    const raw = batch(400, 3000);
    expect(Buffer.byteLength(raw)).toBeGreaterThan(2_000_000);
    expect(Buffer.byteLength(raw)).toBeLessThan(3_000_000);
    const r = await post(key, raw);
    expect(r.status).toBe(200);
    expect(await events()).toHaveLength(1);
    const d = await drainWaCenter(w.a.conn, w.a.tenant);
    expect(d.events).toBe(1);
    expect(Number((await rowsOf(w.a, sql`select count(*)::int as n from wa_messages where direction = 'in'`))[0].n)).toBe(400);
  });

  it('the larger limit is the webhook\'s alone, and it stays bounded; unsigned big bodies are refused and never stored', async () => {
    const key = keyOf(await connect(w));
    // an unsigned 2.5 MB body: 401 (the HMAC is checked before anything is stored)
    expect((await post(key, batch(400, 3000), {})).status).toBe(401);
    // over the webhook's own bound (Meta never sends more than 3 MB)
    expect((await post(key, batch(500, 5000))).status).toBe(413);
    expect(await events()).toHaveLength(0);
    // any other JSON route keeps the 1 MB limit
    const big = JSON.stringify({ text: 'x'.repeat(1_200_000), clientKey: 'r5bigbodyclientkey00' });
    expect((await w.call('POST', '/api/chat/conversations/1/messages', { raw: big })).status).toBe(413);
  });

  it('two signature headers (one forged, one right) are refused: no header smuggling past the HMAC', async () => {
    const key = keyOf(await connect(w));
    const raw = batch(1, 10);
    const good = signMetaWebhook(A.appSecret, raw);
    const res = await fetch(`${w.base}/api/public/wa/hook/${key}`, {
      method: 'POST', headers: [['content-type', 'application/json'], ['x-hub-signature-256', 'sha256=' + '0'.repeat(64)], ['x-hub-signature-256', good]], body: raw,
    });
    expect(res.status).toBe(401);
    expect(await events()).toHaveLength(0);
  });
});
