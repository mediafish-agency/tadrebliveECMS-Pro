/**
 * «عدد مرات المشاهدة» (L-V1; docs/PHASE9-LMS-PLAN.md §9.1; LearnLessonView.video.{maxViews, viewsUsed}): the views a
 * student used of a video lesson, counted ON THE SERVER over their sessions of the lesson (lrn_play_sessions `flags`,
 * mirrored every 60 s). Each session counts the larger of two measures (Phase 9b security review #4):
 *   - `play_sec`: the seconds actually PLAYING (two consecutive beats saying so) — an honest player's measure;
 *   - `view_sec`: the content the server UNLOCKED — the seconds of the distinct key groups the session was served (60
 *     each, the last one shorter), except the session's first two groups when the student's previous session of the
 *     lesson had them at ITS last position (the resume point and the player's look-ahead, counted there; a rewatch from
 *     elsewhere counts in full). A player that lies in its beats (`playing: false`) still needs a key per minute of
 *     picture.
 * views = Σ_sessions max(play_sec, view_sec) ÷ the lesson's duration, 2 decimals, rounded down (a session mirrored
 * before view_sec existed counts its play_sec, as before). The play start refuses 423 learn_views_used at `max_views`
 * and gives the session the rest as its budget: once used up the session ends (`stop: 'limit'`) and its keys are
 * refused (play.service.ts). The learner's lesson view shows the same number.
 */
import { sql } from 'drizzle-orm';
import { LEARNING_PLAYBACK as P } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { first } from './sql-util.js';

/** The resume credit: a session's first this-many groups, when its predecessor of the lesson had them too. */
export const VIEW_RESUME_CREDIT_GROUPS = 2;

/** The seconds of key group `g` in a video of `durationSec` (60; the last one what is left). */
export const groupSeconds = (g: number, durationSec: number): number => Math.max(0, Math.min(P.keyGroupSec, durationSec - g * P.keyGroupSec));

/** What one session used: the larger of its play and view seconds. */
export const sessionViewSec = (s: { playSec: number; viewSec: number }): number => Math.max(s.playSec, s.viewSec);

/** Σ max(play_sec, view_sec) of the student's mirrored sessions of the lesson (`exceptSid`: without this one). */
export async function mirroredViewSeconds(conn: TenantConn, studentId: number, lessonId: number, exceptSid?: string): Promise<number> {
  const r = await first<{ s: number }>(conn, sql`select coalesce(sum(greatest(coalesce((flags->>'play_sec')::float8, 0), coalesce((flags->>'view_sec')::float8, 0))), 0)::float8 as s
    from lrn_play_sessions where student_id = ${studentId} and lesson_id = ${lessonId}
      and (${exceptSid ?? null}::uuid is null or id <> ${exceptSid ?? null}::uuid)`);
  return Number(r?.s ?? 0);
}

/** Views from the used seconds. */
export const viewsOf = (usedSec: number, durationSec: number): number => Math.floor((usedSec / Math.max(1, durationSec)) * 100) / 100;

/** Views as the mirror knows them (≤ 60 s behind a live session) + what live sessions used since their last mirror. */
export async function videoViewsUsed(conn: TenantConn, studentId: number, lessonId: number, durationSec: number, extraSec = 0): Promise<number> {
  return viewsOf(await mirroredViewSeconds(conn, studentId, lessonId) + extraSec, durationSec);
}
