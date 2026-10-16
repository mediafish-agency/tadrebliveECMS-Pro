/**
 * The inbox's PRIVATE media with MEDIA_STORAGE=spaces under MEDIA_S3_PREFIX (production since the media flip: the media
 * in the `ecms/media/` folder of the shared backups bucket, docs/OPS.md §12.4) on the QA world — the WhatsApp side of
 * storage/object-store-prefix.spec.ts:
 *   - an inbound image (the worker's download) and an outbound file (the chat upload) land at
 *     `ecms/media/private/t<id>/wa/…` with a private ACL (the CDN and an anonymous read refuse them), the rows keep the
 *     store's relative key (`t<id>/wa/…`), the proxy streams the bytes;
 *   - «حذف المحادثة» deletes them THERE (and only its own); the bucket refusing the deletes → 503, nothing deleted;
 *   - retention R25 (a conversation 12 months after its last message) deletes them there too;
 *   - nothing outside the prefix is ever named in a request: the backups' objects beside it stay untouched.
 */
import './qa-env.js';
import { FAKE_S3_DEFAULT_ENV, startFakeS3 } from '../../fakes/fake-s3.js';

const PREFIX = 'ecms/media';
// the bucket under a prefix (env() is read once: set before anything reads it)
const s3 = await startFakeS3();
Object.assign(process.env, {
  MEDIA_S3_ENDPOINT: s3.endpoint, MEDIA_S3_REGION: FAKE_S3_DEFAULT_ENV.region, MEDIA_S3_BUCKET: FAKE_S3_DEFAULT_ENV.bucket, MEDIA_S3_PREFIX: PREFIX,
  MEDIA_S3_KEY: FAKE_S3_DEFAULT_ENV.key, MEDIA_S3_SECRET: FAKE_S3_DEFAULT_ENV.secret, MEDIA_CDN_BASE: `${s3.cdnBase}/${PREFIX}`,
});

const { afterAll, afterEach, beforeEach, describe, expect, it } = await import('vitest');
const { setMediaStorageForTests } = await import('../../../src/core/storage/object-store.js');
const { purgeWhatsappData } = await import('../../../src/whatsapp/retention.js');
const { PH, approveTemplates, clientKey, inbound, openQaWorld, resetQa, rowsOf, oneOf, sql } = await import('./qa-world.js');

const w = await openQaWorld();
afterAll(async () => {
  setMediaStorageForTests(null);
  await s3.close();
  if (w.up) await w.end();
}, 120_000);

/** The backups' encrypted objects beside the media folder (never listed, read, written or deleted by the API). */
const BACKUPS = ['ecms/5lidke5fnjn7vn9g3461urss1c/2dts3h1dv8c17p747cv6nacn3c', 'ecms/5lidke5fnjn7vn9g3461urss1c/9q0c8n0d2k5m1p3r7t9v1x3z5b'];
beforeEach(async () => {
  if (!w.up) return;
  await resetQa(w);
  s3.fake.reset();
  for (const key of BACKUPS) {
    s3.fake.objects.set(key, { key, acl: 'private', bytes: Buffer.from('encrypted'), md5: '', contentType: 'application/octet-stream', cacheControl: null, lastModified: new Date() });
  }
  setMediaStorageForTests('spaces');
}, 60_000);
afterEach(() => setMediaStorageForTests(null));

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF prefixed private bytes')]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const anon = (url: string) => fetch(url).then((r) => r.status);
const media = () => s3.fake.objectList(`${PREFIX}/`);
/** every request the API sent to the bucket (not the CDN's reads) named a key inside the prefix */
const onlyInsidePrefix = () => s3.fake.calls.filter((c) => c.op !== 'cdn' && c.key).every((c) => c.key.startsWith(`${PREFIX}/private/`));
const backupsKept = () => expect(s3.fake.objectList('').map((o) => o.key).filter((k) => !k.startsWith(`${PREFIX}/`))).toEqual(BACKUPS);

async function upload(conv: number, bytes: Buffer, name: string) {
  const fd = new FormData();
  fd.set('file', new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }), name);
  fd.set('clientKey', clientKey());
  return w.call('POST', `/api/chat/conversations/${conv}/media`, { who: 'secretary', raw: fd });
}

