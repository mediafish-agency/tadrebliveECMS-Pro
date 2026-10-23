/**
 * The worker end to end against a fake API (test/fake-api.ts: the protocol's zod schemas on every body) with the real
 * ffmpeg on a generated 66-second 854 × 480 lecture (docs/PHASE9-LMS-PLAN.md §5.1, §5.5, §5.6, §11.5):
 *   - a full job: keys stored before any segment, every segment encrypted as the player decrypts it (the decrypted
 *     rendition plays: ffprobe reads it), the rendition bodies, the poster, complete; each clear segment deleted once
 *     uploaded, the source gone before the last rendition's upload, the work directory gone; no token, no key, no
 *     signature in any log line;
 *   - the pause flag: ffmpeg's process group stopped (state T) within 2 s, state.json «paused», resumed when it goes;
 *   - cancel, a lost lease, worker.stop(): ffmpeg gone, the work directory gone, nothing reported;
 *   - the API down mid-job: the job pauses (api_down) and finishes once it is back;
 *   - refusals: the API's probe reject, a file that is not a video, a source URL on another host, a corrupt download;
 *   - the process: SIGTERM mid-encode → exit 0, state «stopped», no ffmpeg left, the work directory empty; a crash
 *     (SIGKILL) leaves files that the next start removes.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createDecipheriv, createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bench, parseBenchArgs } from '../src/bench.js';
import { readEnv, type WorkerEnv } from '../src/config.js';
import { segmentIv } from '../src/crypt.js';
import { makeLogger } from '../src/log.js';
import { readFlags } from '../src/readings.js';
import { Worker } from '../src/worker.js';
import { FakeApi, TOKEN } from './fake-api.js';

const FFMPEG = spawnSync('sh', ['-c', 'command -v ffmpeg'], { encoding: 'utf8' }).stdout.trim();
const FFPROBE = spawnSync('sh', ['-c', 'command -v ffprobe'], { encoding: 'utf8' }).stdout.trim();
const APP = resolve(__dirname, '..');
const tmp = mkdtempSync(join(tmpdir(), 'ecms-transcode-job-'));
const work = join(tmp, 'work');
const run = join(tmp, 'run');
let source = Buffer.alloc(0);
const api = new FakeApi();
let lines: string[] = [];
let jobId = 100;

const procState = (pid: number): string | null => {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return s.slice(s.lastIndexOf(')') + 2, s.lastIndexOf(')') + 3);
  } catch {
    return null;
  }
};
const ffmpegs = (): number[] => readdirSync('/proc').filter((d) => /^\d+$/.test(d)).map(Number).filter((pid) => {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(work);
  } catch {
    return false;
  }
});
const until = async (what: string, f: () => boolean, ms = 30_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

function env(over: Record<string, string> = {}): WorkerEnv {
  return readEnv({
    ECMS_API_URL: api.url, WORKER_ID: 'test1', WORKER_TOKEN: TOKEN, TRANSCODE_WORK_DIR: work, TRANSCODE_RUN_DIR: run, TRANSCODE_FLAG_DIR: run,
    TRANSCODE_MIN_FREE_DISK_GB: '1', FFMPEG_BIN: FFMPEG, FFPROBE_BIN: FFPROBE, TRANSCODE_PAUSE_UNITS: '', ...over,
  });
}

/** A worker with calm machine readings (this machine's load is not the VPS's) but the real flags and disk. */
function worker(over: Record<string, string> = {}): Worker {
  const e = env(over);
  return new Worker({
    env: e, log: makeLogger((l) => lines.push(l)), ffmpegVersion: '6.1.1', cgroupDir: null, tickMs: 100, claimEveryMs: 200, configEveryMs: 1000, heartbeatMs: 500,
    readings: async (_pids, _full, now) => ({
      at: now, load1: 0.1, ownRunnable: 0, cpuSome10: 0, memSome10: 0, memAvailBytes: 8 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3,
      ...(await readFlags({ procRoot: '/proc', cgroupRoot: '/sys/fs/cgroup', workDir: e.workDir, flagDir: e.flagDir, pauseUnits: [], quotaCores: 1 }, now)),
    }),
  });
}

