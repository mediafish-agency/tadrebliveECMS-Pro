/**
 * «عدد مرات المشاهدة» (L-V1; docs/PHASE9-LMS-PLAN.md §9.1; LearnLessonView.video.{maxViews, viewsUsed}): the views a
 * student used of a video lesson = Σ the seconds actually PLAYING in their sessions of the lesson (lrn_play_sessions
 * `flags.play_sec`, mirrored every 60 s) ÷ the lesson's duration, 2 decimals, rounded down. The play start refuses 423
 * learn_views_used at `max_views`; the learner's lesson view may show both (player-embeds' learner hunk calls this).
 */
import { sql } from 'drizzle-orm';
import type { TenantConn } from '../../db/types.js';
import { first } from './sql-util.js';

/** Σ mirrored play seconds of the student's sessions of the lesson. */
export async function mirroredPlaySeconds(conn: TenantConn, studentId: number, lessonId: number): Promise<number> {
  const r = await first<{ s: number }>(conn, sql`select coalesce(sum((flags->>'play_sec')::float8), 0)::float8 as s from lrn_play_sessions
    where student_id = ${studentId} and lesson_id = ${lessonId}`);
  return Number(r?.s ?? 0);
}

/** Views as the mirror knows them (≤ 60 s behind a live session). */
export async function videoViewsUsed(conn: TenantConn, studentId: number, lessonId: number, durationSec: number, extraSec = 0): Promise<number> {
  return Math.floor(((await mirroredPlaySeconds(conn, studentId, lessonId) + extraSec) / Math.max(1, durationSec)) * 100) / 100;
}
