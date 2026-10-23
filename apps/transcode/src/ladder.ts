/**
 * The ladder and the ffmpeg command per rendition (docs/PHASE9-LMS-PLAN.md §5.3, with S4's binding findings: ONE ffmpeg
 * per rendition, largest first, `-threads 1` under CPUQuota=100%). Pure: the specs pin every argument.
 */
import type { Rendition } from './protocol.js';

export interface LadderStep {
  /** the output's short side (its height for a landscape video) */
  short: number;
  /** made when the source's short side reaches this (360p always: a smaller source keeps its own size) */
  minSource: number;
  crf: number;
  level: '3.0' | '3.1' | '4.1';
  maxrateK: number;
  bufsizeK: number;
  audioK: number;
  /** its share of a job's encoding time (S4: 720p 3,146 / 480p 2,510 / 360p 1,783 CPU-s), for the progress */
  weight: number;
}

/** = `LRN_LADDER` of @ecms/shared (test/ladder.spec.ts keeps them equal). */
export const LADDER: Readonly<Record<Rendition, LadderStep>> = {
  '1080p': { short: 1080, minSource: 1000, crf: 23, level: '4.1', maxrateK: 3500, bufsizeK: 7000, audioK: 128, weight: 1.8 },
  '720p': { short: 720, minSource: 700, crf: 23, level: '3.1', maxrateK: 1800, bufsizeK: 3600, audioK: 96, weight: 1 },
  // 3.1: 854 × 480 at 30 fps is 48,600 macroblocks/s, over level 3.0's 40,500 (p9b-0 e758f261)
  '480p': { short: 480, minSource: 470, crf: 24, level: '3.1', maxrateK: 900, bufsizeK: 1800, audioK: 64, weight: 0.8 },
  '360p': { short: 360, minSource: 0, crf: 26, level: '3.0', maxrateK: 500, bufsizeK: 1000, audioK: 64, weight: 0.57 },
};

const ORDER: Rendition[] = ['1080p', '720p', '480p', '360p'];
/** Largest first (S4: the source's pages are hottest for the first, the biggest, encode). */
export const largestFirst = (rs: readonly Rendition[]): Rendition[] => ORDER.filter((r) => rs.includes(r));

const LEVEL_HEX = { '3.0': '1e', '3.1': '1f', '4.1': '29' } as const;
/** RFC 6381 codecs: H.264 High (0x64), no constraint flags, the ladder's level; AAC-LC when there is audio. */
export const codecsOf = (r: Rendition, hasAudio: boolean): string => `avc1.6400${LEVEL_HEX[LADDER[r].level]}${hasAudio ? ',mp4a.40.2' : ''}`;

/**
 * The output frame rate: the source's when ≤ 30 (lectures), else halved when that lands in 15–30 (60 → 30, 50 → 25,
 * 59.94 → 29.97: every other frame, no judder), else 30.
 */
export function outputFps(src: number): number {
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  if (!Number.isFinite(src) || src <= 0) return 30;
  if (src <= 30) return r3(src);
  const half = src / 2;
  return half >= 15 && half <= 30 ? r3(half) : 30;
}

/** Keyframes every 2 s: `-g` and `-keyint_min` = 2 × the output fps (60 at 30, 50 at 25). */
export const gopFrames = (fps: number): number => Math.max(2, Math.round(2 * fps));

/** ffmpeg's av_rescale (round half away from zero) of a·b/c. */
const rescale = (a: number, b: number, c: number): number => Math.floor((a * b + Math.floor(c / 2)) / c);

/**
 * The output size for a display size and a target short side: never upscaled, both sides even (as ffmpeg's `-2`: the
 * long side = rescale(short, long, srcShort × 2) × 2). A portrait video keeps its orientation (720p = 720 × 1280).
 */
export function outputSize(displayW: number, displayH: number, short: number): { w: number; h: number } {
  const portrait = displayH > displayW;
  const srcShort = portrait ? displayW : displayH;
  const srcLong = portrait ? displayH : displayW;
  let s = Math.min(short, srcShort);
  s -= s % 2;
  s = Math.max(2, s);
  const l = Math.max(2, rescale(s, srcLong, srcShort * 2) * 2);
  return portrait ? { w: s, h: l } : { w: l, h: s };
}

/** The renditions a source can make (no upscaling; 1080p only when asked; 360p always). */
export function eligible(displayW: number, displayH: number, with1080p: boolean): Rendition[] {
  const srcShort = Math.min(displayW, displayH);
  return ORDER.filter((r) => (r !== '1080p' || with1080p) && (r === '360p' || srcShort >= LADDER[r].minSource));
}

