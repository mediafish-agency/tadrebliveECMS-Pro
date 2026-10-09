/**
 * The last run of each periodic job of this API process, for /admin/health «الحالة» (GET API.platform.health): the
 * commerce jobs (commerce/jobs.ts) and scheduled publishing (cms/publish.job.ts) report here. In memory: one API
 * process runs the jobs, and a restart shows «لم يعمل بعد» until each job's next run. Never throws.
 */
import type { PlatformHealthJob } from '@ecms/shared';

const runs = new Map<string, PlatformHealthJob>();

/** A job that will run in this process (listed before its first run). */
export function declareJob(name: string): void {
  if (!runs.has(name)) runs.set(name, { name, lastRunAt: null, ok: true, error: null });
}

/** One finished run; the error is a short message (no personal data). */
export function recordJobRun(name: string, error: unknown = null, at: Date = new Date()): void {
  const message = error === null || error === undefined ? null : (error instanceof Error ? error.message : String(error)).slice(0, 300);
  runs.set(name, { name, lastRunAt: at.toISOString(), ok: message === null, error: message });
}

/** Every declared job, by name. */
export function jobStatuses(): PlatformHealthJob[] {
  return [...runs.values()].map((j) => ({ ...j })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Tests only. */
export function resetJobStatusesForTests(): void {
  runs.clear();
}
