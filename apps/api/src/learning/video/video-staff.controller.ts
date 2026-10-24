/**
 * Staff routes of protected video (L-V1; docs/PHASE9-LMS-PLAN.md §4.2, §4.3, §4.5, §9.1): @LearningStaff() (404
 * learn_disabled until the platform lists the center) + @Can; writes untagged (402 in read_only), GETs untagged.
 *   POST media/:id/retry              learning:teach   → LrnMediaDto: a FAILED video back to the queue (attempts reset;
 *                                                        its reservation re-made — 409 learn_quota_exceeded when it does
 *                                                        not fit); the record rule is «ملفات التعلّم»'s (a teacher-limited
 *                                                        user's own files)
 *   POST media/:id/play               learning:teach   → PlayStart: the STAFF PREVIEW (one per member, no device, the
 *                                                        member's name in the watermark; a teacher-limited member's own files)
 *   GET  play/:sid/master.m3u8?t=     learning:teach   the preview's playlists and keys — the same rules as a learner's
 *   GET  play/:sid/:rendition.m3u8?t=                   (window, rate), the member's own session and a valid ticket
 *   GET  play/:sid/k/:group?t=
 *   POST play/:sid/beat · play/:sid/end learning:teach
 *   GET  play-sessions ?studentId&wmCode&before   learning:manage → LrnPlaySessionsResponse («ابحث برمز الجلسة الظاهر في
 *                                                        الفيديو المسرّب»; the live ones from memory)
 *   POST play-sessions/:sid/revoke    learning:manage  → 204 «إيقاف الجلسة» (409 learn_session_ended)
 *   GET  security-events ?kind&studentId&before   learning:manage → LrnSecurityEventsResponse («تنبيهات الحماية»)
 */
import { Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseIntPipe, Post, Query, Req, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  canManageLearning, localizeDeviceLabel, LRN_SECURITY_EVENT_KINDS, type LrnMediaDto, type LrnPlaySessionRow, type LrnPlaySessionsResponse, type LrnSecurityEventsResponse,
  type PlayBeatAnswer, type PlayStart,
} from '@ecms/shared';
import { Can, LearningStaff } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { ctx, currentTenant, currentUser, tdb } from '../../core/tenancy/tenant-context.js';
import { authorScope } from '../authoring/scope.js';
import { learnError } from '../learning-http.js';
import { LearningMediaService } from '../media/media.service.js';
import { PlayBeatSchema, PlayEndSchema, sendKey, sendPlaylist } from './play.controller.js';
import { egressOf, groupCount, type PlaySession } from './play-sessions.js';
import { PlayService, STAFF_PLAY_BASE } from './play.service.js';
import { ticketOf } from './play-verifier.js';
import { listSecurityEvents } from './security-events.js';
import { all, first } from './sql-util.js';
import { verifyPlayTicket } from './tickets.js';
import { enqueueVideo } from './video-jobs.js';

const SessionsQuerySchema = z.object({
  studentId: z.coerce.number().int().positive().optional(),
  wmCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4,8}$/).optional(),
  before: z.iso.datetime({ offset: true }).optional(),
});
const EventsQuerySchema = z.object({
  kind: z.enum(LRN_SECURITY_EVENT_KINDS).optional(),
  studentId: z.coerce.number().int().positive().optional(),
  before: z.coerce.number().int().positive().optional(),
});
const PAGE = 50;

/** learning:manage (never a teacher-limited user) — the @Can ran first; this is the record rule's half. */
function assertManage(): void {
  if (!canManageLearning(currentUser())) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'learning:manage' } });
}

@LearningStaff()
@Controller('api/learning')
export class VideoStaffController {
  constructor(private readonly media: LearningMediaService, private readonly play: PlayService) {}

