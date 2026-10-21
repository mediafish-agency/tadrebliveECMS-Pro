import { HttpClient, HttpEventType, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { lastValueFrom } from 'rxjs';
import { tap } from 'rxjs/operators';
import { LRN_PDF_MIME, LRN_UPLOAD_LIMITS, type LrnMediaDto } from '@ecms/shared';
import { LearningApi } from './learning-api';

/** Why the browser refuses a file before asking the API. */
export type LrnUploadRefusal = 'not_pdf' | 'pdf_too_large';

export function pdfRefusal(file: File): LrnUploadRefusal | null {
  if (file.type !== LRN_PDF_MIME && !/\.pdf$/i.test(file.name)) return 'not_pdf';
  return file.size > LRN_UPLOAD_LIMITS.pdfMaxBytes ? 'pdf_too_large' : null;
}

/**
 * OWNER: L-W2. «ملفات التعلّم» uploads (§4.3, §5.1): POST LEARNING_PATHS.uploads reserves the bytes and answers one
 * presigned PUT (a PDF is ≤ 50 MB, always one PUT; videos and their multipart uploads are P2: learn_video_off), the
 * browser PUTs the file there with the given headers (progress reported), then POST …/complete with the parts. The
 * PUT goes to the bucket's own address: HttpClient adds no staff token to it (the interceptor touches /api/ only). A
 * failed PUT aborts the upload (the reservation is released).
 */
@Injectable({ providedIn: 'root' })
export class LrnUploader {
  private readonly api = inject(LearningApi);
  private readonly http = inject(HttpClient);

  async pdf(file: File, onProgress: (fraction: number) => void): Promise<LrnMediaDto> {
    const start = await this.api.startUpload({ kind: 'pdf', name: file.name.slice(0, 200), bytes: file.size, mime: LRN_PDF_MIME });
    if (start.mode !== 'single') {
      await this.api.abortUpload(start.mediaId).catch(() => undefined);
      throw new Error('multipart uploads are not used for PDFs');
    }
    try {
      await lastValueFrom(this.http.put(start.url, file, { headers: new HttpHeaders(start.headers), reportProgress: true, observe: 'events' }).pipe(
        tap((e) => {
          if (e.type === HttpEventType.UploadProgress && e.total) onProgress(Math.min(0.99, e.loaded / e.total));
        }),
      ));
    } catch (e) {
      await this.api.abortUpload(start.mediaId).catch(() => undefined);
      throw e;
    }
    const media = await this.api.completeUpload(start.mediaId, { parts: [] });
    onProgress(1);
    return media;
  }
}
