/**
 * The guard rails as a pure function (docs/PHASE9-LMS-PLAN.md §5.6, §13.2 L-V2's gate): fake readings in, a decision
 * out — every guard's trip and its hysteresis, the worker's own load subtracted, the off-peak window and the day duty
 * cycle, the disk floor (claim and mid-job), the deploy / backup flags (a stale one ignored), the drain, the console's
 * pause, the API's health, and the memory / disk timers that stop a job.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_THRESHOLDS as TH } from '../src/config.js';
import { emaLoad, evaluateGuards, initialGuardState, type ApiHealth, type GuardContext, type GuardState } from '../src/guards.js';
import type { Readings } from '../src/readings.js';

const MiB = 1024 ** 2;
const GiB = 1024 ** 3;
const ALL_DAY = { from: '00:00', to: '00:00', tz: 'Africa/Cairo' };
const T0 = Date.UTC(2026, 0, 15, 22, 0, 0); // 00:00 Cairo (UTC+2 in January)

const calm = (over: Partial<Readings> = {}): Readings => ({
  at: T0, load1: 0.4, ownRunnable: 0, cpuSome10: 1, memSome10: 0, memAvailBytes: 1200 * MiB, freeDiskBytes: 30 * GiB,
  pauseFlagAgeMs: null, drainFlagAgeMs: null, unitsActive: [], ...over,
});
const healthy: ApiHealth = { p95Ms: 40, rssBytes: 200 * MiB, memMaxBytes: 650 * MiB, psiMemSome10: 0 };

function ctx(over: Partial<GuardContext> & { r?: Partial<Readings> } = {}): GuardContext {
  const { r, ...rest } = over;
  return {
    now: T0, r: calm(r), cfg: { paused: false, offPeak: ALL_DAY, dayDuty: 0.5, minFreeDiskBytes: 8 * GiB }, api: healthy, apiDown: false, job: true, ...rest,
  };
}

/** Feeds a sequence of (ms offset, context overrides), returning each decision. */
function run(steps: [number, Partial<GuardContext> & { r?: Partial<Readings> }][], dayDutyMax = 0.5) {
  let s: GuardState = initialGuardState();
  return steps.map(([dt, o]) => {
    const c = ctx({ ...o, now: T0 + dt });
    c.r.at = c.now;
    const out = evaluateGuards(s, c, TH, dayDutyMax);
    s = out.state;
    return out.decision;
  });
}

describe('calm', () => {
  it('nothing to pause: a job runs, an idle worker may claim', () => {
    const [d] = run([[0, {}]]);
    expect(d).toMatchObject({ reasons: [], pause: false, reason: null, mayClaim: true, draining: false, abort: null });
  });
});

