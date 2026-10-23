/**
 * The probe (docs/PHASE9-LMS-PLAN.md §5.1 step 6): `ffprobe -show_streams -show_format -of json` on the downloaded source
 * (local file only, the allowed formats only, 60-s timeout) → what POST probe sends, plus what the encode needs (the
 * demuxer to force, the display size). Pure parsing; a source the worker cannot or must not encode is a `reject`.
 */
import { FORMAT_WHITELIST } from './ladder.js';
import type { ProbeReject } from './protocol.js';

export const probeArgs = (src: string): string[] => [
  '-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', FORMAT_WHITELIST, '-show_streams', '-show_format', '-of', 'json', src,
];

/** Video codecs the worker encodes from = the API's probe rule (worker.service.ts): what phones, cameras and screen recorders write. */
export const VIDEO_CODECS = ['h264', 'hevc', 'vp9', 'av1'] as const;
/** The smallest side the API accepts (smaller: too_small). */
export const MIN_SIDE = 144;
export const AUDIO_CODECS = ['aac', 'mp3', 'opus', 'vorbis', 'ac3', 'eac3', 'alac', 'flac', 'pcm_s16le', 'pcm_s16be', 'pcm_s24le', 'pcm_f32le', 'amr_nb', 'amr_wb'] as const;

export interface ProbeResult {
  durationMs: number;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  displayW: number;
  displayH: number;
  fps: number;
  vCodec: string;
  aCodec: string | null;
  hasAudio: boolean;
  /** the ffmpeg demuxer to force (`-f`) */
  demuxer: 'mov' | 'matroska';
}

interface FfStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  nb_frames?: string;
  sample_aspect_ratio?: string;
  disposition?: { attached_pic?: number };
  tags?: { rotate?: string; DURATION?: string };
  side_data_list?: { side_data_type?: string; rotation?: number }[];
}
interface FfProbe { streams?: FfStream[]; format?: { format_name?: string; duration?: string } }

const rate = (s: string | undefined): number => {
  if (!s) return 0;
  const [a, b] = s.split('/').map(Number);
  if (!Number.isFinite(a) || !a) return 0;
  return b ? a! / b : a!;
};

function rotationOf(v: FfStream): 0 | 90 | 180 | 270 {
  let deg = 0;
  const side = v.side_data_list?.find((d) => typeof d.rotation === 'number');
  if (side) deg = side.rotation!;
  else if (v.tags?.rotate) deg = Number(v.tags.rotate) || 0;
  const n = ((Math.round(deg / 90) * 90) % 360 + 360) % 360;
  return n as 0 | 90 | 180 | 270;
}

/** A positive finite number of seconds, or null (ffprobe's `N/A`, absent, 0). */
const secs = (s: string | undefined): number | null => {
  const n = Number(s);
  return s !== undefined && s !== '' && Number.isFinite(n) && n > 0 ? n : null;
};

/** Matroska's per-track `DURATION` tag (`HH:MM:SS.nnnnnnnnn`), in seconds, or null. */
const tagSecs = (t: string | undefined): number | null => {
  const m = /^(\d{1,4}):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(t?.trim() ?? '');
  if (!m) return null;
  const n = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return n > 0 ? n : null;
};

/**
 * The durations' agreement (security review #2): the container's `format.duration` is one header field an upload
 * can shrink (mvhd / mdhd / tkhd / elst in an MP4, Segment Info in a Matroska file) while the samples behind it run ten
 * times longer. Every other measure of the same file must agree with it: the video stream's duration (or Matroska's
 * DURATION tag), the video's sample count ÷ its frame rate (a sample table cannot hold fewer samples than the decoder
 * reads), and an audio track — which may END EARLIER than the picture (a muted tail), never run later. They may differ
 * by the API's own rendition tolerance, max(12 s, 5 %); more is a refusal (`unsupported`, permanent). A measure that
 * is absent (a Matroska file has no sample count) is skipped; the encode's `-t` and its out_time watchdog (job.ts)
 * hold such a file to its declared duration anyway.
 */
