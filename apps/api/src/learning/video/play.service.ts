/**
 * Protected playback (L-V1; docs/PHASE9-LMS-PLAN.md §4.5, §6.2–§6.5, §12.3–§12.4):
 * START (POST LEARN_PATHS.student(id).play(lessonId), PlayStartRequest → PlayStart), in this order (each refusal its
 *   LEARNING_ERRORS code; the checks without side effects first):
 *     0. at most LEARNING_PLAYBACK.throttles.startsPerWindow starts of the student in startsWindowSec (429
 *        learn_play_starts; security review #3 — per student, never per address), and room in the session map (503
 *        learn_play_busy only when every entry is live);
 *     1. study access and the lesson's gates (gatedLesson: 404 / 403 / 423), a `video` lesson, protected video on for the
 *        center (409 learn_video_off), «عدد مرات المشاهدة» left (423 learn_views_used; views.ts: the larger of the seconds
 *        played and the seconds of key groups served) — the rest becomes the session's budget (security review #4);
 *     2. the media `ready` (409 learn_media_not_ready);
 *     3. app-only (409 learn_app_only: an app token of this center on a live Android / iOS device at ≥
 *        LEARN_APP_MIN_VERSION — unset everywhere, so app-only is refused everywhere as shipped);
 *     4. the bandwidth policy (learningBandwidthBytes this Cairo month: ≥ 125 % → 429 learn_bandwidth_exceeded; ≥ 100 % →
 *        the session is capped at 480p; ≥ 80 % → the staff are told);
 *     5. the daily key budget not spent (429 learn_key_budget);
 *     6. the device (409 learn_device_limit + a `device_limit` event);
 *     7. concurrency: the student's live sessions beyond `concurrent_streams` are TAKEN OVER (the newest wins; > 5 a day
 *        records `takeover`).
 *   The session (in memory + its mirror row), an access-log row `learn`, the watermark (the center's fields: first name,
 *   student code, the session code, `{time}` — the player writes HH:MM there; never a phone unless the center chose
 *   `mobile_last4`), the resume point.
 * PLAYLISTS (@PortalPlay; PlayVerifier checked the ticket and the bearer): the master and media playlists of the session
 *   (playlists.ts), ≤ 10 a minute per session; the media playlist of a rendition above the session's cap is 404.
 * KEYS (§6.3): live (else 409 learn_play_taken_over / 410 learn_play_expired / 410 learn_play_revoked), ≤ 20 requests a
 *   minute, the POSITION WINDOW g ∈ [group(pos) − 1, group(pos) + 2]; the PACE per student, video and Cairo day across
 *   sessions (security review #6: a restart does not reset it — PlaySessions.paceOf): ≤ 6 groups first served a minute
 *   and ≤ 2 × the minutes since the day's first session of the video + 10 distinct groups that day (a break → 429
 *   learn_key_window; more than 6 breaks in 2 minutes of a session → a `velocity` event and the session stops), the
 *   daily budget (900 distinct groups per student per Cairo day → `key_budget`, 429, the session stops); ≥ 90 % of the
 *   video's groups first served that day faster than 0.6 × real time records `rip_suspect` once a day (a flag only).
 *   Then 16 bytes from the opened-key LRU. Staff previews follow the same window and pace (no budget, no device, one per
 *   member). A student starting one video more than 20 times a day, or refused by the start limit, records a
 *   `takeover` event (`detail.restarts`, once a day).
 * VIEWS (security review #4): a session with a view budget ends (`limit`; beats answer {stop: 'limit'}, keys 423
 *   learn_views_used) once max(its play seconds, the seconds of the key groups it was served) + what the student's
 *   other sessions of the lesson used reaches max_views × the duration; no new key group is served past it.
 * BEATS (≤ 6 a minute): position, playing, level, bytes (the egress estimate: min(reported, groups × 60 s × the highest
 *   bitrate served)), visibility; watched ranges go to the progress buffer (A4's, coalesced: no DB write per beat);
 *   `events.tamper` stops the session (`tamper` event), devtools / capture / screenshot are recorded. An ended session
 *   answers {stop: taken_over | revoked | expired | limit | tamper}.
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  appOnlyAllowed, cairoToday, LEARNING_PLAYBACK as P, LRN_RENDITIONS, type LrnPlayClient, type LrnRendition, type LrnVideoManifest,
  type LrnWatermarkSettings, type PlayBeat, type PlayBeatAnswer, type PlayStart, type PlayStopReason,
} from '@ecms/shared';
import type { Request } from 'express';
import { env } from '../../config/env.js';
import { apiError } from '../../core/http/errors.js';
import { resolveTenantLimit } from '../../core/limits/limits.js';
import { ctx, currentTenant, currentUser, runInTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { pgArray } from '../../modules/billing/sql.js';
import { notify } from '../../modules/notifications/bus.js';
import { currentPortal } from '../../portal/contracts.js';
import { logPortalAccess } from '../../portal/data/access-log.js';
import { portalError } from '../../portal/portal-http.js';
import { uaHash, deviceIpHash } from '../../portal/auth/device.js';
import { authorScope } from '../authoring/scope.js';
import { COURSE_ACCESS, type CourseAccess, type StudentCourseAccess } from '../contracts.js';
import { learningAvailabilityStrict, loadLrnSettings } from '../learning-state.js';
import { onCenter } from './centers.js';
import { learnError } from '../learning-http.js';
import { gatedLesson } from '../learner/learner.service.js';
import { progressBuffer } from '../learner/progress-buffer.js';
import type { OpenedKeys } from './content-keys.js';
import { claimDevice, deviceLabel, deviceRefHash } from './devices.js';
import { cairoMonthStart } from './jobs.js';
import { egressOf, groupCount, newWmCode, PlaySessions, within, type PlaySession } from './play-sessions.js';
import { groupOf, masterPlaylist, mediaPlaylist } from './playlists.js';
import { recordSecurityEvent } from './security-events.js';
import { all, exec, first } from './sql-util.js';
import { playTicket } from './tickets.js';
import { videoStore } from './video-store.js';
import { groupSeconds, mirroredViewSeconds, sessionViewSec, VIEW_RESUME_CREDIT_GROUPS, viewsOf } from './views.js';
import { addUsage } from './worker.service.js';

export const LEARNER_PLAY_BASE = '/api/portal/learn/play';
export const STAFF_PLAY_BASE = '/api/learning/play';

/** The answer a session that is not live gives (playlists, keys). */
export function endedError(s: PlaySession): HttpException {
  if (s.endReason === 'taken_over') return learnError('learn_play_taken_over');
  if (s.endReason === 'revoked') return learnError('learn_play_revoked');
  if (s.endReason === 'limit' && s.flags['views']) return learnError('learn_views_used', s.viewLimit ? { maxViews: s.viewLimit.maxViews } : undefined);
  return learnError('learn_play_expired');
}

