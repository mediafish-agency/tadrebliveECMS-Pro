/**
 * ecms-transcode — the video transcoding worker of «التعلّم» (docs/PHASE9-LMS-PLAN.md §5.6; docs/OPS.md §16).
 *   node dist/main.js            the worker (the unit's ExecStart)
 *   node dist/main.js check      the env, ffmpeg / ffprobe, the directories and GET config — prints no secret
 *   node dist/main.js bench [--minutes 5] [--source <file>] [--renditions 720p,480p,360p] [--threads 1] [--api] [--keep]
 *   node dist/main.js --version
 */
import { access, constants, mkdir } from 'node:fs/promises';
import { Api, ApiDown, ProtocolMismatch, Unauthorized } from './api.js';
import { bench, parseBenchArgs } from './bench.js';
import { EnvError, processEnv, type WorkerEnv } from './config.js';
import { makeLogger } from './log.js';
import { runChild } from './proc.js';
import { PATHS, WORKER_VERSION, isWorkerConfig } from './protocol.js';
import { ownCgroupDir } from './readings.js';
import { Worker } from './worker.js';

const log = makeLogger();

/** `ffmpeg -version`'s version word (8.0.1-3ubuntu2 on the VPS's Ubuntu 26.04; 6.1.1-3ubuntu5 on 24.04), null when it does not run. */
export async function binVersion(bin: string): Promise<string | null> {
  const c = runChild(bin, ['-hide_banner', '-version'], { collectStdout: true, timeoutMs: 10_000 });
  const r = await c.done;
  if (r.code !== 0) return null;
  return /version (\S+)/.exec(c.stdout())?.[1] ?? null;
}

function env(): WorkerEnv {
  try {
    return processEnv();
  } catch (e) {
    if (e instanceof EnvError) {
      log('error', `configuration: ${e.message}`);
      process.exit(2);
    }
    throw e;
  }
}

async function check(): Promise<number> {
  const e = env();
  let ok = true;
  const line = (good: boolean, what: string) => {
    process.stdout.write(`${good ? '✓' : '✗'} ${what}\n`);
    if (!good) ok = false;
  };
  line(true, `env: worker ${e.workerId}, API ${e.apiUrl.origin}, bucket host ${e.s3Host ?? '(unset: the API host only)'}, threads ${e.threads}, day duty ≤ ${e.dayDutyMax}`);
  const fv = await binVersion(e.ffmpeg);
  const pv = await binVersion(e.ffprobe);
  line(!!fv && Number(fv.split('.')[0]) >= 6, `ffmpeg ${fv ?? 'missing'} (${e.ffmpeg})`);
  line(!!pv, `ffprobe ${pv ?? 'missing'} (${e.ffprobe})`);
  const w = await access(e.workDir, constants.W_OK).then(() => true, () => false);
  line(w, `work directory writable: ${e.workDir}`);
  const r = await access(e.runDir, constants.W_OK).then(() => true, () => false);
  line(r, `runtime directory writable: ${e.runDir}`);
  // root's flags: readable, never writable by the worker (security review #8b); missing until the unit has run once
  const fr = await access(e.flagDir, constants.R_OK | constants.X_OK).then(() => true, () => false);
  const fw = await access(e.flagDir, constants.W_OK).then(() => true, () => false);
  line(fr && !fw, `flag directory ${fr ? (fw ? 'WRITABLE by the worker (must be root\'s, 0755)' : 'readable, root\'s') : 'missing'}: ${e.flagDir}`);
  line(process.env['TRANSCODE_TOKEN_STDIN'] === '1', `worker token ${process.env['TRANSCODE_TOKEN_STDIN'] === '1' ? 'from standard input (not in the environment)' : 'IN THE ENVIRONMENT (development only; the unit hands it over on standard input)'}`);
  try {
    const a = await new Api(e).call('GET', PATHS.config);
    line(isWorkerConfig(a.body), `GET config: ${a.status}${isWorkerConfig(a.body) ? ` (paused ${a.body.paused}, off-peak ${a.body.offPeak.from}–${a.body.offPeak.to}, day duty ${a.body.dayDuty}, API p95 ${a.body.api.p95Ms} ms)` : ' malformed'}`);
  } catch (err) {
    const why = err instanceof Unauthorized ? '401: the token (or this address) is refused' : err instanceof ProtocolMismatch ? '426: another protocol' : err instanceof ApiDown ? err.why : err instanceof Error ? err.message : 'error';
    line(false, `GET config: ${why}`);
  }
  return ok ? 0 : 1;
}

async function run(): Promise<void> {
  const e = env();
  const fv = await binVersion(e.ffmpeg);
  if (!fv || !(await binVersion(e.ffprobe))) {
    log('error', 'ffmpeg / ffprobe missing or not runnable', { ffmpeg: e.ffmpeg, ffprobe: e.ffprobe });
    process.exit(2);
  }
  await mkdir(e.workDir, { recursive: true, mode: 0o700 }).catch(() => undefined);
  const worker = new Worker({ env: e, log, ffmpegVersion: fv, cgroupDir: await ownCgroupDir(e.procRoot, e.cgroupRoot) });
  let loop: Promise<void> = Promise.resolve();
  let exiting = false;
  const shutdown = (why: string, code: number) => {
    if (exiting) return;
    exiting = true;
    log('info', 'shutting down', { why });
    // the unit's TimeoutStopSec is 30 s; ExecStopPost empties the work directory whatever happens
    setTimeout(() => process.exit(code), 25_000).unref();
    // the job killed and its directory removed, then the loop's end (state.json «stopped»)
    void worker.stop(why).then(() => loop).finally(() => process.exit(code));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM', 0));
  process.on('SIGINT', () => shutdown('SIGINT', 0));
  process.on('uncaughtException', (err) => {
    log('error', 'uncaught exception', { err: err.message });
    shutdown('crash', 1);
  });
  process.on('unhandledRejection', (err) => {
    log('error', 'unhandled rejection', { err: err instanceof Error ? err.message : String(err) });
    shutdown('crash', 1);
  });
  loop = worker.run();
  await loop;
  if (!exiting) process.exit(0);
}

const [cmd = 'run', ...rest] = process.argv.slice(2);
switch (cmd) {
  case '--version':
  case 'version':
    process.stdout.write(`${WORKER_VERSION}\n`);
    break;
  case 'check':
    process.exit(await check());
    break;
  case 'bench':
    try {
      await bench(parseBenchArgs(rest, process.env));
    } catch (err) {
      process.stderr.write(`bench: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    }
    break;
  case 'run':
    await run();
    break;
  default:
    process.stderr.write('usage: main.js [run | check | bench [--minutes N] [--source FILE] [--renditions …] [--threads N] [--api] [--keep] | --version]\n');
    process.exit(2);
}
