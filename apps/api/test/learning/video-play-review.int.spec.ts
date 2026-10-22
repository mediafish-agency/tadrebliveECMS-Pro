/**
 * Phase 9b security review — the playback findings, over the REAL stack (access-world.ts; the same seeds as
 * video-play.int.spec.ts):
 *   #3  restarting playback cannot exhaust the API's memory: starts per STUDENT (not per address) → 429
 *       learn_play_starts; ONE parsed manifest per (center, media, attempt); an ended session drops its manifest and
 *       buffers once mirrored; the session map's ceiling (oldest ended first, 503 learn_play_busy when all are live);
 */
import { addCourse, addRule, addStudent, codeIdentity, enroll, openLearningWorld, platformDb, sql, type Center, type CourseSeed } from './access-world.js';
import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, LEARN_PATHS, LEARNING_ERRORS, LEARNING_PATHS, LEARNING_PLAYBACK as P, type LrnVideoManifest, type PlayStart } from '@ecms/shared';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { sealContentKey } from '../../src/learning/video/content-keys.js';
import { ENDED_MANIFEST, PlaySessions } from '../../src/learning/video/play-sessions.js';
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
let token = '';
let identityId = 0;

const store = () => w.app.get(PlaySessions);
const S = (sid = studentId) => LEARN_PATHS.student(sid);
const q = async <T = Record<string, unknown>>(query: ReturnType<typeof sql>, c: Center = w.c1): Promise<T[]> => (await c.db.execute(query)).rows as T[];
let ticketFor: (sid: string, kind: 'm' | `r:${string}` | 'k', g?: number) => string;

/** A ready video (attempt 1) with its sealed keys; `seconds` long. */
async function seedVideo(c: Center, seconds: number): Promise<{ id: number; keys: Buffer[] }> {
  const hex = randomBytes(16).toString('hex');
  const segs = Math.ceil(seconds / 6);
  const manifest: LrnVideoManifest = {
    v: 1, segmentSec: 6, keyGroupSegments: 10, prefix: `lrn/v/${hex}/a1`,
    renditions: [{ name: '720p', bandwidth: 2_100_000, avgBandwidth: 1_500_000, codecs: 'avc1.64001f,mp4a.40.2', resolution: '1280x720', frameRate: 30, segments: segs,
      durations: Array.from({ length: segs }, (_, i) => (i < segs - 1 ? 6 : seconds - 6 * (segs - 1) || 6)) }],
  };
  const groups = Math.ceil(seconds / 60);
  const id = ((await c.db.execute(sql`insert into lrn_media (kind, status, title, mime, src_bytes, stored_bytes, duration_ms, width, height, cdn_prefix, manifest, key_groups, attempt, ready_at)
    values ('video', 'ready', 'محاضرة', 'video/mp4', 1000, 5000, ${seconds * 1000}, 1280, 720, ${manifest.prefix}, ${JSON.stringify(manifest)}::jsonb, ${groups}, 1, now()) returning id`)).rows[0] as { id: number }).id;
  const ks = Array.from({ length: groups }, () => randomBytes(16));
  for (const [g, k] of ks.entries()) {
    await c.db.execute(sql`insert into lrn_media_keys (media_id, attempt, group_no, key_sealed) values (${id}, 1, ${g}, ${sealContentKey(c.tenant.dbName, id, 1, g, k)})`);
  }
  return { id, keys: ks };
}

async function videoLesson(c: Center, media: number, o: { maxViews?: number } = {}): Promise<number> {
  return ((await c.db.execute(sql`insert into lrn_lessons (course_id, unit_id, kind, title, media_id, status, sort, max_views)
    values (${course.id}, ${course.units[0]}, 'video', '{"ar":"درس فيديو","en":"Video"}'::jsonb, ${media}, 'published', 10, ${o.maxViews ?? null}) returning id`)).rows[0] as { id: number }).id;
}

const start = (tok = token, lesson = lessonId, o: { ip?: string; student?: number } = {}) =>
  w.call<PlayStart & { code?: string; message?: { ar: string; en: string }; details?: Record<string, unknown> }>('POST', S(o.student).play(lesson), { token: tok, body: { client: 'mse' }, ip: o.ip });
const beat = (sid: string, b: Partial<{ pos: number; playing: boolean; level: string | null; bytes: number }> = {}, tok = token) =>
  w.call<{ ok?: true; stop?: string; code?: string }>('POST', LEARN_PATHS.playBeat(sid), { token: tok, body: { pos: 0, playing: true, level: '720p', bytes: 0, buffered: 10, visible: true, fullscreen: false, events: {}, ...b } });
