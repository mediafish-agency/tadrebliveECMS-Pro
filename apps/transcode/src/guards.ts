/**
 * The guard rails as one pure function (docs/PHASE9-LMS-PLAN.md §5.6): readings + the console's config + the API's
 * health → pause or not (and why), may the worker claim, must the current job stop. Evaluated every 5 s (the flags and
 * units every second); the live API always wins:
 *
 * | guard          | pauses when                                              | resumes when (hysteresis)                         |
 * |----------------|----------------------------------------------------------|---------------------------------------------------|
 * | console        | GET config `paused`                                      | at once                                           |
 * | deploy         | the pause flag exists and is younger than 60 min         | at once (an older flag is ignored and logged)     |
 * | backup         | a pause unit's cgroup is populated (ecms-backup.service) | at once                                           |
 * | api_down       | the API's calls fail (the job's heartbeat)               | the next call that answers                        |
 * | memory         | MemAvailable < 350 MB or memory PSI some avg10 > 10 %    | 120 s above 450 MB and below 5 %; 15 min → stop   |
 * | disk           | free < the floor (8 GiB) during a job                    | free ≥ floor + 1 GiB; 30 min → failed `disk`      |
 * | api            | the API's p95 > 300 ms (sustained: the lower of the last two GET config answers, a minute apart), RSS > 85 % of its MemoryMax, or its memory PSI > 10 % | 120 s below 200 ms, 80 %, 5 % |
 * | load           | load1 − the worker's own runnable threads > 1.5          | 120 s below 1.0                                   |
 * | cpu_pressure   | /proc/pressure/cpu some avg10 > 40 %                     | 120 s below 20 %                                  |
 * | off_peak_only  | outside the off-peak window with a day duty of 0         | the window opens                                  |
 * | day_duty       | outside the window, the duty cycle's stopped phase       | its running phase (claims stay allowed)           |
 *
 * The worker's own threads count in load1, so they are subtracted — as the kernel's own 1-minute average of them (an
 * exponential average every 5 s), capped at the unit's CPU quota.
 */
import { dutyPhase, inOffPeak } from './clock.js';
import type { GuardThresholds } from './config.js';
import type { Readings } from './readings.js';

export const PAUSE_REASONS = ['console', 'deploy', 'backup', 'api_down', 'memory', 'disk', 'api', 'load', 'cpu_pressure', 'off_peak_only', 'day_duty'] as const;
export type PauseReason = (typeof PAUSE_REASONS)[number];
type Held = 'memory' | 'disk' | 'api' | 'load' | 'cpu_pressure';

export interface ApiHealth { p95Ms: number; rssBytes: number; memMaxBytes: number; psiMemSome10: number }

export interface EffectiveConfig {
  paused: boolean;
  offPeak: { from: string; to: string; tz: string };
  dayDuty: number;
  minFreeDiskBytes: number;
}

export interface GuardContext {
  now: number;
  r: Readings;
  cfg: EffectiveConfig;
  /** the API's health from the last GET config (null: unknown — never a reason to pause) */
  api: ApiHealth | null;
  apiDown: boolean;
  /** a job is running (the disk floor pauses it; the memory and disk timers can stop it) */
  job: boolean;
}

export interface GuardState {
  /** the worker's own contribution to load1: an exponential 1-minute average of its runnable threads */
  ownLoad: number;
  lastAt: number | null;
  held: Partial<Record<Held, { since: number; calmSince: number | null }>>;
}

export interface Decision {
  /** every active reason, in priority order */
  reasons: PauseReason[];
  /** stop the current job now (SIGSTOP to ffmpeg's group; the transfers wait) */
  pause: boolean;
  reason: PauseReason | null;
  mayClaim: boolean;
  draining: boolean;
  /** load1 minus the worker's own share */
  othersLoad: number;
  /** a pause flag past its maximum age is present (ignored; the worker logs it once) */
  staleFlag: boolean;
  /** the current job must stop and report this failure (retryable) */
  abort: { code: 'resources' | 'disk'; detail: string } | null;
}

export const initialGuardState = (): GuardState => ({ ownLoad: 0, lastAt: null, held: {} });

/** The kernel's load average step (kernel/sched/loadavg.c): every 5 s, avg = avg·e + n·(1 − e), e = exp(−5/60). */
export function emaLoad(prev: number, sample: number, dtMs: number): number {
  if (dtMs <= 0) return prev;
  const e = Math.exp(-dtMs / 60_000);
  return prev * e + sample * (1 - e);
}

