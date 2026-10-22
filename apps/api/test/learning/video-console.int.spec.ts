/**
 * L-C2 — the console's «معالجة الفيديو» / «استهلاك التعلّم» API over the real stack (access-world.ts: the platform host,
 * real platform staff tokens): the workers (offline after 3 minutes), the job in hand, the queue in the worker's order
 * with ETAs, the finished ones, the throughput, the API's health; retry / cancel / prioritize (the media follows; the
 * worker's next call is lease_lost; audited); the month's usage per center against its limits and its CSV (BOM,
 * formula-safe); the permissions (tenant:read to read, tenant:provision to act).
 */
import { VIDEO_WORKER_TOKEN } from './video-env.js';
import { openLearningWorld, platformDb, sql } from './access-world.js';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LEARNING_PLATFORM_PATHS, PLATFORM_ROLES, type LearningJobsResponse, type LearningUsageResponse, type PlatformRole } from '@ecms/shared';
import { hashPassword } from '../../src/auth/password.js';
import { TokenService } from '../../src/auth/token.service.js';
import { env } from '../../src/config/env.js';
import { platformAdmins } from '../../src/db/platform.schema.js';
import { csvCell, monthRange } from '../../src/platform/learning/learning-console.service.js';
import { FakeWorker } from '../fakes/fake-worker.js';

const w = await openLearningWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const token: Partial<Record<PlatformRole, string>> = {};

