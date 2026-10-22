/**
 * Phase 9b security review — the playback findings, over the REAL stack (access-world.ts; the same seeds as
 * video-play.int.spec.ts):
 *   #3  restarting playback cannot exhaust the API's memory: starts per STUDENT (not per address) → 429
 *       learn_play_starts; ONE parsed manifest per (center, media, attempt); an ended session drops its manifest and
 *       buffers once mirrored; the session map's ceiling (oldest ended first, 503 learn_play_busy when all are live);
 *   #4  «عدد مرات المشاهدة» counted on the server: Σ_sessions max(play seconds, the seconds of the key groups served);
 *       the session's budget at start; past it `stop: 'limit'` and 423 on keys — the unmodified client rewatching, and
 *       a client that always beats `playing: false`; the resume credit; the learner page's number;
 *   #6  the anti-ripping pace per (student, video, Cairo day) across sessions: the start → keys → end → start loop held
 *       to 6 new groups a minute and 2 × elapsed minutes + 10; rip_suspect across sessions; the restart signal;
 *   #14a live sessions do not survive a change of access: the 60-s mirror tick ends them `revoked` (the beat's stop, the
 *       key's 410) when the lesson or its course is unpublished, the video deleted, the student's access gone, «التعلّم»
 *       switched off or the center unlisted from protected video (staff previews too); a failed check ends nothing.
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
import { PlayService } from '../../src/learning/video/play.service.js';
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
const endPlay = (sid: string, pos: number, tok = token) => w.call('POST', LEARN_PATHS.playEnd(sid), { token: tok, body: { pos } });
/** The learner page's «عدد مرات المشاهدة». */
const viewsShown = async (lesson: number): Promise<{ maxViews: number | null; viewsUsed: number }> =>
  ((await w.call<{ video: { maxViews: number | null; viewsUsed: number } }>('GET', S().lesson(lesson), { token })).body).video;
/** Fetch key group `g` with the session's position moved to it (as a seek beat would), the per-minute rule satisfied. */
async function keyAt(sid: string, g: number): Promise<{ status: number; code?: string }> {
  const s = store().get(sid);
  if (s && s.endedAt === null) {
    s.pos = g * 60;
    const pace = store().paceOf(s);
    pace.newTimes = [];
    pace.firstAt = Math.min(pace.firstAt, Date.now() - 30 * 60_000);
    s.hits = { beat: [], key: [], playlist: [] };
  }
  return fetchKey(keyPath(sid, g));
}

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
      expect(s.groups.size + s.breaks.length + s.hits.beat.length + s.hits.key.length + s.hits.playlist.length).toBe(0);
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

