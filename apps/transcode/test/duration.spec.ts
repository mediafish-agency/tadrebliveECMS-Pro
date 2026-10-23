/**
 * Security review #2 (Phase 9b): a source whose header understates its length must not tie up the only worker.
 *   - the review's recipe with the real ffmpeg: a 300-s MP4 whose mvhd / tkhd / mdhd / elst durations are divided by 10
 *     (= the scratchpad's dur/scripts/patch.py) → ffprobe says 30 s, but its 3,000 samples at 10 fps say 300 s →
 *     refused at the probe (`unsupported`, permanent): nothing is encoded, nothing uploaded;
 *   - the same lie in a Matroska file (the Segment Info's Duration and the tracks' DURATION tags ÷ 10: no sample count
 *     to compare) → the encode's `-t` holds every rendition to the declared 30 s + 2 s;
 *   - the same Matroska file through an ffmpeg that ignores `-t` → the progress's out_time passes the declared duration
 *     + 12 s → killed, `unsupported`, permanent;
 *   - an encode that never ends (a decoder stall, a frame-rate bomb) → the per-rendition watchdog kills its group,
 *     `resources`, permanent;
 *   - parseProbe's agreement rule on ffprobe's JSON (format / stream / tags / frames ÷ fps / audio).
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readEnv } from '../src/config.js';
import { DURATION_TOLERANCE, parseProbe, probeArgs } from '../src/probe.js';
import { OUTPUT_MARGIN_MS, OVERRUN_ABORT_MS, renditionLimitMs } from '../src/ladder.js';
import { makeLogger } from '../src/log.js';
import { readFlags } from '../src/readings.js';
import { Worker } from '../src/worker.js';
import { FakeApi, TOKEN } from './fake-api.js';

const FFMPEG = spawnSync('sh', ['-c', 'command -v ffmpeg'], { encoding: 'utf8' }).stdout.trim();
const FFPROBE = spawnSync('sh', ['-c', 'command -v ffprobe'], { encoding: 'utf8' }).stdout.trim();
const tmp = mkdtempSync(join(tmpdir(), 'ecms-transcode-dur-'));
const work = join(tmp, 'work');
const run = join(tmp, 'run');
const api = new FakeApi();
let lines: string[] = [];
let jobId = 500;
let spoofMp4: Buffer = Buffer.alloc(0);
let spoofMkv: Buffer = Buffer.alloc(0);

/** = dur/scripts/patch.py: every version-0 mvhd / mdhd / tkhd / elst duration of an MP4 divided by `factor`. */
export function shrinkMp4Durations(src: Buffer, factor: number): { out: Buffer; patched: string[] } {
  const b = Buffer.from(src);
  const patched: string[] = [];
  const walk = (off: number, end: number): void => {
    while (off + 8 <= end) {
      let size = b.readUInt32BE(off);
      const typ = b.toString('latin1', off + 4, off + 8);
      let hdr = 8;
      if (size === 1) {
        size = Number(b.readBigUInt64BE(off + 8));
        hdr = 16;
      }
      if (size === 0) size = end - off;
      if (size < hdr) return;
      const body = off + hdr;
      if (['moov', 'trak', 'mdia', 'edts'].includes(typ)) walk(body, off + size);
      else if (['mvhd', 'mdhd', 'tkhd', 'elst'].includes(typ) && b[body] === 0) {
        const p = typ === 'mvhd' || typ === 'mdhd' ? body + 16 : typ === 'tkhd' ? body + 20 : body + 8;
        const old = b.readUInt32BE(p);
        b.writeUInt32BE(Math.max(1, Math.floor(old / factor)), p);
        patched.push(typ);
      }
      off += size;
    }
  };
  walk(0, b.length);
  return { out: b, patched };
}

/** The Matroska lie: the Segment Info's Duration (float64, EBML id 0x4489) and the tracks' DURATION tags ÷ `factor`. */
function shrinkMkvDuration(src: Buffer, factor: number): Buffer {
  const b = Buffer.from(src);
  const at = b.indexOf(Buffer.from([0x44, 0x89, 0x88]));
  if (at < 0) throw new Error('no 8-byte Duration element');
  b.writeDoubleBE(b.readDoubleBE(at + 3) / factor, at + 3);
  // the tags are strings of a fixed width: HH:MM:SS.nnnnnnnnn
  const s = b.toString('latin1');
  for (const m of s.matchAll(/(\d{2}):(\d{2}):(\d{2}\.\d{9})/g)) {
    const sec = (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) / factor;
    const hh = String(Math.floor(sec / 3600)).padStart(2, '0');
    const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
    const ss = (sec % 60).toFixed(9).padStart(12, '0');
    b.write(`${hh}:${mm}:${ss}`, m.index, 'latin1');
  }
  return b;
}

