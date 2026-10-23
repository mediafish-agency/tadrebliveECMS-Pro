/**
 * What the guard rails read, from a fake /proc and cgroup tree (docs/PHASE9-LMS-PLAN.md §5.6): the parsers, the
 * worker's own runnable threads, the flags' ages, a unit's cgroup populated, OOM kills — and the clock's window / duty.
 */
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { dutyPhase, inOffPeak, localMinutes } from '../src/clock.js';
import {
  oomKills, ownCgroupDir, parseLoadavg, parseMemAvailable, parseOomKills, parseOwnCgroup, parsePsiSome10, parseStatCpuTicks,
  parseStatState, parseVmHwm, readFlags, readReadings, runnableThreads,
} from '../src/readings.js';

const root = mkdtempSync(join(tmpdir(), 'ecms-transcode-proc-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const put = (p: string, text: string) => {
  mkdirSync(join(root, p, '..'), { recursive: true });
  writeFileSync(join(root, p), text);
};

describe('the /proc parsers', () => {
  it('loadavg, PSI some avg10, MemAvailable, VmHWM', () => {
    expect(parseLoadavg('1.52 0.98 0.77 3/412 99123\n')).toBe(1.52);
    expect(parseLoadavg('')).toBe(0);
    const psi = 'some avg10=42.17 avg60=12.00 avg300=3.10 total=123456\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n';
    expect(parsePsiSome10(psi)).toBe(42.17);
    expect(parsePsiSome10('full avg10=1.00 avg60=0 avg300=0 total=0')).toBeNull();
    expect(parseMemAvailable('MemTotal:        2009036 kB\nMemFree:          100000 kB\nMemAvailable:     358400 kB\n')).toBe(358400 * 1024);
    expect(parseMemAvailable('MemTotal: 1 kB')).toBe(0); // unreadable: the memory guard trips (the safe side)
    expect(parseVmHwm('Name:\tffmpeg\nVmHWM:\t  317440 kB\nVmRSS:\t 300000 kB\n')).toBe(317440 * 1024);
  });

  it('stat: the state letter and utime + stime, whatever the command name holds', () => {
    const stat = '4242 (ff (mpeg) x) R 1 4242 4242 0 -1 4194304 1000 0 0 0 1234 56 0 0 39 19 3 0 777 1 2';
    expect(parseStatState(stat)).toBe('R');
    expect(parseStatCpuTicks(stat)).toBe(1290);
    expect(parseStatState('1 (x) T 0')).toBe('T');
    expect(parseStatState('garbage')).toBeNull();
  });

  it('the own cgroup (v2) and memory.events\' oom_kill', () => {
    expect(parseOwnCgroup('0::/system.slice/ecms-transcode.service\n')).toBe('/system.slice/ecms-transcode.service');
    expect(parseOwnCgroup('12:memory:/x\n')).toBeNull();
    expect(parseOomKills('low 0\nhigh 12\nmax 3\noom 1\noom_kill 1\noom_group_kill 0\n')).toBe(1);
  });
});

describe('readReadings over a fake tree', () => {
  put('proc/loadavg', '2.40 1.00 0.50 2/100 1\n');
  put('proc/pressure/cpu', 'some avg10=12.50 avg60=0 avg300=0 total=1\nfull avg10=0 avg60=0 avg300=0 total=0\n');
  put('proc/pressure/memory', 'some avg10=0.30 avg60=0 avg300=0 total=1\n');
  put('proc/meminfo', 'MemAvailable:     512000 kB\n');
  // ffmpeg (pid 900): 3 threads, 2 runnable, 1 sleeping; pid 901: one in D
  put('proc/900/task/900/stat', '900 (ffmpeg) R 1 900 900');
  put('proc/900/task/901/stat', '901 (ffmpeg) R 1 900 900');
  put('proc/900/task/902/stat', '902 (ffmpeg) S 1 900 900');
  put('proc/905/task/905/stat', '905 (ffprobe) D 1 905 905');
  put('proc/self/cgroup', '0::/system.slice/ecms-transcode.service\n');
  put('cg/system.slice/ecms-transcode.service/memory.events', 'oom 2\noom_kill 2\n');
  put('cg/system.slice/ecms-backup.service/cgroup.events', 'populated 1\nfrozen 0\n');
  put('cg/system.slice/other.service/cgroup.events', 'populated 0\nfrozen 0\n');
  mkdirSync(join(root, 'run'), { recursive: true });
  mkdirSync(join(root, 'work'), { recursive: true });
  const src = (units: string[], quotaCores = 1) => ({
    procRoot: join(root, 'proc'), cgroupRoot: join(root, 'cg'), workDir: join(root, 'work'), flagDir: join(root, 'run'), pauseUnits: units, quotaCores,
  });

  it('every field; the own runnable threads (R or D) capped at the quota', async () => {
    const now = Date.now();
    const r = await readReadings(src(['ecms-backup.service', 'other.service', 'missing.service']), [900, 905], now);
    expect(r).toMatchObject({
      at: now, load1: 2.4, ownRunnable: 1, cpuSome10: 12.5, memSome10: 0.3, memAvailBytes: 512000 * 1024,
      pauseFlagAgeMs: null, drainFlagAgeMs: null, unitsActive: ['ecms-backup.service'],
    });
    expect(r.freeDiskBytes).toBeGreaterThan(0);
    expect(await runnableThreads(join(root, 'proc'), [900, 905])).toBe(3);
    expect((await readReadings(src([], 4), [900, 905], now)).ownRunnable).toBe(3);
    expect((await readReadings(src([], 4), [], now)).ownRunnable).toBe(0);
  });

  it('the flags\' ages from their mtime (a flag dropped long ago reads old)', async () => {
    writeFileSync(join(root, 'run/pause'), '');
    const old = (Date.now() - 61 * 60_000) / 1000;
    writeFileSync(join(root, 'run/drain'), '');
    utimesSync(join(root, 'run/drain'), old, old);
    const f = await readFlags(src(['ecms-backup.service']));
    expect(f.pauseFlagAgeMs).toBeLessThan(5000);
    expect(f.drainFlagAgeMs).toBeGreaterThanOrEqual(61 * 60_000 - 1000);
    expect(f.unitsActive).toEqual(['ecms-backup.service']);
    rmSync(join(root, 'run/pause'));
    rmSync(join(root, 'run/drain'));
    expect(await readFlags(src([]))).toEqual({ pauseFlagAgeMs: null, drainFlagAgeMs: null, unitsActive: [] });
  });

  it('missing files: PSI null (an old kernel), MemAvailable 0, free disk 0 (the guards then refuse: the safe side)', async () => {
    const r = await readReadings({ ...src([]), procRoot: join(root, 'nothing'), workDir: join(root, 'nothing') }, [1], Date.now());
    expect(r).toMatchObject({ load1: 0, cpuSome10: null, memSome10: null, memAvailBytes: 0, freeDiskBytes: 0, ownRunnable: 0 });
  });

  it('the own cgroup directory and its OOM kills', async () => {
    const cg = await ownCgroupDir(join(root, 'proc'), join(root, 'cg'));
    expect(cg).toBe(join(root, 'cg/system.slice/ecms-transcode.service'));
    expect(await oomKills(cg)).toBe(2);
    expect(await oomKills(null)).toBe(0);
  });
});

describe('the clock: Cairo local time, the window, the duty phase', () => {
  it('Cairo minutes across DST (EET UTC+2 in winter, EEST UTC+3 from the last Friday of April to the last Thursday of October)', () => {
    expect(localMinutes(Date.parse('2026-01-15T21:00:00Z'), 'Africa/Cairo')).toBe(23 * 60);
    expect(localMinutes(Date.parse('2026-07-15T20:00:00Z'), 'Africa/Cairo')).toBe(23 * 60);
    expect(localMinutes(Date.parse('2026-10-22T05:00:00Z'), 'Africa/Cairo')).toBe(8 * 60);
  });

  it('a window across midnight, a same-day one, and from = to (all day)', () => {
    const w = { from: '23:00', to: '08:00', tz: 'Africa/Cairo' };
    expect(inOffPeak(Date.parse('2026-01-15T20:59:00Z'), w)).toBe(false); // 22:59
    expect(inOffPeak(Date.parse('2026-01-15T21:00:00Z'), w)).toBe(true); // 23:00
    expect(inOffPeak(Date.parse('2026-01-16T05:59:00Z'), w)).toBe(true); // 07:59
    expect(inOffPeak(Date.parse('2026-01-16T06:00:00Z'), w)).toBe(false); // 08:00
    expect(inOffPeak(Date.parse('2026-01-16T11:00:00Z'), { from: '12:00', to: '14:00', tz: 'Africa/Cairo' })).toBe(true);
    expect(inOffPeak(Date.parse('2026-01-16T13:00:00Z'), { from: '12:00', to: '14:00', tz: 'Africa/Cairo' })).toBe(false);
    expect(inOffPeak(Date.now(), { from: '05:00', to: '05:00', tz: 'Africa/Cairo' })).toBe(true);
  });

  it('the duty phase: duty × 120 s run, the rest stop; 0 never, 1 always', () => {
    const base = 120_000 * 1000;
    expect([0, 59_999, 60_000, 119_999].map((t) => dutyPhase(base + t, 0.5))).toEqual(['run', 'run', 'stop', 'stop']);
    expect(dutyPhase(base + 30_000, 0.25)).toBe('stop');
    expect(dutyPhase(base, 0)).toBe('stop');
    expect(dutyPhase(base + 119_000, 1)).toBe('run');
  });
});