describe.skipIf(!w.up)('#4 — «عدد مرات المشاهدة» on the server', () => {
  it('the unmodified client rewatching with its cached key: limit 1, 100 s used → the session stops when its PLAY reaches the 85 s left (keys 423, a new start 423)', async () => {
    const l = await videoLesson(w.c1, mediaId, { maxViews: 1 }); // 185 s
    // an earlier session played 100 s
    await w.c1.db.execute(sql`insert into lrn_play_sessions (id, student_id, identity_id, lesson_id, media_id, client, started_at, ended_at, end_reason, flags)
      values (gen_random_uuid(), ${studentId}, ${identityId}, ${l}, ${mediaId}, 'mse', now() - interval '1 day', now() - interval '1 day', 'ended', '{"play_sec": 100}'::jsonb)`);
    expect(await viewsShown(l)).toMatchObject({ maxViews: 1, viewsUsed: 0.54 });
    const p = (await start(token, l)).body;
    expect(store().get(p.sessionId)!.viewLimit).toEqual({ maxViews: 1, maxSec: 185, prior: 100 });
    expect((await keyAt(p.sessionId, 0)).status).toBe(200); // 60 s unlocked: 160 < 185
    expect((await beat(p.sessionId, { pos: 0, playing: true })).body).toEqual({ ok: true });
    const s = store().get(p.sessionId)!;
    s.lastBeat -= 30_000;
    expect((await beat(p.sessionId, { pos: 30, playing: true })).body).toEqual({ ok: true }); // 30 s played: max(30, 60) → 160
    // the same minute again and again (a rewatch with the key hls.js keeps): no new key — the PLAY seconds end it
    s.hits.beat = [];
    s.lastBeat -= 60_000;
    expect((await beat(p.sessionId, { pos: 10, playing: true })).body).toEqual({ stop: 'limit' }); // 90 s played → 190 ≥ 185
    expect(await keyAt(p.sessionId, 1)).toMatchObject({ status: 423, code: 'learn_views_used' });
    expect((await beat(p.sessionId, { pos: 11 })).body).toEqual({ stop: 'limit' });
    expect((await q(sql`select end_reason, flags from lrn_play_sessions where id = ${p.sessionId}`))[0]).toMatchObject({ end_reason: 'limit', flags: { views: 1, play_sec: 90, view_sec: 60 } });
    expect(await start(token, l)).toMatchObject({ status: 423, body: { code: 'learn_views_used', details: { maxViews: 1 } } });
    // the learner page: 100 + max(90 played, 60 unlocked) = 190 s of 185
    expect(await viewsShown(l)).toMatchObject({ maxViews: 1, viewsUsed: 1.02 });
    // before this fix the start was the only check: the session played on for its 6 hours
  });

  it('… and when the keys say more than the beats: limit 1, 167 s used → the first group (60 s) leaves nothing; the next beat stops', async () => {
    const l = await videoLesson(w.c1, mediaId, { maxViews: 1 });
    await w.c1.db.execute(sql`insert into lrn_play_sessions (id, student_id, identity_id, lesson_id, media_id, client, started_at, ended_at, end_reason, flags)
      values (gen_random_uuid(), ${studentId}, ${identityId}, ${l}, ${mediaId}, 'mse', now() - interval '1 day', now() - interval '1 day', 'ended', '{"play_sec": 167}'::jsonb)`);
    const p = (await start(token, l)).body;
    expect((await keyAt(p.sessionId, 0)).status).toBe(200);
    expect((await beat(p.sessionId, { pos: 1, playing: true })).body).toEqual({ stop: 'limit' });
  });

  it('a client that always beats `playing: false`: the views come from the keys — limit 2 of a 185-s lesson ends during the third pass', async () => {
    const l = await videoLesson(w.c1, mediaId, { maxViews: 2 });
    const pass = async (): Promise<{ sid: string; served: number[]; refused: string | null }> => {
      const r = await start(token, l);
      if (r.status !== 200) return { sid: '', served: [], refused: r.body.code ?? String(r.status) };
      const sid = r.body.sessionId;
      const served: number[] = [];
      let refused: string | null = null;
      for (const g of [0, 1, 2, 3]) {
        expect((await beat(sid, { pos: g * 60, playing: false })).body).toMatchObject({});
        const k = await keyAt(sid, g);
        if (k.status !== 200) {
          refused = k.code ?? String(k.status);
          break;
        }
        served.push(g);
      }
      await endPlay(sid, 185);
      return { sid, served, refused };
    };
    const one = await pass();
    expect(one).toMatchObject({ served: [0, 1, 2, 3], refused: null });
    expect((await q<{ flags: Record<string, number> }>(sql`select flags from lrn_play_sessions where id = ${one.sid}`))[0]!.flags).toMatchObject({ play_sec: 0, view_sec: 185 });
    expect((await viewsShown(l)).viewsUsed).toBe(1);
    const two = await pass(); // a rewatch from the start: nothing credited (the last one ended at group 3)
    expect(two).toMatchObject({ served: [0, 1, 2, 3], refused: null });
    expect((await viewsShown(l)).viewsUsed).toBe(2);
    const three = await pass();
    expect(three).toMatchObject({ served: [], refused: 'learn_views_used' }); // 2 views used: no third start
    // before this fix: play seconds 0 forever → 0 views, any number of passes
  });

  it('the budget ends a session on the keys alone (no beat needed): limit 1 — once the groups served reach it, the next new group is 423', async () => {
    const l = await videoLesson(w.c1, mediaId, { maxViews: 1 });
    const p = (await start(token, l)).body;
    for (const g of [0, 1]) expect((await keyAt(p.sessionId, g)).status).toBe(200);
    await endPlay(p.sessionId, 100);
    const q2 = (await start(token, l)).body; // 120 s of 185 used
    expect(store().get(q2.sessionId)!.viewLimit!.prior).toBe(120);
    expect((await keyAt(q2.sessionId, 2)).status).toBe(200); // 120 + 60 = 180 < 185
    expect((await keyAt(q2.sessionId, 3)).status).toBe(200); // 180 < 185: served → 185, used up
    expect(await keyAt(q2.sessionId, 0)).toMatchObject({ status: 423, code: 'learn_views_used' }); // a seek back for more
    expect((await beat(q2.sessionId)).body).toEqual({ stop: 'limit' });
  });

  it('the resume credit: the next session\'s first two groups at the last position are not counted twice; elsewhere they are', async () => {
    const hour = await seedVideo(w.c1, 3600);
    const l = await videoLesson(w.c1, hour.id, { maxViews: 3 });
    const a = (await start(token, l)).body;
    for (const g of [0, 1, 2, 3, 4, 5]) expect((await keyAt(a.sessionId, g)).status).toBe(200); // watched to 4:50, group 5 the look-ahead
    await endPlay(a.sessionId, 290);
    expect((await q<{ flags: Record<string, number> }>(sql`select flags from lrn_play_sessions where id = ${a.sessionId}`))[0]!.flags.view_sec).toBe(360);
    const b = (await start(token, l)).body; // resumes at 4:50: groups 4 and 5 again, then 6
    for (const g of [4, 5, 6]) expect((await keyAt(b.sessionId, g)).status).toBe(200);
    expect(store().get(b.sessionId)!.viewSec).toBe(60);
    await endPlay(b.sessionId, 400);
    const c = (await start(token, l)).body; // jumps back to the start: counted in full
    for (const g of [0, 1]) expect((await keyAt(c.sessionId, g)).status).toBe(200);
    expect(store().get(c.sessionId)!.viewSec).toBe(120);
  });
});

