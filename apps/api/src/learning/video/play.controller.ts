/**
 * The learner's protected playback routes (L-V1; docs/PHASE9-LMS-PLAN.md §4.5; @ecms/shared LEARN_PATHS.student(id).play,
 * LEARN_PATHS.play*):
 *   POST student/:id/learn/lessons/:lessonId/play   @PortalApi @LearningLearner @AllowReadOnly  PlayStartRequest → PlayStart
 *   GET  learn/play/:sid/master.m3u8?t=             @PortalPlay  the session's master playlist
 *   GET  learn/play/:sid/:rendition.m3u8?t=         @PortalPlay  a rendition's media playlist (ticketed key URIs)
 *   GET  learn/play/:sid/k/:group?t=                @PortalPlay  16 bytes (application/octet-stream)
 *   POST learn/play/:sid/beat                       @PortalApi @LearningLearner @AllowReadOnly  PlayBeat → PlayBeatAnswer
 *   POST learn/play/:sid/end                        @PortalApi @LearningLearner @AllowReadOnly  {pos} → 204
 * Every answer is `no-store`; playlists and keys `nosniff` + `Cross-Origin-Resource-Policy: same-origin`. The playback
 * routes skip the per-IP throttler (a class behind one NAT, F7) for their own per-session limits (play.service.ts). The
 * access log gets ONE row per start (route key `learn`), never one per beat, key or playlist.
 */
import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Req, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { LRN_RENDITIONS, type PlayBeatAnswer, type PlayStart } from '@ecms/shared';
import { AllowReadOnly, LearningLearner, PortalApi, PortalPlay } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentTenant, tdb } from '../../core/tenancy/tenant-context.js';
import { currentPortal } from '../../portal/contracts.js';
import { learnError } from '../learning-http.js';
import { HLS_CONTENT_TYPE } from './playlists.js';
import { LEARNER_PLAY_BASE, PlayService, type PlaySession } from './play.service.js';
import { verifiedSession } from './play-verifier.js';

export const PlayStartSchema = z.strictObject({ client: z.enum(['mse', 'native', 'app_android', 'app_ios', 'app_desktop']) });
export const PlayBeatSchema = z.strictObject({
  pos: z.number().min(0).max(86_400),
  playing: z.boolean(),
  level: z.enum(LRN_RENDITIONS).nullable(),
  bytes: z.number().int().min(0).max(10_000_000_000),
  buffered: z.number().min(0).max(86_400),
  visible: z.boolean(),
  fullscreen: z.boolean(),
  events: z.strictObject({
    tamper: z.number().int().min(0).max(1000).optional(), devtools: z.number().int().min(0).max(1000).optional(),
    capture_detected: z.number().int().min(0).max(1000).optional(), screenshot: z.number().int().min(0).max(1000).optional(),
  }).default({}),
});
export const PlayEndSchema = z.strictObject({ pos: z.number().min(0).max(86_400) });

const SECURE_HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' } as const;

export function sendPlaylist(res: Response, text: string): void {
  res.status(200).set({ ...SECURE_HEADERS, 'content-type': HLS_CONTENT_TYPE }).send(text);
}

export function sendKey(res: Response, key: Buffer): void {
  res.status(200).set({ ...SECURE_HEADERS, 'content-type': 'application/octet-stream' }).send(key);
}

@Controller('api/portal')
export class LearnPlayController {
  constructor(private readonly play: PlayService) {}

  /** The learner's own session (404 learn_not_found otherwise: no oracle). */
  private async mine(sid: string): Promise<PlaySession> {
    const p = currentPortal();
    const s = await this.play.sessionFor(tdb(), currentTenant(), sid);
    if (!s || s.studentId === null || s.identityId !== p.identityId || !p.learnerIds.includes(s.studentId)) throw learnError('learn_not_found');
    return s;
  }

  @Post('student/:id/learn/lessons/:lessonId/play')
  @PortalApi() @LearningLearner() @AllowReadOnly()
  @HttpCode(200)
  start(@Param('id', ParseIntPipe) id: number, @Param('lessonId', ParseIntPipe) lessonId: number, @Body(new ZodPipe(PlayStartSchema)) body: z.infer<typeof PlayStartSchema>,
    @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<PlayStart> {
    res.set('cache-control', 'no-store');
    return this.play.startLearner(id, lessonId, body.client, req);
  }

  @Get('learn/play/:sid/master.m3u8')
  @PortalPlay() @SkipThrottle()
  async master(@Req() req: Request, @Res() res: Response): Promise<void> {
    sendPlaylist(res, await this.play.master(verifiedSession(req)!, LEARNER_PLAY_BASE));
  }

  @Get('learn/play/:sid/:rendition.m3u8')
  @PortalPlay() @SkipThrottle()
  async media(@Param('rendition') rendition: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    sendPlaylist(res, await this.play.media(verifiedSession(req)!, rendition, LEARNER_PLAY_BASE));
  }

  @Get('learn/play/:sid/k/:group')
  @PortalPlay() @SkipThrottle()
  async key(@Param('group', ParseIntPipe) group: number, @Req() req: Request, @Res() res: Response): Promise<void> {
    sendKey(res, await this.play.key(tdb(), verifiedSession(req)!, group));
  }

  @Post('learn/play/:sid/beat')
  @PortalApi() @LearningLearner() @AllowReadOnly() @SkipThrottle()
  @HttpCode(200)
  async beat(@Param('sid') sid: string, @Body(new ZodPipe(PlayBeatSchema)) body: z.infer<typeof PlayBeatSchema>, @Res({ passthrough: true }) res: Response): Promise<PlayBeatAnswer> {
    res.set('cache-control', 'no-store');
    return this.play.beat(tdb(), await this.mine(sid), body);
  }

  @Post('learn/play/:sid/end')
  @PortalApi() @LearningLearner() @AllowReadOnly() @SkipThrottle()
  @HttpCode(204)
  async end(@Param('sid') sid: string, @Body(new ZodPipe(PlayEndSchema)) body: z.infer<typeof PlayEndSchema>): Promise<void> {
    await this.play.end(tdb(), await this.mine(sid), body.pos);
  }
}
