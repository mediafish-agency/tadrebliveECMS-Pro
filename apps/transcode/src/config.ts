/**
 * The worker's environment (`/etc/ecms/transcode.env`, docs/OPS.md §16): what it needs to reach the API, where it may
 * write, and the guard rails' numbers (docs/PHASE9-LMS-PLAN.md §5.6; every one env-tunable). Pure: `readEnv(process.env)`.
 */
import { closeSync, readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { WORKER_ID_RE } from './protocol.js';

const MiB = 1024 ** 2;
const GiB = 1024 ** 3;

export interface GuardThresholds {
  /** pause when load1 − the worker's own runnable threads > this; resume below `loadResume` */
  loadPause: number;
  loadResume: number;
  /** /proc/pressure/cpu some avg10 (%) */
  cpuPsiPause: number;
  cpuPsiResume: number;
  /** /proc/meminfo MemAvailable */
  memAvailPauseBytes: number;
  memAvailResumeBytes: number;
  /** /proc/pressure/memory some avg10 (%) */
  memPsiPause: number;
  memPsiResume: number;
  /** the API's rolling 60-s p95 (GET config) */
  apiP95PauseMs: number;
  apiP95ResumeMs: number;
  /** the API's RSS ÷ its MemoryMax */
  apiRssPause: number;
  apiRssResume: number;
  /** a hysteresis guard resumes only after this long below its resume values */
  resumeAfterMs: number;
  /** the deploy / backup pause flag is ignored (and logged) past this age: a crashed deploy never stops the worker */
  flagMaxAgeMs: number;
  /** the drain flag (scripts/deploy-transcode.sh: finish the job, claim nothing) is ignored past this age */
  drainMaxAgeMs: number;
  /** a memory pause this long stops the job (failed `resources`, retryable): a pause frees CPU, not memory */
  memoryAbortMs: number;
  /** the disk floor reached this long mid-job: failed `disk` (retryable) */
  diskAbortMs: number;
  /** after a disk pause, resume once free ≥ floor + this */
  diskResumeMarginBytes: number;
}

export const DEFAULT_THRESHOLDS: GuardThresholds = {
  loadPause: 1.5,
  loadResume: 1.0,
  cpuPsiPause: 40,
  cpuPsiResume: 20,
  memAvailPauseBytes: 350 * MiB,
  memAvailResumeBytes: 450 * MiB,
  memPsiPause: 10,
  memPsiResume: 5,
  apiP95PauseMs: 300,
  apiP95ResumeMs: 200,
  apiRssPause: 0.85,
  apiRssResume: 0.8,
  resumeAfterMs: 120_000,
  flagMaxAgeMs: 60 * 60_000,
  drainMaxAgeMs: 3 * 3600_000,
  memoryAbortMs: 15 * 60_000,
  diskAbortMs: 30 * 60_000,
  diskResumeMarginBytes: 1 * GiB,
};

export interface WorkerEnv {
  apiUrl: URL;
  workerId: string;
  token: string;
  /** LEARN_S3_ENDPOINT's host: the only host (with its subdomains, a virtual-hosted bucket) a presigned URL may name, beside the API's */
  s3Host: string | null;
  workDir: string;
  /** state.json (the worker's own runtime directory) */
  runDir: string;
  /**
   * root's pause / drain flags (deploy.sh, ecms-backup.sh, deploy-transcode.sh): a ROOT-owned directory the worker only
   * reads — root never writes into a directory the worker owns (security review #8b)
   */
  flagDir: string;
  ffmpeg: string;
  ffprobe: string;
  /** libx264 threads: 1 under CPUQuota=100% (S4); more only on a droplet whose quota is raised */
  threads: number;
  /** the unit's CPUQuota ÷ 100: the most the worker's own threads can add to load1 */
  quotaCores: number;
  /** a local ceiling on the console's dayDuty (0 = off-peak only) */
  dayDutyMax: number;
  /** env defaults until the first GET config answers */
  offPeak: { from: string; to: string; tz: string };
  minFreeDiskBytes: number;
  /** units whose activity pauses the worker (their cgroup populated) */
  pauseUnits: string[];
  cgroupRoot: string;
  procRoot: string;
  putsInFlight: number;
  guards: GuardThresholds;
}

export class EnvError extends Error {}

const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function number(env: Record<string, string | undefined>, key: string, dflt: number, min: number, max: number): number {
  const raw = env[key]?.trim();
  if (raw === undefined || raw === '') return dflt;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < min || v > max) throw new EnvError(`${key} must be a number between ${min} and ${max}`);
  return v;
}

const isLoopback = (host: string): boolean => {
  const h = host.replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || (isIP(h) === 4 && h.startsWith('127.'));
};

