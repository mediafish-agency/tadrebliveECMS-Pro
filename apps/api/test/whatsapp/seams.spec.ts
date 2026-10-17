/**
 * The wa-0 seams that need no database: the webhook's public prefix and its redaction, the object store (LocalStore =
 * the bytes-on-disk contract of core/media/storage.ts, the private root, the accessors, the CDN base), the OTP route
 * seam (no provider = exactly deliveryAvailable()), the hub's `chat` / `wa_status` events and badge hint, and the
 * badge seam's default.
 */
import '../core/test-env.js';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { NotifStreamEvent } from '@ecms/shared';
import { OTP_CENTER_ROUTE, type OtpCenterRoute } from '../../src/commerce/otp/otp-center-route.js';
import { OtpService } from '../../src/commerce/otp/otp.service.js';
import { redactPath } from '../../src/core/http/request-log.js';
import { mediaRelPath, removeMediaFiles, setFilesRootForTests, writeMediaFile } from '../../src/core/media/storage.js';
import {
  LocalStore, assertObjectKey, localPrivateRoot, localPublicRoot, mediaCdnBase, privateMedia, publicMedia, setLocalMediaRootsForTests, setMediaStorageForTests,
} from '../../src/core/storage/object-store.js';
import { classifyRequest, isPublicPath } from '../../src/core/tenancy/host.js';
import type { TenantConn, TenantRecord } from '../../src/db/types.js';
import { NotificationHub, mergeBadgeHints, wantsHint, type StreamSee, type StreamSink } from '../../src/modules/notifications/hub.js';
import { chatUnreadBadge, registerChatUnreadBadge } from '../../src/whatsapp/contracts.js';

const KEY = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd';

describe('the webhook path', () => {
  it('is public on every host (no tenant lookup) only WITH a key; the exact public paths are unchanged', () => {
    expect(isPublicPath(`/api/public/wa/hook/${KEY}`)).toBe(true);
    expect(isPublicPath(`/api/public/wa/hook/${KEY}/`)).toBe(true);
    expect(isPublicPath('/api/public/wa/hook/')).toBe(false);
    expect(isPublicPath('/api/public/wa/hook')).toBe(false);
    expect(isPublicPath('/api/public/wa')).toBe(false);
    // Phase 7: classifyRequest answers {kind, surface}; with a console host the webhook stays public on every host too
    const P = { platformHost: 'ecms.localhost' };
    expect(classifyRequest(`/api/public/wa/hook/${KEY}`, 'center1.ecms.localhost', P).kind).toBe('public');
    expect(classifyRequest(`/api/public/wa/hook/${KEY}`, 'ecms.localhost', P).kind).toBe('public');
    expect(classifyRequest(`/api/public/wa/hook/${KEY}`, 'ecms.localhost', { ...P, consoleHost: 'admin.ecms.localhost' })).toEqual({ kind: 'public', surface: null });
    for (const p of ['/api/public/health', '/api/public/collect', '/api/public/rum', '/api/public/billing/odoo-events', '/internal/tls-ask']) expect(isPublicPath(p), p).toBe(true);
    expect(classifyRequest('/api/public/receipts/x', 'center1.ecms.localhost', P).kind).toBe('tenant');
  });

  it('its key and Meta\'s verify token never reach a log line', () => {
    expect(redactPath(`/api/public/wa/hook/${KEY}`)).toBe('/api/public/wa/hook/:token');
    expect(redactPath(`/api/public/wa/hook/${KEY}?hub.mode=subscribe&hub.verify_token=s3cret&hub.challenge=42`))
      .toBe('/api/public/wa/hook/:token?hub.mode=subscribe&hub.verify_token=:token&hub.challenge=42');
    expect(redactPath(`//api//public//wa//hook//${KEY}`)).toBe('//api//public//wa//hook/:token');
  });
});

