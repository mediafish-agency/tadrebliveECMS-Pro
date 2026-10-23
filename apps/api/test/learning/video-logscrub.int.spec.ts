/**
 * L-V1 — the LOG-SCRUB gate (docs/PHASE9-LMS-PLAN.md §11.5, §13.2 V1, §15.2 item 4): a full protected-video life on the
 * real stack (access-world.ts) — a staff upload, the fake worker's whole job on the console host (keys, segments,
 * renditions, completion), a learner's playback (start, playlists, every key, a refused key, beats, the end), a staff
 * preview, «إيقاف الجلسة», an expired session — while EVERY line written to stdout / stderr / the console is captured;
 * none may carry a content key (base64, base64url, hex), a playlist ticket, a session id, the worker token or a presigned
 * URL's signature. And the request log in production mode writes a playback URL with its session id and ticket scrubbed.
 */
import { VIDEO_WORKER_TOKEN } from './video-env.js';
import { addCourse, addRule, addStudent, codeIdentity, enroll, openLearningWorld, platformDb, sql } from './access-world.js';
import { EventEmitter } from 'node:events';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Logger } from '@nestjs/common';
import { DEFAULT_PLATFORM_SETTINGS, LEARN_PATHS, LEARNING_PATHS, type PlayStart } from '@ecms/shared';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { env } from '../../src/config/env.js';
import { attachRequestLog, redactPath } from '../../src/core/http/request-log.js';
import { PlaySessions } from '../../src/learning/video/play-sessions.js';
import { playTicket } from '../../src/learning/video/tickets.js';
import { FakeWorker, syntheticSource, type ClaimedJobLike } from '../fakes/fake-worker.js';
import { startVideoBucket, stopVideoBucket } from './video-bucket.js';
import type { FakeS3Servers } from '../fakes/fake-s3.js';
import { randomBytes } from 'node:crypto';

const w = await openLearningWorld();
let s3: FakeS3Servers | undefined;
afterAll(async () => {
  stopVideoBucket();
  await s3?.close();
  if (w.up) await w.end();
}, 120_000);

