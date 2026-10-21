/**
 * «التعلّم»'s retention (L-A1; docs/PHASE9-LMS-PLAN.md §10.3, docs/PRIVACY.md R40–R45): run once a day per center by the
 * daily center pass (LearningSettingsModule registers it with registerDailyCenterHook), whether learning is available /
 * on or not (data left from a center switched off still ages out). What goes:
 *   R40 lrn_play_sessions     sessions started more than 90 days ago;
 *   R41 lrn_security_events   events older than 180 days (the access log's R18 period);
 *   R42 learner data          a student's lrn_progress and lrn_attempts (their lrn_attempt_answers cascade) once the
 *                             student's LAST learning activity (progress `last_at`, an attempt's submit or start) is older
 *                             than LEARNING_RETENTION.learnerDataYears (3) years — while the student record exists;
 *                             deleted with the student otherwise (FK cascade on progress; attempts RESTRICT the
 *                             student's deletion, see 0017);
 *   R43 lrn_devices           a RELEASED device 30 days after its release; a live one unused for 12 months (last_seen);
 *   R45 learning_usage_daily  (platform) this center's rows older than 400 days;
 *   R44 video sources / deleted files / abandoned uploads live in the learning bucket: the owners of the files (L-A3's
 *       media — `lrnFiles`, registered since the integration —, L-V1's video sources) plug their steps in with
 *       registerLearningRetentionStep() — they run after these, with the same bounds (a step may cap its own batch)
 *       and the same error handling.
 * Bounded like the portal's purge (portal/retention.ts): batches of LEARNING_RETENTION.batchSize rows, each in its own
 * short transaction with local lock / statement timeouts, at most maxBatches a table, the whole run within budgetMs —
 * what is left goes the next day (`done: false`). Idempotent. A failing table does not stop the others; the run then
 * throws one error naming them (the daily pass logs it).
 */
import { performance } from 'node:perf_hooks';
import { cairoToday } from '@ecms/shared';
import { sql, type SQL } from 'drizzle-orm';
import { platformDb } from '../../db/platform-db.js';
import type { PlatformConn, TenantConn, TenantRecord } from '../../db/types.js';

const DAY_MS = 86_400_000;

export const LEARNING_RETENTION = {
  /** R40 */
  playSessionDays: 90,
  /** R41 */
  securityEventDays: 180,
  /** R42: since the student's last learning activity ([owner]: «3 academic years») */
  learnerDataYears: 3,
  /** R43: a released device, after its release */
  releasedDeviceDays: 30,
  /** R43: a live device, since its last use */
  idleDeviceMonths: 12,
  /** R45 (platform) */
  usageDays: 400,
  batchSize: 2000,
  maxBatches: 50,
  budgetMs: 20_000,
  lockTimeout: '2s',
  statementTimeout: '15s',
} as const;

export interface LearningPurgeResult {
  playSessions: number;
  securityEvents: number;
  /** R42: progress rows + attempts deleted */
  learnerData: number;
  devices: number;
  usage: number;
  /** registered steps (R44), by name */
  extra: Record<string, number>;
  done: boolean;
}

export interface LearningPurgeOptions {
  batchSize?: number;
  maxBatches?: number;
  budgetMs?: number;
  clock?: () => number;
  /** the platform connection for R45 (default platformDb()) */
  platform?: PlatformConn;
}

/**
 * A further retention step (R44: the learning bucket's files): deletes at most `batchSize` items, returns how many.
 * `batchSize` (optional): the step's own cap per batch — a step that calls the store once per item keeps its batches
 * short (the run's budget is checked between batches); the run passes min(its batchSize, the step's).
 */
export interface LearningRetentionStep {
  name: string;
  batchSize?: number;
  batch(conn: TenantConn, tenant: Pick<TenantRecord, 'id' | 'dbName'>, now: Date, batchSize: number): Promise<number>;
}
const extraSteps: LearningRetentionStep[] = [];
export function registerLearningRetentionStep(step: LearningRetentionStep): void {
  if (!extraSteps.some((s) => s.name === step.name)) extraSteps.push(step);
}

const at = (d: Date): SQL => sql`${d.toISOString()}::timestamptz`;
const daysBefore = (now: Date, days: number): Date => new Date(now.getTime() - days * DAY_MS);
const monthsBefore = (now: Date, months: number): Date => {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
};

type Table = 'playSessions' | 'securityEvents' | 'learnerData' | 'devices';

