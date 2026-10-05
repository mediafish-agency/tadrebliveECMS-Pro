/**
 * GET /api/notifications/stream — the live channel (SSE read with fetch + `Authorization: Bearer`, not EventSource).
 * The global guards run first, so a missing / expired token answers 401 JSON and a suspended center 423 JSON.
 *
 *   1. caps (hub.open): the user's 5th stream closes their oldest (bye limit); a full center (200) or process (1000),
 *      or a server shutting down, answers 503 stream_busy;
 *   2. headers: text/event-stream, no-cache / no-transform, X-Accel-Buffering: no, flushed at once;
 *   3. the access token's expiry (the ticker sends `reauth` within 60 s of it);
 *   4. `hello {unread, lastId}`, then — with Last-Event-ID — what was missed (≤ 50, `replay: true`);
 *   5. from then on the stream holds NO database connection: events come from the in-memory hub.
 */
import { Controller, Get, Logger, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { L } from '@ecms/shared';
import { bearerToken } from '../../auth/guards/jwt-auth.guard.js';
import { ACCESS_TTL_SEC, TokenService } from '../../auth/token.service.js';
import { apiError } from '../../core/http/errors.js';
import { currentTenant, currentUser, tdb } from '../../core/tenancy/tenant-context.js';
import { notificationHub, replayPayload, retryMsFor, sseFrame, type HubStream } from './hub.js';
import { helloState, missedSince } from './notifications.service.js';

const BUSY: L = {
  ar: 'الإشعارات المباشرة غير متاحة الآن بسبب كثرة الاتصالات، وسيتم تحديثها تلقائيًا.',
  en: 'Live notifications are busy right now; they will refresh automatically',
};
export const STREAM_BUSY_RETRY_MS = 60_000;
const REPLAY_MAX = 50;

const lastEventId = (req: Request): number | null => {
  const raw = req.header('last-event-id')?.trim();
  const n = raw && /^\d{1,15}$/.test(raw) ? Number(raw) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

@Controller('api/notifications')
export class NotificationsStreamController {
  private readonly log = new Logger('NotificationsStream');

  constructor(private readonly tokens: TokenService) {}

  @Get('stream')
  async stream(@Req() req: Request, @Res() res: Response): Promise<void> {
    const user = currentUser();
    const tenant = currentTenant();
    const db = tdb();
    const token = bearerToken(req);
    const expiresAt = (token ? this.tokens.expiresAt(token) : null) ?? Date.now() + ACCESS_TTL_SEC * 1000;
    const hub = notificationHub();

    const opened = hub.open({ tenant, userId: user.id, tokenVersion: user.tokenVersion, expiresAt, sink: res });
    if (!opened.ok) {
      // a full center / process: try again in a minute (polling meanwhile); shutting down: like `bye shutdown`
      const retryMs = opened.reason === 'closing' ? retryMsFor('shutdown') : STREAM_BUSY_RETRY_MS;
      throw apiError(503, 'stream_busy', BUSY, { retryMs, scope: opened.reason });
    }
    const stream = opened.stream;
    res.on('close', () => hub.drop(stream));

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    try {
      const since = lastEventId(req);
      const [hello, missed] = await Promise.all([
        helloState(db, user.id),
        since ? missedSince(db, user.id, since, REPLAY_MAX) : Promise.resolve([]),
      ]);
      if (stream.closed) return;
      this.opening(stream, sseFrame('hello', hello) + missed.map((item) => sseFrame('notification', replayPayload(item), item.id)).join(''));
      hub.ready(stream, new Set(missed.map((i) => i.id)));
      if (expiresAt - Date.now() <= 60_000) hub.reauth(stream);
    } catch (e) {
      this.log.warn(`stream opening failed: ${e instanceof Error ? e.message : String(e)}`);
      hub.close(stream, 'shutdown'); // the client retries in a few seconds
    }
  }

  /** The opening frames go out before anything the hub held meanwhile. */
  private opening(stream: HubStream, frames: string): void {
    try {
      stream.sink.write(frames);
    } catch {
      notificationHub().drop(stream);
    }
  }
}