describe.skipIf(!w.up)('#6 — the key pace per student, video and day: a restart does not reset it', () => {
  /** One loop turn: start, ask for `groups` (each at its position), end. */
  async function turn(l: number, groups: number[]): Promise<{ served: number[]; refused: string[] }> {
    const r = await start(token, l);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const sid = r.body.sessionId;
    const served: number[] = [];
    const refused: string[] = [];
    for (const g of groups) {
      const s = store().get(sid)!;
      s.pos = g * 60;
      s.hits = { beat: [], key: [], playlist: [] };
      const k = await fetchKey(keyPath(sid, g));
      if (k.status === 200) served.push(g);
      else refused.push(k.code ?? String(k.status));
    }
    await endPlay(sid, groups.at(-1)! * 60);
    return { served, refused };
  }

  it('start → keys → end → start: 6 new groups a minute and 2 × elapsed minutes + 10 a day, whatever the number of sessions', async () => {
    const v = await seedVideo(w.c1, 30 * 60);
    const l = await videoLesson(w.c1, v.id);
    const turns = [];
    for (let i = 0; i < 4; i++) turns.push(await turn(l, [3 * i, 3 * i + 1, 3 * i + 2]));
    // one minute, four sessions, twelve groups asked: six served (before: three per session, all twelve)
    expect(turns.flatMap((t) => t.served)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(turns.flatMap((t) => t.refused)).toEqual(Array(6).fill('learn_key_window'));
    // the minute passed: the day's elapsed rule (2 × 0 min + 10 = 10 groups) holds the next sessions to 4 more
    const pace = store().paceOf({ tenant: w.c1.tenant, studentId, staffUserId: null, mediaId: v.id, startedAt: Date.now() });
    expect(pace.firstServed.size).toBe(6);
    pace.newTimes = pace.newTimes.map((t) => t - 61_000);
    const more = [await turn(l, [6, 7, 8]), await turn(l, [9, 10, 11])];
    expect(more.flatMap((t) => t.served)).toEqual([6, 7, 8, 9]);
    expect(more.flatMap((t) => t.refused)).toEqual(['learn_key_window', 'learn_key_window']);
    // a group served earlier today is no new group: a rewatch in a new session is never held back
    expect((await turn(l, [0, 1])).served).toEqual([0, 1]);
    // one minute after the day's first session: 12
    pace.firstAt -= 60_000;
    pace.newTimes = [];
    expect((await turn(l, [10, 11, 12])).served).toEqual([10, 11]);
    // the pace is per video: another lesson's video starts fresh
    const other = await seedVideo(w.c1, 10 * 60);
    expect((await turn(await videoLesson(w.c1, other.id), [0, 1, 2])).served).toEqual([0, 1, 2]);
  });

  it('rip_suspect across sessions: one group per session, four sessions → 90 % of the video in seconds → the event, once', async () => {
    const l = await videoLesson(w.c1, mediaId); // 185 s: 4 groups
    for (const g of [0, 1, 2, 3]) expect((await turn(l, [g])).served).toEqual([g]);
    expect(await q(sql`select kind, detail from lrn_security_events`)).toEqual([{ kind: 'rip_suspect', detail: { groups: 4, keyGroups: 4, elapsedSec: expect.any(Number) } }]);
    await turn(l, [0]);
    expect(await q(sql`select kind from lrn_security_events`)).toHaveLength(1);
  });

  it('the restart signal: more than 20 starts of one video a day, or a start the limit refuses → one `takeover` event a day', async () => {
    const limiter = (store() as unknown as { starts: Map<string, number[]> }).starts;
    for (let i = 0; i < 21; i++) {
      if (i % 10 === 0) limiter.clear(); // ten minutes passed
      const r = await start();
      expect(r.status).toBe(200);
      await endPlay(r.body.sessionId, 0); // start → end → start: no takeover
    }
    const ev = await q<{ kind: string; detail: Record<string, number> }>(sql`select kind, detail from lrn_security_events`);
    expect(ev).toEqual([{ kind: 'takeover', detail: { restarts: 21, lessonId } }]);
    // another day (the state cleared): the limit's refusal is the signal
    store().clearForTests();
    await w.c1.db.execute(sql`delete from lrn_security_events`);
    for (let i = 0; i < 10; i++) await endPlay((await start()).body.sessionId, 0);
    expect((await start()).body).toMatchObject({ code: 'learn_play_starts' });
    expect((await start()).body).toMatchObject({ code: 'learn_play_starts' });
    expect(await q(sql`select kind, detail from lrn_security_events`)).toEqual([{ kind: 'takeover', detail: { restarts: 10, refused: 1 } }]);
  });
});

describe.skipIf(!w.up)('#14a — the mirror tick rechecks the live sessions\' access', () => {
  const videoOn = (on: boolean) => putSetting('learning', {
    ...DEFAULT_PLATFORM_SETTINGS.learning, allCenters: false, tenantIds: [w.c1.tenant.id], video: { allCenters: false, tenantIds: on ? [w.c1.tenant.id] : [] },
  }, platformDb());

  /** A live session of a fresh video lesson; `change` breaks its access; then the tick; `undo` restores. */
  async function revokedBy(change: (l: number, media: number) => Promise<unknown>, undo: (l: number, media: number) => Promise<unknown>, o: { beat?: boolean } = {}): Promise<void> {
    store().clearForTests();
    const v = await seedVideo(w.c1, 185);
    const l = await videoLesson(w.c1, v.id);
    const p = (await start(token, l)).body;
    expect((await fetchKey(keyPath(p.sessionId, 0))).status).toBe(200);
    await store().tick();
    expect(store().get(p.sessionId)!.endedAt).toBeNull(); // nothing changed: the tick leaves it alone
    await change(l, v.id);
    try {
      await store().tick();
      expect(store().get(p.sessionId)!.endReason).toBe('revoked');
      // (with «التعلّم» off the learner guard refuses the beat itself; the key, on its ticket, still says why)
      if (o.beat !== false) expect((await beat(p.sessionId)).body).toEqual({ stop: 'revoked' });
      expect(await fetchKey(keyPath(p.sessionId, 1))).toMatchObject({ status: 410, code: 'learn_play_revoked' });
      expect((await q(sql`select end_reason, flags from lrn_play_sessions where id = ${p.sessionId}`))[0]).toMatchObject({ end_reason: 'revoked', flags: { access: 1 } });
    } finally {
      await undo(l, v.id);
    }
  }

  it('the lesson unpublished, its course unpublished, its video deleted → revoked within a tick', async () => {
    await revokedBy((l) => w.c1.db.execute(sql`update lrn_lessons set status = 'draft' where id = ${l}`), async () => undefined);
    await revokedBy(() => w.c1.db.execute(sql`update lrn_courses set status = 'draft' where id = ${course.id}`),
      () => w.c1.db.execute(sql`update lrn_courses set status = 'published' where id = ${course.id}`));
    await revokedBy((_l, m) => w.c1.db.execute(sql`update lrn_media set deleted_at = now() where id = ${m}`), async () => undefined);
  });

  it('the student\'s access to the course gone (the group rule switched off) → revoked', async () => {
    await revokedBy(() => w.c1.db.execute(sql`update lrn_access_rules set active = false where course_id = ${course.id}`),
      () => w.c1.db.execute(sql`update lrn_access_rules set active = true where course_id = ${course.id}`));
  });

  it('«التعلّم» switched off by the center, or the platform unlisting the center from protected video → revoked (a staff preview too)', async () => {
    await revokedBy(() => w.c1.db.execute(sql`update lrn_settings set enabled = false where id = 1`),
      () => w.c1.db.execute(sql`update lrn_settings set enabled = true where id = 1`), { beat: false });
    await revokedBy(() => videoOn(false), () => videoOn(true));
    store().clearForTests();
    const staff = (await w.call<PlayStart>('POST', LEARNING_PATHS.mediaPlay(mediaId), { token: await w.staff('owner') })).body;
    await videoOn(false);
    try {
      await store().tick();
      expect(store().get(staff.sessionId)!.endReason).toBe('revoked');
    } finally {
      await videoOn(true);
    }
  });

  it('a check that fails (the platform setting unreadable) ends nothing', async () => {
    const p = (await start()).body;
    store().setAccessCheck(async () => {
      throw new Error('platform db down');
    });
    try {
      await store().tick();
      expect(store().get(p.sessionId)!.endedAt).toBeNull();
      expect((await beat(p.sessionId)).body).toEqual({ ok: true });
    } finally {
      const play = w.app.get(PlayService);
      store().setAccessCheck((t, live) => play.recheckAccess(t, live));
    }
  });
});