/** The worker's settings from an env map; throws EnvError naming the key (never its value). */
export function readEnv(env: Record<string, string | undefined>): WorkerEnv {
  const apiRaw = env['ECMS_API_URL']?.trim();
  if (!apiRaw) throw new EnvError('ECMS_API_URL is required (https://admin.ecms.tadreb.live)');
  let apiUrl: URL;
  try {
    apiUrl = new URL(apiRaw);
  } catch {
    throw new EnvError('ECMS_API_URL is not a URL');
  }
  if (apiUrl.pathname !== '/' || apiUrl.search || apiUrl.hash || apiUrl.username || apiUrl.password) throw new EnvError('ECMS_API_URL must be an origin (no path, query or credentials)');
  if (apiUrl.protocol !== 'https:' && !(apiUrl.protocol === 'http:' && isLoopback(apiUrl.hostname))) throw new EnvError('ECMS_API_URL must be https (http only on a loopback host)');
  const workerId = env['WORKER_ID']?.trim() ?? '';
  if (!WORKER_ID_RE.test(workerId)) throw new EnvError('WORKER_ID must match ^[a-z0-9][a-z0-9-]{0,31}$ (e.g. vps1)');
  const token = env['WORKER_TOKEN']?.trim() ?? '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new EnvError('WORKER_TOKEN must be 32 random bytes in base64url (43 characters)');
  let s3Host: string | null = null;
  const s3 = env['LEARN_S3_ENDPOINT']?.trim();
  if (s3) {
    let u: URL;
    try {
      u = new URL(s3);
    } catch {
      throw new EnvError('LEARN_S3_ENDPOINT is not a URL');
    }
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback(u.hostname))) throw new EnvError('LEARN_S3_ENDPOINT must be https');
    s3Host = u.host.toLowerCase();
  }
  const offFrom = env['TRANSCODE_OFF_PEAK_FROM']?.trim() || '23:00';
  const offTo = env['TRANSCODE_OFF_PEAK_TO']?.trim() || '08:00';
  if (!HHMM.test(offFrom) || !HHMM.test(offTo)) throw new EnvError('TRANSCODE_OFF_PEAK_FROM / _TO are HH:MM');
  const d = DEFAULT_THRESHOLDS;
  const guards: GuardThresholds = {
    loadPause: number(env, 'TRANSCODE_LOAD_PAUSE', d.loadPause, 0.1, 64),
    loadResume: number(env, 'TRANSCODE_LOAD_RESUME', d.loadResume, 0, 64),
    cpuPsiPause: number(env, 'TRANSCODE_CPU_PSI_PAUSE', d.cpuPsiPause, 1, 100),
    cpuPsiResume: number(env, 'TRANSCODE_CPU_PSI_RESUME', d.cpuPsiResume, 0, 100),
    memAvailPauseBytes: number(env, 'TRANSCODE_MEM_AVAIL_PAUSE_MB', d.memAvailPauseBytes / MiB, 16, 65536) * MiB,
    memAvailResumeBytes: number(env, 'TRANSCODE_MEM_AVAIL_RESUME_MB', d.memAvailResumeBytes / MiB, 16, 65536) * MiB,
    memPsiPause: number(env, 'TRANSCODE_MEM_PSI_PAUSE', d.memPsiPause, 1, 100),
    memPsiResume: number(env, 'TRANSCODE_MEM_PSI_RESUME', d.memPsiResume, 0, 100),
    apiP95PauseMs: number(env, 'TRANSCODE_API_P95_PAUSE_MS', d.apiP95PauseMs, 10, 60_000),
    apiP95ResumeMs: number(env, 'TRANSCODE_API_P95_RESUME_MS', d.apiP95ResumeMs, 1, 60_000),
    apiRssPause: number(env, 'TRANSCODE_API_RSS_PAUSE', d.apiRssPause, 0.1, 1),
    apiRssResume: number(env, 'TRANSCODE_API_RSS_RESUME', d.apiRssResume, 0.05, 1),
    resumeAfterMs: number(env, 'TRANSCODE_RESUME_AFTER_SEC', d.resumeAfterMs / 1000, 0, 3600) * 1000,
    flagMaxAgeMs: number(env, 'TRANSCODE_FLAG_MAX_AGE_MIN', d.flagMaxAgeMs / 60_000, 1, 24 * 60) * 60_000,
    drainMaxAgeMs: number(env, 'TRANSCODE_DRAIN_MAX_AGE_MIN', d.drainMaxAgeMs / 60_000, 1, 24 * 60) * 60_000,
    memoryAbortMs: number(env, 'TRANSCODE_MEMORY_ABORT_MIN', d.memoryAbortMs / 60_000, 1, 24 * 60) * 60_000,
    diskAbortMs: number(env, 'TRANSCODE_DISK_ABORT_MIN', d.diskAbortMs / 60_000, 1, 24 * 60) * 60_000,
    diskResumeMarginBytes: d.diskResumeMarginBytes,
  };
  if (guards.loadResume > guards.loadPause || guards.cpuPsiResume > guards.cpuPsiPause || guards.memPsiResume > guards.memPsiPause
    || guards.apiP95ResumeMs > guards.apiP95PauseMs || guards.apiRssResume > guards.apiRssPause || guards.memAvailResumeBytes < guards.memAvailPauseBytes) {
    throw new EnvError('a guard\'s resume value must be on the calm side of its pause value');
  }
  return {
    apiUrl,
    workerId,
    token,
    s3Host,
    workDir: env['TRANSCODE_WORK_DIR']?.trim() || '/var/lib/ecms-transcode/work',
    runDir: env['TRANSCODE_RUN_DIR']?.trim() || '/run/ecms-transcode',
    flagDir: env['TRANSCODE_FLAG_DIR']?.trim() || '/run/ecms-transcode-flags',
    ffmpeg: env['FFMPEG_BIN']?.trim() || '/usr/bin/ffmpeg',
    ffprobe: env['FFPROBE_BIN']?.trim() || '/usr/bin/ffprobe',
    threads: number(env, 'TRANSCODE_THREADS', 1, 1, 16),
    quotaCores: number(env, 'TRANSCODE_QUOTA_CORES', 1, 0.1, 64),
    dayDutyMax: number(env, 'TRANSCODE_DAY_DUTY', 0.5, 0, 1),
    offPeak: { from: offFrom, to: offTo, tz: 'Africa/Cairo' },
    minFreeDiskBytes: number(env, 'TRANSCODE_MIN_FREE_DISK_GB', 8, 1, 10_000) * GiB,
    pauseUnits: (env['TRANSCODE_PAUSE_UNITS'] ?? 'ecms-backup.service').split(',').map((s) => s.trim()).filter((s) => /^[A-Za-z0-9@._-]+\.service$/.test(s)),
    cgroupRoot: env['TRANSCODE_CGROUP_ROOT']?.trim() || '/sys/fs/cgroup',
    procRoot: env['TRANSCODE_PROC_ROOT']?.trim() || '/proc',
    putsInFlight: number(env, 'TRANSCODE_PUTS_IN_FLIGHT', 4, 1, 16),
    guards,
  };
}