  @Post('media/:id/retry') @Can('learning:teach')
  @HttpCode(200)
  async retry(@Param('id', ParseIntPipe) id: number): Promise<LrnMediaDto> {
    const s = authorScope();
    // the record rule and the DTO are «ملفات التعلّم»'s (404 for another teacher's file)
    const before = await this.media.get(id);
    if (before.kind !== 'video' || before.status !== 'failed') throw learnError('learn_item_not_found');
    if (!ctx().learning?.video) throw learnError('learn_video_off');
    const m = await first<{ srcKey: string | null }>(tdb(), sql`select src_key as "srcKey" from lrn_media where id = ${id}`);
    if (!m?.srcKey) throw learnError('learn_file_invalid');
    // its original kept again (review #2: a failed video's is deleted after 7 days) and its reservation re-made — 409
    // learn_quota_exceeded when the renditions do not fit (the second review, F2 item 4)
    await this.media.retryFailedVideo(id, s.userId);
    await enqueueVideo(tdb(), currentTenant(), id);
    return this.media.get(id);
  }

  /* ---------------------------------------------------------------- the staff preview */

  @Post('media/:id/play') @Can('learning:teach')
  @HttpCode(200)
  preview(@Param('id', ParseIntPipe) id: number): Promise<PlayStart> {
    return this.play.startStaff(id);
  }

  /** The member's own preview, its ticket checked (404 otherwise). */
  private async preview_(req: Request): Promise<PlaySession> {
    const sid = String(req.params['sid'] ?? '');
    const t = ticketOf(req.params as Record<string, string | undefined>);
    if (!t || !verifyPlayTicket(sid, t.kind, t.group, req.query['t'])) throw learnError('learn_not_found');
    const s = await this.play.sessionFor(tdb(), currentTenant(), sid);
    if (!s || s.staffUserId === null || s.staffUserId !== currentUser().id) throw learnError('learn_not_found');
    return s;
  }

  private async ownPreview(sid: string): Promise<PlaySession> {
    const s = await this.play.sessionFor(tdb(), currentTenant(), sid);
    if (!s || s.staffUserId === null || s.staffUserId !== currentUser().id) throw learnError('learn_not_found');
    return s;
  }

  @Get('play/:sid/master.m3u8') @Can('learning:teach') @SkipThrottle()
  async master(@Req() req: Request, @Res() res: Response): Promise<void> {
    sendPlaylist(res, await this.play.master(await this.preview_(req), STAFF_PLAY_BASE));
  }

  @Get('play/:sid/:rendition.m3u8') @Can('learning:teach') @SkipThrottle()
  async mediaPlaylist(@Param('rendition') rendition: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    sendPlaylist(res, await this.play.media(await this.preview_(req), rendition, STAFF_PLAY_BASE));
  }

  @Get('play/:sid/k/:group') @Can('learning:teach') @SkipThrottle()
  async key(@Param('group', ParseIntPipe) group: number, @Req() req: Request, @Res() res: Response): Promise<void> {
    sendKey(res, await this.play.key(tdb(), await this.preview_(req), group));
  }

  @Post('play/:sid/beat') @Can('learning:teach') @SkipThrottle()
  @HttpCode(200)
  async beat(@Param('sid') sid: string, @Body(new ZodPipe(PlayBeatSchema)) body: z.infer<typeof PlayBeatSchema>): Promise<PlayBeatAnswer> {
    return this.play.beat(tdb(), await this.ownPreview(sid), body);
  }

  @Post('play/:sid/end') @Can('learning:teach') @SkipThrottle()
  @HttpCode(204)
  async end(@Param('sid') sid: string, @Body(new ZodPipe(PlayEndSchema)) body: z.infer<typeof PlayEndSchema>): Promise<void> {
    await this.play.end(tdb(), await this.ownPreview(sid), body.pos);
  }

  /* ---------------------------------------------------------------- the staff's search, revoke, alerts */