/** Has the session used up its view budget (security review #4)? */
export function viewsSpent(s: Pick<PlaySession, 'viewLimit' | 'playSec' | 'viewSec'>): boolean {
  const l = s.viewLimit;
  return !!l && l.prior + sessionViewSec(s) >= l.maxSec;
}

/** The beat's stop of an ended session. */
export function stopOf(s: PlaySession): PlayStopReason {
  switch (s.endReason) {
    case 'taken_over': return 'taken_over';
    case 'revoked': return 'revoked';
    case 'tamper': return 'tamper';
    case 'velocity':
    case 'limit': return 'limit';
    default: return 'expired';
  }
}

const keyWindowError = (): HttpException =>
  apiError(429, 'learn_key_window', { ar: 'لحظة من فضلك، جارٍ تحميل الفيديو.', en: 'One moment, the video is loading.' });
const sessionRateError = (): HttpException =>
  apiError(429, 'too_many_requests', { ar: 'محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى.', en: 'Too many attempts, wait a minute' });
/** The session map is full of live sessions (MAX_SESSIONS): no room for one more in this process. */
const busyError = (): HttpException =>
  apiError(503, 'learn_play_busy', { ar: 'خدمة الفيديو مشغولة الآن. حاول مرة أخرى بعد قليل.', en: 'The video service is busy right now. Try again shortly.' });

interface StudentRow {
  id: number;
  nameAr: string;
  code: string;
  phone: string | null;
  guardianPhone: string | null;
}

/** The watermark's lines (`{time}` = the player's HH:MM) for a student or a staff member. */
export function watermarkLines(w: LrnWatermarkSettings, who: { student?: StudentRow; staffName?: string }, wmCode: string): string[] {
  const f = new Set(w.fields);
  const first: string[] = [];
  if (who.staffName) first.push(who.staffName);
  else if (who.student) {
    const name = who.student.nameAr.trim();
    if (f.has('full_name')) first.push(name);
    else if (f.has('first_name')) first.push(name.split(/\s+/)[0] ?? name);
    if (f.has('code')) first.push(who.student.code);
    const phone = who.student.phone ?? who.student.guardianPhone;
    if (f.has('mobile_last4') && phone) first.push(phone.replace(/\D/g, '').slice(-4));
  }
  const second: string[] = [];
  if (f.has('session') || who.staffName) second.push(wmCode);
  if (f.has('time')) second.push('{time}');
  return [first.join(' · '), second.join(' · ')].filter(Boolean);
}

