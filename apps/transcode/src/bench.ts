/**
 * `node dist/main.js bench` (docs/PHASE9-LMS-PLAN.md §5.8 step 6): the job's own ffmpeg commands (ladder.ts, the same
 * `-threads`) on a source, rendition by rendition, largest first, measured — wall, CPU, frames per second, ffmpeg's peak
 * RSS, the cgroup's memory peak and OOM kills, segments and bytes — then the ETA of a 60-minute lecture and the daily
 * capacity they imply. Run it under the unit's limits (systemd-run with the unit's properties: docs/OPS.md §16.4).
 * Without `--source` it makes a synthetic 1080p30 «lecture» (S4's: a board with changing text, a moving «teacher»,
 * camera noise, AAC) of `--minutes` (default 5). `--api` also samples the API's p95 (GET config) during the run.
 */
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Api } from './api.js';
import { readEnv } from './config.js';
import { encodeArgs, eligible, largestFirst, outputFps } from './ladder.js';
import { parseProbe, probeArgs } from './probe.js';
import { runChild } from './proc.js';
import { PATHS, RENDITIONS, type Rendition, type WorkerConfig } from './protocol.js';
import { ownCgroupDir, oomKills, parseMemAvailable, parseLoadavg, parseStatCpuTicks, parseVmHwm, readProcText } from './readings.js';

const CLK_TCK = 100;
const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';

export interface BenchOpts {
  minutes: number;
  source: string | null;
  renditions: Rendition[];
  threads: number;
  keep: boolean;
  api: boolean;
  workDir: string;
  ffmpeg: string;
  ffprobe: string;
  dayDuty: number;
  nightHours: number;
}

export interface RenditionResult {
  rendition: Rendition;
  exit: number | null;
  wallSec: number;
  cpuSec: number;
  fps: number;
  speed: number;
  peakRssMb: number;
  segments: number;
  outMb: number;
  mbitPerSec: number;
}

export function parseBenchArgs(argv: string[], env: NodeJS.ProcessEnv): BenchOpts {
  const get = (name: string): string | undefined => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const minutes = Number(get('--minutes') ?? 5);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 240) throw new Error('--minutes: 1 to 240');
  const renditions = (get('--renditions') ?? '720p,480p,360p').split(',').map((s) => s.trim()) as Rendition[];
  if (!renditions.length || renditions.some((r) => !(RENDITIONS as readonly string[]).includes(r))) throw new Error('--renditions: a comma list of 1080p,720p,480p,360p');
  const threads = Number(get('--threads') ?? env['TRANSCODE_THREADS'] ?? 1);
  if (!Number.isInteger(threads) || threads < 1 || threads > 16) throw new Error('--threads: 1 to 16');
  const dayDuty = Number(get('--day-duty') ?? env['TRANSCODE_DAY_DUTY'] ?? 0.5);
  return {
    minutes, source: get('--source') ?? null, renditions: largestFirst(renditions), threads, keep: argv.includes('--keep'), api: argv.includes('--api'),
    workDir: env['TRANSCODE_WORK_DIR'] || '/var/lib/ecms-transcode/work', ffmpeg: env['FFMPEG_BIN'] || '/usr/bin/ffmpeg', ffprobe: env['FFPROBE_BIN'] || '/usr/bin/ffprobe',
    dayDuty: Number.isFinite(dayDuty) ? Math.max(0, Math.min(1, dayDuty)) : 0.5, nightHours: 9,
  };
}