describe.skipIf(!w.up)('the inbox\'s media under MEDIA_S3_PREFIX', () => {
  it('in and out land at <prefix>/private/t<id>/wa/… (private ACL, the rows keep the relative key); the proxy streams them; nothing outside the prefix is touched', async () => {
    await approveTemplates(w, 'a', { chat: true });
    const img = await inbound(w, { from: PH.guardian, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg', caption: 'صورة' });
    const m = await oneOf(w.a, sql`select id, status, storage_key from wa_media where id = ${img.row.media_id}`);
    expect(m.status).toBe('stored');
    expect(m.storage_key).toMatch(new RegExp(`^t${w.a.tenant.id}/wa/in/`));
    const up = await upload(img.row.conversation_id, PDF, 'تقرير.pdf');
    expect(up.status, up.text).toBe(200);
    const objects = media();
    expect(objects.map((o) => o.key).every((k) => k.startsWith(`${PREFIX}/private/t${w.a.tenant.id}/wa/`))).toBe(true);
    expect(objects.map((o) => o.acl)).toEqual(['private', 'private']);
    expect(objects.map((o) => o.key)).toContain(`${PREFIX}/private/${m.storage_key}`);
    for (const o of objects) {
      expect(await anon(`${s3.cdnBase}/${o.key}`), `CDN ${o.key}`).toBe(403);
      expect(await anon(`${s3.endpoint}/${FAKE_S3_DEFAULT_ENV.bucket}/${o.key}`), `anonymous ${o.key}`).toBe(403);
    }
    expect(s3.fake.objectList('private/'), 'nothing at the bucket root').toEqual([]);
    const viaProxy = await w.call('GET', `/api/chat/media/${m.id}`, { who: 'secretary' });
    expect(viaProxy.status).toBe(200);
    expect(viaProxy.bytes.equals(JPEG)).toBe(true);
    expect((await w.call('GET', '/api/boot')).json.mediaBase).toBe(`${s3.cdnBase}/${PREFIX}`);
    expect(onlyInsidePrefix()).toBe(true);
    backupsKept();
  });

  it('«حذف المحادثة» deletes its objects under the prefix (only its own); the bucket refusing the deletes → 503 and nothing deleted', async () => {
    await approveTemplates(w, 'a', { chat: true });
    const one = await inbound(w, { from: PH.guardian, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg' });
    await upload(one.row.conversation_id, PDF, 'ملف.pdf');
    const other = await inbound(w, { from: PH.s3g, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg' });
    const otherKey = (await oneOf(w.a, sql`select storage_key from wa_media where id = ${other.row.media_id}`)).storage_key as string;
    expect(media()).toHaveLength(3);
    // refused first: 503, every row and object kept
    s3.fake.faults.push({ op: 'delete', kind: 'http500', times: 20 });
    const refused = await w.call('DELETE', `/api/chat/conversations/${one.row.conversation_id}`, { who: 'owner' });
    s3.fake.faults.length = 0;
    expect([refused.status, refused.json?.code]).toEqual([503, 'media_storage_unavailable']);
    expect(media()).toHaveLength(3);
    expect(Number((await oneOf(w.a, sql`select count(*)::int as n from wa_media where conversation_id = ${one.row.conversation_id}`)).n)).toBe(2);
    // then for real
    expect((await w.call('DELETE', `/api/chat/conversations/${one.row.conversation_id}`, { who: 'owner' })).status).toBe(204);
    expect(media().map((o) => o.key)).toEqual([`${PREFIX}/private/${otherKey}`]);
    expect(onlyInsidePrefix()).toBe(true);
    backupsKept();
  });

  it('retention R25 deletes a conversation\'s objects under the prefix, 12 months after its last message', async () => {
    await approveTemplates(w, 'a', { chat: true });
    const old = await inbound(w, { from: PH.guardian, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg' });
    const recent = await inbound(w, { from: PH.s3g, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg' });
    const recentKey = (await oneOf(w.a, sql`select storage_key from wa_media where id = ${recent.row.media_id}`)).storage_key as string;
    await w.a.db.execute(sql`update wa_conversations set last_message_at = now() - interval '13 months' where id = ${old.row.conversation_id}`);
    const r = await purgeWhatsappData(w.a.conn, w.a.tenant.id);
    expect(r).toMatchObject({ conversations: 1, objects: 1, objectsLeft: 0, done: true });
    expect(media().map((o) => o.key)).toEqual([`${PREFIX}/private/${recentKey}`]);
    expect(await rowsOf(w.a, sql`select id from wa_conversations where id = ${old.row.conversation_id}`)).toEqual([]);
    expect(onlyInsidePrefix()).toBe(true);
    backupsKept();
  });
});
