import { Injectable, inject } from '@angular/core';
import { LRN_PDF_MIME, LRN_UPLOAD_LIMITS, type LrnMediaDto } from '@ecms/shared';
import { LearningApi } from './learning-api';

/** Why the browser refuses a file before asking the API. */
export type LrnUploadRefusal = 'not_pdf' | 'pdf_too_large';

export function pdfRefusal(file: File): LrnUploadRefusal | null {
  if (file.type !== LRN_PDF_MIME && !/\.pdf$/i.test(file.name)) return 'not_pdf';
  return file.size > LRN_UPLOAD_LIMITS.pdfMaxBytes ? 'pdf_too_large' : null;
}

/**
 * PUT `body` to a presigned URL with exactly `headers`, reporting progress. A plain XMLHttpRequest, NOT HttpClient: the
 * staff interceptor adds the bearer to every `/api/` URL, and the local store's URLs are `/api/public/learn-files/<token>`
 * (the token is the authorization; a bucket's URL must carry nothing else either).
 */
export function putWithProgress(url: string, body: Blob, headers: Record<string, string>, onProgress: (f: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.min(0.99, e.loaded / e.total));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(Object.assign(new Error(`PUT ${xhr.status}`), { status: xhr.status })));
    xhr.onerror = () => reject(new Error('PUT failed'));
    xhr.send(body);
  });
}

/**
 * OWNER: L-W2. «ملفات التعلّم» uploads (§4.3, §5.1): POST LEARNING_PATHS.uploads reserves the bytes and answers one
 * presigned PUT (a PDF is ≤ 50 MB, always one PUT; videos and their multipart uploads are P2: learn_video_off), the
 * browser PUTs the file there with the given headers exactly (progress reported), then POST …/complete. A failed PUT
 * aborts the upload (the reservation is released).
 */
@Injectable({ providedIn: 'root' })
export class LrnUploader {
  private readonly api = inject(LearningApi);

  async pdf(file: File, onProgress: (fraction: number) => void): Promise<LrnMediaDto> {
    const start = await this.api.startUpload({ kind: 'pdf', name: file.name.slice(0, 200), bytes: file.size, mime: LRN_PDF_MIME });
    if (start.mode !== 'single') {
      await this.api.abortUpload(start.mediaId).catch(() => undefined);
      throw new Error('multipart uploads are not used for PDFs');
    }
    try {
      await putWithProgress(start.url, file, start.headers, onProgress);
    } catch (e) {
      await this.api.abortUpload(start.mediaId).catch(() => undefined);
      throw e;
    }
    const media = await this.api.completeUpload(start.mediaId, { parts: [] });
    onProgress(1);
    return media;
  }
}