interface VideoMedia {
  id: number;
  status: string;
  manifest: LrnVideoManifest | null;
  attempt: number;
  keyGroups: number | null;
  durationMs: number | null;
  cdnPrefix: string | null;
  ownerTeacherId: number | null;
}

/**
 * The ready video of a start: its row without the manifest, then the attempt's manifest from the sessions' shared LRU
 * (read and parsed once per center, media and attempt — security review #3).
 */
async function loadReadyVideo(conn: TenantConn, dbName: string, sessions: PlaySessions, mediaId: number | null): Promise<VideoMedia & { manifest: LrnVideoManifest; keyGroups: number }> {
  const m = mediaId ? await first<Omit<VideoMedia, 'manifest'>>(conn, sql`select id, status, attempt, key_groups as "keyGroups", duration_ms as "durationMs",
    cdn_prefix as "cdnPrefix", owner_teacher_id as "ownerTeacherId" from lrn_media where id = ${mediaId} and kind = 'video' and deleted_at is null`) : undefined;
  if (!m || m.status !== 'ready' || !m.keyGroups || !m.cdnPrefix) throw learnError('learn_media_not_ready');
  const manifest = await sessions.manifestOf(dbName, m.id, m.attempt, m.cdnPrefix, async () =>
    (await first<{ m: LrnVideoManifest | null }>(conn, sql`select manifest as m from lrn_media where id = ${m.id}`))?.m ?? null);
  if (!manifest || !manifest.renditions.length || manifest.prefix !== m.cdnPrefix) throw learnError('learn_media_not_ready');
  return { ...m, manifest } as VideoMedia & { manifest: LrnVideoManifest; keyGroups: number };
}

@Injectable()
export class PlayService {
  /** set by LearningVideoModule */
  keys!: OpenedKeys;

  constructor(readonly sessions: PlaySessions, @Inject(COURSE_ACCESS) private readonly access: CourseAccess) {
    sessions.setAccessCheck((t, live) => this.recheckAccess(t, live));
  }

  /**
   * The live sessions of a center that lost their access since they started (security review #14a; the mirror's tick
   * every 60 s): all of them when the platform no longer lists the center for «التعلّم» or protected video (a failed
   * read of the setting throws: nothing is ended on a hiccup); a student's when the center switched «التعلّم» off, the
   * lesson is no longer a published video lesson of a published course (or its video is gone), or the student may no
   * longer study the lesson's unit (COURSE_ACCESS, one call per student). Phase 10 (B2): «lists» = THE availability rule
   * (learning-state.ts; with `byPlan` on, the center's entitlements) — strict: a failed read ends nothing.
   */
  async recheckAccess(t: TenantRecord, live: PlaySession[]): Promise<PlaySession[]> {
    const a = await learningAvailabilityStrict(t.id);
    if (!a.available || !a.video) return live;
    const students = live.filter((s) => s.studentId !== null);
    if (!students.length) return [];
    return onCenter(t, async (db) => {
      if ((await loadLrnSettings(db))?.enabled !== true) return students;
      const ids = [...new Set(students.map((s) => s.lessonId).filter((x): x is number => x !== null))];
      const lessons = new Map((ids.length ? await all<{ id: number; unitId: number; courseId: number; freePreview: boolean; mediaId: number | null }>(db, sql`
        select l.id, l.unit_id as "unitId", l.course_id as "courseId", l.free_preview as "freePreview", l.media_id as "mediaId"
        from lrn_lessons l join lrn_courses c on c.id = l.course_id
        left join lrn_media m on m.id = l.media_id and m.status = 'ready' and m.deleted_at is null
        where l.id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}) and l.kind = 'video' and l.status = 'published' and c.status = 'published' and m.id is not null`) : []).map((l) => [l.id, l]));
      const access = new Map<number, Promise<StudentCourseAccess[]>>();
      const gone: PlaySession[] = [];
      for (const s of students) {
        const l = s.lessonId === null ? undefined : lessons.get(s.lessonId);
        if (!l || l.mediaId !== s.mediaId) {
          gone.push(s);
          continue;
        }
        if (l.freePreview) continue;
        let a = access.get(s.studentId!);
        if (!a) access.set(s.studentId!, (a = this.access.forStudent(db, s.studentId!)));
        const c = (await a).find((x) => x.courseId === l.courseId);
        if (!c || !(c.whole || c.unitIds.includes(l.unitId))) gone.push(s);
      }
      return gone;
    });
  }

  /* ---------------------------------------------------------------- start */