describe('the object store', () => {
  let dir = '';
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ecms-store-'));
  });
  afterEach(() => {
    setFilesRootForTests(null);
    setLocalMediaRootsForTests({ public: null, private: null });
    setMediaStorageForTests(null);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const sha = 'ab'.repeat(32);

  it('local public = FILES_DIR, written exactly as writeMediaFile writes it (bytes, 0644 / 0755, no temp left)', async () => {
    const a = join(dir, 'a');
    const b = join(dir, 'b');
    // S1: writeMediaFile writes through publicMedia() (filesRoot() = localPublicRoot()); a LocalStore of its own on `b`
    setFilesRootForTests(a);
    expect(localPublicRoot()).toBe(a);
    const rel = mediaRelPath(sha, 640, 'image/webp');
    const bytes = Buffer.from('RIFF....WEBPVP8 test bytes');
    await writeMediaFile(rel, bytes);
    await new LocalStore('public', () => b).put(rel, bytes, { contentType: 'image/webp' });
    setLocalMediaRootsForTests({ public: b });
    expect(readFileSync(join(b, rel))).toEqual(readFileSync(join(a, rel)));
    expect(statSync(join(b, rel)).mode & 0o777).toBe(statSync(join(a, rel)).mode & 0o777);
    expect(statSync(join(b, 'p', 'ab')).mode & 0o777).toBe(statSync(join(a, 'p', 'ab')).mode & 0o777);
    expect(readdirSync(join(b, 'p', 'ab'))).toEqual(readdirSync(join(a, 'p', 'ab')));
    // idempotent (content-addressed), readable, removable; a missing object is fine
    await publicMedia().put(rel, bytes, { contentType: 'image/webp' });
    expect(await publicMedia().get(rel)).toEqual(bytes);
    expect(await publicMedia().head(rel)).toEqual({ bytes: bytes.length, etag: null, contentType: null });
    await publicMedia().delete([rel, 'p/ab/missing.webp']);
    await removeMediaFiles([rel]);
    expect(await publicMedia().get(rel)).toBeNull();
    expect(await publicMedia().head(rel)).toBeNull();
    expect(await publicMedia().open(rel)).toBeNull();
  });

  it('the default roots: FILES_DIR for public, DATA_DIR/private-media for private (never under FILES_DIR)', () => {
    expect(localPublicRoot()).toMatch(/\.data[/\\]files$/);
    expect(localPrivateRoot()).toMatch(/\.data[/\\]private-media$/);
    expect(localPrivateRoot().startsWith(localPublicRoot())).toBe(false);
    expect(publicMedia().kind).toBe('local');
    expect(privateMedia().visibility).toBe('private');
  });

  it('local private: 0600 files in 0700 directories, streamed back; keys never leave the root', async () => {
    setLocalMediaRootsForTests({ private: join(dir, 'priv') });
    const key = 't7/wa/2026/10/abc.jpg';
    await privateMedia().put(key, Buffer.from('jpeg'), { contentType: 'image/jpeg' });
    expect(statSync(join(dir, 'priv', key)).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, 'priv', 't7', 'wa')).mode & 0o777).toBe(0o700);
    const o = await privateMedia().open(key);
    const chunks: Buffer[] = [];
    for await (const c of o!.body) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('jpeg');
    expect(o!.bytes).toBe(4);
    for (const bad of ['../x', 't7/../../x', '/etc/passwd', 't7//x', 't7\\x', '', './x', 't7/wa/..']) expect(() => assertObjectKey(bad), bad).toThrow();
    await expect(privateMedia().put('../escape', Buffer.from('x'), { contentType: 'text/plain' })).rejects.toThrow();
    const store = new LocalStore('private', () => join(dir, 'priv'));
    expect(store.path(key)).toBe(join(dir, 'priv', key));
  });

  it('a failed write leaves no temp file and throws', async () => {
    setLocalMediaRootsForTests({ public: join(dir, 'ro') });
    writeFileSync(join(dir, 'ro'), 'a file where the root directory should be');
    await expect(publicMedia().put('p/ab/x.webp', Buffer.from('x'), { contentType: 'image/webp' })).rejects.toThrow();
  });

  it('spaces needs its bucket (S1): without MEDIA_S3_* the keys are named; the CDN base only with spaces', () => {
    expect(mediaCdnBase()).toBeNull();
    setMediaStorageForTests('spaces');
    expect(() => publicMedia()).toThrow(/the Spaces media store needs MEDIA_S3_ENDPOINT/);
    expect(() => privateMedia()).toThrow(/the Spaces media store needs MEDIA_S3_ENDPOINT/);
    setMediaStorageForTests('local');
    expect(mediaCdnBase()).toBeNull();
  });
});