describe('load: load1 − the worker\'s own runnable threads > 1.5 pauses; 120 s below 1.0 resumes', () => {
  it('the own share is the kernel\'s 1-minute average (every 5 s: avg·e + n·(1 − e), e = exp(−5/60))', () => {
    expect(emaLoad(0, 1, 5000)).toBeCloseTo(1 - Math.exp(-5 / 60), 10);
    let a = 0;
    for (let i = 0; i < 12 * 10; i++) a = emaLoad(a, 1, 5000); // 10 minutes of one runnable thread
    expect(a).toBeGreaterThan(0.99);
    expect(emaLoad(0.5, 1, 0)).toBe(0.5);
  });

  it('the worker\'s own ffmpeg thread does not pause it: others steady at 1.2 + its 1 runnable thread — load1 climbs to 2.2, others stay 1.2', () => {
    // the kernel: load1 = the same average of ALL runnable tasks; the worker's own share is that average of its own
    let load1 = 1.2;
    const steps: [number, { r: Partial<Readings> }][] = [[0, { r: { load1, ownRunnable: 1 } }]];
    for (let t = 5000; t <= 600_000; t += 5000) {
      load1 = emaLoad(load1, 1.2 + 1, 5000);
      steps.push([t, { r: { load1, ownRunnable: 1 } }]);
    }
    const ds = run(steps);
    expect(load1).toBeGreaterThan(2.19);
    expect(ds.every((d) => !d.reasons.includes('load'))).toBe(true);
    expect(ds.at(-1)!.othersLoad).toBeCloseTo(1.2, 2);
    // without the subtraction it would have paused (2.2 − 0 > 1.5)
    expect(load1 > TH.loadPause).toBe(true);
  });

  it('others above 1.5 pause; dropping below 1.0 resumes only after 120 s calm; a bump in between restarts the wait', () => {
    const ds = run([
      [0, { r: { load1: 1.7 } }],
      [5000, { r: { load1: 0.9 } }],
      [60_000, { r: { load1: 1.2 } }], // between the two thresholds: not calm, the 120 s start over
      [65_000, { r: { load1: 0.8 } }],
      [180_000, { r: { load1: 0.8 } }],
      [185_000, { r: { load1: 0.8 } }],
    ]);
    expect(ds.map((d) => d.reasons.includes('load'))).toEqual([true, true, true, true, true, false]);
    expect(ds[0]).toMatchObject({ pause: true, reason: 'load', mayClaim: false });
  });

  it('capped at the quota: many runnable ffmpeg threads never hide the others\' load', () => {
    const steps: [number, { r: Partial<Readings> }][] = [];
    for (let t = 0; t <= 600_000; t += 5000) steps.push([t, { r: { load1: 3.2, ownRunnable: 1 } }]);
    expect(run(steps).at(-1)!.reasons).toContain('load'); // own ≤ 1: others ≥ 2.2
  });
});

describe('CPU pressure: some avg10 > 40 % pauses; 120 s below 20 % resumes', () => {
  it('trips, holds between 20 and 40, releases after 120 s below 20', () => {
    const ds = run([
      [0, { r: { cpuSome10: 41 } }],
      [5000, { r: { cpuSome10: 30 } }],
      [10_000, { r: { cpuSome10: 10 } }],
      [129_000, { r: { cpuSome10: 10 } }],
      [130_000, { r: { cpuSome10: 10 } }],
    ]);
    expect(ds.map((d) => d.reasons.includes('cpu_pressure'))).toEqual([true, true, true, true, false]);
    expect(run([[0, { r: { cpuSome10: 40 } }]])[0]!.reasons).toEqual([]);
    // no PSI on this kernel: never a reason
    expect(run([[0, { r: { cpuSome10: null } }]])[0]!.reasons).toEqual([]);
  });
});

describe('memory: MemAvailable < 350 MB or memory PSI > 10 % pauses; 15 minutes of it stops the job', () => {
  it('trips on either; resumes after 120 s above 450 MB and below 5 %', () => {
    const ds = run([
      [0, { r: { memAvailBytes: 340 * MiB } }],
      [5000, { r: { memAvailBytes: 400 * MiB } }], // between: still held
      [10_000, { r: { memAvailBytes: 500 * MiB } }],
      [130_000, { r: { memAvailBytes: 500 * MiB } }],
    ]);
    expect(ds.map((d) => d.reasons.includes('memory'))).toEqual([true, true, true, false]);
    expect(run([[0, { r: { memSome10: 11 } }]])[0]!.reasons).toEqual(['memory']);
  });

  it('a memory pause longer than 15 minutes stops the job (resources, retryable); an idle worker just waits', () => {
    const low = { r: { memAvailBytes: 200 * MiB } };
    const ds = run([[0, low], [14 * 60_000, low], [15 * 60_000, low]]);
    expect(ds.map((d) => d.abort)).toEqual([null, null, { code: 'resources', detail: 'memory pause too long' }]);
    const idle = run([[0, { ...low, job: false }], [20 * 60_000, { ...low, job: false }]]);
    expect(idle.at(-1)).toMatchObject({ abort: null, mayClaim: false, reasons: ['memory'] });
  });
});