  async startLearner(studentId: number, lessonId: number, client: LrnPlayClient, req: Request): Promise<PlayStart> {
    const p = currentPortal();
    if (!p.learnerIds.includes(studentId)) throw portalError('portal_student_not_found');
    const tenant = currentTenant();
    const c = ctx();
    const now = Date.now();
    // security review #3: per STUDENT (one family's address, a class behind one NAT: never per IP), before any read
    if (!this.sessions.startAllowed(tenant.id, `s${studentId}`, now)) {
      // the restart signal (security review #6), once a day
      const r = this.sessions.noteRestart(tenant.id, studentId, null);
      if (r.record) await recordSecurityEvent(c.db as unknown as TenantConn, { studentId, sessionId: null, kind: 'takeover', detail: { restarts: this.sessions.startsOf(tenant.id, `s${studentId}`, now), refused: 1 } }).catch(() => undefined);
      throw learnError('learn_play_starts');
    }
    if (!this.sessions.hasRoom()) throw busyError();
    // the bandwidth policy first, outside the transaction (its notification must not roll back with a refusal)
    const levelsCap = c.learning?.video ? await this.bandwidthPolicy(tenant) : undefined;
    const out = await runInTx(async (tx) => {
      const { lesson } = await gatedLesson(tx, tenant.dbName, studentId, lessonId, this.access);
      if (lesson.kind !== 'video') throw learnError('learn_not_found');
      if (!c.learning?.video) throw learnError('learn_video_off');
      const settings = c.learning.settings!;
      const extra = await first<{ maxViews: number | null; durationSec: number | null }>(tx, sql`select max_views as "maxViews", duration_sec as "durationSec" from lrn_lessons where id = ${lessonId}`);
      const m = await loadReadyVideo(tx, tenant.dbName, this.sessions, lesson.mediaId);
      const durationSec = Math.max(1, Math.round((m.durationMs ?? 0) / 1000));
      if (!extra?.durationSec) await exec(tx, sql`update lrn_lessons set duration_sec = ${durationSec} where id = ${lessonId} and duration_sec is null`);
      let viewLimit: PlaySession['viewLimit'] = null;
      if (extra?.maxViews) {
        const prior = await this.viewSeconds(tx, studentId, lessonId);
        if (viewsOf(prior, durationSec) >= extra.maxViews) throw learnError('learn_views_used', { maxViews: extra.maxViews });
        viewLimit = { maxViews: extra.maxViews, maxSec: extra.maxViews * durationSec, prior };
      }
      // the client: the web says mse | native; an app token's device decides app_android / app_ios
      const app = c.device?.kind === 'portal' ? await first<{ platform: string; appVersion: string }>(tx, sql`select platform, app_version as "appVersion" from portal_devices
        where id = ${c.device.id} and revoked_at is null`) : undefined;
      const cl: LrnPlayClient = app ? (app.platform === 'ios' ? 'app_ios' : 'app_android') : client === 'native' ? 'native' : 'mse';
      if (cl === 'native' && !settings.nativeHls) throw apiError(409, 'learn_native_off', { ar: 'استخدم متصفحًا حديثًا لمشاهدة هذا الفيديو.', en: 'Use an up-to-date browser to watch this video.' });
      if (lesson.protection === 'app_only' && !appOnlyAllowed({
        tenantId: tenant.id, audience: app ? `m:p:${tenant.id}` : `p:${tenant.id}`, device: app ? { live: true, platform: app.platform, appVersion: app.appVersion } : null,
        minVersion: env().LEARN_APP_MIN_VERSION,
      })) throw learnError('learn_app_only');
      const budget = await this.sessions.budgetOf(tx, tenant.id, studentId);
      if (budget.seeded + budget.set.size >= P.dailyGroupBudget) throw learnError('learn_key_budget');
      // the device (a refusal's event on the center's own connection: it outlives this transaction's rollback)
      const ref = app && c.device ? { kind: 'app' as const, ref: c.device.publicId } : { kind: 'web' as const, ref: p.familyId };
      const deviceId = await claimDevice(tx, studentId, { kind: ref.kind, refHash: deviceRefHash(ref.kind, ref.ref), label: deviceLabel(req.header('user-agent'), app ?? null) },
        Number(settings.deviceLimit), () => recordSecurityEvent(c.db as unknown as TenantConn, { studentId, sessionId: null, kind: 'device_limit', detail: { lessonId, limit: Number(settings.deviceLimit) } }));
      // concurrency: the newest wins
      const live = this.sessions.liveOf(tenant.id, studentId).filter((s) => this.sessions.isLive(s, now)).sort((a, b) => a.startedAt - b.startedAt);
      const over = live.length - Number(settings.concurrentStreams) + 1;
      for (const s of live.slice(0, Math.max(0, over))) {
        await this.sessions.end(s, 'taken_over', tx, now);
        if (this.sessions.noteTakeover(tenant.id, studentId)) {
          await recordSecurityEvent(c.db as unknown as TenantConn, { studentId, sessionId: s.sid, kind: 'takeover', detail: { perDay: P.takeoversPerDayEvent + 1 } });
        }
      }
      // rows of sessions this process does not hold (the one before a restart): this process's memory is the live truth
      const mine = this.sessions.liveOf(tenant.id, studentId).map((s) => s.sid);
      await exec(tx, sql`update lrn_play_sessions set ended_at = now(),
          end_reason = case when last_beat_at > now() - make_interval(secs => ${P.reloadMirrorMaxAgeSec}) then 'taken_over' else 'expired' end
        where student_id = ${studentId} and ended_at is null and not (id = any(${pgArray(mine)}::uuid[]))`);
      const student = (await first<StudentRow>(tx, sql`select id, name_ar as "nameAr", code, phone, guardian_phone as "guardianPhone" from students where id = ${studentId}`))!;
      const s = this.newSession({
        tenant, studentId, staffUserId: null, identityId: p.identityId, familyId: p.familyId, deviceId, lessonId, courseId: lesson.courseId,
        media: m, durationSec, client: cl, levelsCap,
      }, now);
      s.viewLimit = viewLimit;
      const restart = this.sessions.noteRestart(tenant.id, studentId, m.id);
      if (restart.record) await recordSecurityEvent(c.db as unknown as TenantConn, { studentId, sessionId: s.sid, kind: 'takeover', detail: { restarts: restart.n, lessonId } });
      s.credit = this.sessions.prevGroupsOf(tenant.id, studentId, lessonId);
      await this.sessions.add(tx, s, deviceIpHash(c.ip, new Date(now)), uaHash(req.header('user-agent')));
      await logPortalAccess(tx, p.identityId, studentId, 'learn');
      const progress = await first<{ pos: number }>(tx, sql`select position_sec as pos from lrn_progress where student_id = ${studentId} and lesson_id = ${lessonId}`);
      const pending = progressBuffer.pendingFor(tenant.dbName, studentId, lessonId);
      const resume = Math.max(0, Math.floor(pending?.position ?? progress?.pos ?? 0));
      return this.answer(s, LEARNER_PLAY_BASE, settings.watermark, { student }, resume >= durationSec - 15 ? 0 : resume);
    });
    void this.usage(tenant.id, { sessions: 1 });
    return out;
  }

