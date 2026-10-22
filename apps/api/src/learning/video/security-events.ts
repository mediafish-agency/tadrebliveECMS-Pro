/**
 * «تنبيهات الحماية» (L-V1; docs/PHASE9-LMS-PLAN.md §6.3–§6.5, §9.1; tenant `lrn_security_events`, R41 180 days):
 *   - recorded by the playback rules: `takeover` (more than 5 takeovers a day), `velocity` (repeated key-window / rate
 *     breaks: the session stops), `tamper` (the watermark hidden: the session stops), `device_limit` (a play refused on an
 *     extra device), `devtools` (logged only), `capture_detected` / `screenshot` (the apps, P3), `key_budget` (the daily
 *     budget spent), `rip_suspect` (≥ 90 % of a video's groups faster than 0.6 × real time); `detail` = ids and counts
 *     only (≤ 1 KB, the table's check), never a key, a URL, an address or a phone;
 *   - the staff list (learning:manage) by kind / student / page, with the 30 days' counts, and the session's watermark code;
 *   - the DAILY DIGEST (the daily center pass): when events arrived in the last day, one notification to learning:manage
 *     («تنبيهات حماية جديدة», dedupe per Cairo day).
 */
import { sql } from 'drizzle-orm';
import { cairoToday, LRN_SECURITY_EVENT_KINDS, type LrnSecurityEventKind, type LrnSecurityEventRow, type LrnSecurityEventsResponse } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { notify } from '../../modules/notifications/bus.js';
import { all, exec, first } from './sql-util.js';

export const SECURITY_EVENTS_PAGE = 50;

/** Record one event (never throws: an event must not fail the request that saw it). */
export async function recordSecurityEvent(conn: TenantConn, e: { studentId: number | null; sessionId: string | null; kind: LrnSecurityEventKind; detail?: Record<string, number | string | boolean> }): Promise<void> {
  const detail = JSON.stringify(e.detail ?? {});
  try {
    await exec(conn, sql`insert into lrn_security_events (student_id, session_id, kind, detail)
      values (${e.studentId}, ${e.sessionId}::uuid, ${e.kind}, ${detail.length <= 1000 ? detail : '{}'}::jsonb)`);
  } catch {
    // best effort
  }
}

/** GET LEARNING_PATHS.securityEvents ?kind&studentId&before */
export async function listSecurityEvents(conn: TenantConn, q: { kind?: LrnSecurityEventKind; studentId?: number; before?: number }): Promise<LrnSecurityEventsResponse> {
  const list = await all<{ id: number; kind: string; studentId: number | null; code: string | null; name: string | null; sessionId: string | null; wmCode: string | null; detail: Record<string, number | string | boolean>; at: string }>(conn, sql`
    select e.id::int as id, e.kind, e.student_id as "studentId", s.code, s.name_ar as name, e.session_id::text as "sessionId", p.wm_code as "wmCode", e.detail, e.at
    from lrn_security_events e left join students s on s.id = e.student_id left join lrn_play_sessions p on p.id = e.session_id
    where true ${q.kind ? sql`and e.kind = ${q.kind}` : sql``} ${q.studentId ? sql`and e.student_id = ${q.studentId}` : sql``} ${q.before ? sql`and e.id < ${q.before}` : sql``}
    order by e.id desc limit ${SECURITY_EVENTS_PAGE + 1}`);
  const page = list.slice(0, SECURITY_EVENTS_PAGE);
  const counts = await all<{ kind: LrnSecurityEventKind; n: number }>(conn, sql`select kind, count(*)::int as n from lrn_security_events
    where at > now() - interval '30 days' ${q.studentId ? sql`and student_id = ${q.studentId}` : sql``} group by kind`);
  const rows: LrnSecurityEventRow[] = page.map((r) => ({
    id: Number(r.id), kind: r.kind, student: r.studentId ? { id: r.studentId, code: r.code ?? '', name: r.name ?? '' } : null,
    sessionId: r.sessionId, wmCode: r.wmCode, detail: r.detail ?? {}, at: new Date(r.at).toISOString(),
  }));
  return {
    rows, next: list.length > SECURITY_EVENTS_PAGE ? rows[rows.length - 1]!.id : null,
    counts: Object.fromEntries(counts.filter((c) => (LRN_SECURITY_EVENT_KINDS as readonly string[]).includes(c.kind)).map((c) => [c.kind, Number(c.n)])),
  };
}

/** The daily digest (a center's daily pass, in its context): one notification when the last day brought events. */
export async function securityDigest(conn: TenantConn, now = new Date()): Promise<number> {
  const r = await first<{ n: number }>(conn, sql`select count(*)::int as n from lrn_security_events where at > ${now.toISOString()}::timestamptz - interval '1 day'`);
  const n = Number(r?.n ?? 0);
  if (!n) return 0;
  await notify({
    kind: 'learning.security_digest', params: { count: n }, link: '/learning/security', audience: { perms: ['learning:manage'], excludeTeacherLimited: true },
    actorId: null, dedupeKey: `lrn-sec-digest:${cairoToday(now)}`,
  });
  return n;
}