const keyPath = (sid: string, g: number) => `${LEARN_PATHS.playKey(sid, g)}?t=${ticketFor(sid, 'k', g)}`;

/** A key request: its status and error code. */
async function fetchKey(path: string): Promise<{ status: number; bytes: Buffer; code?: string }> {
  const port = (w.app.getHttpServer().address() as AddressInfo).port;
  const r = await new Promise<{ status: number; bytes: Buffer }>((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method: 'GET', path, headers: { host: w.c1.host, 'x-forwarded-for': `198.18.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, bytes: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
  let code: string | undefined;
  if (r.status !== 200) {
    try {
      code = (JSON.parse(r.bytes.toString('utf8')) as { code?: string }).code;
    } catch {
      /* not JSON */
    }
  }
  return { ...r, code };
}

beforeAll(async () => {
  if (!w.up) return;
  ticketFor = (await import('../../src/learning/video/tickets.js')).playTicket;
  setVideoStoreForTests({ bucket: { endpoint: 'http://127.0.0.1:9', region: 'fra1', bucket: 'ecms-learn', key: 'K', secret: 'S' }, cdnBase: CDN });
  await putSetting('learning', {
    ...DEFAULT_PLATFORM_SETTINGS.learning, allCenters: false, tenantIds: [w.c1.tenant.id], video: { allCenters: false, tenantIds: [w.c1.tenant.id] },
  }, platformDb());
  studentId = await addStudent(w.c1, { name: 'مريم حسن' });
  await enroll(w.c1, studentId, w.c1.seeds.groups.a1);
  course = await addCourse(w.c1, { units: 1, lessonsPerUnit: 1 });
  await addRule(w.c1, course.id, { kind: 'group', group_id: w.c1.seeds.groups.a1 });
  mediaId = (await seedVideo(w.c1, 185)).id;
  lessonId = await videoLesson(w.c1, mediaId);
  identityId = await codeIdentity(w.c1, studentId);
  token = await w.portal(identityId);
});

beforeEach(async () => {
  if (!w.up) return;
  store().clearForTests();
  await w.c1.db.execute(sql`delete from lrn_play_sessions; delete from lrn_security_events; delete from lrn_devices; delete from portal_access_log;
    update lrn_settings set device_limit = 5, concurrent_streams = 1, native_hls = true`);
  await platformDb().execute(sql`delete from learning_usage_daily`);
});

describe.skipIf(!w.up)('#3 — restarting playback stays bounded in memory and rows', () => {
  it('25 rapid starts of one student from 25 addresses: 10 sessions, then 429 learn_play_starts (its Arabic / English sentence) — 10 rows, 10 access-log rows, ≤ 10 entries', async () => {
    expect(P.throttles).toMatchObject({ startsPerWindow: 10, startsWindowSec: 600 });
    const answers = [];
    for (let i = 0; i < 25; i++) answers.push(await start(token, lessonId, { ip: `203.0.113.${i + 1}` }));
    expect(answers.slice(0, 10).map((r) => r.status)).toEqual(Array(10).fill(200));
    for (const [i, r] of answers.slice(10).entries()) {
      expect(r.status).toBe(429);
      expect(r.body.code).toBe('learn_play_starts');
      expect(r.body.message, `start ${i + 11}`).toEqual(LEARNING_ERRORS.learn_play_starts.message);
    }
    expect(LEARNING_ERRORS.learn_play_starts.message.ar).toMatch(/انتظر بضع دقائق/);
    expect((await q<{ n: number }>(sql`select count(*)::int as n from lrn_play_sessions`))[0]!.n).toBe(10);
    expect((await q<{ n: number }>(sql`select count(*)::int as n from portal_access_log where route_key = 'learn'`))[0]!.n).toBe(10);
    // the usage row is written after the answer (best effort): wait for it
    let sessions = 0;
    for (let i = 0; i < 50 && sessions < 10; i++) {
      const [u] = (await platformDb().execute(sql`select sessions from learning_usage_daily where tenant_id = ${w.c1.tenant.id}`)).rows as { sessions: number }[];
      sessions = Number(u?.sessions ?? 0);
      if (sessions < 10) await new Promise((r) => setTimeout(r, 50));
    }
    expect(sessions).toBe(10);
    expect(store().size()).toBeLessThanOrEqual(10);
    // one live (the newest took the others over); every ended entry released its manifest and buffers once mirrored
    const all = store().all();
    expect(all.filter((s) => s.endedAt === null)).toHaveLength(1);
    for (const s of all.filter((x) => x.endedAt !== null)) {
      expect(s.manifest).toBe(ENDED_MANIFEST);
      expect(s.groups.size + s.newGroupTimes.length + s.breaks.length + s.hits.beat.length + s.hits.key.length + s.hits.playlist.length).toBe(0);
    }
    // the window is per student: ten minutes later the student starts again; another student of the center meanwhile too
    expect(store().startAllowed(w.c1.tenant.id, `s${studentId}`, Date.now() + P.throttles.startsWindowSec * 1000 + 1000)).toBe(true);
    expect(store().startAllowed(w.c1.tenant.id, `s${studentId + 999}`)).toBe(true);
  });

  it('a staff member\'s previews are limited the same way (per member)', async () => {
    const owner = await w.staff('owner');
    const r = [];
    for (let i = 0; i < 12; i++) r.push((await w.call<{ code?: string }>('POST', LEARNING_PATHS.mediaPlay(mediaId), { token: owner })).status);
    expect(r).toEqual([...Array(10).fill(200), 429, 429]);
    expect((await w.call('POST', LEARNING_PATHS.mediaPlay(mediaId), { token: await w.staff('admin') })).status).toBe(200);
  });

  it('every session of a (center, media, attempt) shares ONE parsed manifest — live ones, a staff preview, one back from its mirror', async () => {
    await w.c1.db.execute(sql`update lrn_settings set concurrent_streams = 2`);
    const a = (await start()).body;
    const b = (await start()).body;
    const staff = (await w.call<PlayStart>('POST', LEARNING_PATHS.mediaPlay(mediaId), { token: await w.staff('owner') })).body;
    const m = store().get(a.sessionId)!.manifest;
    expect(m.renditions).toHaveLength(1);
    expect(store().get(b.sessionId)!.manifest).toBe(m);
    expect(store().get(staff.sessionId)!.manifest).toBe(m);
    // a restart: the mirror brings the live session back with the same shared object
    await store().tick();
    const live = store().get(b.sessionId)!;
    (store() as unknown as { bySid: Map<string, unknown> }).bySid.delete(b.sessionId);
    expect((await fetchKey(keyPath(b.sessionId, 0))).status).toBe(200);
    expect(store().get(b.sessionId)).not.toBe(live);
    expect(store().get(b.sessionId)!.manifest).toBe(m);
  });

  it('the map\'s ceiling: the oldest ended entries go first (their sessions still answer their end from the mirror); full of live ones → 503 learn_play_busy', async () => {
    store().setMaxSessionsForTests(3);
    const sids: string[] = [];
    for (let i = 0; i < 6; i++) sids.push((await start()).body.sessionId);
    expect(store().size()).toBeLessThanOrEqual(3);
    expect(store().get(sids[0]!)).toBeUndefined(); // the oldest ended: dropped
    expect(store().get(sids[5]!)!.endedAt).toBeNull(); // the newest: live
    expect(await fetchKey(keyPath(sids[0]!, 0))).toMatchObject({ status: 409, code: 'learn_play_taken_over' }); // from its mirror
    // three LIVE entries (two streams + a staff preview): no room for a fourth
    store().clearForTests();
    store().setMaxSessionsForTests(3);
    await w.c1.db.execute(sql`delete from lrn_play_sessions; update lrn_settings set concurrent_streams = 2`);
    expect((await start()).status).toBe(200);
    expect((await start()).status).toBe(200);
    expect((await w.call('POST', LEARNING_PATHS.mediaPlay(mediaId), { token: await w.staff('owner') })).status).toBe(200);
    const r = await start();
    expect(r).toMatchObject({ status: 503, body: { code: 'learn_play_busy' } });
    expect(r.body.message).toEqual({ ar: 'خدمة الفيديو مشغولة الآن. حاول مرة أخرى بعد قليل.', en: 'The video service is busy right now. Try again shortly.' });
    expect((await q<{ n: number }>(sql`select count(*)::int as n from lrn_play_sessions`))[0]!.n).toBe(3);
  });

  it('memory: 10 sessions of one hour of video hold one manifest between them (the review measured ~15 KB each before)', async () => {
    const hour = await seedVideo(w.c1, 3600);
    const l = await videoLesson(w.c1, hour.id);
    await w.c1.db.execute(sql`update lrn_settings set concurrent_streams = 2`);
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) ids.push((await start(token, l)).body.sessionId);
    const manifests = new Set(store().all().filter((s) => s.mediaId === hour.id && s.endedAt === null).map((s) => s.manifest));
    expect(manifests.size).toBe(1);
    expect([...manifests][0]!.renditions[0]!.durations).toHaveLength(600);
    expect(store().all().filter((s) => s.mediaId === hour.id && s.endedAt !== null).every((s) => s.manifest === ENDED_MANIFEST)).toBe(true);
    expect(ids).toHaveLength(10);
  });
});