  @Get('play-sessions') @Can('learning:manage')
  async sessions(@Query(new ZodPipe(SessionsQuerySchema)) q: z.infer<typeof SessionsQuerySchema>): Promise<LrnPlaySessionsResponse> {
    assertManage();
    const list = await all<{
      id: string; studentId: number | null; code: string | null; name: string | null; staffUserId: number | null; staff: string | null; lessonId: number | null;
      lessonTitle: { ar: string; en?: string } | null; client: LrnPlaySessionRow['client']; deviceId: number | null; deviceLabel: string | null; wmCode: string | null;
      startedAt: string; lastBeatAt: string | null; endedAt: string | null; endReason: LrnPlaySessionRow['endReason']; groups: number; flags: Record<string, number>;
      bytes: number; maxBandwidth: number | null;
    }>(tdb(), sql`select p.id::text as id, p.student_id as "studentId", s.code, s.name_ar as name, p.staff_user_id as "staffUserId", u.name as staff,
        p.lesson_id as "lessonId", l.title as "lessonTitle", p.client, p.device_id as "deviceId", d.label as "deviceLabel", p.wm_code as "wmCode",
        p.started_at as "startedAt", p.last_beat_at as "lastBeatAt", p.ended_at as "endedAt", p.end_reason as "endReason", p.key_groups_fetched as groups,
        p.flags, p.bytes::float8 as bytes, p.max_bandwidth as "maxBandwidth"
      from lrn_play_sessions p left join students s on s.id = p.student_id left join users u on u.id = p.staff_user_id
        left join lrn_lessons l on l.id = p.lesson_id left join lrn_devices d on d.id = p.device_id
      where true ${q.studentId ? sql`and p.student_id = ${q.studentId}` : sql``} ${q.wmCode ? sql`and p.wm_code = ${q.wmCode}` : sql``}
        ${q.before ? sql`and p.started_at < ${q.before}::timestamptz` : sql``}
      order by p.started_at desc, p.id limit ${PAGE + 1}`);
    const page = list.slice(0, PAGE);
    const rows: LrnPlaySessionRow[] = page.map((r) => {
      const mem = this.play.store.get(r.id);
      const live = !!mem && this.play.store.isLive(mem);
      const groups = Math.max(Number(r.groups), mem ? groupCount(mem) : 0);
      const bytes = mem ? egressOf(mem) : Math.round(Math.min(Number(r.bytes), (groups * 60 * Number(r.maxBandwidth ?? 0)) / 8));
      return {
        id: r.id, student: r.studentId ? { id: r.studentId, code: r.code ?? '', name: r.name ?? '' } : null, staff: r.staffUserId ? (r.staff ?? '') : null,
        lesson: r.lessonId && r.lessonTitle ? { id: r.lessonId, title: { ar: r.lessonTitle.ar, en: r.lessonTitle.en ?? '' } } : null, client: r.client,
        device: r.deviceId ? { id: r.deviceId, label: localizeDeviceLabel(r.deviceLabel, ctx().lang) } : null, wmCode: r.wmCode,
        startedAt: new Date(r.startedAt).toISOString(), lastBeatAt: mem ? new Date(mem.lastBeat).toISOString() : r.lastBeatAt ? new Date(r.lastBeatAt).toISOString() : null,
        endedAt: mem?.endedAt ? new Date(mem.endedAt).toISOString() : r.endedAt ? new Date(r.endedAt).toISOString() : null,
        endReason: mem?.endReason ?? r.endReason, keyGroupsFetched: groups, bytes, flags: { ...(r.flags ?? {}), ...(mem?.flags ?? {}) }, live,
      };
    });
    return { rows, next: list.length > PAGE ? rows[rows.length - 1]!.startedAt : null };
  }

  @Post('play-sessions/:sid/revoke') @Can('learning:manage')
  @HttpCode(204)
  async revoke(@Param('sid') sid: string): Promise<void> {
    assertManage();
    await this.play.revoke(tdb(), currentTenant(), sid);
  }

  @Get('security-events') @Can('learning:manage')
  securityEvents(@Query(new ZodPipe(EventsQuerySchema)) q: z.infer<typeof EventsQuerySchema>): Promise<LrnSecurityEventsResponse> {
    assertManage();
    return listSecurityEvents(tdb(), q);
  }
}