describe('disk: the floor (8 GiB) refuses a claim; mid-job it pauses, resumes at floor + 1 GiB, fails `disk` after 30 minutes', () => {
  it('idle below the floor: no claim (not a pause: nothing runs)', () => {
    expect(run([[0, { job: false, r: { freeDiskBytes: 7 * GiB } }]])[0]).toMatchObject({ mayClaim: false, reasons: [] });
  });

  it('mid-job: pause, resume once 1 GiB above the floor, at once', () => {
    const ds = run([
      [0, { r: { freeDiskBytes: 7.9 * GiB } }],
      [5000, { r: { freeDiskBytes: 8.5 * GiB } }],
      [10_000, { r: { freeDiskBytes: 9.1 * GiB } }],
    ]);
    expect(ds.map((d) => d.reasons)).toEqual([['disk'], ['disk'], []]);
  });

  it('30 minutes under the floor: failed `disk` (retryable)', () => {
    const low = { r: { freeDiskBytes: 6 * GiB } };
    const ds = run([[0, low], [29 * 60_000, low], [30 * 60_000, low]]);
    expect(ds.map((d) => d.abort?.code ?? null)).toEqual([null, null, 'disk']);
  });

  it('the console\'s floor counts as configured (a larger floor is stricter)', () => {
    const d = run([[0, { job: false, cfg: { paused: false, offPeak: ALL_DAY, dayDuty: 1, minFreeDiskBytes: 40 * GiB } }]])[0]!;
    expect(d.mayClaim).toBe(false);
  });
});

describe('the API\'s health (GET config): p95 > 300 ms, RSS > 85 % of MemoryMax or its memory PSI > 10 % pause', () => {
  it('each trips; 120 s below 200 ms / 80 % / 5 % resumes', () => {
    expect(run([[0, { api: { ...healthy, p95Ms: 301 } }]])[0]!.reasons).toEqual(['api']);
    expect(run([[0, { api: { ...healthy, rssBytes: 0.86 * 650 * MiB } }]])[0]!.reasons).toEqual(['api']);
    expect(run([[0, { api: { ...healthy, psiMemSome10: 12 } }]])[0]!.reasons).toEqual(['api']);
    const ds = run([
      [0, { api: { ...healthy, p95Ms: 400 } }],
      [5000, { api: { ...healthy, p95Ms: 250 } }],
      [10_000, { api: { ...healthy, p95Ms: 100 } }],
      [130_000, { api: { ...healthy, p95Ms: 100 } }],
    ]);
    expect(ds.map((d) => d.reasons.includes('api'))).toEqual([true, true, true, false]);
  });

  it('unknown health (no fresh config) is never a reason to pause — but a pause already held waits for calm numbers', () => {
    expect(run([[0, { api: null }]])[0]!.reasons).toEqual([]);
    const ds = run([[0, { api: { ...healthy, p95Ms: 500 } }], [300_000, { api: null }]]);
    expect(ds[1]!.reasons).toEqual(['api']);
  });

  it('an unreachable API (the job\'s calls failing) pauses at once and resumes at once', () => {
    expect(run([[0, { apiDown: true }], [1000, {}]]).map((d) => d.reasons)).toEqual([['api_down'], []]);
  });
});

