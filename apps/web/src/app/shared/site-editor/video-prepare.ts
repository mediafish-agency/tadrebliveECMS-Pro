/**
 * Video uploads of the platform's media library (Phase 7, docs/PHASE7-PLAN.md §C.2): the MP4 itself is sent as it is
 * (the server checks it: core/media/video.ts — H.264 with its index first, ≤ MEDIA_LIMITS.video's 24 MiB and 240 s,
 * metadata blanked), and its poster is a frame the browser captures from it — drawn on a canvas, then prepared like any
 * picture (image-prepare.ts prepareMedia: the WebP copies, the share image) and uploaded first, so the video's
 * `<video poster>` and its thumbnails are ordinary library images. A browser that cannot decode the file (another codec)
 * cannot make its poster: the upload says so before anything is sent.
 */
import { MEDIA_LIMITS } from '@ecms/shared';
import { MediaPrepareError } from './image-prepare';

/** The `accept` of the video upload (MP4 only: what the server takes). */
export const VIDEO_ACCEPT = 'video/mp4';

/** The file is an MP4 within the server's size limit (otherwise MediaPrepareError `video_type` / `video_too_large`). */
export function checkVideoFile(file: Blob & { name?: string }): void {
  const mp4 = file.type === 'video/mp4' || (!file.type && /\.mp4$/i.test(file.name ?? ''));
  if (!mp4) throw new MediaPrepareError('video_type');
  if (file.size > MEDIA_LIMITS.video.maxBytes) throw new MediaPrepareError('video_too_large');
}

/** Whether a picked file is meant as a video (the library's one upload button takes both). */
export const isVideoFile = (file: Blob & { name?: string }): boolean => file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(file.name ?? '');

/** Where the poster frame is taken: a quarter in, at most one second (the first frame is often a fade from black). */
export const posterTime = (durationSec: number): number => (Number.isFinite(durationSec) && durationSec > 0 ? Math.min(1, durationSec / 4) : 0);

/**
 * The poster of a video file: one frame as a PNG at the video's own size (MediaPrepareError `video_unreadable` when this
 * browser cannot decode it within 15 s).
 */
export async function captureVideoFrame(file: Blob, timeoutMs = 15_000): Promise<Blob> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    await new Promise<void>((ok, fail) => {
      const timer = setTimeout(() => fail(new MediaPrepareError('video_unreadable')), timeoutMs);
      const done = (fn: () => void) => () => { clearTimeout(timer); fn(); };
      video.addEventListener('error', done(() => fail(new MediaPrepareError('video_unreadable'))), { once: true });
      video.addEventListener('loadeddata', () => {
        video.addEventListener('seeked', done(ok), { once: true });
        video.currentTime = posterTime(video.duration);
      }, { once: true });
      video.src = url;
    });
    if (!video.videoWidth || !video.videoHeight) throw new MediaPrepareError('video_unreadable');
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const g = canvas.getContext('2d');
    if (!g) throw new MediaPrepareError('video_unreadable');
    g.drawImage(video, 0, 0);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
    if (!blob) throw new MediaPrepareError('video_unreadable');
    return blob;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** A video's length as m:ss (left to right in both languages). */
export function durationText(ms: number | null | undefined): string {
  if (!ms || ms < 0) return '';
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
