import { Injectable, inject } from '@angular/core';
import { LRN_UPLOAD_LIMITS, type LrnMediaDto, type LrnUploadPartUrl } from '@ecms/shared';
import { LearningApi } from './learning-api';
import { putWithProgress } from './lrn-upload';

/** The tab's memory of an upload in progress (sessionStorage): the same file chosen again resumes it. */
interface Resume {
  mediaId: number;
  done: number[];
}
const resumeKey = (f: File): string => `lrn-video-upload:${f.name}:${f.size}:${f.lastModified}`;
function readResume(f: File): Resume | null {
  try {
    const raw = sessionStorage.getItem(resumeKey(f));
    return raw ? (JSON.parse(raw) as Resume) : null;
  } catch {
    return null;
  }
}
function writeResume(f: File, r: Resume | null): void {
  try {
    if (r) sessionStorage.setItem(resumeKey(f), JSON.stringify(r));
    else sessionStorage.removeItem(resumeKey(f));
  } catch {
    /* private mode: no resume, the upload still runs */
  }
}

/** How long the browser may take to read a video's duration before the upload starts without it. */
const DURATION_READ_MS = 8000;

/**
 * The video's duration as the browser reads it from the file's metadata (seconds; null when it cannot: an unknown codec,
 * a file it cannot parse, no answer within DURATION_READ_MS). Phase 10 (B2's contract `LrnUploadStart.durationSec`): the
 * API reserves the renditions' upper bound for that duration instead of the source's size, so the storage figure is
 * right from the start; without it the worker's probe re-reserves with ffprobe's duration.
 */
export function videoDurationSec(file: Blob, timeoutMs = DURATION_READ_MS): Promise<number | null> {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    const el = document.createElement('video');
    const url = URL.createObjectURL(file);
    let settled = false;
    const done = (v: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
      resolve(v);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    el.preload = 'metadata';
    el.muted = true;
    // the API takes up to a week (anything longer is a broken header: the worker's probe decides then)
    el.onloadedmetadata = () => done(Number.isFinite(el.duration) && el.duration > 0 && el.duration <= 7 * 24 * 3600 ? Math.round(el.duration * 1000) / 1000 : null);
    el.onerror = () => done(null);
    el.src = url;
  });
}

/** The API's error code of a failed call. */
const codeOf = (e: unknown): string | null => ((e as { error?: { code?: unknown } })?.error?.code as string | undefined) ?? null;

/**
 * OWNER: video-core (Phase 9b; docs/PHASE9-LMS-PLAN.md §5.1 step 1, §4.3). A video straight from the browser to the
 * learning bucket: POST LEARNING_PATHS.uploads (with the duration the browser read — Phase 10: the reservation is the
 * renditions' bound for it — the size reserved against the center's storage; 409 learn_video_off /
 * learn_quota_exceeded, 413, 429) → one presigned PUT (≤ 64 MiB) or a MULTIPART upload in 16 MiB parts, 3 in flight,
 * each part retried 3 times, more part URLs fetched 50 at a time (each URL lives an hour), progress over the whole file →
 * POST …/complete (the API checks with ListParts: a 422 learn_upload_incomplete {missing, wrongSize} sends those parts
 * again, once). The part list stays in sessionStorage: choosing the same file again in this tab RESUMES the upload. The
 * file never passes through the API (F8). Abort releases the reservation.
 */
@Injectable({ providedIn: 'root' })
export class LrnVideoUploader {
  private readonly api = inject(LearningApi);