/**
 * The output's length cap (security review #2): every ffmpeg the worker runs on a source writes at most the probed
 * duration + 2 s (`-t` as an OUTPUT option: the output stops there and ffmpeg stops reading), so a source whose header
 * understates its length is encoded only as far as it claims.
 */
export const OUTPUT_MARGIN_MS = 2000;
/** The encode is killed when ffmpeg's `out_time_us` passes the probed duration + this (`-t` should stop it first). */
export const OVERRUN_ABORT_MS = OUTPUT_MARGIN_MS + 10_000;
export const outputCapArg = (durationMs: number): string => ((Math.max(0, durationMs) + OUTPUT_MARGIN_MS) / 1000).toFixed(3);

/**
 * The per-rendition watchdog (security review #2): one rendition's ffmpeg may RUN (its group not stopped — the day's
 * duty cycle and every guard-rail pause are SIGSTOPs, not counted: proc.ts) at most max(20 min, duration × 3 × the
 * rendition's weight). S4's slowest rendition per weight ran at 0.88 × real time (720p, weight 1, on the laptop);
 * the VPS's core is ≤ 1.6 × slower — ≈ 1.4 × real time — so 3 × is about twice the worst expected. Past it the source
 * costs more to decode than its duration explains (a frame-rate bomb, a decoder stall): failed `resources`, permanent.
 */
export const renditionLimitMs = (durationMs: number, r: Rendition): number =>
  Math.max(20 * 60_000, Math.ceil(Math.max(0, durationMs) * 3 * LADDER[r].weight));

export interface EncodeInput {
  src: string;
  /** the probed duration (ms): the output is capped at it + OUTPUT_MARGIN_MS */
  durationMs: number;
  /** the demuxer the probe found (`mov` | `matroska`): the input is forced to it */
  demuxer: string;
  rendition: Rendition;
  displayW: number;
  displayH: number;
  srcFps: number;
  hasAudio: boolean;
  outDir: string;
  threads: number;
  /** the retry after an OOM kill (§5.5): a shorter lookahead, less memory */
  lowMemory?: boolean;
}

/** Formats a source may be (`-format_whitelist`): what the probe accepts. */
export const FORMAT_WHITELIST = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm';

/** The ffmpeg arguments of one rendition (§5.3's command, the progress on stdout every 5 s). */
export function encodeArgs(i: EncodeInput): string[] {
  const step = LADDER[i.rendition];
  const { w, h } = outputSize(i.displayW, i.displayH, step.short);
  const fps = outputFps(i.srcFps);
  const g = String(gopFrames(fps));
  return [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-stats_period', '5',
    '-protocol_whitelist', 'file', '-format_whitelist', FORMAT_WHITELIST, '-f', i.demuxer, '-i', i.src,
    '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
    '-vf', `scale=${w}:${h}:flags=bicubic,setsar=1,fps=${fps}`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-level:v', step.level, '-crf', String(step.crf),
    '-maxrate', `${step.maxrateK}k`, '-bufsize', `${step.bufsizeK}k`,
    '-g', g, '-keyint_min', g, '-sc_threshold', '0', '-force_key_frames', 'expr:gte(t,n_forced*2)',
    '-threads', String(i.threads), ...(i.lowMemory ? ['-rc-lookahead', '10'] : []),
    ...(i.hasAudio ? ['-c:a', 'aac', '-b:a', `${step.audioK}k`, '-ac', '2', '-ar', '48000'] : ['-an']),
    '-t', outputCapArg(i.durationMs),
    '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4', '-start_number', '1',
    '-hls_fmp4_init_filename', 'init.mp4', '-hls_segment_filename', `${i.outDir}/%05d.m4s`, `${i.outDir}/clear.m3u8`,
  ];
}

/**
 * The poster (§5.1 step 10): a JPEG at 10 % of the duration (at 0 s with `fromStart`), 640 px wide (never upscaled);
 * one frame, and the output capped like every encode (`-t`).
 */
export function posterArgs(src: string, demuxer: string, durationMs: number, out: string, fromStart = false): string[] {
  const at = fromStart ? 0 : Math.max(0, Math.floor(durationMs / 10) / 1000);
  return [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-format_whitelist', FORMAT_WHITELIST,
    '-ss', at.toFixed(3), '-f', demuxer, '-i', src, '-map', '0:v:0', '-frames:v', '1',
    '-vf', 'scale=w=min(640\\,iw):h=-2:flags=bicubic,setsar=1', '-q:v', '4', '-t', outputCapArg(durationMs), '-f', 'image2', '-update', '1', '-y', out,
  ];
}
