import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  LEARNING_PATHS, type LrnMediaDto, type LrnPlaySessionsResponse, type LrnSecurityEventKind, type LrnSecurityEventsResponse, type PlayBeat,
  type PlayBeatAnswer, type PlayStart,
} from '@ecms/shared';

/**
 * OWNER: video-core (Phase 9b, V1's staff screens). The staff side of protected video (@ecms/shared LEARNING_PATHS
 * mediaRetry / mediaPlay / staffPlay* / playSessions / playSessionRevoke / securityEvents): a failed video back to the
 * queue, the staff preview (its beats and end; its playlists and keys are hls.js's own requests), the sessions search by
 * the watermark code, «إيقاف الجلسة», «تنبيهات الحماية». Promise-based like LearningApi; errors are the API's
 * `{code, message}` (Toast.error).
 */
@Injectable({ providedIn: 'root' })
export class VideoApi {
  private readonly http = inject(HttpClient);

  retry = (mediaId: number) => firstValueFrom(this.http.post<LrnMediaDto>(LEARNING_PATHS.mediaRetry(mediaId), {}));
  preview = (mediaId: number) => firstValueFrom(this.http.post<PlayStart>(LEARNING_PATHS.mediaPlay(mediaId), {}));
  beat = (sid: string, b: PlayBeat) => firstValueFrom(this.http.post<PlayBeatAnswer>(LEARNING_PATHS.staffPlayBeat(sid), b));
  end = (sid: string, pos: number) => firstValueFrom(this.http.post<void>(LEARNING_PATHS.staffPlayEnd(sid), { pos }));

  sessions(q: { studentId?: number | null; wmCode?: string | null; before?: string | null }): Promise<LrnPlaySessionsResponse> {
    let p = new HttpParams();
    if (q.studentId) p = p.set('studentId', String(q.studentId));
    if (q.wmCode) p = p.set('wmCode', q.wmCode);
    if (q.before) p = p.set('before', q.before);
    return firstValueFrom(this.http.get<LrnPlaySessionsResponse>(LEARNING_PATHS.playSessions, { params: p }));
  }

  revoke = (sid: string) => firstValueFrom(this.http.post<void>(LEARNING_PATHS.playSessionRevoke(sid), {}));
  /** one device of a student («إلغاء الجهاز»; learning:manage — L-A1's route) */
  releaseDevice = (studentId: number, deviceId: number) => firstValueFrom(this.http.delete<void>(LEARNING_PATHS.studentDevice(studentId, deviceId)));

  events(q: { kind?: LrnSecurityEventKind | null; studentId?: number | null; before?: number | null }): Promise<LrnSecurityEventsResponse> {
    let p = new HttpParams();
    if (q.kind) p = p.set('kind', q.kind);
    if (q.studentId) p = p.set('studentId', String(q.studentId));
    if (q.before) p = p.set('before', String(q.before));
    return firstValueFrom(this.http.get<LrnSecurityEventsResponse>(LEARNING_PATHS.securityEvents, { params: p }));
  }
}
