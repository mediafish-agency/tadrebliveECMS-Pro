/**
 * OWNER: player-embeds (Phase 9b, W4). The staff preview's way to the API for `ecms-lrn-player` (video-core's routes:
 * POST LEARNING_PATHS.mediaPlay(mediaId) → PlayStart with `/api/learning/play/<sid>/…`; its playlists, keys, beat and
 * end need the STAFF bearer — hls.js adds it to same-origin /api/ requests through the transport's `bearer`):
 *
 *   <ecms-lrn-player [transport]="staffPlayTransport(http, () => auth.accessToken(), media.id)" audience="staff" … />
 *
 * The staff preview's watermark shows the member's name (the API's lines), and the same tamper checks run.
 */
import type { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { LEARNING_PATHS, type PlayBeatAnswer, type PlayStart } from '@ecms/shared';
import type { LrnPlayTransport } from '@ecms/client/learn/player-core';

export function staffPlayTransport(http: HttpClient, token: () => string | null, mediaId: number): LrnPlayTransport {
  return {
    start: () => firstValueFrom(http.post<PlayStart>(LEARNING_PATHS.mediaPlay(mediaId), {})),
    beat: (sid, body) => firstValueFrom(http.post<PlayBeatAnswer>(LEARNING_PATHS.staffPlayBeat(sid), body)),
    end: (sid, pos) => {
      const t = token();
      if (!t || typeof fetch !== 'function') return;
      void fetch(LEARNING_PATHS.staffPlayEnd(sid), {
        method: 'POST', keepalive: true, credentials: 'same-origin', body: JSON.stringify({ pos: Math.max(0, Math.floor(pos)) }),
        headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
      }).catch(() => undefined);
    },
    bearer: token,
  };
}