/** The tenant batches: each ONE statement that deletes at most `n` rows (or students' rows) and answers `n` = how many. */
function batches(now: Date): { table: Table; batch: (n: number) => SQL }[] {
  const sessionsBefore = at(daysBefore(now, LEARNING_RETENTION.playSessionDays));
  const eventsBefore = at(daysBefore(now, LEARNING_RETENTION.securityEventDays));
  const learnerBefore = at(monthsBefore(now, LEARNING_RETENTION.learnerDataYears * 12));
  const releasedBefore = at(daysBefore(now, LEARNING_RETENTION.releasedDeviceDays));
  const idleBefore = at(monthsBefore(now, LEARNING_RETENTION.idleDeviceMonths));
  const counted = (del: SQL) => sql`with d as (${del} returning 1) select count(*)::int as n from d`;
  // a student is stale when no progress row and no attempt is as recent as the cutoff (repeated on each DELETE: a student
  // active again since the selection keeps everything)
  const fresh = (student: SQL) => sql`(exists (select 1 from lrn_progress q where q.student_id = ${student} and q.last_at >= ${learnerBefore})
    or exists (select 1 from lrn_attempts b where b.student_id = ${student} and coalesce(b.submitted_at, b.started_at) >= ${learnerBefore}))`;
  return [
    {
      table: 'playSessions',
      batch: (n) => counted(sql`delete from lrn_play_sessions where id in (select id from lrn_play_sessions where started_at < ${sessionsBefore} order by started_at limit ${n})`),
    },
    {
      table: 'securityEvents',
      batch: (n) => counted(sql`delete from lrn_security_events where id in (select id from lrn_security_events where at < ${eventsBefore} order by at limit ${n})`),
    },
    {
      table: 'learnerData',
      batch: (n) => sql`
        with stale as (
          select student_id from (
            select student_id, max(last_at) as at from lrn_progress group by student_id
            union all
            select student_id, max(coalesce(submitted_at, started_at)) from lrn_attempts group by student_id
          ) act group by student_id having max(at) < ${learnerBefore} order by student_id limit ${n}
        ),
        dp as (delete from lrn_progress p using stale x where p.student_id = x.student_id and not ${fresh(sql`x.student_id`)} returning 1),
        da as (delete from lrn_attempts a using stale x where a.student_id = x.student_id and not ${fresh(sql`x.student_id`)} returning 1)
        select ((select count(*) from dp) + (select count(*) from da))::int as n`,
    },
    {
      table: 'devices',
      batch: (n) => counted(sql`
        delete from lrn_devices where id in (
          select id from lrn_devices
          where (released_at is not null and released_at < ${releasedBefore}) or (released_at is null and last_seen < ${idleBefore})
          order by id limit ${n})`),
    },
  ];
}

const reason = (e: unknown): string => {
  const cause = (e as { cause?: unknown } | null)?.cause;
  return cause instanceof Error ? cause.message : e instanceof Error ? e.message : String(e);
};

/** One batch in its own short transaction (local timeouts): how many rows it deleted. */
async function runBatch(conn: TenantConn, statement: SQL): Promise<number> {
  return conn.transaction(async (tx) => {
    await tx.execute(sql`select set_config('lock_timeout', ${LEARNING_RETENTION.lockTimeout}, true), set_config('statement_timeout', ${LEARNING_RETENTION.statementTimeout}, true)`);
    return Number((await tx.execute(statement)).rows[0]?.['n'] ?? 0);
  });
}

/**
 * Purge one center's learning data (the rules above) as of `now`. Throws after trying every table when one failed;
 * the rows already deleted stay deleted.
 */
export async function purgeLearningData(
  conn: TenantConn, tenant: Pick<TenantRecord, 'id' | 'dbName'>, now: Date = new Date(), opts: LearningPurgeOptions = {},
): Promise<LearningPurgeResult> {
  const batchSize = Math.max(1, opts.batchSize ?? LEARNING_RETENTION.batchSize);
  const maxBatches = Math.max(1, opts.maxBatches ?? LEARNING_RETENTION.maxBatches);
  const clock = opts.clock ?? (() => performance.now());
  const deadline = clock() + (opts.budgetMs ?? LEARNING_RETENTION.budgetMs);
  const result: LearningPurgeResult = { playSessions: 0, securityEvents: 0, learnerData: 0, devices: 0, usage: 0, extra: {}, done: true };
  const failed: string[] = [];
  const loop = async (name: string, one: () => Promise<number>, add: (n: number) => void, size = batchSize): Promise<void> => {
    try {
      for (let i = 0; ; i++) {
        if (i >= maxBatches || clock() >= deadline) {
          result.done = false;
          return;
        }
        const n = await one();
        add(n);
        if (n < size) return;
      }
    } catch (e) {
      result.done = false;
      failed.push(`${name}: ${reason(e)}`);
    }
  };
  for (const { table, batch } of batches(now)) {
    await loop(table, () => runBatch(conn, batch(batchSize)), (n) => (result[table] += n));
  }
  // R45, on the platform: this center's rows only (the cutoff is a Cairo day)
  const usageBefore = cairoToday(daysBefore(now, LEARNING_RETENTION.usageDays));
  const platform = opts.platform ?? platformDb();
  await loop('usage', async () => (await platform.execute(sql`
    delete from learning_usage_daily where (tenant_id, day) in (
      select tenant_id, day from learning_usage_daily where tenant_id = ${tenant.id} and day < ${usageBefore}::date order by day limit ${batchSize})`)).rowCount ?? 0,
  (n) => (result.usage += n));
  for (const step of extraSteps) {
    result.extra[step.name] = 0;
    const size = Math.max(1, Math.min(batchSize, step.batchSize ?? batchSize));
    await loop(step.name, () => step.batch(conn, tenant, now, size), (n) => (result.extra[step.name] = (result.extra[step.name] ?? 0) + n), size);
  }
  if (failed.length) throw new Error(`learning retention: ${failed.join('; ')}`);
  return result;
}