  /** A staff preview (learning:teach; a teacher-limited member's own files): one per member, no device, the member's name. */
  async startStaff(mediaId: number): Promise<PlayStart> {
    const scope = authorScope();
    const tenant = currentTenant();
    const c = ctx();
    if (!c.learning?.video) throw learnError('learn_video_off');
    const now = Date.now();
    if (!this.sessions.startAllowed(tenant.id, `u${scope.userId}`, now)) throw learnError('learn_play_starts');
    if (!this.sessions.hasRoom()) throw busyError();
    const out = await runInTx(async (tx) => {
      const m = await loadReadyVideo(tx, tenant.dbName, this.sessions, mediaId);
      if (scope.limited && m.ownerTeacherId !== scope.teacherId) throw learnError('learn_item_not_found');
      for (const old of this.sessions.staffLiveOf(tenant.id, scope.userId)) await this.sessions.end(old, 'taken_over', tx, now);
      const settings = c.learning!.settings!;
      const s = this.newSession({
        tenant, studentId: null, staffUserId: scope.userId, identityId: null, familyId: null, deviceId: null, lessonId: null, courseId: null,
        media: m, durationSec: Math.max(1, Math.round((m.durationMs ?? 0) / 1000)), client: 'staff',
      }, now);
      await this.sessions.add(tx, s, null, null);
      return this.answer(s, STAFF_PLAY_BASE, settings.watermark, { staffName: currentUser().name }, 0);
    });
    void this.usage(tenant.id, { sessions: 1 });
    return out;
  }

  private newSession(o: {
    tenant: TenantRecord; studentId: number | null; staffUserId: number | null; identityId: number | null; familyId: string | null; deviceId: number | null;
    lessonId: number | null; courseId: number | null; media: VideoMedia & { manifest: LrnVideoManifest; keyGroups: number }; durationSec: number; client: LrnPlayClient; levelsCap?: '480p';
  }, now: number): PlaySession {
    return {
      sid: randomUUID(), tenant: o.tenant, studentId: o.studentId, staffUserId: o.staffUserId, identityId: o.identityId, familyId: o.familyId, deviceId: o.deviceId,
      lessonId: o.lessonId, courseId: o.courseId, mediaId: o.media.id, attempt: o.media.attempt, manifest: o.media.manifest, keyGroups: o.media.keyGroups,
      durationSec: o.durationSec, client: o.client, ...(o.levelsCap ? { levelsCap: o.levelsCap } : {}), wmCode: newWmCode(randomBytes),
      startedAt: now, lastBeat: now, pos: 0, playing: false, endedAt: null, endReason: null,
      groups: new Set(), groupsGone: 0, breaks: [], hits: { beat: [], key: [], playlist: [] },
      bytes: 0, maxBandwidth: 0, playSec: 0, viewSec: 0, viewLimit: null, credit: null, accounted: { egress: 0, play: 0, view: 0 }, flags: {}, dirty: false,
    };
  }