  async video(file: File, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<LrnMediaDto> {
    const U = LRN_UPLOAD_LIMITS;
    let resume = readResume(file);
    if (resume) {
      const m = await this.api.mediaItem(resume.mediaId).catch(() => null);
      if (!m || m.status !== 'uploading') {
        writeResume(file, null);
        resume = null;
        if (m && m.status !== 'deleted') return m;
      }
    }
    let mediaId: number;
    let urls = new Map<number, string>();
    let partSize: number = U.partBytes;
    let partCount = 1;
    if (!resume) {
      const durationSec = await videoDurationSec(file);
      const start = await this.api.startUpload({
        kind: 'video', name: file.name.slice(0, 200), bytes: file.size, mime: file.type || 'video/mp4', ...(durationSec ? { durationSec } : {}),
      });
      mediaId = start.mediaId;
      if (start.mode === 'single') {
        try {
          await putWithProgress(start.url, file, start.headers, onProgress);
        } catch (e) {
          await this.api.abortUpload(mediaId).catch(() => undefined);
          throw e;
        }
        const media = await this.api.completeUpload(mediaId, { parts: [] });
        onProgress(1);
        return media;
      }
      partSize = start.partSize;
      partCount = start.partCount;
      urls = new Map(start.parts.map((p: LrnUploadPartUrl) => [p.n, p.url]));
      resume = { mediaId, done: [] };
      writeResume(file, resume);
    } else {
      mediaId = resume.mediaId;
      partCount = Math.max(1, Math.ceil(file.size / partSize));
    }
    const sizeOf = (n: number): number => (n < partCount ? partSize : file.size - (n - 1) * partSize);
    const done = new Set(resume.done);
    const inFlight = new Map<number, number>();
    const report = () => {
      let bytes = 0;
      for (const n of done) bytes += sizeOf(n);
      for (const [n, f] of inFlight) bytes += sizeOf(n) * f;
      onProgress(Math.min(0.99, bytes / file.size));
    };
    const urlOf = async (n: number): Promise<string> => {
      const have = urls.get(n);
      if (have) return have;
      const r = await this.api.moreParts(mediaId, n, Math.min(U.morePartsMax, partCount - n + 1));
      for (const p of r.parts) urls.set(p.n, p.url);
      return urls.get(n)!;
    };
    const sendParts = async (list: number[]) => {
      let next = 0;
      const worker = async () => {
        while (next < list.length) {
          if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
          const n = list[next++]!;
          const blob = file.slice((n - 1) * partSize, (n - 1) * partSize + sizeOf(n));
          for (let tryNo = 1; ; tryNo++) {
            try {
              await putWithProgress(await urlOf(n), blob, {}, (f) => {
                inFlight.set(n, f);
                report();
              });
              break;
            } catch (e) {
              if (tryNo >= 3) throw e;
              urls.delete(n); // a fresh URL for the retry (an expired one is 403)
              await new Promise((r) => setTimeout(r, 1000 * tryNo));
            }
          }
          inFlight.delete(n);
          done.add(n);
          writeResume(file, { mediaId, done: [...done] });
          report();
        }
      };
      await Promise.all(Array.from({ length: U.parallelParts }, worker));
    };
    const all = Array.from({ length: partCount }, (_, i) => i + 1);
    await sendParts(all.filter((n) => !done.has(n)));
    const complete = () => this.api.completeUpload(mediaId, { parts: all.map((n) => ({ n, bytes: sizeOf(n) })) });
    let media: LrnMediaDto;
    try {
      media = await complete();
    } catch (e) {
      if (codeOf(e) !== 'learn_upload_incomplete') throw e;
      const d = (e as { error?: { details?: { missing?: number[]; wrongSize?: number[] } } }).error?.details ?? {};
      const again = [...new Set([...(d.missing ?? []), ...(d.wrongSize ?? [])])].filter((n) => n >= 1 && n <= partCount);
      for (const n of again) {
        done.delete(n);
        urls.delete(n);
      }
      await sendParts(again);
      media = await complete();
    }
    writeResume(file, null);
    onProgress(1);
    return media;
  }

  /** Give up an upload in progress (the reservation is released). */
  async abort(file: File): Promise<void> {
    const r = readResume(file);
    writeResume(file, null);
    if (r) await this.api.abortUpload(r.mediaId).catch(() => undefined);
  }
}
