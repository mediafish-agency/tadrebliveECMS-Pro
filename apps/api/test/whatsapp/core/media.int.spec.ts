/**
 * M1's media primitives against the fake Meta (wa-world.ts; private media in a temp directory): an inbound image is
 * downloaded WITH the token into PRIVATE storage (0600, the sniffed type, its SHA-256), a declared type is never
 * trusted (an executable sent as a PDF is blocked), the 16 MB cap (declared size and the streamed body), a failed
 * download is retried later, a media URL off Meta's hosts never gets the token, and the outbound upload (≤ 10 MB,
 * sniffed, stored, Meta's media id).
 */
import { connect, openWaWorld, resetWa, rowsOf, until, type WaWorld } from './wa-world.js';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WA_LIMITS } from '@ecms/shared';
import { privateMedia } from '../../../src/core/storage/object-store.js';
import { waGraph } from '../../../src/whatsapp/core/graph.js';
import { drainWaCenter } from '../../../src/whatsapp/core/wa-drain.js';
import { downloadWaMedia, uploadWaMedia } from '../../../src/whatsapp/core/wa-media.js';
import { FAKE_META_ACCOUNT as A } from '../../fakes/fake-meta-graph.js';

const w: WaWorld = await openWaWorld();

beforeEach(async () => {
  if (w.up) await resetWa(w);
});
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF fake image bytes')]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('png body')]);
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64, 1)]);
const eventsCount = async () => Number((await rowsOf(w.a, sql`select count(*)::int as n from wa_webhook_events`))[0].n);
const media = () => rowsOf(w.a, sql`select id, status, mime, bytes, sha256, storage_key, attempts, next_attempt_at, error from wa_media order by id`);

async function inbound(type: string, bytes: Buffer, o: { mime?: string; filename?: string } = {}): Promise<string> {
  const n = await eventsCount();
  const r = await w.control<{ mediaId: string }>('/__inbound', { from: '201012345678', type, media: bytes.toString('base64'), ...o });
  await until(async () => (await eventsCount()) === n + 1, 5000, 'the inbound');
  return r.mediaId;
}

