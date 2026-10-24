/**
 * L-V1 — protected playback over the REAL stack (access-world.ts: TenancyModule + AuthModule + PortalModule +
 * LearningModule, real hosts, the real access resolver; docs/PHASE9-LMS-PLAN.md §4.5, §6.2–§6.5, §13.2 V1 / §15.2 item 4):
 *   - the start's checks and answer (PlayStart, the watermark without a phone, the access-log row, the device) and the
 *     walkers over every learner answer;
 *   - the playlists (headers; parsed by hls.js 1.7.3's own M3U8Parser: levels, the sequence numbers from 1, the clear
 *     init segment before the first key, a key every 10 segments, ticketed key URIs, absolute CDN segments) and the keys;
 *   - TICKETS: forged, another session's, another group's, a staff preview's id on the learner's path → 404; a bearer of
 *     another identity → 404; expiry → 410;
 *   - the key rules of §6.3: the position window, the per-minute and per-elapsed-minute rates, velocity (the session
 *     stops), the daily budget (the session stops, new sessions refused), rip_suspect;
 *   - takeover (the newest wins; > 5 a day → `takeover`), the device limit (+ the staff's reset), concurrent streams 2;
 *   - beats: watched ranges to the progress buffer, tamper (stop), devtools (once), the mirror (flags.play_sec, bytes,
 *     groups) and the usage; «عدد مرات المشاهدة»; the bandwidth policy (cap 480p, refusal, the staff told); app-only;
 *   - the staff preview, the staff's search by watermark code, «إيقاف الجلسة», «تنبيهات الحماية»;
 *   - a restart (the session back from its mirror; an ended one ends); protected video OFF.
 */
import { addCourse, addRule, addStudent, codeIdentity, enroll, openLearningWorld, phoneIdentity, platformDb, sql, type Center, type CourseSeed } from './access-world.js';
import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PLATFORM_SETTINGS, LEARN_PATHS, LEARNING_PATHS, forbiddenLearnKeys, forbiddenPortalKeys, type LrnVideoManifest, type PlayStart,
} from '@ecms/shared';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { progressBuffer } from '../../src/learning/learner/progress-buffer.js';
import { sealContentKey } from '../../src/learning/video/content-keys.js';
import { PlayService } from '../../src/learning/video/play.service.js';
import { PlaySessions } from '../../src/learning/video/play-sessions.js';
import { setVideoStoreForTests } from '../../src/learning/video/video-store.js';

const w = await openLearningWorld();
afterAll(async () => {
  setVideoStoreForTests(undefined);
  if (w.up) await w.end();
}, 120_000);

const CDN = 'https://cdn.learn.test';
let studentId = 0;
let course: CourseSeed;
let lessonId = 0;
let mediaId = 0;
let keys: Buffer[] = [];
let token = '';
let identityId = 0;
let guardianTok = '';

const play = () => w.app.get(PlayService);
const store = () => w.app.get(PlaySessions);
const S = () => LEARN_PATHS.student(studentId);
const q = async <T = Record<string, unknown>>(query: ReturnType<typeof sql>, c: Center = w.c1): Promise<T[]> => (await c.db.execute(query)).rows as T[];

/** Both walkers over a learner answer: [] each. */
function clean(body: unknown): void {
  expect(forbiddenPortalKeys(body)).toEqual([]);
  expect(forbiddenLearnKeys(body, 'learn')).toEqual([]);
}

/** A ready video (attempt 1) with its sealed keys; `seconds` long, the given renditions. */
async function seedVideo(c: Center, seconds: number, renditions: ('720p' | '480p' | '360p')[] = ['720p', '480p', '360p']): Promise<{ id: number; keys: Buffer[]; manifest: LrnVideoManifest }> {
  const hex = randomBytes(16).toString('hex');
  const segs = Math.ceil(seconds / 6);
  const bw = { '720p': [2_100_000, 1_500_000, '1280x720', 'avc1.64001f,mp4a.40.2'], '480p': [1_100_000, 800_000, '854x480', 'avc1.64001f,mp4a.40.2'], '360p': [700_000, 500_000, '640x360', 'avc1.64001e,mp4a.40.2'] } as const;
  const manifest: LrnVideoManifest = {
    v: 1, segmentSec: 6, keyGroupSegments: 10, prefix: `lrn/v/${hex}/a1`,
    renditions: renditions.map((r) => ({ name: r, bandwidth: bw[r][0], avgBandwidth: bw[r][1], codecs: bw[r][3], resolution: bw[r][2], frameRate: 30, segments: segs, durations: Array.from({ length: segs }, (_, i) => (i < segs - 1 ? 6 : seconds - 6 * (segs - 1) || 6)) })),
  };
  const groups = Math.ceil(seconds / 60);
  const id = ((await c.db.execute(sql`insert into lrn_media (kind, status, title, mime, src_bytes, stored_bytes, duration_ms, width, height, cdn_prefix, manifest, key_groups, attempt, ready_at)
    values ('video', 'ready', 'محاضرة', 'video/mp4', 1000, 5000, ${seconds * 1000}, 1280, 720, ${manifest.prefix}, ${JSON.stringify(manifest)}::jsonb, ${groups}, 1, now()) returning id`)).rows[0] as { id: number }).id;
  const ks = Array.from({ length: groups }, () => randomBytes(16));
  for (const [g, k] of ks.entries()) {
    await c.db.execute(sql`insert into lrn_media_keys (media_id, attempt, group_no, key_sealed) values (${id}, 1, ${g}, ${sealContentKey(c.tenant.dbName, id, 1, g, k)})`);
  }
  return { id, keys: ks, manifest };
}

