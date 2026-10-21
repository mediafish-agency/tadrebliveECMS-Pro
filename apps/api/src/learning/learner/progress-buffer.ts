/**
 * The coalesced progress buffer (L-A4; docs/PHASE9-LMS-PLAN.md D18, §12.2): POST LEARN_PATHS.student(id).progress never
 * writes the database. One entry per (center, student, lesson) in this process merges every report — the latest
 * position, the UNION of the watched ranges (half-open [from, to) seconds), "completed" once said — and a flush writes
 * each center's entries as ONE statement:
 *
 *   INSERT INTO lrn_progress … SELECT … FROM (VALUES …) JOIN lrn_lessons (a lesson deleted meanwhile is skipped)
 *   ON CONFLICT (student_id, lesson_id) DO UPDATE SET watched = lrn_progress.watched + excluded.watched (multirange union),
 *     watched_sec = the union's length, position_sec = the new position, last_at, and status 'completed' once done —
 *     reported (text, PDF, the YouTube end) or watched past the completion share (the course's, else the center's) of
 *     the lesson's duration; completed_at kept from the first completion.
 *
 * Every LEARNING_PROGRESS_FLUSH.intervalMs (30 s) for every center, sooner for a center past maxEntriesPerCenter, and at
 * shutdown (drain(), drain.ts: before the pools close). A failed flush puts the center's entries back (merged with what
 * came meanwhile) and retries at the next tick; losing ≤ 30 s of progress on a crash is accepted. Nothing per beat
 * reaches the DB. Reads may ask pendingFor() to show a report not flushed yet.
 */
import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { tenantPools } from '../../db/tenant-pools.js';
import type { TenantConn } from '../../db/types.js';

export const LEARNING_PROGRESS_FLUSH = {
  intervalMs: 30_000,
  /** a center past this many pending entries is flushed at once */
  maxEntriesPerCenter: 5_000,
  /** rows per statement */
  rowsPerStatement: 500,
  /** watched ranges kept per entry (merged; a pathological client cannot grow it) */
  maxRanges: 200,
} as const;

export interface ProgressReport {
  position: number;
  watched: [number, number][];
  completed: boolean;
}

interface Entry {
  studentId: number;
  lessonId: number;
  courseId: number;
  position: number;
  watched: [number, number][];
  completed: boolean;
  firstAt: Date;
  lastAt: Date;
}

interface Center {
  dbName: string;
  entries: Map<string, Entry>;
}