  private answer(s: PlaySession, base: string, w: LrnWatermarkSettings, who: { student?: StudentRow; staffName?: string }, resumeAt: number): PlayStart {
    return {
      sessionId: s.sid, masterUrl: `${base}/${s.sid}/master.m3u8?t=${playTicket(s.sid, 'm')}`, heartbeatSec: P.heartbeatSec, resumeAt,
      expiresAt: new Date(s.startedAt + P.sessionMaxSec * 1000).toISOString(),
      watermark: { lines: watermarkLines(w, who, s.wmCode), code: s.wmCode, seed: randomInt(1, 2 ** 31 - 1), opacity: w.opacity },
      ...(s.levelsCap ? { levelsCap: s.levelsCap } : {}),
    };
  }

  /** «عدد مرات المشاهدة»'s used seconds (views.ts): the mirror + what live sessions used since their last mirror. */
  async viewSeconds(conn: TenantConn, studentId: number, lessonId: number): Promise<number> {
    let used = await mirroredViewSeconds(conn, studentId, lessonId);
    for (const s of this.sessions.liveOf(currentTenant().id, studentId)) {
      if (s.lessonId === lessonId) used += Math.max(0, sessionViewSec(s) - Math.max(s.accounted.play, s.accounted.view));
    }
    return used;
  }

  /** «عدد مرات المشاهدة» used (views.ts) + what live sessions did since their last mirror. */
  async viewsUsed(conn: TenantConn, studentId: number, lessonId: number, durationSec: number): Promise<number> {
    return viewsOf(await this.viewSeconds(conn, studentId, lessonId), durationSec);
  }

  /** The view budget used up: the session ends (`limit`, flagged `views`) — its beats stop, its keys answer 423. */
  private async endForViews(conn: TenantConn, s: PlaySession, now: number): Promise<void> {
    s.flags['views'] = 1;
    await this.sessions.end(s, 'limit', conn, now);
  }

  /** The bandwidth policy (§6.4): undefined, or the 480p cap; 429 past the refusal threshold. Staff told once per stage a month. */
  async bandwidthPolicy(tenant: TenantRecord): Promise<'480p' | undefined> {
    const limit = (await resolveTenantLimit(tenant.id, 'learningBandwidthBytes')).value;
    const r = await first<{ e: number }>(platformDb(), sql`select coalesce(sum(egress_bytes), 0)::float8 as e from learning_usage_daily
      where tenant_id = ${tenant.id} and day >= ${cairoMonthStart()}::date`);
    const live = this.sessions.all().filter((s) => s.tenant.id === tenant.id).reduce((t, s) => t + Math.max(0, egressOf(s) - s.accounted.egress), 0);
    const pct = limit > 0 ? ((Number(r?.e ?? 0) + live) / limit) * 100 : 0;
    const bw = P.bandwidth;
    const stage = pct >= bw.refusePct ? 'refuse' : pct >= bw.capPct ? 'cap' : pct >= bw.warnPct ? 'warn' : null;
    if (stage) {
      await notify({
        kind: 'learning.bandwidth', params: { pct: Math.floor(pct) }, link: '/learning', audience: { perms: ['learning:manage'], excludeTeacherLimited: true },
        actorId: null, dedupeKey: `lrn-bw:${cairoToday().slice(0, 7)}:${stage}`,
      });
    }
    if (stage === 'refuse') throw learnError('learn_bandwidth_exceeded');
    return stage === 'cap' ? (bw.capLevel as '480p') : undefined;
  }

  private async usage(tenantId: number, d: { sessions?: number }): Promise<void> {
    await addUsage(platformDb(), tenantId, d).catch(() => undefined);
  }

  /* ---------------------------------------------------------------- playlists and keys */

  /** The session of a request on the center's connection (memory, else its mirror). */
  async sessionFor(conn: TenantConn, tenant: TenantRecord, sid: string): Promise<PlaySession | null> {
    const s = this.sessions.get(sid) ?? (await this.sessions.reload(conn, tenant, sid));
    return s && s.tenant.id === tenant.id ? s : null;
  }

  /** Live, or the error / the end it deserves now. */
  async assertLive(s: PlaySession, now = Date.now()): Promise<void> {
    if (s.endedAt === null && !this.sessions.isLive(s, now)) await this.sessions.end(s, 'expired', undefined, now);
    if (s.endedAt !== null) throw endedError(s);
  }