describe.skipIf(!w.up)('media in', () => {
  it('an inbound image: downloaded with the token into PRIVATE storage (sniffed type, SHA-256, 0600); the message links it', async () => {
    await connect(w);
    await inbound('image', JPEG, { mime: 'image/jpeg' });
    const d = await drainWaCenter(w.a.conn, w.a.tenant, { minGapMs: 0 });
    expect(d).toMatchObject({ events: 1, media: 1 });
    const [m] = await media();
    expect(m).toMatchObject({ status: 'stored', mime: 'image/jpeg', bytes: JPEG.length, attempts: 1 });
    expect(m.storage_key).toMatch(new RegExp(`^t${w.a.tenant.id}/wa/in/\\d{4}/\\d{2}/[0-9a-f]{32}\\.jpg$`));
    expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await privateMedia().get(m.storage_key)).toEqual(JPEG);
    expect(statSync(join(w.mediaDir, m.storage_key)).mode & 0o777).toBe(0o600);
    const [msg] = await rowsOf(w.a, sql`select kind, media_id from wa_messages`);
    expect(msg).toEqual({ kind: 'image', media_id: m.id });
    // the bytes were fetched with the center's token from Meta's media URL
    const calls = (await w.control<any[]>('/__calls')).filter((c) => c.method === 'GET');
    expect(calls.some((c) => /^\/\d+$/.test(c.path) && c.phoneNumberId === A.phoneNumberId)).toBe(true);
  });

  it('a declared type is never trusted: an executable sent as a PDF is blocked (nothing stored)', async () => {
    await connect(w);
    await inbound('document', EXE, { mime: 'application/pdf', filename: 'homework.pdf' });
    await drainWaCenter(w.a.conn, w.a.tenant, { minGapMs: 0 });
    const [m] = await media();
    expect(m).toMatchObject({ status: 'blocked', storage_key: null, error: 'type_not_allowed' });
  });

  it('the 16 MB cap: a larger object is too_large (never downloaded); the streamed body is cut at the cap', async () => {
    await connect(w);
    const big = Buffer.alloc(WA_LIMITS.mediaInMaxBytes + 1, 0x41);
    big[0] = 0x25; // %PDF-
    big.write('%PDF-', 0);
    const id = await inbound('document', Buffer.from('%PDF-1.4 small'), { mime: 'application/pdf', filename: 'a.pdf' });
    w.meta.fake.media.get(id)!.bytes = big;
    await drainWaCenter(w.a.conn, w.a.tenant, { minGapMs: 0 });
    const [m] = await media();
    expect(m).toMatchObject({ status: 'too_large', storage_key: null, bytes: big.length });
    // the streamed cap (a body longer than its declared size would be cut, not buffered)
    const info = await waGraph().call<{ url: string }>('GET', id, { auth: { token: A.token } });
    expect(info.ok).toBe(true);
    const dl = await waGraph().download((info as { data: { url: string } }).data.url, A.token, 1024);
    expect(dl).toMatchObject({ ok: false, tooLarge: true });
  });

  it('a failed download is retried later (backoff), then stored', async () => {
    await connect(w);
    const id = await inbound('image', JPEG, { mime: 'image/jpeg' });
    await w.control('/__faults', { path: `/${id}`, kind: 'http500' });
    await drainWaCenter(w.a.conn, w.a.tenant, { minGapMs: 0 });
    let [m] = await media();
    expect(m).toMatchObject({ status: 'pending', attempts: 1, error: 'graph_1' });
    expect(new Date(m.next_attempt_at).getTime()).toBeGreaterThan(Date.now() + 30_000);
    // not due yet: the next pass leaves it
    await drainWaCenter(w.a.conn, w.a.tenant, { minGapMs: 0 });
    expect((await media())[0].attempts).toBe(1);
    await w.a.db.execute(sql`update wa_media set next_attempt_at = now()`);
    expect(await downloadWaMedia(w.a.conn, w.a.tenant, m.id)).toBe('stored');
    [m] = await media();
    expect(m.status).toBe('stored');
  });
});