/** node:http to the app with a Host header and any headers (the worker's). */
function raw(method: string, path: string, host: string, headers: Record<string, string>, body?: string): Promise<{ status: number; text: string }> {
  const port = (w.app.getHttpServer().address() as AddressInfo).port;
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers: { host, ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
const consoleCall = <T>(method: string, path: string, role: PlatformRole, body?: unknown) =>
  w.call<T & { code?: string }>(method, path, { host: env().PLATFORM_HOST, token: token[role], body });
const pq = async <T = Record<string, unknown>>(q: ReturnType<typeof sql>): Promise<T[]> => (await platformDb().execute(q)).rows as T[];
let mediaA = 0;
let mediaB = 0;

beforeAll(async () => {
  if (!w.up) return;
  const tokens = w.app.get(TokenService);
  const suffix = Date.now().toString(36);
  for (const role of PLATFORM_ROLES) {
    const [a] = await platformDb().insert(platformAdmins).values({ name: `C2 ${role}`, email: `c2-${role}-${suffix}@test.local`, role, passwordHash: await hashPassword(`Pw-${role}-${suffix}`) })
      .returning({ id: platformAdmins.id, v: platformAdmins.tokenVersion });
    token[role] = await tokens.signAccess(a!.id, a!.v, 'platform');
  }
  const media = async (status: string) => ((await w.c1.db.execute(sql`insert into lrn_media (kind, status, title, mime, src_key, src_bytes, attempt, cdn_prefix)
    values ('video', ${status}, 'محاضرة', 'video/mp4', ${`src/t${w.c1.tenant.id}/x/${Math.random()}`}, 1000000, 1, null) returning id`)).rows[0] as { id: number }).id;
  mediaA = await media('processing');
  mediaB = await media('queued');
});

beforeEach(async () => {
  if (!w.up) return;
  await platformDb().execute(sql`delete from learning_jobs; delete from learning_workers; delete from learning_usage_daily; delete from platform_audit where action like 'learning.job.%'`);
  await w.c1.db.execute(sql`update lrn_media set status = case when id = ${mediaA} then 'processing' else 'queued' end, failure = null`);
});

describe.skipIf(!w.up)('«معالجة الفيديو»', () => {
  it('the workers, the job in hand, the queue with ETAs, the finished, the throughput, the API', async () => {
    const t = w.c1.tenant.id;
    await platformDb().execute(sql`insert into learning_workers (worker_id, version, last_seen_at, state, pause_reason, capacity) values
      ('vps1', '1.0.0', now(), 'paused', 'load', '{"freeDiskBytes": 20000000000, "memAvailBytes": 900000000, "load1": 1.2, "ffmpeg": "6.1.1"}'::jsonb),
      ('old', '0.9.0', now() - interval '10 minutes', 'working', null, null)`);
    await platformDb().execute(sql`insert into learning_jobs (tenant_id, media_id, status, lease_token, lease_until, worker_id, stage, rendition, progress, paused, pause_reason, duration_ms, src_bytes, active_sec, started_at, heartbeat_at)
      values (${t}, ${mediaA}, 'leased', gen_random_uuid(), now() + interval '10 minutes', 'vps1', 'encode', '720p', 0.4, true, 'load', 3600000, 2000000000, 1800, now() - interval '1 hour', now())`);
    await platformDb().execute(sql`insert into learning_jobs (tenant_id, media_id, status, src_bytes) values (${t}, ${mediaB}, 'queued', 900000000)`);
    await platformDb().execute(sql`insert into learning_jobs (tenant_id, media_id, status, duration_ms, active_sec, finished_at, last_error) values
      (${t}, 999001, 'done', 3600000, 7200, now() - interval '1 day', null), (${t}, 999002, 'failed', null, 60, now(), 'not_video: probe: not_video')`);
    const r = await consoleCall<LearningJobsResponse>('GET', LEARNING_PLATFORM_PATHS.jobs, 'support');
    expect(r.status).toBe(200);
    expect(r.body.workers).toEqual([
      expect.objectContaining({ workerId: 'old', state: 'offline' }),
      expect.objectContaining({ workerId: 'vps1', state: 'paused', pauseReason: 'load', capacity: { freeDiskBytes: 20e9, memAvailBytes: 9e8, load1: 1.2, ffmpeg: '6.1.1' } }),
    ]);
    expect(r.body.current).toEqual([expect.objectContaining({ mediaId: mediaA, stage: 'encode', rendition: '720p', progress: 0.4, paused: true, pauseReason: 'load', activeSec: 1800, tenant: expect.objectContaining({ id: t }) })]);
    expect(r.body.current[0]!.etaSec).toBeGreaterThan(0);
    expect(r.body.queue).toEqual([expect.objectContaining({ mediaId: mediaB, status: 'queued' })]);
    expect(r.body.queue[0]!.etaSec).toBeGreaterThan(r.body.current[0]!.etaSec!);
    expect(r.body.queueWaitSec).toBe(r.body.queue[0]!.etaSec);
    expect(r.body.finished.map((j) => [j.status, j.lastError])).toEqual([['failed', 'not_video: probe: not_video'], ['done', null]]);
    expect(r.body.throughput).toEqual({ lectureHoursPerDay: Math.round((1 / 7) * 100) / 100, days: 7 });
    expect(r.body.api.rssBytes).toBeGreaterThan(0);
    // a filter
    expect((await consoleCall<LearningJobsResponse>('GET', `${LEARNING_PLATFORM_PATHS.jobs}?status=failed`, 'owner')).body.finished).toHaveLength(1);
  });

  it('prioritize / cancel / retry: the media follows, the worker loses its lease, audited; 409 in a wrong state; the roles', async () => {
    const t = w.c1.tenant.id;
    const [queued] = await pq<{ id: number }>(sql`insert into learning_jobs (tenant_id, media_id, status, src_bytes) values (${t}, ${mediaB}, 'queued', 100) returning id::int`);
    const [leased] = await pq<{ id: number }>(sql`insert into learning_jobs (tenant_id, media_id, status, lease_token, lease_until, worker_id)
      values (${t}, ${mediaA}, 'leased', '00000000-0000-4000-8000-0000000000aa', now() + interval '5 minutes', 'vps1') returning id::int`);
    expect((await consoleCall('POST', LEARNING_PLATFORM_PATHS.jobAction(queued!.id, 'prioritize'), 'sales')).status).toBe(403);
    expect((await consoleCall('POST', LEARNING_PLATFORM_PATHS.jobAction(queued!.id, 'prioritize'), 'support')).body).toMatchObject({ priority: 1 });
    expect((await consoleCall('POST', LEARNING_PLATFORM_PATHS.jobAction(leased!.id, 'prioritize'), 'owner')).body).toMatchObject({ code: 'learning_job_state' });
    // cancel the leased one: the media failed, the worker's next call 409 lease_lost
    expect((await consoleCall('POST', LEARNING_PLATFORM_PATHS.jobAction(leased!.id, 'cancel'), 'owner')).body).toMatchObject({ status: 'cancelled' });
    expect(((await w.c1.db.execute(sql`select status, failure from lrn_media where id = ${mediaA}`)).rows[0])).toMatchObject({ status: 'failed', failure: 'encode' });
    const fw = new FakeWorker({ api: '', token: VIDEO_WORKER_TOKEN, transport: (method, path, headers, body) => raw(method, path, env().PLATFORM_HOST, headers, body) });
    expect((await fw.heartbeat({ id: leased!.id, leaseToken: '00000000-0000-4000-8000-0000000000aa' })).body).toMatchObject({ code: 'lease_lost' });
    // retry it: queued again, attempts reset, the media queued
    expect((await consoleCall('POST', LEARNING_PLATFORM_PATHS.jobAction(leased!.id, 'retry'), 'owner')).body).toMatchObject({ status: 'queued', attempt: 0 });
    expect(((await w.c1.db.execute(sql`select status from lrn_media where id = ${mediaA}`)).rows[0])).toMatchObject({ status: 'queued' });
    expect((await consoleCall('POST', LEARNING_PLATFORM_PATHS.jobAction(leased!.id, 'retry'), 'owner')).body).toMatchObject({ code: 'learning_job_state' });
    expect((await consoleCall('POST', LEARNING_PLATFORM_PATHS.jobAction(999_999, 'retry'), 'owner')).status).toBe(404);
    expect((await consoleCall('POST', `/api/platform/learning/jobs/${queued!.id}/explode`, 'owner')).status).toBe(422);
    const audit = await pq<{ action: string; tenant_id: number }>(sql`select action, tenant_id from platform_audit where action like 'learning.job.%' order by id`);
    expect(audit).toEqual([{ action: 'learning.job.prioritize', tenant_id: t }, { action: 'learning.job.cancel', tenant_id: t }, { action: 'learning.job.retry', tenant_id: t }]);
    for (const role of ['content'] as const) expect((await consoleCall('GET', LEARNING_PLATFORM_PATHS.jobs, role)).status).toBe(403);
  });
});

describe.skipIf(!w.up)('«استهلاك التعلّم»', () => {
  it('per center and month against its limits; the CSV (BOM, formula-safe); the roles', async () => {
    const t = w.c1.tenant.id;
    await platformDb().execute(sql`insert into learning_usage_daily (tenant_id, day, storage_bytes, egress_bytes, play_seconds, sessions, uploaded_bytes, transcode_seconds) values
      (${t}, '2026-09-30', 1, 999, 1, 1, 1, 1),
      (${t}, '2026-10-01', 5000, 1000, 3600, 2, 100, 600), (${t}, '2026-10-15', 7000, 2000, 7200, 3, 200, 60), (${t}, '2026-11-01', 9, 9, 9, 9, 9, 9)`);
    const r = await consoleCall<LearningUsageResponse>('GET', `${LEARNING_PLATFORM_PATHS.usage}?month=2026-10`, 'accounting');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      month: '2026-10', estimated: true,
      rows: [{
        tenant: { id: t, slug: w.c1.tenant.slug, name: w.c1.tenant.nameAr }, storageBytes: 7000, storageLimit: 5 * 1024 ** 3, egressBytes: 3000, bandwidthLimit: 100 * 1024 ** 3,
        playSeconds: 10_800, sessions: 5, uploadedBytes: 300, transcodeSeconds: 660, transcodeLimitMinutes: 1200,
      }],
    });
    expect((await consoleCall('GET', `${LEARNING_PLATFORM_PATHS.usage}?month=2026-13`, 'owner')).status).toBe(422);
    const csv = await w.call('GET', `${LEARNING_PLATFORM_PATHS.usageCsv}?month=2026-10`, { host: env().PLATFORM_HOST, token: token.owner });
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/^text\/csv/);
    expect(csv.headers['content-disposition']).toBe('attachment; filename="learning-usage-2026-10.csv"');
    expect(csv.text.startsWith('﻿center,slug,storage_bytes')).toBe(true);
    expect(csv.text).toContain(`${w.c1.tenant.nameAr},${w.c1.tenant.slug},7000,5368709120,3000,107374182400,3,5,300,11,1200`);
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('مركز, النور')).toBe('"مركز, النور"');
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2027-01-01' });
    expect((await consoleCall('GET', LEARNING_PLATFORM_PATHS.usage, 'content')).status).toBe(403);
  });
});