  private hit(s: PlaySession, kind: 'beat' | 'key' | 'playlist', now: number): void {
    const max = kind === 'beat' ? P.throttles.beatsPerMin : kind === 'key' ? P.throttles.keysPerMin : P.throttles.playlistsPerMin;
    if (within(s.hits[kind], now, 60_000) >= max) throw sessionRateError();
    s.hits[kind].push(now);
  }

  async master(s: PlaySession, base: string, now = Date.now()): Promise<string> {
    await this.assertLive(s, now);
    this.hit(s, 'playlist', now);
    return masterPlaylist(s.manifest, (r) => `${base}/${s.sid}/${r}.m3u8?t=${playTicket(s.sid, `r:${r}`)}`, s.levelsCap);
  }

  async media(s: PlaySession, rendition: string, base: string, now = Date.now()): Promise<string> {
    await this.assertLive(s, now);
    this.hit(s, 'playlist', now);
    const r = rendition as LrnRendition;
    const store = videoStore();
    if (!store || !(LRN_RENDITIONS as readonly string[]).includes(r) || (s.levelsCap && LRN_RENDITIONS.indexOf(r) < LRN_RENDITIONS.indexOf(s.levelsCap))) throw learnError('learn_not_found');
    const text = mediaPlaylist(s.manifest, r, store.cdnBase, (g) => `${base}/${s.sid}/k/${g}?t=${playTicket(s.sid, 'k', g)}`);
    if (!text) throw learnError('learn_not_found');
    s.maxBandwidth = Math.max(s.maxBandwidth, PlaySessions.bandwidthOf(s, r));
    s.dirty = true;
    return text;
  }

  /** The 16 bytes of key group `g` — after every rule of §6.3. */
  async key(conn: TenantConn, s: PlaySession, g: number, now = Date.now()): Promise<Buffer> {
    await this.assertLive(s, now);
    this.hit(s, 'key', now);
    if (!Number.isInteger(g) || g < 0 || g >= s.keyGroups) throw learnError('learn_not_found');
    const cur = groupOf(s.pos, s.manifest);
    const isNew = !s.groups.has(g);
    // the pace of the day (security review #6): what this student / member was first served of this video today
    const pace = this.sessions.paceOf(s, now);
    const dayNew = !pace.firstServed.has(g);
    const elapsedMin = (now - pace.firstAt) / 60_000;
    const inWindow = g >= cur - P.keyWindowBehind && g <= cur + P.keyWindowAhead;
    const rateOk = !dayNew || (within(pace.newTimes, now, 60_000) < P.newGroupsPerMinute && pace.firstServed.size + 1 <= Math.floor(P.groupsPerElapsedMinute * elapsedMin + P.groupsBase));
    if (!inWindow || !rateOk) {
      s.breaks.push(now);
      if (within(s.breaks, now, 120_000) > 6) {
        await recordSecurityEvent(conn, { studentId: s.studentId, sessionId: s.sid, kind: 'velocity', detail: { group: g, at: cur, groups: groupCount(s), lessonId: s.lessonId ?? 0 } });
        s.flags['velocity'] = (s.flags['velocity'] ?? 0) + 1;
        await this.sessions.end(s, 'velocity', conn, now);
      }
      throw keyWindowError();
    }
    if (isNew && viewsSpent(s)) {
      await this.endForViews(conn, s, now);
      throw endedError(s);
    }
    if (isNew && s.studentId !== null) {
      const b = await this.sessions.budgetOf(conn, s.tenant.id, s.studentId);
      const k = `${s.mediaId}:${g}`;
      if (!b.set.has(k) && b.seeded + b.set.size >= P.dailyGroupBudget) {
        await recordSecurityEvent(conn, { studentId: s.studentId, sessionId: s.sid, kind: 'key_budget', detail: { groups: b.seeded + b.set.size } });
        await this.sessions.end(s, 'limit', conn, now);
        throw learnError('learn_key_budget');
      }
      b.set.add(k);
    }
    const key = await this.keys.get(conn, s.tenant.dbName, s.mediaId, s.attempt, g);
    if (!key) throw learnError('learn_not_found');
    if (dayNew) {
      pace.firstServed.set(g, now);
      pace.newTimes.push(now);
      // rip_suspect (once a day): the video's last ⌈90 %⌉ groups first served within 0.6 × their real time
      const need = Math.max(1, Math.ceil(P.ripShare * s.keyGroups));
      if (!pace.ripRecorded && pace.firstServed.size >= need) {
        const firsts = [...pace.firstServed.values()];
        const spanSec = (now - firsts[firsts.length - need]!) / 1000;
        if (spanSec < P.ripSpeed * need * P.keyGroupSec) {
          pace.ripRecorded = true;
          s.flags['rip_suspect'] = 1;
          await recordSecurityEvent(conn, { studentId: s.studentId, sessionId: s.sid, kind: 'rip_suspect', detail: { groups: pace.firstServed.size, keyGroups: s.keyGroups, elapsedSec: Math.round(spanSec) } });
        }
      }
    }
    if (isNew) {
      s.groups.add(g);
      s.dirty = true;
      // the views from the keys (views.ts): the group's seconds — unless it is one of the session's first two groups and
      // the student's previous session of the lesson had it at its last position (the resume point, the look-ahead)
      if (!(s.credit && s.groups.size <= VIEW_RESUME_CREDIT_GROUPS && s.credit.has(g))) s.viewSec += groupSeconds(g, s.durationSec);
    }
    return key;
  }