describe.skipIf(!w.up)('a conversation deleted while its media is being stored (no object is ever left without a row)', () => {
  /** The next put of the private store first runs `meanwhile` (the deletion lands while the bytes are written). */
  const duringPut = (meanwhile: () => Promise<unknown>) => {
    const store = privateMedia();
    const put = store.put.bind(store);
    const keys: string[] = [];
    const spy = vi.spyOn(store, 'put').mockImplementationOnce(async (key, ...rest) => {
      keys.push(key);
      await meanwhile();
      return put(key, ...rest);
    });
    return { keys, spy };
  };

  it('in: the download stores the copy, finds its row gone and removes the copy again (skipped, nothing emitted)', async () => {
    await connect(w);
    const id = await inbound('image', JPEG, { mime: 'image/jpeg' });
    // the processor creates the conversation and the pending media row; its first download fails (tried again below)
    await w.control('/__faults', { path: `/${id}`, kind: 'http500' });
    await drainWaCenter(w.a.conn, w.a.tenant, { minGapMs: 0 });
    const [m] = await media();
    expect(m).toMatchObject({ status: 'pending' });
    await w.a.db.execute(sql`update wa_media set next_attempt_at = now()`);
    const p = duringPut(() => w.a.db.execute(sql`delete from wa_conversations`));
    try {
      expect(await downloadWaMedia(w.a.conn, w.a.tenant, m.id)).toBe('skipped');
      expect(p.keys).toHaveLength(1);
      expect(existsSync(join(w.mediaDir, p.keys[0]!))).toBe(false);
      expect(await media()).toEqual([]);
    } finally {
      p.spy.mockRestore();
    }
  });

  it('O4 — in: the row cannot record the stored copy (a database error): the copy is removed again, the row stays pending for the next pass', async () => {
    await connect(w);
    const id = await inbound('image', JPEG, { mime: 'image/jpeg' });
    await w.control('/__faults', { path: `/${id}`, kind: 'http500' });
    await drainWaCenter(w.a.conn, w.a.tenant, { minGapMs: 0 });
    const [m] = await media();
    expect(m).toMatchObject({ status: 'pending' });
    // while the bytes are being stored, the database starts refusing the row's update (a failing constraint)
    const p = duringPut(() => w.a.db.execute(sql`alter table wa_media add constraint o4_refuse_stored check (status <> 'stored') not valid`));
    try {
      await expect(downloadWaMedia(w.a.conn, w.a.tenant, m.id)).rejects.toMatchObject({ cause: { code: '23514' } });
      expect(p.keys).toHaveLength(1);
      expect(existsSync(join(w.mediaDir, p.keys[0]!)), 'no object without its row').toBe(false);
      expect(await media()).toMatchObject([{ id: m.id, status: 'pending', storage_key: null }]);
    } finally {
      p.spy.mockRestore();
      await w.a.db.execute(sql`alter table wa_media drop constraint if exists o4_refuse_stored`);
    }
    // healthy again: the next try stores it
    await w.a.db.execute(sql`update wa_media set next_attempt_at = now()`);
    expect(await downloadWaMedia(w.a.conn, w.a.tenant, m.id)).toBe('stored');
  });

  it('out: the upload stores the copy, cannot insert its row (the conversation is gone) and removes the copy again', async () => {
    await connect(w);
    const [conv] = await rowsOf(w.a, sql`insert into wa_conversations (phone_e164) values ('+201012345678') returning id`);
    const p = duringPut(() => w.a.db.execute(sql`delete from wa_conversations where id = ${conv.id}`));
    try {
      await expect(uploadWaMedia(w.a.conn, w.a.tenant, { conversationId: conv.id, bytes: PNG, filename: 'واجب.png' })).rejects.toMatchObject({ cause: { code: '23503' } });
      expect(p.keys).toHaveLength(1);
      expect(existsSync(join(w.mediaDir, p.keys[0]!))).toBe(false);
    } finally {
      p.spy.mockRestore();
    }
  });
});

describe.skipIf(!w.up)('media out', () => {
  it('upload: sniffed, ≤ 10 MB, stored privately, Meta\'s media id; too large 413, a refused type 415', async () => {
    await connect(w);
    const [conv] = await rowsOf(w.a, sql`insert into wa_conversations (phone_e164) values ('+201012345678') returning id`);
    const up = await uploadWaMedia(w.a.conn, w.a.tenant, { conversationId: conv.id, bytes: PNG, filename: 'واجب.png', declaredMime: 'application/octet-stream' });
    expect(up).toMatchObject({ mime: 'image/png', bytes: PNG.length, metaMediaId: expect.stringMatching(/^\d+$/) });
    expect(await privateMedia().get(up.storageKey)).toEqual(PNG);
    const [row] = await rowsOf(w.a, sql`select direction, status, meta_media_id from wa_media where id = ${up.mediaId}`);
    expect(row).toEqual({ direction: 'out', status: 'stored', meta_media_id: up.metaMediaId });
    expect(w.meta.fake.media.get(up.metaMediaId)).toMatchObject({ mime: 'image/png' });
    await expect(uploadWaMedia(w.a.conn, w.a.tenant, { conversationId: conv.id, bytes: Buffer.alloc(WA_LIMITS.mediaOutMaxBytes + 1) })).rejects.toMatchObject({ status: 413 });
    await expect(uploadWaMedia(w.a.conn, w.a.tenant, { conversationId: conv.id, bytes: EXE, declaredMime: 'image/png' })).rejects.toMatchObject({ status: 415 });
    // Meta unreachable: 503 and the stored copy removed
    await w.control('/__faults', { path: '/media', kind: 'http500' });
    await expect(uploadWaMedia(w.a.conn, w.a.tenant, { conversationId: conv.id, bytes: JPEG })).rejects.toMatchObject({ status: 503 });
    expect(await rowsOf(w.a, sql`select id from wa_media where direction = 'out'`)).toHaveLength(1);
  });
});