async function videoLesson(c: Center, mediaId: number, o: { maxViews?: number; protection?: 'standard' | 'app_only' } = {}): Promise<number> {
  return ((await c.db.execute(sql`insert into lrn_lessons (course_id, unit_id, kind, title, media_id, status, sort, max_views, protection)
    values (${course.id}, ${course.units[0]}, 'video', '{"ar":"درس فيديو","en":"Video"}'::jsonb, ${mediaId}, 'published', 10, ${o.maxViews ?? null}, ${o.protection ?? 'standard'}) returning id`)).rows[0] as { id: number }).id;
}

/** A portal token of the identity on ANOTHER refresh family (another browser = another device). */
async function otherDevice(identity: number, fam: string): Promise<string> {
  await w.c1.db.execute(sql`insert into portal_sessions (identity_id, token_hash, family_id, expires_at) values (${identity}, ${`${fam}-hash`}, ${fam}, now() + interval '60 days') on conflict do nothing`);
  return w.portalTokens.sign(w.c1.tenant.id, { identityId: identity, tokenVersion: 0, familyId: fam });
}

const videoOn = (on = true) => putSetting('learning', {
  ...DEFAULT_PLATFORM_SETTINGS.learning, allCenters: false, tenantIds: [w.c1.tenant.id], video: { allCenters: false, tenantIds: on ? [w.c1.tenant.id] : [] },
}, platformDb());

const start = (tok = token, lesson = lessonId, client = 'mse') => w.call<PlayStart & { code?: string; details?: Record<string, unknown> }>('POST', S().play(lesson), { token: tok, body: { client } });
const get = (path: string, tok?: string | null) => w.call<{ code?: string }>('GET', path, { token: tok ?? null });
const beat = (sid: string, b: Partial<{ pos: number; playing: boolean; level: string | null; bytes: number; events: Record<string, number> }> = {}, tok = token) =>
  w.call<{ ok?: true; stop?: string; code?: string }>('POST', LEARN_PATHS.playBeat(sid), { token: tok, body: { pos: 0, playing: true, level: '720p', bytes: 0, buffered: 10, visible: true, fullscreen: false, events: {}, ...b } });
const keyPath = (sid: string, g: number, t?: string) => `${LEARN_PATHS.playKey(sid, g)}?t=${t ?? ticketFor(sid, 'k', g)}`;
let ticketFor: (sid: string, kind: 'm' | `r:${string}` | 'k', g?: number) => string;
/** Forget the session's request times (the per-session throttles), so a spec can make many calls. */
const unthrottle = (sid: string) => {
  const s = store().get(sid);
  if (s) s.hits = { beat: [], key: [], playlist: [] };
};

beforeAll(async () => {
  if (!w.up) return;
  ticketFor = (await import('../../src/learning/video/tickets.js')).playTicket;
  setVideoStoreForTests({ bucket: { endpoint: 'http://127.0.0.1:9', region: 'fra1', bucket: 'ecms-learn', key: 'K', secret: 'S' }, cdnBase: CDN });
  await videoOn();
  studentId = await addStudent(w.c1, { name: 'يوسف أحمد علي', guardianPhone: '+201000000777' });
  await enroll(w.c1, studentId, w.c1.seeds.groups.a1);
  course = await addCourse(w.c1, { units: 1, lessonsPerUnit: 1 });
  await addRule(w.c1, course.id, { kind: 'group', group_id: w.c1.seeds.groups.a1 });
  const v = await seedVideo(w.c1, 185);
  mediaId = v.id;
  keys = v.keys;
  lessonId = await videoLesson(w.c1, mediaId);
  identityId = await codeIdentity(w.c1, studentId);
  token = await w.portal(identityId);
  guardianTok = await w.portal(await phoneIdentity(w.c1, '+201000000777'));
});

beforeEach(async () => {
  if (!w.up) return;
  store().clearForTests();
  await w.c1.db.execute(sql`delete from lrn_play_sessions; delete from lrn_security_events; delete from lrn_devices; update lrn_settings set device_limit = 2, concurrent_streams = 1, native_hls = true`);
  await platformDb().execute(sql`delete from learning_usage_daily`);
});