  /* ---------------------------------------------------------------- beats and the end */

  async beat(conn: TenantConn, s: PlaySession, b: PlayBeat, now = Date.now()): Promise<PlayBeatAnswer> {
    if (s.endedAt === null && !this.sessions.isLive(s, now)) await this.sessions.end(s, 'expired', conn, now);
    if (s.endedAt !== null) return { stop: stopOf(s) };
    this.hit(s, 'beat', now);
    const elapsedMs = Math.max(0, now - s.lastBeat);
    const pos = Math.min(Math.max(0, b.pos), s.durationSec);
    if (s.playing && b.playing) s.playSec += Math.min(elapsedMs, 2 * P.heartbeatSec * 1000) / 1000;
    if (viewsSpent(s)) {
      s.lastBeat = now;
      await this.endForViews(conn, s, now);
      return { stop: 'limit' };
    }
    const maxBw = Math.max(0, ...s.manifest.renditions.map((r) => r.bandwidth));
    s.bytes += Math.min(Math.max(0, b.bytes), Math.ceil(((elapsedMs / 1000) * 2 * maxBw) / 8) + 10_000_000);
    if (b.level) s.maxBandwidth = Math.max(s.maxBandwidth, PlaySessions.bandwidthOf(s, b.level));
    // watched seconds (students): a continuous stretch since the last beat
    if (s.studentId !== null && s.lessonId !== null && s.courseId !== null) {
      const continuous = s.playing && b.playing && pos >= s.pos && pos - s.pos <= (elapsedMs / 1000) * 2.5 + 5;
      progressBuffer.add(s.tenant.dbName, s.studentId, s.lessonId, s.courseId, {
        position: Math.floor(pos), watched: continuous && pos > s.pos ? [[Math.floor(s.pos), Math.ceil(pos)]] : [], completed: false,
      });
    }
    s.pos = pos;
    s.playing = b.playing;
    s.lastBeat = now;
    s.dirty = true;
    for (const [kind, n] of Object.entries(b.events ?? {}) as [keyof PlayBeat['events'], number][]) {
      if (!n) continue;
      const before = s.flags[kind] ?? 0;
      s.flags[kind] = before + n;
      if (kind === 'tamper') {
        await recordSecurityEvent(conn, { studentId: s.studentId, sessionId: s.sid, kind: 'tamper', detail: { count: n, lessonId: s.lessonId ?? 0 } });
        await this.sessions.end(s, 'tamper', conn, now);
        return { stop: 'tamper' };
      }
      // devtools are logged once per session (false positives are common); captures and screenshots each time
      if (kind !== 'devtools' || before === 0) await recordSecurityEvent(conn, { studentId: s.studentId, sessionId: s.sid, kind, detail: { count: n } });
    }
    return { ok: true };
  }

  async end(conn: TenantConn, s: PlaySession, pos: number, now = Date.now()): Promise<void> {
    if (s.endedAt !== null) return;
    s.pos = Math.min(Math.max(0, pos), s.durationSec);
    if (s.studentId !== null && s.lessonId !== null && s.courseId !== null) {
      progressBuffer.add(s.tenant.dbName, s.studentId, s.lessonId, s.courseId, { position: Math.floor(Math.min(Math.max(0, pos), s.durationSec)), watched: [], completed: false });
    }
    await this.sessions.end(s, 'ended', conn, now);
  }

  /** «إيقاف الجلسة» (staff): 409 learn_session_ended when it is over already. */
  async revoke(conn: TenantConn, tenant: TenantRecord, sid: string): Promise<void> {
    const s = await this.sessionFor(conn, tenant, sid);
    if (!s) throw learnError('learn_item_not_found');
    if (s.endedAt !== null || !this.sessions.isLive(s)) {
      if (s.endedAt === null) await this.sessions.end(s, 'expired', conn);
      throw learnError('learn_session_ended');
    }
    await this.sessions.end(s, 'revoked', conn);
  }

  /** Tests only: the in-memory sessions. */
  get store(): PlaySessions {
    return this.sessions;
  }
}

export type { PlaySession };