describe('deploy / backup / console / drain', () => {
  it('the pause flag younger than 60 min pauses within the tick; at 60 min it is ignored (and reported stale)', () => {
    const ds = run([[0, { r: { pauseFlagAgeMs: 0 } }], [1000, { r: { pauseFlagAgeMs: 59 * 60_000 } }], [2000, { r: { pauseFlagAgeMs: 60 * 60_000 } }], [3000, {}]]);
    expect(ds.map((d) => [d.reasons, d.staleFlag])).toEqual([[['deploy'], false], [['deploy'], false], [[], true], [[], false]]);
    expect(ds[0]).toMatchObject({ pause: true, mayClaim: false });
  });

  it('a pause unit\'s cgroup populated (ecms-backup.service running) pauses; its end resumes at once', () => {
    expect(run([[0, { r: { unitsActive: ['ecms-backup.service'] } }], [1000, {}]]).map((d) => d.reasons)).toEqual([['backup'], []]);
  });

  it('the console\'s `paused`: no claim, the current job paused', () => {
    expect(run([[0, { cfg: { paused: true, offPeak: ALL_DAY, dayDuty: 1, minFreeDiskBytes: 8 * GiB } }]])[0]).toMatchObject({ reasons: ['console'], pause: true, mayClaim: false });
  });

  it('the drain flag (deploy-transcode.sh): the job goes on, nothing new is claimed; a drain older than 3 h is ignored', () => {
    expect(run([[0, { r: { drainFlagAgeMs: 1000 } }]])[0]).toMatchObject({ reasons: [], pause: false, mayClaim: false, draining: true });
    expect(run([[0, { r: { drainFlagAgeMs: 3 * 3600_000 } }]])[0]).toMatchObject({ mayClaim: true, draining: false });
  });

  it('reasons in priority order: the first is the one reported', () => {
    const d = run([[0, { cfg: { paused: true, offPeak: ALL_DAY, dayDuty: 1, minFreeDiskBytes: 8 * GiB }, apiDown: true, r: { load1: 5, pauseFlagAgeMs: 1, unitsActive: ['ecms-backup.service'], memAvailBytes: 1 } }]])[0]!;
    expect(d.reasons).toEqual(['console', 'deploy', 'backup', 'api_down', 'memory', 'load']);
    expect(d.reason).toBe('console');
  });
});

describe('the off-peak window (23:00–08:00 Africa/Cairo) and the day duty cycle', () => {
  const W = { from: '23:00', to: '08:00', tz: 'Africa/Cairo' };
  const at = (iso: string, o: Partial<GuardContext> = {}, dayDutyMax = 0.5) => {
    const now = Date.parse(iso);
    const c = ctx({ cfg: { paused: false, offPeak: W, dayDuty: 0.5, minFreeDiskBytes: 8 * GiB }, ...o, now });
    return evaluateGuards(initialGuardState(), c, TH, dayDutyMax).decision;
  };

  it('inside the window: full speed, day or night by Cairo time (UTC+2 in winter, UTC+3 in summer)', () => {
    expect(at('2026-01-15T21:30:00Z').reasons).toEqual([]); // 23:30 Cairo
    expect(at('2026-01-16T05:59:00Z').reasons).toEqual([]); // 07:59
    expect(at('2026-07-15T20:30:00Z').reasons).toEqual([]); // 23:30 EEST
  });

  it('by day at duty 0.5: 60 s running, 60 s stopped (wall-clock aligned); claims stay allowed while stopped', () => {
    const base = Date.parse('2026-01-15T10:00:00Z'); // 12:00 Cairo; base % 120 s = 0
    expect(base % 120_000).toBe(0);
    const d0 = at(new Date(base + 10_000).toISOString());
    const d1 = at(new Date(base + 70_000).toISOString());
    expect(d0.reasons).toEqual([]);
    expect(d1).toMatchObject({ reasons: ['day_duty'], pause: true, mayClaim: true });
  });

  it('day duty 0 (from the console, or TRANSCODE_DAY_DUTY=0): off-peak only — no claim, a running job waits for the night', () => {
    expect(at('2026-01-15T10:00:10Z', { cfg: { paused: false, offPeak: W, dayDuty: 0, minFreeDiskBytes: 8 * GiB } })).toMatchObject({ reasons: ['off_peak_only'], mayClaim: false });
    expect(at('2026-01-15T10:00:10Z', {}, 0)).toMatchObject({ reasons: ['off_peak_only'], mayClaim: false });
    expect(at('2026-01-15T22:00:10Z', {}, 0).reasons).toEqual([]);
  });

  it('the local ceiling caps the console\'s duty (console 1.0, TRANSCODE_DAY_DUTY 0.25: 30 of every 120 s)', () => {
    const base = Date.parse('2026-01-15T10:00:00Z');
    const full = { cfg: { paused: false, offPeak: W, dayDuty: 1, minFreeDiskBytes: 8 * GiB } };
    expect(at(new Date(base + 29_000).toISOString(), full, 0.25).reasons).toEqual([]);
    expect(at(new Date(base + 31_000).toISOString(), full, 0.25).reasons).toEqual(['day_duty']);
  });
});