/** Runs `w` until `done()` (or the timeout), then stops it. */
async function drive(w: Worker, done: () => boolean, ms = 90_000): Promise<void> {
  const loop = w.run();
  try {
    await until('the job', done, ms);
  } finally {
    await w.stop('test');
    await loop;
  }
}

const decrypt = (enc: Buffer, key: Buffer, n: number): Buffer => {
  const d = createDecipheriv('aes-128-cbc', key, segmentIv(n));
  return Buffer.concat([d.update(enc), d.final()]);
};

beforeAll(async () => {
  mkdirSync(work, { recursive: true });
  mkdirSync(run, { recursive: true });
  await api.start();
  if (!FFMPEG) return;
  const src = join(tmp, 'lecture.mp4');
  const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=854x480:r=25:d=66', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:d=66',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', src]);
  expect(r.status, String(r.stderr)).toBe(0);
  source = readFileSync(src);
}, 120_000);

afterAll(async () => {
  await api.stop();
  rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  api.reset();
  api.src = source;
  lines = [];
  rmSync(join(run, 'pause'), { force: true });
});

describe.skipIf(!FFMPEG || !FFPROBE)('a job against the fake API, with the real ffmpeg', { timeout: 180_000 }, () => {
  it('end to end: keys first, every segment encrypted and playable, the bodies, the poster, complete — then nothing left, nothing secret logged', async () => {
    const job = api.enqueue({ id: ++jobId });
    const dir = join(work, `job-${job.id}`);
    const seen = { srcAtLastRendition: true, clearLeftAtPost: -1 };
    api.onPut = (p) => {
      if (p.startsWith('360p/')) seen.srcAtLastRendition &&= existsSync(join(dir, 'src'));
    };
    api.onRendition = (r) => {
      seen.clearLeftAtPost = Math.max(seen.clearLeftAtPost, readdirSync(join(dir, r.name)).filter((f) => f.endsWith('.m4s')).length);
    };
    const w = worker();
    await drive(w, () => api.completes.length > 0 || api.fails.length > 0);
    expect(api.schemaErrors).toEqual([]);
    expect(api.fails).toEqual([]);
    expect(w.outcomes).toEqual([{ id: job.id, outcome: 'done' }]);
    expect([...api.agents]).toEqual(['test1/1.0.0']);

    // the probe: the coded size, 25 fps, H.264 + AAC
    expect(api.probes).toEqual([{ leaseToken: job.leaseToken, durationMs: expect.any(Number), width: 854, height: 480, fps: 25, rotation: 0, vCodec: 'h264', aCodec: 'aac', hasAudio: true }]);
    // keys: ceil(66 s / 60 s) = 2 groups, sealed before ANY segment went to the bucket
    expect(api.keys!.map((k) => k.no)).toEqual([0, 1]);
    const keys = api.keys!.map((k) => Buffer.from(k.key, 'base64'));
    expect(Math.min(...api.puts.map((p) => p.at))).toBeGreaterThanOrEqual(api.keysAt!);

    // largest first; per rendition: init + 11 segments (6 s each, the last 6), the bodies as the API needs them
    expect(api.renditions.map((r) => r.name)).toEqual(['480p', '360p']);
    for (const r of api.renditions) {
      expect(r).toMatchObject({ leaseToken: job.leaseToken, frameRate: 25, codecs: r.name === '480p' ? 'avc1.64001f,mp4a.40.2' : 'avc1.64001e,mp4a.40.2' });
      expect(r.resolution).toBe(r.name === '480p' ? '854x480' : '640x360');
      expect(r.segments.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
      expect(r.segments.reduce((t, s) => t + s.dur, 0)).toBeCloseTo(66, 0);
      expect(r.avgBandwidth).toBeGreaterThan(0);
      expect(r.bandwidth).toBeGreaterThanOrEqual(r.avgBandwidth);
      const init = api.objects.get(`${r.name}/init.mp4`)!;
      expect(init.length).toBe(r.init.bytes);
      const parts = [init];
      for (const s of r.segments) {
        const enc = api.objects.get(`${r.name}/${String(s.n).padStart(5, '0')}.m4s`)!;
        expect(enc.length).toBe(s.bytes);
        expect(createHash('md5').update(enc).digest('hex')).toBe(s.md5);
        expect(enc.length % 16).toBe(0);
        // never clear: the fMP4 box header of a clear segment ('styp' / 'moof') is not there
        expect(enc.subarray(4, 8).toString('latin1')).not.toMatch(/styp|moof/);
        parts.push(decrypt(enc, keys[Math.floor((s.n - 1) / 10)]!, s.n));
      }
      const file = join(tmp, `${r.name}.mp4`);
      writeFileSync(file, Buffer.concat(parts));
      const p = spawnSync(FFPROBE, ['-v', 'error', '-show_entries', 'stream=codec_name,width,height:format=duration', '-of', 'json', file], { encoding: 'utf8' });
      const info = JSON.parse(p.stdout) as { streams: { codec_name: string; width?: number; height?: number }[]; format: { duration: string } };
      expect(info.streams.map((s) => s.codec_name).sort()).toEqual(['aac', 'h264']);
      expect(`${info.streams.find((s) => s.width)!.width}x${info.streams.find((s) => s.width)!.height}`).toBe(r.resolution);
      expect(Number(info.format.duration)).toBeCloseTo(66, 0);
      // the presigned PUTs carried the signed headers
      expect(api.puts.find((x) => x.path === `${r.name}/00001.m4s`)!.headers).toMatchObject({ 'x-amz-acl': 'public-read', 'content-type': 'video/mp4' });
    }
    // the poster: a JPEG, 640 wide at most
    const poster = api.objects.get('poster.jpg')!;
    expect(poster.subarray(0, 3).toString('hex')).toBe('ffd8ff');
    expect(api.completes).toEqual([{ leaseToken: job.leaseToken, poster: { bytes: poster.length } }]);

    // disk: each clear segment deleted once uploaded, the source gone before the last rendition went up, nothing left
    expect(seen.clearLeftAtPost).toBe(0);
    expect(seen.srcAtLastRendition).toBe(false);
    expect(readdirSync(work)).toEqual([]);
    // heartbeats: stages in order, progress rising to the end
    const stages = [...new Set(api.heartbeats.map((h) => h.stage))];
    expect(stages[0]).toBe('download');
    expect(stages).toContain('encode');
    // activeSec: a delta every beat (0–600), the last one just before complete; together the job's active time
    expect(api.heartbeats.every((h) => typeof h.activeSec === 'number' && h.activeSec >= 0 && h.activeSec <= 600)).toBe(true);
    expect(api.heartbeats.at(-1)!.stage).toBe('complete');
    const done = JSON.parse(lines.find((l) => l.includes('"job done"'))!) as { activeSec: number };
    const sum = api.heartbeats.reduce((t, h) => t + h.activeSec!, 0);
    expect(Math.abs(sum - done.activeSec)).toBeLessThanOrEqual(1);
    expect(sum).toBeGreaterThan(1);
    // nothing secret in the logs: the token, a key (base64 or hex), a signature
    const all = lines.join('\n');
    expect(all).not.toContain(TOKEN);
    for (const k of keys) {
      expect(all).not.toContain(k.toString('base64'));
      expect(all).not.toContain(k.toString('hex'));
    }
    expect(all).not.toMatch(/X-Amz-Signature/i);
    expect(lines.map((l) => JSON.parse(l).msg)).toEqual(expect.arrayContaining(['worker started', 'job started', 'rendition uploaded', 'job done']));
  });

  it('the pause flag (deploy.sh): ffmpeg\'s group stopped within 2 s, state.json «paused», the heartbeat says so; gone → resumed', async () => {
    const job = api.enqueue({ id: ++jobId, ladderPlan: ['360p'] });
    let pid = 0;
    api.onKeys = () => writeFileSync(join(run, 'pause'), '');
    const w = worker();
    const loop = w.run();
    try {
      await until('the encode spawned', () => (pid = w.job?.childPids()[0] ?? 0) > 0 && w.job?.stage === 'encode');
      await until('ffmpeg stopped', () => procState(pid) === 'T', 2000);
      const state = JSON.parse(readFileSync(join(run, 'state.json'), 'utf8'));
      expect(state).toMatchObject({ state: 'paused', job: job.id, stage: 'encode', pauseReason: 'deploy' });
      await new Promise((r) => setTimeout(r, 1500));
      expect(procState(pid)).toBe('T');
      await until('a paused heartbeat', () => api.heartbeats.some((h) => h.paused && h.pauseReason === 'deploy'), 5000);
      // a beat whose whole interval was paused reports (almost) no active time
      const before = api.heartbeats.length;
      await until('another paused heartbeat', () => api.heartbeats.length > before, 5000);
      expect(api.heartbeats.at(-1)).toMatchObject({ paused: true });
      expect(api.heartbeats.at(-1)!.activeSec).toBeLessThan(0.3);
      rmSync(join(run, 'pause'));
      await until('ffmpeg running again', () => procState(pid) !== 'T', 2000);
      await until('complete', () => api.completes.length > 0, 60_000);
    } finally {
      await w.stop('test');
      await loop;
    }
    expect(JSON.parse(readFileSync(join(run, 'state.json'), 'utf8')).state).toBe('stopped');
    expect(api.fails).toEqual([]);
    expect(lines.some((l) => l.includes('"job paused"') && l.includes('"deploy"'))).toBe(true);
  });

  for (const [what, answer] of [['cancel (the media was deleted)', { status: 200, body: { leaseSec: 600, cancel: true } }], ['a lost lease (409 lease_lost)', { status: 409, body: { code: 'lease_lost' } }]] as const) {
    it(`${what} mid-encode: ffmpeg killed, the work directory removed, nothing reported`, async () => {
      api.enqueue({ id: ++jobId });
      let pid = 0;
      api.onHeartbeat = (hb) => (hb.stage === 'encode' ? answer : null);
      const w = worker();
      const loop = w.run();
      try {
        await until('the encode', () => (pid = w.job?.childPids()[0] ?? pid) > 0 && w.job?.stage === 'encode');
        await until('the job dropped', () => w.outcomes.length > 0, 10_000);
      } finally {
        await w.stop('test');
        await loop;
      }
      expect(w.outcomes[0]!.outcome).toBe('dropped');
      expect(procState(pid)).toBeNull();
      expect(readdirSync(work)).toEqual([]);
      expect(api.completes).toEqual([]);
      expect(api.fails).toEqual([]);
    });
  }

  it('worker.stop() mid-encode (SIGTERM\'s path): ffmpeg gone, the work directory gone, the job left to its lease', async () => {
    api.enqueue({ id: ++jobId });
    const w = worker();
    const loop = w.run();
    let pid = 0;
    await until('the encode', () => (pid = w.job?.childPids()[0] ?? 0) > 0);
    await w.stop('SIGTERM');
    await loop;
    expect(procState(pid)).toBeNull();
    expect(readdirSync(work)).toEqual([]);
    expect(api.fails).toEqual([]);
  });

  it('the API down mid-job (a deploy): the job pauses (api_down) and finishes once the API answers again', async () => {
    api.enqueue({ id: ++jobId, ladderPlan: ['360p'] });
    api.onKeys = () => {
      api.down = true;
      setTimeout(() => (api.down = false), 2500);
    };
    const w = worker();
    await drive(w, () => api.completes.length > 0 || api.fails.length > 0);
    expect(api.fails).toEqual([]);
    expect(api.completes).toHaveLength(1);
    expect(lines.some((l) => l.includes('"job paused"') && l.includes('"api_down"'))).toBe(true);
  });

  it('refusals: the API\'s probe reject (permanent), not a video, a source host the worker refuses, a corrupt download', async () => {
    // the API rejects the probe (it has failed the job and the media already): cleaned up, nothing reported
    let job = api.enqueue({ id: ++jobId });
    api.onProbe = () => ({ status: 422, body: { code: 'worker_probe_rejected', details: { reject: 'too_long' } } });
    let w = worker();
    await drive(w, () => w.outcomes.length > 0);
    expect(w.outcomes).toEqual([{ id: job.id, outcome: 'dropped' }]);
    expect(api.fails).toEqual([]);
    expect(readdirSync(work)).toEqual([]);

    // 503 learn_key_store (the API has no KEK): an answer, not an outage — failed key_store, retryable
    api.reset();
    api.src = source;
    job = api.enqueue({ id: ++jobId, ladderPlan: ['360p'] });
    api.onKeysAnswer = () => ({ status: 503, body: { code: 'learn_key_store' } });
    await drive(worker(), () => api.fails.length > 0);
    expect(api.fails).toEqual([{ leaseToken: job.leaseToken, code: 'key_store', retryable: true, detail: expect.any(String) }]);
    expect(api.puts).toEqual([]);

    // not a video: ffprobe refuses it
    w = worker();
    api.reset();
    api.src = Buffer.from('this is not a video at all, only text'.repeat(100));
    job = api.enqueue({ id: ++jobId });
    await drive(worker(), () => api.fails.length > 0);
    expect(api.fails[0]).toMatchObject({ code: 'not_video', retryable: false });
    expect(api.fails[0]!.detail).not.toMatch(/\/tmp\/|https?:/);

    // the source URL names another host (SSRF): never fetched
    api.reset();
    api.src = source;
    api.srcOrigin = 'http://127.0.0.2:9';
    job = api.enqueue({ id: ++jobId });
    await drive(worker(), () => api.fails.length > 0);
    expect(api.fails[0]).toMatchObject({ code: 'upload', retryable: false });

    // a download whose MD5 differs from its ETag: retried from zero, then failed (retryable)
    api.reset();
    api.src = source;
    api.srcEtag = '0'.repeat(32);
    job = api.enqueue({ id: ++jobId });
    await drive(worker(), () => api.fails.length > 0);
    expect(api.fails[0]).toMatchObject({ code: 'upload', retryable: true });
    expect(readdirSync(work)).toEqual([]);
    expect(api.schemaErrors).toEqual([]);
  });
});

describe.skipIf(!FFMPEG || !FFPROBE)('bench: the job\'s own commands measured', { timeout: 180_000 }, () => {
  it('on a given source: per rendition wall / CPU / fps / peak RSS / segments, the ETA and the daily capacity; nothing left behind', async () => {
    const src = join(tmp, 'bench-src.mp4');
    writeFileSync(src, source);
    const said: string[] = [];
    const o = parseBenchArgs(['--source', src, '--renditions', '360p,480p', '--day-duty', '0.5'], { TRANSCODE_WORK_DIR: work, FFMPEG_BIN: FFMPEG, FFPROBE_BIN: FFPROBE });
    expect(o).toMatchObject({ source: src, renditions: ['480p', '360p'], threads: 1, dayDuty: 0.5, nightHours: 9, keep: false, api: false });
    const r = await bench(o, (x) => said.push(x));
    expect(r.results.map((x) => [x.rendition, x.exit, x.segments])).toEqual([['480p', 0, 11], ['360p', 0, 11]]);
    for (const x of r.results) {
      expect(x.wallSec).toBeGreaterThanOrEqual(0);
      expect(x.fps).toBeGreaterThan(0);
      expect(x.peakRssMb).toBeGreaterThan(10);
    }
    expect(r.summary).toMatchObject({ sourceMin: 1.1, oomKills: 0, dayDuty: 0.5, threads: 1 });
    expect(Number(r.summary['lectureHoursPerDay'])).toBeGreaterThan(0);
    expect(said.at(-1)).toMatch(/^BENCH \{/);
    expect(existsSync(src)).toBe(true); // a given source is never deleted
    expect(readdirSync(work)).toEqual([]);
    expect(() => parseBenchArgs(['--renditions', '4k'], {})).toThrow('--renditions');
    expect(() => parseBenchArgs(['--minutes', '0'], {})).toThrow('--minutes');
  });
});

describe.skipIf(!FFMPEG || !FFPROBE)('the process (dist/main.js): signals and crashes', { timeout: 180_000 }, () => {
  beforeAll(() => {
    const r = spawnSync(process.execPath, [resolve(APP, '../../node_modules/typescript/bin/tsc'), '-p', join(APP, 'tsconfig.build.json')], { encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
  }, 120_000);

  const start = () => spawn(process.execPath, ['--max-old-space-size=128', join(APP, 'dist/main.js')], {
    env: {
      PATH: process.env['PATH'], ECMS_API_URL: api.url, WORKER_ID: 'proc1', WORKER_TOKEN: TOKEN, TRANSCODE_WORK_DIR: work, TRANSCODE_RUN_DIR: run, TRANSCODE_FLAG_DIR: run,
      TRANSCODE_MIN_FREE_DISK_GB: '1', FFMPEG_BIN: FFMPEG, FFPROBE_BIN: FFPROBE, TRANSCODE_PAUSE_UNITS: '',
      // this machine is busy: guard thresholds out of reach, the off-peak window all day (from the fake config)
      TRANSCODE_LOAD_PAUSE: '64', TRANSCODE_LOAD_RESUME: '63', TRANSCODE_CPU_PSI_PAUSE: '100', TRANSCODE_CPU_PSI_RESUME: '99',
      TRANSCODE_MEM_AVAIL_PAUSE_MB: '16', TRANSCODE_MEM_AVAIL_RESUME_MB: '16', TRANSCODE_MEM_PSI_PAUSE: '100', TRANSCODE_MEM_PSI_RESUME: '99',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  it('SIGTERM mid-encode: exit 0, ffmpeg gone, the work directory empty, state.json «stopped»', async () => {
    api.enqueue({ id: ++jobId });
    const p = start();
    let out = '';
    p.stdout.on('data', (c: Buffer) => (out += c.toString()));
    p.stderr.on('data', (c: Buffer) => (out += c.toString()));
    await until('ffmpeg encoding', () => ffmpegs().some((pid) => readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('libx264')), 60_000);
    const children = ffmpegs();
    p.kill('SIGTERM');
    const code = await new Promise<number | null>((ok) => p.on('close', ok));
    expect(code, out).toBe(0);
    await until('no ffmpeg left', () => children.every((pid) => procState(pid) === null || procState(pid) === 'Z'), 6000);
    expect(readdirSync(work)).toEqual([]);
    expect(JSON.parse(readFileSync(join(run, 'state.json'), 'utf8'))).toMatchObject({ state: 'stopped', job: null });
    expect(out).toContain('"shutting down"');
    expect(out).not.toContain(TOKEN);
  });

  it('security review #8c: the token from standard input (the unit\'s StandardInput=file:) — in neither environment; ffmpeg / ffprobe cannot open the worker\'s memory', async () => {
    const evidence = join(tmp, 'evidence');
    mkdirSync(evidence, { recursive: true });
    // ffprobe as a decoder exploit would act: the worker's environment and memory, then the real probe
    const spy = join(tmp, 'ffprobe-spy');
    writeFileSync(spy, `#!/bin/sh
case " $* " in *" -version "*) exec ${FFPROBE} "$@" ;; esac
tr '\\0' '\\n' < /proc/$PPID/environ > ${evidence}/parent-environ 2>&1
tr '\\0' '\\n' < /proc/$$/environ > ${evidence}/own-environ 2>&1
if head -c 64 /proc/$PPID/mem > /dev/null 2> ${evidence}/mem-error; then echo read > ${evidence}/mem; else echo refused > ${evidence}/mem; fi
exec ${FFPROBE} "$@"
`);
    chmodSync(spy, 0o755);
    api.enqueue({ id: ++jobId, ladderPlan: ['360p'] });
    const p = spawn(process.execPath, ['--max-old-space-size=128', join(APP, 'dist/main.js')], {
      env: {
        PATH: process.env['PATH'], ECMS_API_URL: api.url, WORKER_ID: 'stdin1', TRANSCODE_TOKEN_STDIN: '1', TRANSCODE_WORK_DIR: work, TRANSCODE_RUN_DIR: run, TRANSCODE_FLAG_DIR: run,
        TRANSCODE_MIN_FREE_DISK_GB: '1', FFMPEG_BIN: FFMPEG, FFPROBE_BIN: spy, TRANSCODE_PAUSE_UNITS: '',
        TRANSCODE_LOAD_PAUSE: '64', TRANSCODE_LOAD_RESUME: '63', TRANSCODE_CPU_PSI_PAUSE: '100', TRANSCODE_CPU_PSI_RESUME: '99',
        TRANSCODE_MEM_AVAIL_PAUSE_MB: '16', TRANSCODE_MEM_AVAIL_RESUME_MB: '16', TRANSCODE_MEM_PSI_PAUSE: '100', TRANSCODE_MEM_PSI_RESUME: '99',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    p.stdin!.end(`${TOKEN}\n`);
    let out = '';
    p.stdout.on('data', (c: Buffer) => (out += c.toString()));
    p.stderr.on('data', (c: Buffer) => (out += c.toString()));
    try {
      await until('the probe ran', () => existsSync(join(evidence, 'mem')), 60_000);
      await until('the encode', () => ffmpegs().some((pid) => readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('libx264')), 60_000);
      // the API took the token (the claim and the probe went through)
      expect(api.probes.length, out).toBeGreaterThan(0);
      // nowhere in an environment: the worker's (as the unit starts it) nor its child's
      const worker = readFileSync(`/proc/${p.pid}/environ`, 'utf8');
      expect(worker).toContain('TRANSCODE_TOKEN_STDIN=1');
      expect(worker).not.toContain(TOKEN);
      expect(readFileSync(join(evidence, 'parent-environ'), 'utf8')).toContain('TRANSCODE_TOKEN_STDIN=1'); // the child could read it…
      expect(readFileSync(join(evidence, 'parent-environ'), 'utf8')).not.toContain(TOKEN); // …and found no token
      expect(readFileSync(join(evidence, 'own-environ'), 'utf8')).not.toContain(TOKEN);
      // the worker's memory (where the token lives) is closed to its child: kernel.yama.ptrace_scope ≥ 1 (this machine: 1)
      const scope = Number(readFileSync('/proc/sys/kernel/yama/ptrace_scope', 'utf8'));
      if (scope >= 1) expect(readFileSync(join(evidence, 'mem'), 'utf8').trim(), readFileSync(join(evidence, 'mem-error'), 'utf8')).toBe('refused');
    } finally {
      p.kill('SIGTERM');
      await new Promise((ok) => p.on('close', ok));
    }
    expect(out).not.toContain(TOKEN);
    // both ways at once is refused at the start, naming the key, never the value
    const both = spawnSync(process.execPath, [join(APP, 'dist/main.js')], {
      env: { PATH: process.env['PATH'], ECMS_API_URL: api.url, WORKER_ID: 'stdin2', TRANSCODE_TOKEN_STDIN: '1', WORKER_TOKEN: TOKEN }, input: `${TOKEN}\n`, encoding: 'utf8',
    });
    expect(both.status).toBe(2);
    expect(both.stdout + both.stderr).toContain('WORKER_TOKEN must not be in the environment when TRANSCODE_TOKEN_STDIN=1');
    expect(both.stdout + both.stderr).not.toContain(TOKEN);
    const empty = spawnSync(process.execPath, [join(APP, 'dist/main.js')], {
      env: { PATH: process.env['PATH'], ECMS_API_URL: api.url, WORKER_ID: 'stdin3', TRANSCODE_TOKEN_STDIN: '1' }, input: '', encoding: 'utf8',
    });
    expect(empty.status).toBe(2);
    expect(empty.stdout + empty.stderr).toContain('standard input holds no token');
  });

  it('a crash (SIGKILL: no cleanup can run) leaves files; the next start removes them before anything else', async () => {
    api.enqueue({ id: ++jobId });
    const p = start();
    await until('a job directory with the source', () => readdirSync(work).some((d) => existsSync(join(work, d, 'src'))), 60_000);
    p.kill('SIGKILL');
    await new Promise((ok) => p.on('close', ok));
    // the orphaned ffmpeg (its own process group): systemd's KillMode=control-group ends it in production
    for (const pid of ffmpegs()) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
    expect(readdirSync(work).length).toBeGreaterThan(0);
    const again = start();
    await until('the work directory emptied', () => readdirSync(work).length === 0, 10_000);
    again.kill('SIGTERM');
    await new Promise((ok) => again.on('close', ok));
  });
});