/** The synthetic lecture: 60 s generated, then repeated to `minutes` by stream copy (the encoder sees no repetition beyond a GOP). */
async function makeSource(o: BenchOpts, dir: string, say: (s: string) => void): Promise<string> {
  const one = join(dir, 'one.mp4');
  const text = existsSync(FONT)
    ? `drawtext=fontfile=${FONT}:text='F = m a   v = u + a t   E = m c^2':x=120:y=120:fontsize=72:fontcolor=0xf0f0e0,drawtext=fontfile=${FONT}:text='%{pts\\:hms}':x=120:y=260:fontsize=96:fontcolor=0xf0f0e0,`
    : '';
  const t0 = Date.now();
  const gen = runChild(o.ffmpeg, [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=0x2b3a2f:s=1920x1080:r=30:d=60',
    '-f', 'lavfi', '-i', 'testsrc2=s=480x720:r=30:d=60',
    '-f', 'lavfi', '-i', 'anoisesrc=color=pink:amplitude=0.04:sample_rate=48000:d=60',
    '-f', 'lavfi', '-i', 'sine=frequency=180:sample_rate=48000:d=60',
    '-filter_complex', `[0:v]${text}null[bg];[bg][1:v]overlay=x='1100+300*sin(t/9)':y=300[ov];[ov]noise=alls=6:allf=t,format=yuv420p[v];[2:a][3:a]amix=inputs=2:weights='1 0.3'[a]`,
    '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'faster', '-crf', '21', '-profile:v', 'high', '-g', '60', '-threads', String(o.threads),
    '-c:a', 'aac', '-b:a', '128k', '-ac', '1', '-movflags', '+faststart', one,
  ]);
  const g = await gen.done;
  if (g.code !== 0) throw new Error(`the synthetic source failed: ${g.stderrTail.trim().split('\n').pop()}`);
  const list = join(dir, 'list.txt');
  await writeFile(list, Array.from({ length: o.minutes }, () => `file '${one}'`).join('\n'));
  const src = join(dir, 'source.mp4');
  const cat = await runChild(o.ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', src]).done;
  if (cat.code !== 0) throw new Error(`the synthetic source failed: ${cat.stderrTail.trim().split('\n').pop()}`);
  await rm(one, { force: true });
  say(`synthetic source: ${o.minutes} min of 1920x1080 30 fps (generated in ${Math.round((Date.now() - t0) / 1000)} s, not counted)`);
  return src;
}

export async function bench(o: BenchOpts, say: (s: string) => void = (s) => process.stdout.write(`${s}\n`)): Promise<{ results: RenditionResult[]; summary: Record<string, number | string | null> }> {
  const dir = join(o.workDir, `bench-${Date.now()}`);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const procRoot = process.env['TRANSCODE_PROC_ROOT'] || '/proc';
  const cg = await ownCgroupDir(procRoot, process.env['TRANSCODE_CGROUP_ROOT'] || '/sys/fs/cgroup');
  const oomBefore = await oomKills(cg);
  let api: Api | null = null;
  if (o.api) api = new Api(readEnv(process.env));
  const p95: number[] = [];
  let minAvail = Infinity;
  let maxLoad = 0;
  const sample = setInterval(() => {
    void readFile(join(procRoot, 'meminfo'), 'utf8').then((t) => (minAvail = Math.min(minAvail, parseMemAvailable(t)))).catch(() => undefined);
    void readFile(join(procRoot, 'loadavg'), 'utf8').then((t) => (maxLoad = Math.max(maxLoad, parseLoadavg(t)))).catch(() => undefined);
  }, 2000);
  const apiSample = api ? setInterval(() => {
    void api!.call<WorkerConfig>('GET', PATHS.config).then((a) => { if (a.body) p95.push(a.body.api.p95Ms); }).catch(() => undefined);
  }, 15_000) : null;
  try {
    const src = o.source ?? (await makeSource(o, dir, say));
    const pr = await runChild(o.ffprobe, probeArgs(src), { collectStdout: true });
    const pd = await pr.done;
    const parsed = parseProbe(pr.stdout());
    if (pd.code !== 0 || !parsed.ok) throw new Error(`probe: ${parsed.ok ? pd.stderrTail : parsed.detail}`);
    const p = parsed.probe;
    const ladder = largestFirst(o.renditions.filter((r) => eligible(p.displayW, p.displayH, true).includes(r)));
    const srcBytes = (await stat(src)).size;
    say(`source: ${p.displayW}x${p.displayH} ${p.fps} fps ${p.vCodec}/${p.aCodec ?? '-'} ${(p.durationMs / 60_000).toFixed(1)} min ${(srcBytes / 1024 ** 2).toFixed(0)} MB; ladder ${ladder.join(', ')}; -threads ${o.threads}`);
    const durS = p.durationMs / 1000;
    const results: RenditionResult[] = [];
    for (const r of ladder) {
      const out = join(dir, r);
      await mkdir(out, { recursive: true });
      const args = encodeArgs({ src, durationMs: p.durationMs, demuxer: p.demuxer, rendition: r, displayW: p.displayW, displayH: p.displayH, srcFps: p.fps, hasAudio: p.hasAudio, outDir: out, threads: o.threads });
      const t0 = Date.now();
      const c = runChild(o.ffmpeg, args, { onStdoutLine: () => undefined });
      let cpu = 0;
      let hwm = 0;
      const poll = setInterval(() => {
        void readProcText(procRoot, c.pid, 'stat').then((t) => { if (t) cpu = Math.max(cpu, parseStatCpuTicks(t)); });
        void readProcText(procRoot, c.pid, 'status').then((t) => { if (t) hwm = Math.max(hwm, parseVmHwm(t)); });
      }, 1000);
      const res = await c.done;
      clearInterval(poll);
      const wall = (Date.now() - t0) / 1000;
      const files = await readdir(out);
      const segs = files.filter((f) => f.endsWith('.m4s'));
      let bytes = 0;
      for (const f of files) bytes += (await stat(join(out, f))).size;
      const frames = durS * outputFps(p.fps);
      const row: RenditionResult = {
        rendition: r, exit: res.code, wallSec: Math.round(wall), cpuSec: Math.round(cpu / CLK_TCK), fps: Math.round((frames / wall) * 10) / 10,
        speed: Math.round((durS / wall) * 100) / 100, peakRssMb: Math.round(hwm / 1024 ** 2), segments: segs.length,
        outMb: Math.round(bytes / 1024 ** 2), mbitPerSec: Math.round(((bytes * 8) / durS / 1e6) * 100) / 100,
      };
      results.push(row);
      say(`${r}: exit ${row.exit} wall ${row.wallSec} s cpu ${row.cpuSec} s ${row.fps} fps (${row.speed}x real time) ffmpeg peak RSS ${row.peakRssMb} MB ${row.segments} segments ${row.outMb} MB (${row.mbitPerSec} Mbit/s)`);
      if (!o.keep) await rm(out, { recursive: true, force: true });
      if (res.code !== 0) break;
    }
    const wall = results.reduce((s, x) => s + x.wallSec, 0);
    const cpu = results.reduce((s, x) => s + x.cpuSec, 0);
    // hours of encoding per hour of lecture, at full speed
    const perLectureHourH = wall / durS;
    const perDay = perLectureHourH > 0 ? o.nightHours / perLectureHourH + ((24 - o.nightHours) * o.dayDuty) / perLectureHourH : 0;
    const peakTxt = cg ? await readFile(join(cg, 'memory.peak'), 'utf8').catch(() => null) : null;
    const summary = {
      sourceMin: Math.round((durS / 60) * 10) / 10, wallSec: wall, cpuSec: cpu, ffmpegPeakRssMb: Math.max(0, ...results.map((x) => x.peakRssMb)),
      cgroupPeakMb: peakTxt ? Math.round(Number(peakTxt.trim()) / 1024 ** 2) : null, oomKills: (await oomKills(cg)) - oomBefore,
      outMbPerLectureHour: Math.round((results.reduce((s, x) => s + x.outMb, 0) * 3600) / durS),
      etaHoursPerLectureHour: Math.round(perLectureHourH * 100) / 100, etaHoursPerLectureHourByDay: o.dayDuty > 0 ? Math.round((perLectureHourH / o.dayDuty) * 100) / 100 : null,
      lectureHoursPerDay: Math.round(perDay * 10) / 10, dayDuty: o.dayDuty, nightHours: o.nightHours,
      minMemAvailMb: Number.isFinite(minAvail) ? Math.round(minAvail / 1024 ** 2) : null, maxLoad1: maxLoad,
      apiP95MaxMs: p95.length ? Math.max(...p95) : null, apiP95Samples: p95.length, threads: o.threads,
    };
    say(`ladder: wall ${wall} s, cpu ${cpu} s → a 60-minute lecture ≈ ${summary.etaHoursPerLectureHour} h at full speed${summary.etaHoursPerLectureHourByDay ? `, ≈ ${summary.etaHoursPerLectureHourByDay} h by day (duty ${o.dayDuty})` : ''}; ≈ ${summary.lectureHoursPerDay} lecture-hours a day (${o.nightHours} h night + ${24 - o.nightHours} h × ${o.dayDuty}), before the guard rails' pauses`);
    say(`memory: ffmpeg peak RSS ${summary.ffmpegPeakRssMb} MB, cgroup peak ${summary.cgroupPeakMb ?? '?'} MB, OOM kills ${summary.oomKills}, lowest MemAvailable ${summary.minMemAvailMb ?? '?'} MB, highest load1 ${maxLoad}; API p95 max ${summary.apiP95MaxMs ?? 'not sampled'} ms`);
    say(`BENCH ${JSON.stringify({ results, summary })}`);
    return { results, summary };
  } finally {
    clearInterval(sample);
    if (apiSample) clearInterval(apiSample);
    if (!o.keep) await rm(dir, { recursive: true, force: true });
  }
}

