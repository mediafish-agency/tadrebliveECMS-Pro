/**
 * The worker's own copy of protocol v1 (zero runtime dependencies) against the API's side, `@ecms/shared`'s
 * worker-protocol.ts (the contract's truth): paths, version header, limits, failure codes, upload paths, and the
 * answers the worker accepts. Every request body the worker sends is validated by the shared zod schemas in
 * test/job.spec.ts (the fake API refuses anything else). Plus the env's rules (config.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  ClaimedJobSchema, LRN_MEDIA_FAILURES, LRN_RENDITIONS, WORKER_HEADER, WORKER_HEADER_RE, WORKER_LIMITS, WORKER_PATHS, WORKER_PROTOCOL,
  WORKER_UPLOAD_PATH_RE, WorkerConfigSchema, WorkerHeartbeatSchema,
} from '@ecms/shared';
import { activeChunk } from '../src/job.js';
import { DEFAULT_THRESHOLDS, EnvError, readEnv } from '../src/config.js';
import {
  FAILURES, LIMITS, PATHS, PROTOCOL, RENDITIONS, UPLOAD_PATH_RE, WORKER_HEADER as MY_HEADER, WORKER_VERSION, isClaimedJob, isWorkerConfig,
} from '../src/protocol.js';

const TOKEN = 'A'.repeat(43);

describe('the protocol copy = @ecms/shared worker-protocol.ts', () => {
  it('paths, header, version, renditions, failure codes, limits', () => {
    expect(PATHS.config).toBe(WORKER_PATHS.config);
    expect(PATHS.claim).toBe(WORKER_PATHS.claim);
    for (const k of ['heartbeat', 'probe', 'keys', 'uploadUrls', 'rendition', 'complete', 'fail'] as const) expect(PATHS[k](42), k).toBe(WORKER_PATHS[k](42));
    expect(MY_HEADER.toLowerCase()).toBe(WORKER_HEADER);
    expect(PROTOCOL).toBe(WORKER_PROTOCOL);
    expect(Number(WORKER_VERSION.split('.')[0])).toBe(WORKER_PROTOCOL);
    expect(WORKER_HEADER_RE.test(`vps1/${WORKER_VERSION}`)).toBe(true);
    expect(`vps1/${WORKER_VERSION}`.length).toBeLessThanOrEqual(53);
    expect(WORKER_VERSION.length).toBeLessThanOrEqual(20); // learning_workers.version
    expect([...RENDITIONS]).toEqual([...LRN_RENDITIONS]);
    expect([...FAILURES]).toEqual([...LRN_MEDIA_FAILURES]);
    expect(UPLOAD_PATH_RE.source).toBe(WORKER_UPLOAD_PATH_RE.source);
    expect(LIMITS.heartbeatSec).toBe(WORKER_LIMITS.heartbeatSec);
    expect(LIMITS.configEverySec).toBe(WORKER_LIMITS.configEverySec);
    expect(LIMITS.srcUrlTtlSec).toBe(WORKER_LIMITS.srcUrlTtlSec);
    expect(LIMITS.uploadUrlsMax).toBe(WORKER_LIMITS.uploadUrlsMax);
    expect(LIMITS.failDetailMax).toBe(WORKER_LIMITS.failDetailMax);
  });

  const config = { paused: false, offPeak: { from: '23:00', to: '08:00', tz: 'Africa/Cairo' }, dayDuty: 0.5, minFreeDiskBytes: 8 * 1024 ** 3, maxSourceBytes: 4 * 1024 ** 3, api: { p95Ms: 42, rssBytes: 1e8, memMaxBytes: 6.8e8, psiMemSome10: 0 } };
  const job = {
    id: 7, leaseToken: '3f1c2a4e-9b8d-4c7e-a1f2-0123456789ab', leaseSec: 600, kind: 'transcode', attempt: 1, src: { url: 'https://fra1.digitaloceanspaces.com/b/src/t1/9/x?X-Amz-Signature=1', bytes: 123 },
    limits: { maxDurationMs: 4 * 3600_000 }, ladderPlan: ['720p', '480p', '360p'], segmentSec: 6, gopSec: 2, keyGroupSegments: 10, out: { prefix: `lrn/v/${'a'.repeat(32)}/a1` },
  };

  it('a config the API sends is one the worker takes; a malformed one is not', () => {
    expect(WorkerConfigSchema.parse(config)).toBeTruthy();
    expect(isWorkerConfig(config)).toBe(true);
    expect(isWorkerConfig({ ...config, dayDuty: 2 })).toBe(false);
    expect(isWorkerConfig({ ...config, offPeak: { from: '25:00', to: '08:00', tz: 'Africa/Cairo' } })).toBe(false);
    expect(isWorkerConfig({ ...config, api: undefined })).toBe(false);
    expect(isWorkerConfig(null)).toBe(false);
  });

  it('a claimed job the API sends is one the worker runs; a malformed one is never started', () => {
    expect(ClaimedJobSchema.parse(job)).toBeTruthy();
    expect(isClaimedJob(job)).toBe(true);
    expect(isClaimedJob({ ...job, out: { prefix: '../etc' } })).toBe(false);
    expect(isClaimedJob({ ...job, ladderPlan: ['4k'] })).toBe(false);
    expect(isClaimedJob({ ...job, segmentSec: 4 })).toBe(false);
    expect(isClaimedJob({ ...job, leaseToken: 'x' })).toBe(false);
    expect(isClaimedJob({ ...job, src: { url: 1, bytes: 1 } })).toBe(false);
  });
});

describe('the heartbeat\'s activeSec (a per-beat delta of active time)', () => {
  it('what the API has not been told, in tenths, at most 600 a beat (the rest carried), never negative; schema-valid', () => {
    expect(activeChunk(12_345, 0)).toEqual({ sec: 12.3, reportedMs: 12_300 });
    // the remaining 45 ms ride on the next beat
    expect(activeChunk(42_000, 12_300)).toEqual({ sec: 29.7, reportedMs: 42_000 });
    expect(activeChunk(42_000, 42_000)).toEqual({ sec: 0, reportedMs: 42_000 });
    // a long gap (the API down for 15 minutes while the job ran): 600 now, the rest next time
    const a = activeChunk(900_000, 0);
    expect(a).toEqual({ sec: 600, reportedMs: 600_000 });
    expect(activeChunk(900_000, a.reportedMs)).toEqual({ sec: 300, reportedMs: 900_000 });
    expect(activeChunk(1_000, 5_000).sec).toBe(0);
    for (const sec of [0, 12.3, 600]) expect(WorkerHeartbeatSchema.safeParse({ leaseToken: '3f1c2a4e-9b8d-4c7e-a1f2-0123456789ab', stage: 'encode', progress: 0.5, paused: false, activeSec: sec }).success).toBe(true);
  });
});

describe('the env (/etc/ecms/transcode.env)', () => {
  const base = { ECMS_API_URL: 'https://admin.ecms.tadreb.live', WORKER_ID: 'vps1', WORKER_TOKEN: TOKEN };

  it('the production values, with every default', () => {
    const e = readEnv({ ...base, LEARN_S3_ENDPOINT: 'https://fra1.digitaloceanspaces.com' });
    expect(e).toMatchObject({
      workerId: 'vps1', s3Host: 'fra1.digitaloceanspaces.com', workDir: '/var/lib/ecms-transcode/work', runDir: '/run/ecms-transcode', flagDir: '/run/ecms-transcode-flags',
      ffmpeg: '/usr/bin/ffmpeg', ffprobe: '/usr/bin/ffprobe', threads: 1, quotaCores: 1, dayDutyMax: 0.5, minFreeDiskBytes: 8 * 1024 ** 3,
      offPeak: { from: '23:00', to: '08:00', tz: 'Africa/Cairo' }, pauseUnits: ['ecms-backup.service'], putsInFlight: 4, guards: DEFAULT_THRESHOLDS,
    });
    expect(e.apiUrl.origin).toBe('https://admin.ecms.tadreb.live');
  });

  it('refused, naming the key and never the value', () => {
    const bad: [Record<string, string>, RegExp][] = [
      [{ ECMS_API_URL: '' }, /ECMS_API_URL is required/],
      [{ ECMS_API_URL: 'http://admin.ecms.tadreb.live' }, /https/],
      [{ ECMS_API_URL: 'https://admin.ecms.tadreb.live/api' }, /origin/],
      [{ WORKER_ID: 'VPS 1' }, /WORKER_ID/],
      [{ WORKER_TOKEN: 'short' }, /WORKER_TOKEN must be/],
      [{ LEARN_S3_ENDPOINT: 'http://fra1.digitaloceanspaces.com' }, /LEARN_S3_ENDPOINT must be https/],
      [{ TRANSCODE_DAY_DUTY: '2' }, /TRANSCODE_DAY_DUTY/],
      [{ TRANSCODE_LOAD_PAUSE: '1', TRANSCODE_LOAD_RESUME: '2' }, /calm side/],
      [{ TRANSCODE_OFF_PEAK_FROM: '7pm' }, /HH:MM/],
    ];
    for (const [over, re] of bad) {
      let err: unknown;
      try {
        readEnv({ ...base, ...over });
      } catch (e) {
        err = e;
      }
      expect(err, JSON.stringify(over)).toBeInstanceOf(EnvError);
      expect((err as Error).message).toMatch(re);
      expect((err as Error).message).not.toContain(TOKEN);
    }
  });

  it('http on a loopback host only (local runs); tunables in their units', () => {
    expect(readEnv({ ...base, ECMS_API_URL: 'http://admin.ecms.localhost:4662' }).apiUrl.port).toBe('4662');
    expect(readEnv({ ...base, ECMS_API_URL: 'http://127.0.0.1:3462' }).apiUrl.hostname).toBe('127.0.0.1');
    const e = readEnv({ ...base, TRANSCODE_DAY_DUTY: '0', TRANSCODE_MEM_AVAIL_PAUSE_MB: '300', TRANSCODE_MEM_AVAIL_RESUME_MB: '400', TRANSCODE_RESUME_AFTER_SEC: '60', TRANSCODE_PAUSE_UNITS: 'ecms-backup.service, bad unit, x.timer' });
    expect(e.dayDutyMax).toBe(0);
    expect(e.guards.memAvailPauseBytes).toBe(300 * 1024 ** 2);
    expect(e.guards.resumeAfterMs).toBe(60_000);
    expect(e.pauseUnits).toEqual(['ecms-backup.service']);
  });
});