const ffprobeJson = (file: string): string => spawnSync(FFPROBE, probeArgs(file), { encoding: 'utf8' }).stdout;

const until = async (what: string, f: () => boolean, ms = 60_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

function worker(ffmpeg = FFMPEG, renditionLimit?: number): Worker {
  const e = readEnv({
    ECMS_API_URL: api.url, WORKER_ID: 'dur1', WORKER_TOKEN: TOKEN, TRANSCODE_WORK_DIR: work, TRANSCODE_RUN_DIR: run, TRANSCODE_FLAG_DIR: run,
    TRANSCODE_MIN_FREE_DISK_GB: '1', FFMPEG_BIN: ffmpeg, FFPROBE_BIN: FFPROBE, TRANSCODE_PAUSE_UNITS: '',
  });
  return new Worker({
    env: e, log: makeLogger((l) => lines.push(l)), ffmpegVersion: 'test', cgroupDir: null, tickMs: 100, claimEveryMs: 200, configEveryMs: 1000, heartbeatMs: 500,
    ...(renditionLimit ? { renditionLimitMs: () => renditionLimit } : {}),
    readings: async (_pids, _full, now) => ({
      at: now, load1: 0.1, ownRunnable: 0, cpuSome10: 0, memSome10: 0, memAvailBytes: 8 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3,
      ...(await readFlags({ procRoot: '/proc', cgroupRoot: '/sys/fs/cgroup', workDir: e.workDir, flagDir: e.flagDir, pauseUnits: [], quotaCores: 1 }, now)),
    }),
  });
}

async function drive(w: Worker, done: () => boolean, ms = 120_000): Promise<void> {
  const loop = w.run();
  try {
    await until('the job', done, ms);
  } finally {
    await w.stop('test');
    await loop;
  }
}

/** A stand-in ffmpeg (a shell script) for the encode only; everything else goes to the real one. */
function fakeFfmpeg(name: string, encodeLine: string): string {
  const f = join(tmp, name);
  writeFileSync(f, `#!/bin/sh\ncase " $* " in *" -f hls "*) ;; *) exec ${FFMPEG} "$@" ;; esac\n${encodeLine}\n`);
  chmodSync(f, 0o755);
  return f;
}

beforeAll(async () => {
  mkdirSync(work, { recursive: true });
  mkdirSync(run, { recursive: true });
  await api.start();
  if (!FFMPEG || !FFPROBE) return;
  // the review's recipe at a small size: 300 s of 256 × 144 (the smallest side the API takes), H.264 + AAC in MP4
  const mp4 = join(tmp, 'src300.mp4');
  let r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=256x144:r=10:d=300', '-f', 'lavfi', '-i', 'sine=f=440:sample_rate=48000:d=300',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '32k', '-shortest', mp4]);
  expect(r.status, String(r.stderr)).toBe(0);
  const s = shrinkMp4Durations(readFileSync(mp4), 10);
  expect(s.patched.sort()).toEqual(['elst', 'elst', 'mdhd', 'mdhd', 'mvhd', 'tkhd', 'tkhd']);
  spoofMp4 = s.out;
  // the Matroska one: 25 fps so that its encode takes several seconds (ffmpeg's progress comes every 5 s)
  const mkv = join(tmp, 'src300.mkv');
  r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=256x144:r=25:d=300', '-f', 'lavfi', '-i', 'sine=f=440:sample_rate=48000:d=300',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-b:a', '16k', '-shortest', mkv]);
  expect(r.status, String(r.stderr)).toBe(0);
  spoofMkv = shrinkMkvDuration(readFileSync(mkv), 10);
}, 180_000);

afterAll(async () => {
  await api.stop();
  rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  api.reset();
  lines = [];
});

