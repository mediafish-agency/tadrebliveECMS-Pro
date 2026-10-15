/**
 * GET /api/notifications/stream — the live channel (SSE read with fetch + `Authorization: Bearer`, not EventSource).
 * The global guards run first, so a missing / expired token answers 401 JSON and a suspended center 423 JSON.
 *
 *   1. caps (hub.open): the user's 5th stream closes their oldest (bye limit); a full center (200) or process (1000),
 *      or a server shutting down, answers 503 stream_busy;
 *   2. headers: text/event-stream, no-cache / no-transform, X-Accel-Buffering: no, flushed at once;
 *   3. the access token's expiry (the ticker sends `reauth` within 60 s of it);
 *   4. `hello {unread, lastId}`, then — with Last-Event-ID — what was missed (≤ 50, `replay: true`), read in one
 *      statement; notifications published meanwhile that hello already counted (id ≤ lastId) also go out as replays;
 *   5. from then on the stream holds NO database connection: events come from the in-memory hub.
 */
import { Controller, Get, Logger, Req, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { canReadChat, canSeeBalances, canSendReminders, canSendResults, isTeacherLimited, userCan, type L } from '@ecms/shared';
import { bearerToken } from '../../auth/guards/jwt-auth.guard.js';
import { ACCESS_TTL_SEC, TokenService } from '../../auth/token.service.js';
import { apiError } from '../../core/http/errors.js';
import { currentTenant, currentUser, tdb } from '../../core/tenancy/tenant-context.js';
import { notificationHub, replayPayload, retryMsFor, sseFrame, type HubStream } from './hub.js';
import { openingState } from './notifications.service.js';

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
  @SkipThrottle() // cheap and bounded by the hub's caps; a whole office behind one IP must not run out of requests
  async stream(@Req() req: Request, @Res() res: Response): Promise<void> {
    const user = currentUser();
    const tenant = currentTenant();
    const db = tdb();
    const token = bearerToken(req);
    const expiresAt = (token ? this.tokens.expiresAt(token) : null) ?? Date.now() + ACCESS_TTL_SEC * 1000;
    const hub = notificationHub();

    const see = {
      money: canSeeBalances(user), attendance: userCan(user, 'attendance:mark'), teacherId: isTeacherLimited(user) ? (user.teacherId ?? -1) : null,
      // Phase 5: the inbox's events (never a teacher-limited user) and the send chips' statuses
      chat: canReadChat(user), waStatus: canSendReminders(user) || canSendResults(user),
    };
    const opened = hub.open({ tenant, userId: user.id, tokenVersion: user.tokenVersion, expiresAt, sink: res, see });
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
      const { missed, ...hello } = await openingState(db, user.id, lastEventId(req), REPLAY_MAX);
      if (stream.closed) return;
      this.opening(stream, sseFrame('hello', hello) + missed.map((item) => sseFrame('notification', replayPayload(item), item.id)).join(''));
      hub.ready(stream, new Set(missed.map((i) => i.id)), hello.lastId);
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