describe('the OTP center route seam', () => {
  const odoo = (likely: boolean) => ({ deliveryLikelyAvailable: () => likely }) as never;
  const moduleRef = (route: OtpCenterRoute | null) => ({
    get: (token: unknown) => {
      if (token === OTP_CENTER_ROUTE && route) return route;
      throw new Error('not found');
    },
  }) as never;

  it('no provider: deliveryAvailableFor(t) is deliveryAvailable() (today\'s behaviour), whatever the center', async () => {
    const off = new OtpService(odoo(false));
    expect(off.deliveryAvailable()).toBe(false);
    expect(await off.deliveryAvailableFor(1)).toBe(false);
    expect(off.centerRoute()).toBeNull();
    const none = new OtpService(odoo(false), moduleRef(null));
    expect(await none.deliveryAvailableFor(1)).toBe(false);
    expect(none.centerRoute()).toBeNull();
  });

  it('with a provider: the central route first, else the center\'s readiness (a failing check = no route)', async () => {
    const ready = new Set([5]);
    const route: OtpCenterRoute = {
      ready: async (t) => {
        if (t === 9) throw new Error('db down');
        return ready.has(t);
      },
      resolve: async () => null,
      invalidate: () => undefined,
    };
    const s = new OtpService(odoo(false), moduleRef(route));
    expect(s.centerRoute()).toBe(route);
    expect(await s.deliveryAvailableFor(5)).toBe(true);
    expect(await s.deliveryAvailableFor(6)).toBe(false);
    expect(await s.deliveryAvailableFor(9)).toBe(false);
  });
});

class Sink implements StreamSink {
  chunks: string[] = [];
  writableLength = 0;
  write(c: string): boolean {
    this.chunks.push(c);
    return true;
  }
  end(): void {}
  events(): NotifStreamEvent[] {
    return this.chunks.join('').split('\n\n').filter((f) => f.trim() && !f.startsWith(':')).map((f) => {
      const get = (k: string) => f.split('\n').find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2);
      return { event: get('event'), data: JSON.parse(get('data') ?? 'null') } as NotifStreamEvent;
    });
  }
}

describe('the hub\'s Phase 5 events', () => {
  const tenant = { id: 1, slug: 't1' } as TenantRecord;
  const see = (o: Partial<StreamSee>): StreamSee => ({ money: false, attendance: false, teacherId: null, ...o });
  const open = (h: NotificationHub, userId: number, s?: StreamSee) => {
    const sink = new Sink();
    const r = h.open({ tenant, userId, tokenVersion: 0, expiresAt: Date.now() + 900_000, sink, see: s });
    if (!r.ok) throw new Error('not opened');
    h.ready(r.stream);
    return sink;
  };

  it('chat goes to canReadChat streams only, wa_status to the senders\'; toUser to one user\'s; a stream without `see` gets neither', () => {
    const h = new NotificationHub();
    const reader = open(h, 1, see({ chat: true }));
    const teacher = open(h, 2, see({ chat: false, waStatus: true, teacherId: 4 }));
    const legacy = open(h, 3);
    h.broadcast(1, 'chat', { c: 12, k: 'message' });
    h.broadcast(1, 'wa_status', { messageId: 5, logId: 9, status: 'delivered' });
    h.toUser(1, 2, 'wa_status', { messageId: 6, logId: null, status: 'read' });
    h.toUser(1, 2, 'chat', { c: 1, k: 'read' });
    expect(reader.events()).toEqual([{ event: 'chat', data: { c: 12, k: 'message' } }]);
    expect(teacher.events()).toEqual([
      { event: 'wa_status', data: { messageId: 5, logId: 9, status: 'delivered' } },
      { event: 'wa_status', data: { messageId: 6, logId: null, status: 'read' } },
    ]);
    expect(legacy.events()).toEqual([]);
    h.closeAll();
  });

  it('the badge hint `chat` reaches the inbox readers only and merges', () => {
    expect(wantsHint(see({ chat: true }), { chat: true })).toBe(true);
    expect(wantsHint(see({ chat: false, money: true }), { chat: true })).toBe(false);
    expect(mergeBadgeHints({ money: true }, { chat: true })).toEqual({ money: true, chat: true });
    expect(mergeBadgeHints({ attendance: [1] }, { attendance: [2] })).toEqual({ attendance: [1, 2] });
  });

  it('the chatUnread seam: null without C1 (no query), C1\'s count once registered, null on its failure', async () => {
    const conn = {} as TenantConn;
    expect(await chatUnreadBadge(conn, 1)).toBeNull();
    registerChatUnreadBadge(async () => 3);
    expect(await chatUnreadBadge(conn, 1)).toBe(3);
    registerChatUnreadBadge(async () => {
      throw new Error('x');
    });
    expect(await chatUnreadBadge(conn, 1)).toBeNull();
    registerChatUnreadBadge(null);
  });
});