describe.skipIf(!w.up)('the start and the playlists', () => {
  it('PlayStart: ticketed master URL, the watermark (first name, code, session code, {time}; no phone), the device, the access log', async () => {
    const r = await start();
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    clean(r.body);
    const p = r.body;
    expect(p.masterUrl).toBe(`/api/portal/learn/play/${p.sessionId}/master.m3u8?t=${ticketFor(p.sessionId, 'm')}`);
    expect(p).toMatchObject({ heartbeatSec: 30, resumeAt: 0, watermark: { code: expect.stringMatching(/^[A-HJ-NP-Z2-9]{6}$/), opacity: 0.18 } });
    expect(p.watermark.lines).toEqual([`يوسف · ${(await q<{ code: string }>(sql`select code from students where id = ${studentId}`))[0]!.code}`, `${p.watermark.code} · {time}`]);
    expect(JSON.stringify(p)).not.toMatch(/0*1000000777|\+20/); // the phone, in any form
    expect(p.levelsCap).toBeUndefined();
    expect(p.drm).toBeUndefined();
    expect(new Date(p.expiresAt).getTime() - Date.now()).toBeGreaterThan(6 * 3600_000 - 60_000);
    expect(r.headers['cache-control']).toBe('no-store');
    const [row] = await q<{ client: string; wm_code: string; device_id: number }>(sql`select client, wm_code, device_id from lrn_play_sessions where id = ${p.sessionId}`);
    expect(row).toMatchObject({ client: 'mse', wm_code: p.watermark.code });
    expect((await q<{ label: string; kind: string }>(sql`select label, kind from lrn_devices where id = ${row!.device_id}`))[0]).toMatchObject({ kind: 'web', label: expect.stringContaining('Android') });
    expect((await q(sql`select route_key from portal_access_log where student_id = ${studentId} order by id desc limit 1`))[0]).toMatchObject({ route_key: 'learn' });
    // the lesson learned its duration from the video (the completion share)
    expect((await q<{ d: number }>(sql`select duration_sec as d from lrn_lessons where id = ${lessonId}`))[0]!.d).toBe(185);
  });

  it('the master and media playlists parse with hls.js 1.7.3 (sequence from 1, the clear init, a ticketed key every 10 segments, CDN segments)', async () => {
    const p = (await start()).body;
    const m = await get(p.masterUrl, null); // no bearer: a native HLS player
    expect(m.status).toBe(200);
    expect(m.headers['content-type']).toMatch(/^application\/vnd\.apple\.mpegurl/);
    expect(m.headers).toMatchObject({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' });
    const { M3U8Parser } = await import('hls.js');
    const base = `https://${w.c1.host}${p.masterUrl}`;
    const master = M3U8Parser.parseMasterPlaylist(m.text, base);
    expect(master.levels.map((l) => [l.bitrate, l.width, l.height])).toEqual([[700_000, 640, 360], [1_100_000, 854, 480], [2_100_000, 1280, 720]]);
    const url720 = master.levels[2]!.url;
    expect(url720).toBe(`https://${w.c1.host}/api/portal/learn/play/${p.sessionId}/720p.m3u8?t=${ticketFor(p.sessionId, 'r:720p')}`);
    const media = await get(new URL(url720).pathname + new URL(url720).search, null);
    expect(media.status).toBe(200);
    expect(media.text).toMatch(/^#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:6\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-INDEPENDENT-SEGMENTS\n#EXT-X-MEDIA-SEQUENCE:1\n#EXT-X-MAP:URI="/);
    expect(media.text.indexOf('#EXT-X-MAP')).toBeLessThan(media.text.indexOf('#EXT-X-KEY'));
    expect(media.text).not.toMatch(/IV=/);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const details = M3U8Parser.parseLevelPlaylist(media.text, url720, 0, 'main' as any, 0, null);
    expect(details.live).toBe(false);
    expect(details.fragments).toHaveLength(31);
    expect(details.fragments[0]!.sn).toBe(1);
    expect(details.fragments[30]!.sn).toBe(31);
    const prefix = (await q<{ p: string }>(sql`select cdn_prefix as p from lrn_media where id = ${mediaId}`))[0]!.p;
    expect(details.fragments[0]!.url).toBe(`${CDN}/${prefix}/720p/00001.m4s`);
    expect(details.fragments[30]!.url).toBe(`${CDN}/${prefix}/720p/00031.m4s`);
    expect(details.fragments[0]!.initSegment?.url).toMatch(/\/720p\/init\.mp4$/);
    const keyUri = (i: number) => {
      const k = details.fragments[i]!.decryptdata ?? (details.fragments[i] as unknown as { levelkeys?: Record<string, { uri: string; method: string }> }).levelkeys?.['identity'];
      return k as { uri: string; method: string };
    };
    expect(keyUri(0)).toMatchObject({ method: 'AES-128', uri: `https://${w.c1.host}${LEARN_PATHS.playKey(p.sessionId, 0)}?t=${ticketFor(p.sessionId, 'k', 0)}` });
    expect(keyUri(9).uri).toContain('/k/0?');
    expect(keyUri(10).uri).toContain('/k/1?');
    expect(keyUri(30).uri).toContain('/k/3?');
    const k0 = await rawGet(keyPath(p.sessionId, 0), null);
    expect(k0.status).toBe(200);
    expect(k0.headers).toMatchObject({ 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'cross-origin-resource-policy': 'same-origin' });
    expect(k0.bytes.equals(keys[0]!)).toBe(true);
  });

  it('the key bytes are the video\'s (with the session\'s bearer too); another identity\'s bearer → 404', async () => {
    const p = (await start()).body;
    const r = await fetchKey(keyPath(p.sessionId, 0), token);
    expect(r.status).toBe(200);
    expect(r.bytes.equals(keys[0]!)).toBe(true);
    expect((await fetchKey(keyPath(p.sessionId, 1), guardianTok)).status).toBe(404);
    expect((await fetchKey(keyPath(p.sessionId, 1), 'not-a-token')).status).toBe(404);
  });
});

/** A GET with the raw answer bytes (keys are binary) on center 1's host. */
async function rawGet(path: string, tok: string | null = null): Promise<{ status: number; bytes: Buffer; headers: Record<string, string | string[] | undefined> }> {
  const port = (w.app.getHttpServer().address() as AddressInfo).port;
  const headers: Record<string, string> = { host: w.c1.host, 'x-forwarded-for': `198.18.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };
  if (tok) headers['authorization'] = `Bearer ${tok}`;
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method: 'GET', path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, bytes: Buffer.concat(chunks), headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

/** A key request: its status, bytes and error code. */
async function fetchKey(path: string, tok: string | null = null): Promise<{ status: number; bytes: Buffer; code?: string }> {
  const r = await rawGet(path, tok);
  let code: string | undefined;
  if (r.status !== 200) {
    try {
      code = (JSON.parse(r.bytes.toString('utf8')) as { code?: string }).code;
    } catch {
      /* not JSON */
    }
  }
  return { status: r.status, bytes: r.bytes, code };
}

describe.skipIf(!w.up)('tickets: forgery, another session, another group, expiry', () => {
  it('every wrong ticket is 404 learn_not_found (no oracle); an expired session 410', async () => {
    const a = (await start()).body;
    const b = (await start(await otherDevice(identityId, `tk-${Date.now()}`))).body; // takes a over
    const m = (path: string) => get(path, null);
    expect((await m(`${LEARN_PATHS.playMaster(b.sessionId)}?t=${'A'.repeat(22)}`)).status).toBe(404);
    expect((await m(`${LEARN_PATHS.playMaster(b.sessionId)}`)).status).toBe(404);
    expect((await m(`${LEARN_PATHS.playMaster(b.sessionId)}?t=${ticketFor(a.sessionId, 'm')}`)).status).toBe(404); // a's ticket on b
    expect((await m(`${LEARN_PATHS.playMedia(b.sessionId, '720p')}?t=${ticketFor(b.sessionId, 'r:480p')}`)).status).toBe(404); // another rendition's
    expect((await m(keyPath(b.sessionId, 1, ticketFor(b.sessionId, 'k', 0)))).status).toBe(404); // group 0's ticket for group 1
    expect((await m(`${LEARN_PATHS.playMaster('00000000-0000-4000-8000-000000000000')}?t=${ticketFor('00000000-0000-4000-8000-000000000000', 'm')}`)).status).toBe(404);
    expect((await m(`${LEARN_PATHS.playMaster(b.sessionId)}?t=${ticketFor(b.sessionId, 'm')}`)).status).toBe(200);
    // a staff preview's id on the learner's path
    const staff = (await w.call<PlayStart>('POST', LEARNING_PATHS.mediaPlay(mediaId), { token: await w.staff('owner') })).body;
    expect((await m(`${LEARN_PATHS.playMaster(staff.sessionId)}?t=${ticketFor(staff.sessionId, 'm')}`)).status).toBe(404);
    // expiry: no beat for 75 s
    store().get(b.sessionId)!.lastBeat = Date.now() - 76_000;
    expect(await m(keyPath(b.sessionId, 0))).toMatchObject({ status: 410, body: { code: 'learn_play_expired' } });
    expect((await beat(b.sessionId)).body).toEqual({ stop: 'expired' });
  });
});

describe.skipIf(!w.up)('the key rules (§6.3)', () => {
  it('the position window [group(pos) − 1, group(pos) + 2]; a seek beat moves it', async () => {
    const p = (await start()).body;
    expect((await fetchKey(keyPath(p.sessionId, 2))).status).toBe(200);
    expect(await fetchKey(keyPath(p.sessionId, 3))).toMatchObject({ status: 429, code: 'learn_key_window' });
    expect((await beat(p.sessionId, { pos: 125, playing: false })).body).toEqual({ ok: true }); // a seek to group 2
    expect((await fetchKey(keyPath(p.sessionId, 3))).status).toBe(200);
    expect((await fetchKey(keyPath(p.sessionId, 1))).status).toBe(200);
  });

  it('≤ 6 new groups a minute and ≤ 2 × elapsed minutes + 10 distinct groups (per student, video and Cairo day: security review #6)', async () => {
    const v = await seedVideo(w.c1, 30 * 60);
    const l = await videoLesson(w.c1, v.id);
    const p = (await start(token, l)).body;
    const s = store().get(p.sessionId)!;
    const at = (g: number) => { s.pos = g * 60; };
    for (const g of [0, 1, 2, 3, 4, 5]) {
      at(g);
      expect((await fetchKey(keyPath(p.sessionId, g))).status, `group ${g}`).toBe(200);
    }
    at(6);
    expect(await fetchKey(keyPath(p.sessionId, 6))).toMatchObject({ status: 429, code: 'learn_key_window' }); // the 7th new group this minute
    expect((await fetchKey(keyPath(p.sessionId, 5))).status).toBe(200); // a group already served: not new
    // the per-minute window passed (the session itself is seconds old): 4 more groups pass (10 distinct), the 11th waits
    // for elapsed time (2 a minute + 10)
    const pace = store().paceOf(s);
    pace.newTimes = pace.newTimes.map((t) => t - 61_000);
    unthrottle(p.sessionId);
    for (const g of [6, 7, 8, 9]) {
      at(g);
      expect((await fetchKey(keyPath(p.sessionId, g))).status, `group ${g}`).toBe(200);
    }
    at(10);
    expect(await fetchKey(keyPath(p.sessionId, 10))).toMatchObject({ status: 429 });
    pace.firstAt -= 60_000; // 1 min since the day's first session of the video → 2 × 1 + 10 = 12 groups allowed
    expect((await fetchKey(keyPath(p.sessionId, 10))).status).toBe(200);
  });

  it('repeated breaks: a `velocity` event and the session stops', async () => {
    const p = (await start()).body;
    for (let i = 0; i < 7; i++) expect((await fetchKey(keyPath(p.sessionId, 3))).status).toBe(429);
    const ev = await q<{ kind: string; session_id: string }>(sql`select kind, session_id from lrn_security_events`);
    expect(ev).toEqual([{ kind: 'velocity', session_id: p.sessionId }]);
    expect((await fetchKey(keyPath(p.sessionId, 0))).status).toBe(410);
    expect((await beat(p.sessionId)).body).toEqual({ stop: 'limit' });
    expect((await q(sql`select end_reason from lrn_play_sessions where id = ${p.sessionId}`))[0]).toMatchObject({ end_reason: 'velocity' });
  });

  it('the daily budget: 900 distinct groups per student per Cairo day → key_budget, the session stops, new sessions refused', async () => {
    const p = (await start()).body;
    const b = await store().budgetOf(w.c1.db as never, w.c1.tenant.id, studentId);
    b.seeded = 899;
    expect((await fetchKey(keyPath(p.sessionId, 0))).status).toBe(200); // the 900th
    expect(await fetchKey(keyPath(p.sessionId, 1))).toMatchObject({ status: 429, code: 'learn_key_budget' });
    expect((await q(sql`select kind from lrn_security_events`)).map((e) => e.kind)).toEqual(['key_budget']);
    expect((await beat(p.sessionId)).body).toEqual({ stop: 'limit' });
    expect((await start()).body).toMatchObject({ code: 'learn_key_budget' });
  });

  it('≥ 90 % of the groups faster than 0.6 × real time → rip_suspect (a flag, the session goes on)', async () => {
    const p = (await start()).body; // 185 s = 4 groups
    const s = store().get(p.sessionId)!;
    for (const g of [0, 1, 2, 3]) {
      s.pos = g * 60;
      expect((await fetchKey(keyPath(p.sessionId, g))).status).toBe(200);
    }
    expect((await q(sql`select kind, detail from lrn_security_events`))).toEqual([{ kind: 'rip_suspect', detail: { groups: 4, keyGroups: 4, elapsedSec: expect.any(Number) } }]);
    expect((await beat(p.sessionId)).body).toEqual({ ok: true });
  });
});

describe.skipIf(!w.up)('takeover, devices, concurrency', () => {
  it('a second device takes the first over (409 / stop taken_over); the third device is refused with the devices; the staff reset frees them', async () => {
    const a = (await start()).body;
    const dev2 = await otherDevice(identityId, `dev2-${Date.now()}`);
    const b = (await start(dev2)).body;
    expect(await fetchKey(keyPath(a.sessionId, 0))).toMatchObject({ status: 409, code: 'learn_play_taken_over' });
    expect((await beat(a.sessionId)).body).toEqual({ stop: 'taken_over' });
    expect((await fetchKey(keyPath(b.sessionId, 0))).status).toBe(200);
    const dev3 = await otherDevice(identityId, `dev3-${Date.now()}`);
    // the learner reads the portal in English: the devices' labels (stored «Chrome على Android») in English (Q1)
    const r = await w.call<PlayStart & { code?: string; details?: Record<string, unknown> }>('POST', S().play(lessonId), { token: dev3, body: { client: 'mse' }, lang: 'en' });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: 'learn_device_limit', details: { limit: 2, devices: [{ label: expect.any(String), lastSeen: expect.any(String) }, { label: expect.any(String), lastSeen: expect.any(String) }] } });
    expect((await q<{ label: string }>(sql`select label from lrn_devices order by id`)).map((d) => d.label)).toEqual(['Chrome على Android', 'Chrome على Android']);
    expect((r.body.details!['devices'] as { label: string }[]).map((d) => d.label)).toEqual(['Chrome on Android', 'Chrome on Android']);
    clean(r.body);
    expect((await q(sql`select kind from lrn_security_events`)).map((e) => e.kind)).toEqual(['device_limit']);
    // the staff's «إعادة ضبط الأجهزة»
    expect((await w.call('DELETE', LEARNING_PATHS.studentDevices(studentId), { token: await w.staff('admin') })).status).toBe(204);
    expect((await start(dev3)).status).toBe(200);
    // signing in again on a released device takes a slot again
    expect((await start(dev2)).status).toBe(200);
  });

  it('more than 5 takeovers a day → one `takeover` event; concurrent_streams 2 keeps two sessions live', async () => {
    const dev2 = await otherDevice(identityId, `t2-${Date.now()}`);
    for (let i = 0; i < 7; i++) expect((await start(i % 2 ? dev2 : token)).status).toBe(200);
    expect((await q(sql`select kind from lrn_security_events`)).map((e) => e.kind)).toEqual(['takeover']);
    await w.c1.db.execute(sql`update lrn_settings set concurrent_streams = 2`);
    store().clearForTests();
    const a = (await start()).body;
    const b = (await start(dev2)).body;
    expect((await fetchKey(keyPath(a.sessionId, 0))).status).toBe(200);
    expect((await fetchKey(keyPath(b.sessionId, 0))).status).toBe(200);
  });
});

describe.skipIf(!w.up)('beats, the mirror, the usage, views, bandwidth, app-only', () => {
  it('watched ranges reach the progress buffer; tamper stops; devtools once; the mirror writes flags / bytes / groups; the usage', async () => {
    const p = (await start()).body;
    const s = store().get(p.sessionId)!;
    expect((await beat(p.sessionId, { pos: 0, playing: true })).body).toEqual({ ok: true });
    s.lastBeat -= 30_000;
    expect((await beat(p.sessionId, { pos: 30, playing: true, bytes: 4_000_000 })).body).toEqual({ ok: true });
    const pending = progressBuffer.pendingFor(w.c1.tenant.dbName, studentId, lessonId);
    expect(pending).toMatchObject({ position: 30 });
    expect(pending!.watched).toEqual([[0, 30]]);
    expect((await fetchKey(keyPath(p.sessionId, 0))).status).toBe(200);
    expect((await beat(p.sessionId, { pos: 31, events: { devtools: 1 } })).body).toEqual({ ok: true });
    unthrottle(p.sessionId);
    expect((await beat(p.sessionId, { pos: 32, events: { devtools: 2 } })).body).toEqual({ ok: true });
    await store().tick();
    const [row] = await q<{ key_groups_fetched: number; flags: Record<string, number>; bytes: string; max_bandwidth: number }>(sql`select * from lrn_play_sessions where id = ${p.sessionId}`);
    expect(row).toMatchObject({ key_groups_fetched: 1, max_bandwidth: 2_100_000 });
    expect(row!.flags).toMatchObject({ devtools: 3, play_sec: 30 });
    expect(Number(row!.bytes)).toBe(4_000_000);
    const [u] = await platformDb().execute(sql`select egress_bytes::float8 as e, play_seconds::float8 as p, sessions from learning_usage_daily where tenant_id = ${w.c1.tenant.id}`).then((r) => r.rows as { e: number; p: number; sessions: number }[]);
    expect(u).toMatchObject({ e: 4_000_000, p: 30, sessions: 1 }); // min(4 MB, 1 group × 60 s × 2.1 Mbit/s / 8 = 15.75 MB)
    expect((await beat(p.sessionId, { pos: 33, events: { tamper: 1 } })).body).toEqual({ stop: 'tamper' });
    expect((await q(sql`select kind from lrn_security_events order by id`)).map((e) => e.kind)).toEqual(['devtools', 'tamper']);
    expect((await fetchKey(keyPath(p.sessionId, 0))).status).toBe(410);
  });

  it('«عدد مرات المشاهدة»: past max_views of the duration played → 423 learn_views_used', async () => {
    const l = await videoLesson(w.c1, mediaId, { maxViews: 1 });
    expect((await start(token, l)).status).toBe(200);
    await w.c1.db.execute(sql`update lrn_play_sessions set flags = '{"play_sec": 185}'::jsonb where lesson_id = ${l}`);
    store().clearForTests();
    expect(await start(token, l)).toMatchObject({ status: 423, body: { code: 'learn_views_used', details: { maxViews: 1 } } });
  });

  it('the bandwidth policy: 100 % → 480p max (the master without 720p, its playlist 404); 125 % → 429; the staff told', async () => {
    const limit = 100 * 1024 ** 3;
    await platformDb().execute(sql`insert into learning_usage_daily (tenant_id, day, egress_bytes) values (${w.c1.tenant.id}, current_date, ${limit})`);
    const p = (await start()).body;
    expect(p.levelsCap).toBe('480p');
    const master = await get(p.masterUrl, null);
    expect(master.text).not.toContain('720p.m3u8');
    expect(master.text).toContain('480p.m3u8');
    expect((await get(`${LEARN_PATHS.playMedia(p.sessionId, '720p')}?t=${ticketFor(p.sessionId, 'r:720p')}`, null)).status).toBe(404);
    await platformDb().execute(sql`update learning_usage_daily set egress_bytes = ${Math.ceil(limit * 1.25)} where tenant_id = ${w.c1.tenant.id}`);
    expect(await start()).toMatchObject({ status: 429, body: { code: 'learn_bandwidth_exceeded' } });
    const n = await q<{ kind: string; dedupe_key: string }>(sql`select kind, dedupe_key from notifications where kind = 'learning.bandwidth' order by id`);
    expect(n.map((x) => x.dedupe_key.split(':').pop())).toEqual(['cap', 'refuse']);
  });

  it('«جودة 1080p» in the settings only where protected video is on (P1\'s bytes elsewhere); written by learning:manage', async () => {
    const admin = await w.staff('admin');
    expect((await w.call<{ video1080p?: boolean }>('GET', LEARNING_PATHS.settings, { token: admin })).body.video1080p).toBe(false);
    const put = await w.call<{ video1080p?: boolean }>('PUT', LEARNING_PATHS.settings, { token: admin, body: { video1080p: true } });
    expect(put.body.video1080p).toBe(true);
    expect((await q<{ v: boolean }>(sql`select video_1080p as v from lrn_settings where id = 1`))[0]!.v).toBe(true);
    await videoOn(false);
    try {
      const off = await w.call<Record<string, unknown>>('GET', LEARNING_PATHS.settings, { token: admin });
      expect('video1080p' in off.body).toBe(false);
      expect((await w.call('PUT', LEARNING_PATHS.settings, { token: admin, body: { video1080p: false } })).body).toMatchObject({ code: 'learn_video_off' });
    } finally {
      await videoOn();
      await w.c1.db.execute(sql`update lrn_settings set video_1080p = false`);
    }
  });

  it('an app-only lesson on the web → 409 learn_app_only; protected video off → 409 learn_video_off', async () => {
    const l = await videoLesson(w.c1, mediaId, { protection: 'app_only' });
    expect(await start(token, l)).toMatchObject({ status: 409, body: { code: 'learn_app_only' } });
    await videoOn(false);
    try {
      expect(await start()).toMatchObject({ status: 409, body: { code: 'learn_video_off' } });
    } finally {
      await videoOn();
    }
  });
});

describe.skipIf(!w.up)('the staff: preview, search, revoke, alerts', () => {
  it('the preview: the member\'s name, no device, one per member, the staff routes only for that member', async () => {
    const owner = await w.staff('owner');
    const a = await w.call<PlayStart>('POST', LEARNING_PATHS.mediaPlay(mediaId), { token: owner });
    expect(a.status).toBe(200);
    expect(a.body.masterUrl).toMatch(/^\/api\/learning\/play\/[0-9a-f-]{36}\/master\.m3u8\?t=/);
    expect(a.body.watermark.lines[0]).toBe('owner');
    const m = await w.call('GET', a.body.masterUrl, { token: owner });
    expect(m.status).toBe(200);
    const k = await rawGet(`${LEARNING_PATHS.staffPlayKey(a.body.sessionId, 0)}?t=${ticketFor(a.body.sessionId, 'k', 0)}`, owner);
    expect(k.bytes.equals(keys[0]!)).toBe(true);
    expect((await w.call('GET', a.body.masterUrl, { token: await w.staff('admin') })).status).toBe(404); // another member
    expect((await w.call('GET', a.body.masterUrl)).status).toBe(401); // no staff token
    expect(await q(sql`select 1 from lrn_devices`)).toHaveLength(0);
    const b = await w.call<PlayStart>('POST', LEARNING_PATHS.mediaPlay(mediaId), { token: owner });
    expect((await w.call('GET', `${LEARNING_PATHS.staffPlayKey(a.body.sessionId, 0)}?t=${ticketFor(a.body.sessionId, 'k', 0)}`, { token: owner })).status).toBe(409);
    expect((await w.call('POST', LEARNING_PATHS.staffPlayBeat(b.body.sessionId), { token: owner, body: { pos: 1, playing: true, level: '480p', bytes: 0, buffered: 1, visible: true, fullscreen: false, events: {} } })).body).toEqual({ ok: true });
    expect((await w.call('POST', LEARNING_PATHS.staffPlayEnd(b.body.sessionId), { token: owner, body: { pos: 3 } })).status).toBe(204);
    // a teacher-limited member sees only their own files: this center-wide video is 404
    expect((await w.call('POST', LEARNING_PATHS.mediaPlay(mediaId), { token: await w.staff('teacherA') })).body).toMatchObject({ code: 'learn_item_not_found' });
  });

  it('search by the watermark code; «إيقاف الجلسة» (then 410 / stop revoked; again 409); the alerts list with counts; managers only', async () => {
    const p = (await start()).body;
    const admin = await w.staff('admin');
    const found = await w.call<{ rows: { id: string; live: boolean; student: { id: number }; wmCode: string; device: { label: string } | null }[] }>('GET', `${LEARNING_PATHS.playSessions}?wmCode=${p.watermark.code.toLowerCase()}`, { token: admin });
    expect(found.status).toBe(200);
    expect(found.body.rows).toEqual([expect.objectContaining({ id: p.sessionId, live: true, student: expect.objectContaining({ id: studentId }), wmCode: p.watermark.code })]);
    expect((await w.call('POST', LEARNING_PATHS.playSessionRevoke(p.sessionId), { token: admin })).status).toBe(204);
    expect(await fetchKey(keyPath(p.sessionId, 0))).toMatchObject({ status: 410, code: 'learn_play_revoked' });
    expect((await beat(p.sessionId)).body).toEqual({ stop: 'revoked' });
    expect((await w.call('POST', LEARNING_PATHS.playSessionRevoke(p.sessionId), { token: admin })).body).toMatchObject({ code: 'learn_session_ended' });
    // alerts
    await w.c1.db.execute(sql`insert into lrn_security_events (student_id, session_id, kind, detail) values (${studentId}, ${p.sessionId}, 'tamper', '{"count":1}'::jsonb)`);
    const ev = await w.call<{ rows: { kind: string; wmCode: string | null; student: { id: number } }[]; counts: Record<string, number> }>('GET', `${LEARNING_PATHS.securityEvents}?kind=tamper`, { token: admin });
    expect(ev.body.rows).toEqual([expect.objectContaining({ kind: 'tamper', wmCode: p.watermark.code, student: expect.objectContaining({ id: studentId }) })]);
    expect(ev.body.counts).toMatchObject({ tamper: 1 });
    for (const who of ['teacherA', 'secretary'] as const) {
      expect((await w.call('GET', LEARNING_PATHS.securityEvents, { token: await w.staff(who) })).status, who).toBe(403);
      expect((await w.call('GET', LEARNING_PATHS.playSessions, { token: await w.staff(who) })).status, who).toBe(403);
    }
  });
});

describe.skipIf(!w.up)('a restart: the mirror', () => {
  it('a live session comes back from its mirror (≤ 90 s); an ended one answers its end', async () => {
    const p = (await start()).body;
    await store().tick();
    store().clearForTests(); // the process restarted
    expect((await fetchKey(keyPath(p.sessionId, 0))).status).toBe(200);
    expect((await beat(p.sessionId)).body).toEqual({ ok: true });
    await store().tick();
    const q2 = (await start(await otherDevice(identityId, `rs-${Date.now()}`))).body; // takes p over
    store().clearForTests();
    expect(await fetchKey(keyPath(p.sessionId, 0))).toMatchObject({ status: 409, code: 'learn_play_taken_over' });
    expect((await fetchKey(keyPath(q2.sessionId, 0))).status).toBe(200);
    // a mirror older than 90 s: ended (expired)
    await w.c1.db.execute(sql`update lrn_play_sessions set last_beat_at = now() - interval '2 minutes' where id = ${q2.sessionId}`);
    store().clearForTests();
    expect(await fetchKey(keyPath(q2.sessionId, 0))).toMatchObject({ status: 410, code: 'learn_play_expired' });
  });
});