/** node:http to the app with a Host header (the console host for the worker, a center's for the rest). */
function raw(method: string, path: string, host: string, headers: Record<string, string> = {}, body?: string): Promise<{ status: number; text: string; bytes: Buffer }> {
  const port = (w.app.getHttpServer().address() as AddressInfo).port;
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers: { host, 'x-forwarded-for': `198.18.7.${Math.floor(Math.random() * 250)}`, ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const bytes = Buffer.concat(chunks);
        resolve({ status: res.statusCode ?? 0, text: bytes.toString('utf8'), bytes });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

describe.skipIf(!w.up)('no key, ticket, session id or token in any log line of a full playback', () => {
  const lines: string[] = [];
  const secrets: { what: string; value: string }[] = [];

  beforeAll(async () => {
    s3 = await startVideoBucket();
    await putSetting('learning', { ...DEFAULT_PLATFORM_SETTINGS.learning, allCenters: false, tenantIds: [w.c1.tenant.id], video: { allCenters: false, tenantIds: [w.c1.tenant.id] } }, platformDb());
  });

  it('a whole life of a video, captured', async () => {
    // capture everything from here on
    const orig = { out: process.stdout.write.bind(process.stdout), err: process.stderr.write.bind(process.stderr), log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
    const grab = (x: unknown) => lines.push(typeof x === 'string' ? x : Buffer.isBuffer(x) ? x.toString('utf8') : String(x));
    process.stdout.write = ((chunk: unknown, ...rest: unknown[]) => (grab(chunk), (orig.out as (...a: unknown[]) => boolean)(chunk, ...rest))) as typeof process.stdout.write;
    process.stderr.write = ((chunk: unknown, ...rest: unknown[]) => (grab(chunk), (orig.err as (...a: unknown[]) => boolean)(chunk, ...rest))) as typeof process.stderr.write;
    for (const k of ['log', 'warn', 'error', 'info', 'debug'] as const) console[k] = (...a: unknown[]) => { lines.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); };
    try {
      // the staff upload a video
      const owner = await w.staff('owner');
      const bytes = 4096;
      const st = await w.call<{ mediaId: number; url: string; headers: Record<string, string> }>('POST', LEARNING_PATHS.uploads, { token: owner, body: { kind: 'video', name: 'lecture.mp4', bytes, mime: 'video/mp4' } });
      expect(st.status, JSON.stringify(st.body)).toBe(200);
      secrets.push({ what: 'upload signature', value: new URL(st.body.url).searchParams.get('X-Amz-Signature')! });
      expect((await fetch(st.body.url, { method: 'PUT', headers: st.body.headers, body: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), randomBytes(bytes - 12)]) })).status).toBe(200);
      expect((await w.call('POST', LEARNING_PATHS.uploadComplete(st.body.mediaId), { token: owner, body: { parts: [] } })).status).toBe(200);
      // the worker's whole job, on the console host
      const fw = new FakeWorker({
        api: '', token: VIDEO_WORKER_TOKEN, workerId: 'vps1',
        transport: (method, path, headers, body) => raw(method, path, env().PLATFORM_HOST, headers, body),
      });
      const c = await fw.claim();
      expect(c.status, c.body ? JSON.stringify(c.body) : '').toBe(200);
      secrets.push({ what: 'worker token', value: VIDEO_WORKER_TOKEN }, { what: 'source signature', value: new URL((c.body as ClaimedJobLike).src.url).searchParams.get('X-Amz-Signature')! });
      const done = await fw.process(c.body as ClaimedJobLike, syntheticSource(185, { height: 480 }));
      for (const k of done.keys) secrets.push({ what: 'key b64', value: k.toString('base64') }, { what: 'key b64url', value: k.toString('base64url') }, { what: 'key hex', value: k.toString('hex') });
      // a learner plays it
      const studentId = await addStudent(w.c1, { name: 'سارة محمود' });
      await enroll(w.c1, studentId, w.c1.seeds.groups.a1);
      const course = await addCourse(w.c1, { units: 1, lessonsPerUnit: 1 });
      await addRule(w.c1, course.id, { kind: 'group', group_id: w.c1.seeds.groups.a1 });
      const lesson = ((await w.c1.db.execute(sql`insert into lrn_lessons (course_id, unit_id, kind, title, media_id, status, sort)
        values (${course.id}, ${course.units[0]}, 'video', '{"ar":"فيديو","en":"Video"}'::jsonb, ${st.body.mediaId}, 'published', 5) returning id`)).rows[0] as { id: number }).id;
      const token = await w.portal(await codeIdentity(w.c1, studentId));
      const start = await w.call<PlayStart>('POST', LEARN_PATHS.student(studentId).play(lesson), { token, body: { client: 'mse' } });
      expect(start.status, JSON.stringify(start.body)).toBe(200);
      const sid = start.body.sessionId;
      secrets.push({ what: 'session id', value: sid }, { what: 'master ticket', value: playTicket(sid, 'm') });
      const host = w.c1.host;
      expect((await raw('GET', start.body.masterUrl, host)).status).toBe(200);
      const media = await raw('GET', `${LEARN_PATHS.playMedia(sid, '480p')}?t=${playTicket(sid, 'r:480p')}`, host);
      expect(media.status).toBe(200);
      const s = w.app.get(PlaySessions).get(sid)!;
      for (let g = 0; g < done.keyGroups; g++) {
        s.pos = g * 60;
        secrets.push({ what: `key ticket ${g}`, value: playTicket(sid, 'k', g) });
        const k = await raw('GET', `${LEARN_PATHS.playKey(sid, g)}?t=${playTicket(sid, 'k', g)}`, host, { authorization: `Bearer ${token}` });
        expect(k.status).toBe(200);
        expect(k.bytes.equals(done.keys[g]!)).toBe(true);
      }
      s.pos = 0;
      expect((await raw('GET', `${LEARN_PATHS.playKey(sid, 3)}?t=${playTicket(sid, 'k', 3)}`, host)).status).toBe(429);
      expect((await w.call('POST', LEARN_PATHS.playBeat(sid), { token, body: { pos: 12, playing: true, level: '480p', bytes: 1000, buffered: 5, visible: true, fullscreen: false, events: { devtools: 1 } } })).status).toBe(200);
      await w.app.get(PlaySessions).tick();
      expect((await w.call('POST', LEARN_PATHS.playEnd(sid), { token, body: { pos: 13 } })).status).toBe(204);
      expect((await raw('GET', `${LEARN_PATHS.playKey(sid, 0)}?t=${playTicket(sid, 'k', 0)}`, host)).status).toBe(410);
      // a staff preview and «إيقاف الجلسة»
      const pv = await w.call<PlayStart>('POST', LEARNING_PATHS.mediaPlay(st.body.mediaId), { token: owner });
      secrets.push({ what: 'preview id', value: pv.body.sessionId });
      expect((await raw('GET', `${LEARNING_PATHS.staffPlayKey(pv.body.sessionId, 0)}?t=${playTicket(pv.body.sessionId, 'k', 0)}`, host, { authorization: `Bearer ${owner}` })).status).toBe(200);
      const again = await w.call<PlayStart>('POST', LEARN_PATHS.student(studentId).play(lesson), { token, body: { client: 'mse' } });
      secrets.push({ what: 'second session id', value: again.body.sessionId });
      expect((await w.call('POST', LEARNING_PATHS.playSessionRevoke(again.body.sessionId), { token: owner })).status).toBe(204);
      expect((await raw('GET', `${LEARN_PATHS.playKey(again.body.sessionId, 0)}?t=${playTicket(again.body.sessionId, 'k', 0)}`, host)).status).toBe(410);
      // a forged ticket: 404, logged nowhere with its value
      expect((await raw('GET', `${LEARN_PATHS.playKey(again.body.sessionId, 0)}?t=FORGEDTICKETFORGEDTICK`, host)).status).toBe(404);
    } finally {
      process.stdout.write = orig.out as typeof process.stdout.write;
      process.stderr.write = orig.err as typeof process.stderr.write;
      Object.assign(console, { log: orig.log, warn: orig.warn, error: orig.error, info: orig.info, debug: orig.debug });
    }
    expect(secrets.length).toBeGreaterThan(10);
    const text = lines.join('\n');
    for (const sec of secrets) expect(text.includes(sec.value), `${sec.what} in a log line`).toBe(false);
    expect(text).not.toMatch(/X-Amz-Signature=[0-9a-f]{16}/);
  });

  it('the request log (production) writes a playback URL without its session id or ticket', async () => {
    const e = env() as { NODE_ENV: string };
    const was = e.NODE_ENV;
    const out: string[] = [];
    const keep = (m: unknown) => void out.push(typeof m === 'string' ? m : JSON.stringify(m));
    Logger.overrideLogger({ log: keep, warn: keep, error: keep, debug: keep, verbose: keep, fatal: keep });
    const sid = '11111111-2222-4333-8444-555555555555';
    try {
      for (const url of [`/api/portal/learn/play/${sid}/k/3?t=SECRETTICKET`, `/api/learning/play/${sid}/720p.m3u8?t=SECRETTICKET`, `/api/learning/play-sessions/${sid}/revoke`]) {
        e.NODE_ENV = 'production';
        const res = new EventEmitter() as EventEmitter & { statusCode: number; locals: Record<string, unknown> };
        res.statusCode = 200;
        res.locals = {};
        attachRequestLog({ method: 'GET', originalUrl: url } as never, res as never, { kind: 'tenant', requestId: 'rid-1', tenant: { slug: 'c1' } } as never);
        e.NODE_ENV = was;
        res.emit('finish');
        expect(redactPath(url)).not.toContain(sid);
        expect(redactPath(url)).not.toContain('SECRETTICKET');
      }
    } finally {
      e.NODE_ENV = was;
      Logger.overrideLogger(['error', 'warn']);
    }
    const logged = out.join('');
    expect(logged).toContain('/api/portal/learn/play/:token/k/3');
    expect(logged).toContain('/api/learning/play-sessions/:token/revoke');
    expect(logged).not.toContain(sid);
    expect(logged).not.toContain('SECRETTICKET');
  });
});