export const DURATION_TOLERANCE = { ratio: 0.05, minSec: 12 } as const;

/** ffprobe's JSON → the probe, or why the source is refused (permanent). */
export function parseProbe(json: string): { ok: true; probe: ProbeResult } | { ok: false; reject: ProbeReject; detail: string } {
  let p: FfProbe;
  try {
    p = JSON.parse(json) as FfProbe;
  } catch {
    return { ok: false, reject: 'unsupported', detail: 'probe output unreadable' };
  }
  const fmt = p.format?.format_name ?? '';
  const demuxer = fmt.split(',').includes('mov') ? 'mov' : fmt.split(',').includes('matroska') ? 'matroska' : null;
  if (!demuxer) return { ok: false, reject: 'unsupported', detail: `container ${fmt.slice(0, 40) || 'unknown'}` };
  const streams = p.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!v || !v.width || !v.height) return { ok: false, reject: 'no_video', detail: 'no video stream' };
  const vCodec = v.codec_name ?? 'unknown';
  if (!(VIDEO_CODECS as readonly string[]).includes(vCodec)) return { ok: false, reject: 'unsupported', detail: `video codec ${vCodec.slice(0, 40)}` };
  const a = streams.find((s) => s.codec_type === 'audio');
  const aCodec = a?.codec_name ?? null;
  // an audio track in a codec the worker does not take is dropped, never a reason to refuse the lesson
  const hasAudio = !!aCodec && (AUDIO_CODECS as readonly string[]).includes(aCodec);
  const declared = secs(p.format?.duration) ?? secs(v.duration) ?? tagSecs(v.tags?.DURATION);
  if (declared === null) return { ok: false, reject: 'unsupported', detail: 'no duration' };
  let fps = rate(v.avg_frame_rate);
  if (!fps || fps > 240) fps = rate(v.r_frame_rate);
  if (!fps || fps > 240) fps = 30;
  // every measure of the length (see DURATION_TOLERANCE): the declared one, the video's, its frames ÷ fps, the audio's
  const frames = Number(v.nb_frames);
  const measures: [string, number][] = [['format', declared]];
  const vDur = secs(v.duration) ?? tagSecs(v.tags?.DURATION);
  if (vDur !== null) measures.push(['video', vDur]);
  if (Number.isInteger(frames) && frames > 0) measures.push(['frames', frames / fps]);
  const aDur = a ? (secs(a.duration) ?? tagSecs(a.tags?.DURATION)) : null;
  const longest = Math.max(...measures.map(([, s]) => s));
  if (aDur !== null && aDur > longest) measures.push(['audio', aDur]);
  const hi = Math.max(...measures.map(([, s]) => s));
  const lo = Math.min(...measures.map(([, s]) => s));
  if (hi - lo > Math.max(DURATION_TOLERANCE.minSec, DURATION_TOLERANCE.ratio * hi)) {
    return { ok: false, reject: 'unsupported', detail: `durations disagree: ${measures.map(([k, s]) => `${k} ${s.toFixed(1)} s`).join(', ')}` };
  }
  // the longest agreeing measure: the API's too_long and the encode's -t see the most the file can hold
  const durS = hi;
  const rotation = rotationOf(v);
  // non-square pixels: the display width is the coded one × the sample aspect ratio
  const [sn, sd] = (v.sample_aspect_ratio ?? '1:1').split(':').map(Number);
  const sar = sn && sd ? sn / sd : 1;
  const w = Math.max(2, Math.round(v.width * sar));
  const swap = rotation === 90 || rotation === 270;
  const displayW = swap ? v.height : w;
  const displayH = swap ? w : v.height;
  if (Math.min(displayW, displayH) < MIN_SIDE) return { ok: false, reject: 'too_small', detail: `${displayW}x${displayH}` };
  return {
    ok: true,
    probe: {
      durationMs: Math.round(durS * 1000), width: v.width, height: v.height, rotation, displayW, displayH,
      fps: Math.round(fps * 1000) / 1000, vCodec, aCodec: hasAudio ? aCodec : null, hasAudio, demuxer,
    },
  };
}
