/**
 * ffprobe / ffmpeg as children in their OWN process group (docs/PHASE9-LMS-PLAN.md §5.6): a pause is SIGSTOP to the
 * whole group, a resume SIGCONT, a stop SIGTERM then SIGKILL — never a signal to anything outside the group.
 */
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

export interface ChildResult { code: number | null; signal: NodeJS.Signals | null; stderrTail: string; timedOut: boolean; killedByUs: boolean }

export interface ChildHandle {
  readonly pid: number;
  readonly done: Promise<ChildResult>;
  stop(): void;
  cont(): void;
  kill(): void;
  readonly stopped: boolean;
}

export interface RunOpts {
  cwd?: string;
  /** a wall-clock limit (ms) — counted while the child is not stopped */
  timeoutMs?: number;
  onStdoutLine?: (line: string) => void;
  /** collect the whole stdout (ffprobe's JSON), capped */
  collectStdout?: boolean;
  env?: NodeJS.ProcessEnv;
}

const signalGroup = (pid: number, sig: NodeJS.Signals): void => {
  try {
    process.kill(-pid, sig);
  } catch {
    /* the group is gone */
  }
};

export function runChild(bin: string, args: string[], o: RunOpts = {}): ChildHandle & { stdout: () => string } {
  const child = spawn(bin, args, { cwd: o.cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: o.env ?? { PATH: '/usr/bin:/bin', LC_ALL: 'C' } });
  let stderr = '';
  let stdout = '';
  let partial = '';
  let stopped = false;
  let killedByUs = false;
  let timedOut = false;
  let ranMs = 0;
  let runningSince = Date.now();
  child.stderr.on('data', (c: Buffer) => {
    stderr = (stderr + c.toString('utf8')).slice(-4000);
  });
  child.stdout.on('data', (c: Buffer) => {
    const s = c.toString('utf8');
    if (o.collectStdout && stdout.length < 8 * 1024 * 1024) stdout += s;
    if (o.onStdoutLine) {
      partial += s;
      const lines = partial.split('\n');
      partial = lines.pop() ?? '';
      for (const l of lines) o.onStdoutLine(l);
    }
  });
  const pid = child.pid ?? -1;
  // ffmpeg is the first the kernel's OOM killer should pick inside the unit (raising one's own score needs no privilege)
  if (pid > 0) void writeFile(`/proc/${pid}/oom_score_adj`, '1000').catch(() => undefined);
  let timer: NodeJS.Timeout | null = null;
  let hardKill: NodeJS.Timeout | null = null;
  let exited = false;
  const kill = (): void => {
    if (exited || pid <= 0) return;
    killedByUs = true;
    signalGroup(pid, 'SIGCONT');
    signalGroup(pid, 'SIGTERM');
    hardKill ??= setTimeout(() => {
      if (!exited) signalGroup(pid, 'SIGKILL');
    }, 5000);
    hardKill.unref();
  };
  if (o.timeoutMs) {
    timer = setInterval(() => {
      const now = Date.now();
      if (!stopped) ranMs += now - runningSince;
      runningSince = now;
      if (ranMs > o.timeoutMs!) {
        timedOut = true;
        kill();
      }
    }, 1000);
    timer.unref();
  }
  const done = new Promise<ChildResult>((resolve) => {
    let settled = false;
    const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (settled) return;
      settled = true;
      exited = true;
      if (timer) clearInterval(timer);
      if (hardKill) clearTimeout(hardKill);
      resolve({ code, signal, stderrTail: stderr, timedOut, killedByUs });
    };
    child.on('error', (e) => {
      stderr += `\n${e.message}`;
      finish(127, null);
    });
    child.on('close', (code, signal) => finish(code, signal));
  });
  return {
    pid,
    done,
    get stopped() {
      return stopped;
    },
    stop() {
      if (stopped || pid <= 0) return;
      ranMs += Date.now() - runningSince;
      stopped = true;
      signalGroup(pid, 'SIGSTOP');
    },
    cont() {
      if (!stopped || pid <= 0) return;
      stopped = false;
      runningSince = Date.now();
      signalGroup(pid, 'SIGCONT');
    },
    kill,
    stdout: () => stdout,
  };
}

/** The unit whose cgroup the stray sweep may empty (never a shell's, a spec's or a bench's cgroup). */
export const WORKER_UNIT = 'ecms-transcode.service';

/**
 * Nothing a child started outlives it (security review #8c, defence in depth): after each ffmpeg / ffprobe ends, every
 * other process in the worker's OWN unit cgroup — a decoder exploit's daemon that left the process group to wait for
 * the next center's source — is SIGKILLed. Only when the worker runs as the unit (`…/ecms-transcode.service`); the
 * count killed, 0 otherwise.
 */
export async function sweepStrays(cgroupDir: string | null, self = process.pid): Promise<number> {
  if (!cgroupDir || basename(cgroupDir) !== WORKER_UNIT) return 0;
  const procs = await readFile(join(cgroupDir, 'cgroup.procs'), 'utf8').catch(() => '');
  let n = 0;
  for (const line of procs.split('\n')) {
    const pid = Number(line.trim());
    if (!Number.isInteger(pid) || pid <= 1 || pid === self) continue;
    try {
      process.kill(pid, 'SIGKILL');
      n++;
    } catch {
      /* gone */
    }
  }
  return n;
}
