/**
 * What the guard rails read (docs/PHASE9-LMS-PLAN.md §5.6): /proc/loadavg, /proc/pressure/{cpu,memory},
 * /proc/meminfo, the work directory's free disk, the worker's own runnable threads, the pause / drain flags in the
 * runtime directory and the cgroups of the units that pause it (ecms-backup.service). The parsers are pure (specs feed
 * them fake /proc text); `readReadings` only gathers the files — under `procRoot` / `cgroupRoot` so a spec can point it at
 * a fake tree.
 */
import { readdir, readFile, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';

export interface Readings {
  at: number;
  load1: number;
  /** the worker's children's threads in state R or D now (ffmpeg / ffprobe; node's own are idle), capped at its quota */
  ownRunnable: number;
  cpuSome10: number | null;
  memSome10: number | null;
  memAvailBytes: number;
  freeDiskBytes: number;
  /** the pause flag's age (ms), null without one */
  pauseFlagAgeMs: number | null;
  /** the drain flag's age (ms), null without one */
  drainFlagAgeMs: number | null;
  /** the pause units whose cgroup holds a process now */
  unitsActive: string[];
}

/** /proc/loadavg → load1 */
export function parseLoadavg(text: string): number {
  const v = Number(text.trim().split(/\s+/)[0]);
  return Number.isFinite(v) && v >= 0 ? v : 0;
}

/** /proc/pressure/<x> → the `some` line's avg10 (%), null when absent (a kernel without PSI) */
export function parsePsiSome10(text: string): number | null {
  const m = /^some\s+avg10=([\d.]+)/m.exec(text);
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isFinite(v) ? v : null;
}

/** /proc/meminfo → MemAvailable in bytes (0 when absent: the memory guard then trips, the safe side) */
export function parseMemAvailable(text: string): number {
  const m = /^MemAvailable:\s+(\d+)\s*kB/m.exec(text);
  return m ? Number(m[1]) * 1024 : 0;
}

/** /proc/<pid>/stat (or task/<tid>/stat) → its state letter; the comm may hold spaces and parentheses */
export function parseStatState(text: string): string | null {
  const i = text.lastIndexOf(')');
  if (i < 0) return null;
  return text.slice(i + 2, i + 3) || null;
}

/** /proc/<pid>/stat → utime + stime in clock ticks (fields 14 and 15) */
export function parseStatCpuTicks(text: string): number {
  const i = text.lastIndexOf(')');
  if (i < 0) return 0;
  const f = text.slice(i + 2).split(' ');
  // f[0] is field 3 (state): utime is field 14 → f[11], stime field 15 → f[12]
  return (Number(f[11]) || 0) + (Number(f[12]) || 0);
}

/** /proc/<pid>/status → VmHWM (peak RSS) in bytes */
export function parseVmHwm(text: string): number {
  const m = /^VmHWM:\s+(\d+)\s*kB/m.exec(text);
  return m ? Number(m[1]) * 1024 : 0;
}

/** /proc/self/cgroup (cgroup v2: `0::/system.slice/x.service`) → the path below the cgroup root, null on v1 */
export function parseOwnCgroup(text: string): string | null {
  const m = /^0::(\/.*)$/m.exec(text);
  return m ? m[1]!.trim() : null;
}

/** memory.events → oom_kill */
export function parseOomKills(text: string): number {
  const m = /^oom_kill\s+(\d+)/m.exec(text);
  return m ? Number(m[1]) : 0;
}

const readText = (p: string): Promise<string | null> => readFile(p, 'utf8').catch(() => null);

/** Threads of `pids` in state R or D (each pid's task/ directory). */
export async function runnableThreads(procRoot: string, pids: number[]): Promise<number> {
  let n = 0;
  for (const pid of pids) {
    const tasks = await readdir(join(procRoot, String(pid), 'task')).catch(() => [] as string[]);
    for (const tid of tasks) {
      const s = parseStatState((await readText(join(procRoot, String(pid), 'task', tid, 'stat'))) ?? '');
      if (s === 'R' || s === 'D') n++;
    }
  }
  return n;
}

async function flagAge(path: string, now: number): Promise<number | null> {
  const st = await stat(path).catch(() => null);
  return st ? Math.max(0, now - st.mtimeMs) : null;
}

/** Free bytes for an unprivileged user on the file system holding `dir` (0 when it cannot be read: the disk guard trips). */
export async function freeDisk(dir: string): Promise<number> {
  const s = await statfs(dir).catch(() => null);
  return s ? Number(s.bavail) * Number(s.bsize) : 0;
}

/** Is a unit active now: its cgroup (system.slice/<unit>) holds a process (`populated 1`). */
export async function unitPopulated(cgroupRoot: string, unit: string): Promise<boolean> {
  const t = await readText(join(cgroupRoot, 'system.slice', unit, 'cgroup.events'));
  return !!t && /^populated 1$/m.test(t);
}

export interface ReadingSources {
  procRoot: string;
  cgroupRoot: string;
  workDir: string;
  /** the pause / drain flags' directory (root's; WorkerEnv.flagDir) */
  flagDir: string;
  pauseUnits: string[];
  quotaCores: number;
}

/** One reading of everything the guards look at. `childPids`: the worker's running children (ffmpeg / ffprobe). */
export async function readReadings(src: ReadingSources, childPids: number[], now = Date.now()): Promise<Readings> {
  const [loadavg, cpu, mem, meminfo, free, own, pauseAge, drainAge] = await Promise.all([
    readText(join(src.procRoot, 'loadavg')),
    readText(join(src.procRoot, 'pressure/cpu')),
    readText(join(src.procRoot, 'pressure/memory')),
    readText(join(src.procRoot, 'meminfo')),
    freeDisk(src.workDir),
    runnableThreads(src.procRoot, childPids),
    flagAge(join(src.flagDir, 'pause'), now),
    flagAge(join(src.flagDir, 'drain'), now),
  ]);
  const unitsActive: string[] = [];
  for (const u of src.pauseUnits) if (await unitPopulated(src.cgroupRoot, u)) unitsActive.push(u);
  return {
    at: now,
    load1: parseLoadavg(loadavg ?? ''),
    ownRunnable: Math.min(own, src.quotaCores),
    cpuSome10: cpu === null ? null : parsePsiSome10(cpu),
    memSome10: mem === null ? null : parsePsiSome10(mem),
    memAvailBytes: parseMemAvailable(meminfo ?? ''),
    freeDiskBytes: free,
    pauseFlagAgeMs: pauseAge,
    drainFlagAgeMs: drainAge,
    unitsActive,
  };
}

/** Only the flags and the units (the 1-s tick between full readings: a deploy pauses the worker within 2 s). */
export async function readFlags(src: ReadingSources, now = Date.now()): Promise<Pick<Readings, 'pauseFlagAgeMs' | 'drainFlagAgeMs' | 'unitsActive'>> {
  const [pauseFlagAgeMs, drainFlagAgeMs] = await Promise.all([flagAge(join(src.flagDir, 'pause'), now), flagAge(join(src.flagDir, 'drain'), now)]);
  const unitsActive: string[] = [];
  for (const u of src.pauseUnits) if (await unitPopulated(src.cgroupRoot, u)) unitsActive.push(u);
  return { pauseFlagAgeMs, drainFlagAgeMs, unitsActive };
}

/** The worker's own cgroup directory (for memory.events / memory.peak), null outside cgroup v2. */
export async function ownCgroupDir(procRoot: string, cgroupRoot: string): Promise<string | null> {
  const p = parseOwnCgroup((await readText(join(procRoot, 'self/cgroup'))) ?? '');
  return p ? join(cgroupRoot, p) : null;
}

export async function oomKills(cgDir: string | null): Promise<number> {
  if (!cgDir) return 0;
  return parseOomKills((await readText(join(cgDir, 'memory.events'))) ?? '');
}

export async function readProcText(procRoot: string, pid: number, file: string): Promise<string | null> {
  return readText(join(procRoot, String(pid), file));
}
