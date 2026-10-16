/**
 * Q5 — area 5 SPACES, the inbox's PRIVATE media with MEDIA_STORAGE=spaces (S1's SpacesStore against the fake Spaces +
 * its CDN port, test/fakes/fake-s3.ts) on the QA world. S1's specs cover the public libraries (parity, the CLIs, the
 * renderers, the CSP: apps/api/test/storage/**) and P's the purge in the bucket; this is the WhatsApp side end to end:
 *   - an inbound image downloaded by the worker lands in the bucket as `private/t<id>/wa/in/…` with a PRIVATE ACL: the
 *     CDN and an anonymous GET refuse it; the inbox's proxy streams the same bytes (signed by the API only);
 *   - an outbound upload the same (`private/…`), Meta gets its upload;
 *   - «حذف المحادثة» removes the bucket objects; a bucket refusing the deletes must never leave a deleted conversation's
 *     objects behind (Q5-R3 in the bucket);
 *   - a bucket outage: the upload answers 503 media_storage_unavailable and nothing is queued or kept; a download is
 *     retried later (the row stays pending, nothing half-stored);
 *   - nothing of the inbox ever under the public `files/` prefix; the boot's `mediaBase` is the CDN.
 */
import './qa-env.js';
import { FAKE_S3_DEFAULT_ENV, startFakeS3 } from '../../fakes/fake-s3.js';

// the bucket (env() is read once: set before anything reads it)
const s3 = await startFakeS3();
Object.assign(process.env, {
  MEDIA_S3_ENDPOINT: s3.endpoint, MEDIA_S3_REGION: FAKE_S3_DEFAULT_ENV.region, MEDIA_S3_BUCKET: FAKE_S3_DEFAULT_ENV.bucket,
  MEDIA_S3_KEY: FAKE_S3_DEFAULT_ENV.key, MEDIA_S3_SECRET: FAKE_S3_DEFAULT_ENV.secret, MEDIA_CDN_BASE: s3.cdnBase,
});

const { afterAll, afterEach, beforeEach, describe, expect, it } = await import('vitest');
const { setMediaStorageForTests } = await import('../../../src/core/storage/object-store.js');
const { PH, approveTemplates, clientKey, drain, inbound, openQaWorld, resetQa, rowsOf, oneOf, sql } = await import('./qa-world.js');

const w = await openQaWorld();
afterAll(async () => {
  setMediaStorageForTests(null);
  await s3.close();
  if (w.up) await w.end();
}, 120_000);
beforeEach(async () => {
  if (!w.up) return;
  await resetQa(w);
  s3.fake.reset();
  setMediaStorageForTests('spaces');
}, 60_000);
afterEach(() => setMediaStorageForTests(null));

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF q5 spaces private bytes')]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const anon = (url: string) => fetch(url).then(async (r) => ({ status: r.status, body: Buffer.from(await r.arrayBuffer()) }));

async function upload(conv: number, bytes: Buffer, name: string) {
  const fd = new FormData();
  fd.set('file', new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }), name);
  fd.set('clientKey', clientKey());
  return w.call('POST', `/api/chat/conversations/${conv}/media`, { who: 'secretary', raw: fd });
}