describe('parseProbe: every measure of the length must agree with the declared one', () => {
  const fmt = (duration: string, name = 'mov,mp4,m4a,3gp,3g2,mj2') => ({ format_name: name, duration });
  const v = (o: Record<string, unknown> = {}) => ({ codec_type: 'video', codec_name: 'h264', width: 1280, height: 720, avg_frame_rate: '25/1', r_frame_rate: '25/1', ...o });
  const a = (o: Record<string, unknown> = {}) => ({ codec_type: 'audio', codec_name: 'aac', ...o });
  const pp = (streams: unknown[], format: Record<string, unknown>) => parseProbe(JSON.stringify({ streams, format }));

  it('the review\'s MP4: header 60 s, 6,000 samples at 10 fps (600 s) → refused, permanent', () => {
    const r = pp([v({ duration: '60.000000', nb_frames: '6000', avg_frame_rate: '10/1', r_frame_rate: '10/1' }), a({ duration: '60.000000' })], fmt('60.000000'));
    expect(r).toMatchObject({ ok: false, reject: 'unsupported' });
    expect(!r.ok && r.detail).toMatch(/durations disagree: format 60\.0 s, video 60\.0 s, frames 600\.0 s/);
  });

  it('only the movie header shrunk (format 60 s, the video stream 600 s) → refused', () => {
    expect(pp([v({ duration: '600.0', nb_frames: '15000' })], fmt('60.0'))).toMatchObject({ ok: false, reject: 'unsupported' });
  });

  it('Matroska: the tracks\' DURATION tags say 300 s, the Segment Info 30 s → refused', () => {
    expect(pp([v({ tags: { DURATION: '00:05:00.000000000' } }), a({ tags: { DURATION: '00:05:00.008000000' } })], fmt('30.0008', 'matroska,webm')))
      .toMatchObject({ ok: false, reject: 'unsupported' });
  });

  it('a frame-rate bomb: 3.24 M samples squeezed into 60 s (54,000 fps → refused at the fallback 25 fps)', () => {
    expect(pp([v({ duration: '60.0', nb_frames: '3240000', avg_frame_rate: '54000/1' })], fmt('60.0'))).toMatchObject({ ok: false, reject: 'unsupported' });
  });

  it('an audio track running longer than the picture → refused; ending earlier (a muted tail) → kept', () => {
    expect(pp([v({ duration: '600.0', nb_frames: '15000' }), a({ duration: '900.0' })], fmt('600.0'))).toMatchObject({ ok: false, reject: 'unsupported' });
    const r = pp([v({ duration: '600.0', nb_frames: '15000' }), a({ duration: '420.0' })], fmt('600.0'));
    expect(r.ok && r.probe.durationMs).toBe(600_000);
  });

  it('within max(12 s, 5 %) they agree: the LONGEST measure is the duration (the API\'s too_long and the -t see it)', () => {
    expect(DURATION_TOLERANCE).toEqual({ ratio: 0.05, minSec: 12 });
    // a 1-h lecture: frames ÷ fps 3,700 s vs the header's 3,600 s (2.7 %)
    const r = pp([v({ duration: '3600.0', nb_frames: '92500' }), a({ duration: '3599.98' })], fmt('3600.0'));
    expect(r.ok && r.probe.durationMs).toBe(3_700_000);
    // a 30-s clip whose stream-copied cut kept 10 s of pre-roll samples: under the 12-s floor
    expect(pp([v({ duration: '30.0', nb_frames: '1000' })], fmt('30.0')).ok).toBe(true);
    // … 13 s is over it
    expect(pp([v({ duration: '30.0', nb_frames: '1075' })], fmt('30.0'))).toMatchObject({ ok: false, reject: 'unsupported' });
    // absent measures are skipped (Matroska without tags: the declared duration only — the encode's -t holds it)
    expect(pp([v({ avg_frame_rate: '0/0' })], fmt('61.2', 'matroska,webm')).ok).toBe(true);
    expect(pp([v({ duration: 'N/A', nb_frames: 'N/A' })], fmt('61.2')).ok).toBe(true);
  });
});

describe('the encode\'s length guards', () => {
  it('-t is the probed duration + 2 s; the overrun kill 10 s later; the watchdog max(20 min, duration × 3 × weight) of running time', () => {
    expect(OUTPUT_MARGIN_MS).toBe(2000);
    expect(OVERRUN_ABORT_MS).toBe(12_000);
    expect(renditionLimitMs(3_600_000, '720p')).toBe(3 * 3_600_000);
    expect(renditionLimitMs(3_600_000, '1080p')).toBe(Math.ceil(3_600_000 * 3 * 1.8));
    expect(renditionLimitMs(3_600_000, '360p')).toBe(Math.ceil(3_600_000 * 3 * 0.57));
    expect(renditionLimitMs(60_000, '720p')).toBe(20 * 60_000);
  });
});