function hysteresis(
  held: GuardState['held'], key: Held, now: number, trip: boolean, calm: boolean, resumeAfterMs: number,
): boolean {
  const h = held[key];
  if (!h) {
    if (trip) held[key] = { since: now, calmSince: null };
    return trip;
  }
  if (!calm) {
    h.calmSince = null;
    return true;
  }
  h.calmSince ??= now;
  if (now - h.calmSince >= resumeAfterMs) {
    delete held[key];
    return false;
  }
  return true;
}

export function evaluateGuards(prev: GuardState, c: GuardContext, th: GuardThresholds, dayDutyMax: number): { state: GuardState; decision: Decision } {
  const { now, r } = c;
  const held: GuardState['held'] = {};
  for (const [k, v] of Object.entries(prev.held)) held[k as Held] = { ...v! };
  const ownLoad = prev.lastAt === null ? 0 : emaLoad(prev.ownLoad, r.ownRunnable, now - prev.lastAt);
  const othersLoad = Math.max(0, r.load1 - ownLoad);
  const active = new Set<PauseReason>();

  if (c.cfg.paused) active.add('console');
  const staleFlag = r.pauseFlagAgeMs !== null && r.pauseFlagAgeMs >= th.flagMaxAgeMs;
  if (r.pauseFlagAgeMs !== null && !staleFlag) active.add('deploy');
  if (r.unitsActive.length) active.add('backup');
  if (c.apiDown) active.add('api_down');

  const memPsi = r.memSome10 ?? 0;
  if (hysteresis(held, 'memory', now, r.memAvailBytes < th.memAvailPauseBytes || memPsi > th.memPsiPause,
    r.memAvailBytes >= th.memAvailResumeBytes && memPsi < th.memPsiResume, th.resumeAfterMs)) active.add('memory');

  const floor = c.cfg.minFreeDiskBytes;
  if (c.job || held.disk) {
    if (hysteresis(held, 'disk', now, c.job && r.freeDiskBytes < floor, r.freeDiskBytes >= floor + th.diskResumeMarginBytes || !c.job, 0)) active.add('disk');
  }

  if (c.api) {
    const ratio = c.api.memMaxBytes > 0 ? c.api.rssBytes / c.api.memMaxBytes : 0;
    if (hysteresis(held, 'api', now,
      c.api.p95Ms > th.apiP95PauseMs || ratio > th.apiRssPause || c.api.psiMemSome10 > th.memPsiPause,
      c.api.p95Ms < th.apiP95ResumeMs && ratio < th.apiRssResume && c.api.psiMemSome10 < th.memPsiResume, th.resumeAfterMs)) active.add('api');
  } else if (held.api) {
    // no fresh numbers: keep the pause until they come back calm
    active.add('api');
  }

  if (hysteresis(held, 'load', now, othersLoad > th.loadPause, othersLoad < th.loadResume, th.resumeAfterMs)) active.add('load');
  const cpuPsi = r.cpuSome10 ?? 0;
  if (hysteresis(held, 'cpu_pressure', now, cpuPsi > th.cpuPsiPause, cpuPsi < th.cpuPsiResume, th.resumeAfterMs)) active.add('cpu_pressure');

  if (!inOffPeak(now, c.cfg.offPeak)) {
    const duty = Math.max(0, Math.min(c.cfg.dayDuty, dayDutyMax));
    if (duty <= 0) active.add('off_peak_only');
    else if (dutyPhase(now, duty) === 'stop') active.add('day_duty');
  }

  const reasons = PAUSE_REASONS.filter((x) => active.has(x));
  const draining = r.drainFlagAgeMs !== null && r.drainFlagAgeMs < th.drainMaxAgeMs;
  const mayClaim = reasons.every((x) => x === 'day_duty') && !draining && r.freeDiskBytes >= floor;
  let abort: Decision['abort'] = null;
  if (c.job && held.memory && now - held.memory.since >= th.memoryAbortMs) abort = { code: 'resources', detail: 'memory pause too long' };
  else if (c.job && held.disk && now - held.disk.since >= th.diskAbortMs) abort = { code: 'disk', detail: 'disk floor reached' };

  return {
    state: { ownLoad, lastAt: now, held },
    decision: { reasons, pause: reasons.length > 0, reason: reasons[0] ?? null, mayClaim, draining, othersLoad, staleFlag, abort },
  };
}