describe.skipIf(!w.up)('the inbox\'s media in the bucket (MEDIA_STORAGE=spaces)', () => {
  it('an inbound image and an outbound file: private/t<id>/wa/… with a private ACL — the CDN and an anonymous read 403, the proxy streams the bytes; nothing under files/', async () => {
    await approveTemplates(w, 'a', { chat: true });
    const img = await inbound(w, { from: PH.guardian, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg', caption: 'صورة' });
    const m = await oneOf(w.a, sql`select id, status, storage_key from wa_media where id = ${img.row.media_id}`);
    expect(m.status).toBe('stored');
    const up = await upload(img.row.conversation_id, PDF, 'تقرير.pdf');
    expect(up.status, up.text).toBe(200);
    const objects = s3.fake.objectList('');
    expect(objects.map((o) => o.key).every((k) => k.startsWith(`private/t${w.a.tenant.id}/wa/`))).toBe(true);
    expect(objects.map((o) => o.acl)).toEqual(['private', 'private']);
    expect(s3.fake.objectList('files/')).toEqual([]);
    for (const o of objects) {
      expect((await anon(`${s3.cdnBase}/${o.key}`)).status, `CDN ${o.key}`).toBe(403);
      expect((await anon(`${s3.cdnBase}/${o.key.replace(/^private\//, 'files/')}`)).status).not.toBe(200);
      expect((await anon(`${s3.endpoint}/${FAKE_S3_DEFAULT_ENV.bucket}/${o.key}`)).status, `anonymous ${o.key}`).toBe(403);
    }
    const viaProxy = await w.call('GET', `/api/chat/media/${m.id}`, { who: 'secretary' });
    expect(viaProxy.status).toBe(200);
    expect(viaProxy.bytes.equals(JPEG)).toBe(true);
    expect(viaProxy.headers.get('x-content-type-options')).toBe('nosniff');
    // the boot names the CDN (public media only)
    expect((await w.call('GET', '/api/boot')).json.mediaBase).toBe(s3.cdnBase);
  });

  it('«حذف المحادثة» removes its objects from the bucket (and only its own)', async () => {
    await approveTemplates(w, 'a', { chat: true });
    const one = await inbound(w, { from: PH.guardian, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg' });
    await upload(one.row.conversation_id, PDF, 'ملف.pdf');
    const other = await inbound(w, { from: PH.s3g, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg' });
    const otherKey = (await oneOf(w.a, sql`select storage_key from wa_media where id = ${other.row.media_id}`)).storage_key as string;
    expect(s3.fake.objectList('private/')).toHaveLength(3);
    expect((await w.call('DELETE', `/api/chat/conversations/${one.row.conversation_id}`, { who: 'owner' })).status).toBe(204);
    expect(s3.fake.objectList('private/').map((o) => o.key)).toEqual([`private/${otherKey}`]);
  });

  it('Q5-R3 (in the bucket): Spaces refusing the deletes — the conversation is reported deleted while its objects stay in the bucket, without a row', async () => {
    await approveTemplates(w, 'a', { chat: true });
    const one = await inbound(w, { from: PH.guardian, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg' });
    s3.fake.faults.push({ op: 'delete', kind: 'http500', times: 20 });
    const r = await w.call('DELETE', `/api/chat/conversations/${one.row.conversation_id}`, { who: 'owner' });
    s3.fake.faults.length = 0;
    const left = s3.fake.objectList('private/').length;
    const rows = Number((await oneOf(w.a, sql`select count(*)::int as n from wa_media`)).n);
    // either refused (503, everything kept) or done (nothing left): never rows gone with the objects kept
    expect({ status: r.status, orphanObjects: rows === 0 ? left : 0 }).toEqual({ status: 503, orphanObjects: 0 });
  });

  it('Q5-M1: a bucket outage on a chat upload answers 503 media_storage_unavailable (like every other upload) — not 500 internal', async () => {
    await approveTemplates(w, 'a', { chat: true });
    const { row } = await inbound(w, { from: PH.guardian, text: 'أرسل الملف' });
    s3.fake.faults.push({ op: 'put', kind: 'http503', times: 10 });
    const up = await upload(row.conversation_id, PDF, 'ملف.pdf');
    s3.fake.faults.length = 0;
    expect([up.status, up.json?.code]).toEqual([503, 'media_storage_unavailable']);
  });

  it('a bucket outage: the upload is refused with nothing queued, no row, nothing sent to Meta; a download waits and is retried', async () => {
    await approveTemplates(w, 'a', { chat: true });
    const { row } = await inbound(w, { from: PH.guardian, text: 'أرسل الملف' });
    const metaUploads = async () => (await w.control<any[]>('/__calls')).filter((c) => c.method === 'POST' && c.path.endsWith('/media')).length;
    const before = await metaUploads();
    s3.fake.faults.push({ op: 'put', kind: 'http503', times: 10 });
    const up = await upload(row.conversation_id, PDF, 'ملف.pdf');
    expect(up.status).toBeGreaterThanOrEqual(500);
    expect(await rowsOf(w.a, sql`select id from wa_media where direction = 'out'`)).toEqual([]);
    expect(await rowsOf(w.a, sql`select id from wa_outbox`)).toEqual([]);
    expect(await metaUploads()).toBe(before);
    // an inbound image while the bucket is down: pending, then stored once the bucket is back
    const img = await inbound(w, { from: PH.guardian, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg' });
    expect((await oneOf(w.a, sql`select status from wa_media where id = ${img.row.media_id}`)).status).toBe('pending');
    expect(s3.fake.objectList('private/')).toEqual([]);
    s3.fake.faults.length = 0;
    await w.a.db.execute(sql`update wa_media set next_attempt_at = now() where status = 'pending'`);
    await drain(w.a);
    expect((await oneOf(w.a, sql`select status from wa_media where id = ${img.row.media_id}`)).status).toBe('stored');
    expect(s3.fake.objectList('private/')).toHaveLength(1);
  });
});