export { isLoopback };

let stdinText: string | null = null;
/** Standard input, read once; the descriptor is then closed (nothing else of the worker reads it). */
export function stdinOnce(): string {
  if (stdinText === null) {
    try {
      stdinText = readFileSync(0, 'utf8');
    } catch {
      stdinText = '';
    }
    try {
      closeSync(0);
    } catch {
      /* already closed */
    }
  }
  return stdinText;
}

/**
 * The env with the worker token (security review #8c). In production the token is NOT in the environment: the unit
 * hands the root-only /etc/ecms/transcode.token over as standard input (`StandardInput=file:` — systemd opens it as
 * root) and sets TRANSCODE_TOKEN_STDIN=1; the worker reads it once and closes the descriptor. So no file the worker's
 * user may open and no /proc/<pid>/environ holds it, and ffmpeg / ffprobe (the worker's children, the same user) cannot
 * get it: the parent's memory takes ptrace rights a child does not have under kernel.yama.ptrace_scope ≥ 1 (Ubuntu's
 * default; scripts/deploy-transcode.sh refuses less). `check` and `bench --api` take it the same way (systemd-run …
 * < /etc/ecms/transcode.token, docs/OPS.md §16). Development and the specs may still set WORKER_TOKEN.
 */
export function withToken(env: Record<string, string | undefined>, readStdin: () => string = stdinOnce): Record<string, string | undefined> {
  if (env['TRANSCODE_TOKEN_STDIN']?.trim() !== '1') return env;
  if (env['WORKER_TOKEN']) throw new EnvError('WORKER_TOKEN must not be in the environment when TRANSCODE_TOKEN_STDIN=1: the token comes from standard input');
  const token = readStdin().trim();
  if (!token) throw new EnvError('TRANSCODE_TOKEN_STDIN=1 but standard input holds no token (the unit\'s StandardInput=file:/etc/ecms/transcode.token)');
  return { ...env, WORKER_TOKEN: token };
}

/** readEnv of the process: the environment, and the token from standard input when the unit hands it over so. */
export const processEnv = (): WorkerEnv => readEnv(withToken(process.env));