/** Merge half-open integer ranges (sorted, overlapping and touching ones joined, empty ones dropped). */
export function mergeRanges(ranges: readonly [number, number][]): [number, number][] {
  const sorted = ranges.filter(([a, b]) => b > a).map(([a, b]) => [a, b] as [number, number]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: [number, number][] = [];
  for (const [a, b] of sorted) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** The int4multirange literal of merged ranges: `{[0,30),[60,90)}` (integers only: no injection possible). */
export const multirangeLiteral = (ranges: readonly [number, number][]): string =>
  `{${mergeRanges(ranges).map(([a, b]) => `[${Math.trunc(a)},${Math.trunc(b)})`).join(',')}}`;

const keyOf = (studentId: number, lessonId: number) => `${studentId}:${lessonId}`;
const watchedSec = (m: SQL) => sql`(select coalesce(sum(upper(r) - lower(r)), 0)::int from unnest(${m}) r)`;

export class ProgressBuffer {
  private readonly centers = new Map<string, Center>();
  private timer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> | null = null;
  private readonly log = new Logger('LearningProgress');

  /** Record one report (never touches the DB). Returns the merged entry. */
  add(dbName: string, studentId: number, lessonId: number, courseId: number, r: ProgressReport, now: Date = new Date()): Readonly<Entry> {
    let c = this.centers.get(dbName);
    if (!c) this.centers.set(dbName, (c = { dbName, entries: new Map() }));
    const key = keyOf(studentId, lessonId);
    const e = c.entries.get(key);
    if (e) {
      e.position = r.position;
      e.watched = mergeRanges([...e.watched, ...r.watched]).slice(0, LEARNING_PROGRESS_FLUSH.maxRanges);
      e.completed ||= r.completed;
      e.lastAt = now;
    } else {
      c.entries.set(key, {
        studentId, lessonId, courseId, position: r.position, watched: mergeRanges(r.watched).slice(0, LEARNING_PROGRESS_FLUSH.maxRanges),
        completed: r.completed, firstAt: now, lastAt: now,
      });
    }
    if (c.entries.size >= LEARNING_PROGRESS_FLUSH.maxEntriesPerCenter) void this.flushCenter(dbName).catch(() => undefined);
    return c.entries.get(key)!;
  }

  /** A report of this student and lesson not flushed yet (reads merge it), or null. */
  pendingFor(dbName: string, studentId: number, lessonId: number): Readonly<Entry> | null {
    return this.centers.get(dbName)?.entries.get(keyOf(studentId, lessonId)) ?? null;
  }

  /** Pending entries of a student (every lesson), for the course pages. */
  pendingOfStudent(dbName: string, studentId: number): Readonly<Entry>[] {
    const c = this.centers.get(dbName);
    return c ? [...c.entries.values()].filter((e) => e.studentId === studentId) : [];
  }

  /** How many entries wait (all centers). */
  size(): number {
    let n = 0;
    for (const c of this.centers.values()) n += c.entries.size;
    return n;
  }

  /** Start the periodic flush (the module does it outside tests). */
  start(intervalMs: number = LEARNING_PROGRESS_FLUSH.intervalMs): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flushAll().catch(() => undefined), intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Flush every center (one statement per center and rowsPerStatement); a flush already running is awaited first. */
  async flushAll(): Promise<void> {
    while (this.flushing) await this.flushing;
    const run = (async () => {
      for (const dbName of [...this.centers.keys()]) {
        try {
          await this.flushCenter(dbName);
        } catch (e) {
          this.log.warn(`progress flush failed (${dbName}): ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    })();
    this.flushing = run;
    try {
      await run;
    } finally {
      this.flushing = null;
    }
  }

  /** Shutdown: stop the timer and flush everything left. */
  async drain(): Promise<void> {
    this.stop();
    await this.flushAll();
  }

  /** Flush one center: its entries are taken out first (new reports go to a fresh map) and put back on failure. */
  async flushCenter(dbName: string, conn?: TenantConn): Promise<number> {
    const c = this.centers.get(dbName);
    if (!c || !c.entries.size) return 0;
    const taken = [...c.entries.values()];
    c.entries = new Map();
    const lease = conn ? null : tenantPools().lease(dbName);
    try {
      const db = conn ?? lease!.db;
      for (let i = 0; i < taken.length; i += LEARNING_PROGRESS_FLUSH.rowsPerStatement) {
        await db.execute(flushStatement(taken.slice(i, i + LEARNING_PROGRESS_FLUSH.rowsPerStatement)));
      }
      return taken.length;
    } catch (e) {
      // put them back, merged with what arrived meanwhile (the newer position wins)
      for (const e0 of taken) {
        const key = keyOf(e0.studentId, e0.lessonId);
        const now = c.entries.get(key);
        if (!now) c.entries.set(key, e0);
        else c.entries.set(key, { ...now, watched: mergeRanges([...e0.watched, ...now.watched]).slice(0, LEARNING_PROGRESS_FLUSH.maxRanges), completed: now.completed || e0.completed, firstAt: e0.firstAt });
      }
      throw e;
    } finally {
      lease?.release();
    }
  }
}

/** The one statement of a center's batch (exported for the specs). */
export function flushStatement(entries: readonly Entry[]): SQL {
  const values = sql.join(entries.map((e) => sql`(${e.studentId}::int, ${e.lessonId}::int, ${e.courseId}::int, ${Math.trunc(e.position)}::int,
    ${multirangeLiteral(e.watched)}::int4multirange, ${e.completed}::boolean, ${e.firstAt.toISOString()}::timestamptz, ${e.lastAt.toISOString()}::timestamptz)`), sql`, `);
  // the completion threshold of a lesson with a duration: the course's share, else the center's
  const threshold = (lessonId: SQL) => sql`(select l.duration_sec * coalesce((c.settings->>'completionPct')::int, s.completion_pct) / 100.0
    from lrn_lessons l join lrn_courses c on c.id = l.course_id cross join lrn_settings s
    where l.id = ${lessonId} and s.id = 1 and coalesce(l.duration_sec, 0) > 0)`;
  const done = (flag: SQL, lessonId: SQL, watched: SQL) => sql`(${flag} or coalesce(${watchedSec(watched)} >= ${threshold(lessonId)}, false))`;
  return sql`
    insert into lrn_progress as p (student_id, lesson_id, course_id, status, position_sec, watched, watched_sec, first_at, last_at, completed_at)
    select v.student_id, v.lesson_id, l.course_id,
      case when ${done(sql`v.done`, sql`v.lesson_id`, sql`v.watched`)} then 'completed' else 'started' end,
      greatest(v.position, 0), v.watched, ${watchedSec(sql`v.watched`)}, v.first_at, v.last_at,
      case when ${done(sql`v.done`, sql`v.lesson_id`, sql`v.watched`)} then v.last_at end
    from (values ${values}) v(student_id, lesson_id, course_id, position, watched, done, first_at, last_at)
    join lrn_lessons l on l.id = v.lesson_id
    join students st on st.id = v.student_id
    on conflict (student_id, lesson_id) do update set
      watched = p.watched + excluded.watched,
      watched_sec = ${watchedSec(sql`p.watched + excluded.watched`)},
      position_sec = excluded.position_sec,
      last_at = greatest(p.last_at, excluded.last_at),
      status = case when p.status = 'completed' or excluded.status = 'completed'
        or coalesce(${watchedSec(sql`p.watched + excluded.watched`)} >= ${threshold(sql`excluded.lesson_id`)}, false) then 'completed' else 'started' end,
      completed_at = coalesce(p.completed_at, excluded.completed_at,
        case when coalesce(${watchedSec(sql`p.watched + excluded.watched`)} >= ${threshold(sql`excluded.lesson_id`)}, false) then excluded.last_at end)`;
}

/** The process's buffer (one API process: D18). */
export const progressBuffer = new ProgressBuffer();