describe.skipIf(!FFMPEG || !FFPROBE)('the review\'s recipe with the real ffmpeg', { timeout: 180_000 }, () => {
  it('ffprobe believes the shrunk MP4 header (30 s) — parseProbe does not: frames ÷ fps = 300 s', () => {
    const f = join(tmp, 'spoof.mp4');
    writeFileSync(f, spoofMp4);
    const json = JSON.parse(ffprobeJson(f)) as { format: { duration: string }; streams: { codec_type: string; duration?: string; nb_frames?: string }[] };
    expect(Number(json.format.duration)).toBeCloseTo(30, 0);
    const vs = json.streams.find((s) => s.codec_type === 'video')!;
    expect(Number(vs.duration)).toBeCloseTo(30, 0);
    expect(Number(vs.nb_frames)).toBe(3000);
    const r = parseProbe(ffprobeJson(f));
    expect(r).toMatchObject({ ok: false, reject: 'unsupported' });
    expect(!r.ok && r.detail).toMatch(/frames 300\.0 s/);
  });

  it('the shrunk MP4 as a job: failed unsupported (permanent) at the probe — no probe sent, no key, no segment', async () => {
    api.src = spoofMp4;
    const job = api.enqueue({ id: ++jobId, ladderPlan: ['360p'] });
    await drive(worker(), () => api.fails.length > 0 || api.completes.length > 0);
    expect(api.fails).toEqual([{ leaseToken: job.leaseToken, code: 'unsupported', retryable: false, detail: expect.stringMatching(/durations disagree/) }]);
    expect(api.probes).toEqual([]);
    expect(api.keys).toBeNull();
    expect(api.puts).toEqual([]);
    expect(readdirSync(work)).toEqual([]);
  });

  it('the shrunk Matroska (nothing to compare): ffprobe says 30 s and the encode stops at 32 s — not 300', async () => {
    const f = join(tmp, 'spoof.mkv');
    writeFileSync(f, spoofMkv);
    const r = parseProbe(ffprobeJson(f));
    expect(r.ok && r.probe.durationMs).toBe(30_001);
    api.src = spoofMkv;
    api.enqueue({ id: ++jobId, ladderPlan: ['360p'] });
    const t0 = Date.now();
    await drive(worker(), () => api.fails.length > 0 || api.completes.length > 0);
    expect(api.fails).toEqual([]);
    expect(api.completes).toHaveLength(1);
    const [rend] = api.renditions;
    const total = rend!.segments.reduce((t, s) => t + s.dur, 0);
    // without -t: 50 segments, 300 s
    expect(rend!.segments.length).toBeLessThanOrEqual(Math.ceil((30 + OUTPUT_MARGIN_MS / 1000) / 6));
    expect(total).toBeLessThanOrEqual(32.1);
    expect(total).toBeGreaterThan(29);
    expect(Date.now() - t0).toBeLessThan(60_000);
  });

  it('an ffmpeg that ignores -t: the progress passes 30 s + 12 s → killed, failed unsupported (permanent)', async () => {
    // the stand-in drops `-t <cap>` from the encode's arguments and runs the real ffmpeg
    const noCap = fakeFfmpeg('ffmpeg-no-t', [
      'first=1; skip=0',
      'for a in "$@"; do',
      '  if [ $first = 1 ]; then set --; first=0; fi',
      '  if [ $skip = 1 ]; then skip=0; continue; fi',
      '  if [ "$a" = "-t" ]; then skip=1; continue; fi',
      '  set -- "$@" "$a"',
      'done',
      `exec ${FFMPEG} "$@"`,
    ].join('\n'));
    api.src = spoofMkv;
    const job = api.enqueue({ id: ++jobId, ladderPlan: ['360p'] });
    await drive(worker(noCap), () => api.fails.length > 0 || api.completes.length > 0);
    expect(api.fails).toEqual([{ leaseToken: job.leaseToken, code: 'unsupported', retryable: false, detail: expect.stringMatching(/runs past its declared duration/) }]);
    expect(api.renditions).toEqual([]);
    expect(api.completes).toEqual([]);
    expect(readdirSync(work)).toEqual([]);
  });

  it('an encode that never ends: the watchdog kills its process group → failed resources (permanent)', async () => {
    const stall = fakeFfmpeg('ffmpeg-stall', `echo $$ > ${join(tmp, 'stall.pid')}\nexec sleep 600`);
    api.src = spoofMkv;
    const job = api.enqueue({ id: ++jobId, ladderPlan: ['360p'] });
    const t0 = Date.now();
    await drive(worker(stall, 1500), () => api.fails.length > 0 || api.completes.length > 0, 30_000);
    expect(Date.now() - t0).toBeLessThan(25_000);
    expect(api.fails).toEqual([{ leaseToken: job.leaseToken, code: 'resources', retryable: false, detail: expect.stringMatching(/longer than the source's duration allows/) }]);
    const pid = Number(readFileSync(join(tmp, 'stall.pid'), 'utf8'));
    await until('the stalled encode gone', () => {
      try {
        const st = readFileSync(`/proc/${pid}/stat`, 'utf8');
        return st.slice(st.lastIndexOf(')') + 2, st.lastIndexOf(')') + 3) === 'Z';
      } catch {
        return true;
      }
    }, 10_000);
    expect(readdirSync(work)).toEqual([]);
  });
});
