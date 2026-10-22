/**
 * OWNER: video-core (Phase 9b). The staff video screens' pure rules (video-staff.spec.ts): the processing state line, the
 * protected-video settings' PUT, the watermark's {time}, the session code as typed, which files are videos. No Angular.
 */
import { LEARNING_PLAYBACK, LRN_VIDEO_EXTENSIONS, LRN_VIDEO_MIMES, LRN_WATERMARK_FIELDS, type LrnMediaDto, type LrnSettingsDto, type LrnSettingsWrite, type LrnWatermarkField } from '@ecms/shared';

/** Where a video stands, as one line of text keys + numbers (pure; video-state.spec.ts). */
export interface VideoStateView {
  key: string;
  params: Record<string, string | number>;
  /** 0–100 while encoding; null otherwise */
  percent: number | null;
  /** ETA: hours with one decimal, or minutes under an hour; null when unknown */
  eta: { key: 'video.etaHours' | 'video.etaMinutes'; n: number } | null;
  place: number | null;
  tone: 'info' | 'warn' | 'bad' | 'good';
}

/** The text of a video's processing state (the lesson editor, «ملفات التعلّم»). */
export function videoStateView(m: Pick<LrnMediaDto, 'status' | 'stage' | 'progress' | 'queuePosition' | 'etaSec' | 'failure'>): VideoStateView {
  const eta = m.etaSec === null || m.etaSec === undefined ? null
    : m.etaSec >= 3600 ? { key: 'video.etaHours' as const, n: Math.round((m.etaSec / 3600) * 10) / 10 } : { key: 'video.etaMinutes' as const, n: Math.max(1, Math.ceil(m.etaSec / 60)) };
  switch (m.status) {
    case 'uploading': return { key: 'video.state.uploading', params: {}, percent: null, eta: null, place: null, tone: 'info' };
    case 'uploaded': {
      const why = m.stage === 'budget' || m.stage === 'full' || m.stage === 'off' ? m.stage : 'waiting';
      return { key: `video.wait.${why}`, params: {}, percent: null, eta: null, place: null, tone: why === 'waiting' ? 'info' : 'warn' };
    }
    case 'queued': return { key: 'video.state.queued', params: {}, percent: null, eta, place: m.queuePosition ?? null, tone: 'info' };
    case 'processing': {
      const stage = m.stage && ['download', 'probe', 'keys', 'encode', 'upload', 'poster', 'complete'].includes(m.stage) ? m.stage : 'download';
      return { key: `video.stage.${stage}`, params: {}, percent: m.progress === null ? null : Math.round(m.progress * 100), eta, place: null, tone: 'info' };
    }
    case 'failed': return { key: 'video.state.failed', params: {}, percent: null, eta: null, place: null, tone: 'bad' };
    case 'ready': return { key: 'video.state.ready', params: {}, percent: null, eta: null, place: null, tone: 'good' };
    default: return { key: 'video.state.deleted', params: {}, percent: null, eta: null, place: null, tone: 'warn' };
  }
}

/** The protected-video part of «إعدادات التعلّم». */
export interface VideoSettingsForm {
  deviceLimit: number;
  concurrentStreams: number;
  fields: LrnWatermarkField[];
  opacity: number;
  keepSourceDays: number;
  nativeHls: boolean;
  video1080p: boolean;
}

export const videoSettingsForm = (s: LrnSettingsDto): VideoSettingsForm => ({
  deviceLimit: s.deviceLimit, concurrentStreams: s.concurrentStreams, fields: [...s.watermark.fields], opacity: s.watermark.opacity,
  keepSourceDays: s.keepSourceDays, nativeHls: s.nativeHls, video1080p: s.video1080p === true,
});

/** The PUT of what changed (pure; video-settings.spec.ts): out-of-range numbers are clamped, the fields kept in order. */
export function videoSettingsWrite(saved: VideoSettingsForm, now: VideoSettingsForm): LrnSettingsWrite {
  const clamp = (n: number, lo: number, hi: number, d: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d);
  const w: LrnSettingsWrite = {};
  const deviceLimit = Math.round(clamp(now.deviceLimit, 1, LEARNING_PLAYBACK.deviceLimitMax, 2));
  const streams = Math.round(clamp(now.concurrentStreams, 1, LEARNING_PLAYBACK.concurrentStreamsMax, 1));
  const keep = Math.round(clamp(now.keepSourceDays, 0, 365, 30));
  const opacity = Math.round(clamp(now.opacity, LEARNING_PLAYBACK.watermark.opacityMin, LEARNING_PLAYBACK.watermark.opacityMax, 0.18) * 100) / 100;
  const fields = LRN_WATERMARK_FIELDS.filter((f) => now.fields.includes(f));
  if (deviceLimit !== saved.deviceLimit) w.deviceLimit = deviceLimit;
  if (streams !== saved.concurrentStreams) w.concurrentStreams = streams;
  if (keep !== saved.keepSourceDays) w.keepSourceDays = keep;
  if (now.nativeHls !== saved.nativeHls) w.nativeHls = now.nativeHls;
  if (now.video1080p !== saved.video1080p) w.video1080p = now.video1080p;
  if (opacity !== saved.opacity || JSON.stringify(fields) !== JSON.stringify(LRN_WATERMARK_FIELDS.filter((f) => saved.fields.includes(f)))) {
    w.watermark = { fields, opacity };
  }
  return w;
}

/** HH:MM now, Western digits (the owner's default). */
export const clockText = (d = new Date()): string => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
/** The watermark's lines with `{time}` filled. */
export const watermarkText = (lines: readonly string[], now = new Date()): string[] => lines.map((l) => l.replace('{time}', clockText(now)));

/** Why the browser refuses a video before asking the API. */
export type VideoRefusal = 'not_video';

export function videoRefusal(file: File): VideoRefusal | null {
  const ext = file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase();
  const ok = (LRN_VIDEO_MIMES as readonly string[]).includes(file.type) || (LRN_VIDEO_EXTENSIONS as readonly string[]).includes(ext);
  return ok ? null : 'not_video';
}

/** A watermark code as staff type it: letters and digits, upper case (pure). */
export const normalizeWmCode = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
