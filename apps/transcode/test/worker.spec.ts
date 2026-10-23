/**
 * The worker's loop against the fake API, ticked by hand (no ffmpeg): the API's p95 counts only when sustained over two
 * config answers (the worker's own slow call on a quiet night never pauses it alone), the console's pause and the drain
 * flag stop claims, a protocol mismatch idles it, state.json says what it does, a stale pause flag is ignored and logged.
 */
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readEnv } from '../src/config.js';
import { makeLogger } from '../src/log.js';
import { readFlags } from '../src/readings.js';
import { Worker } from '../src/worker.js';
import { FakeApi, TOKEN } from './fake-api.js';

const tmp = mkdtempSync(join(tmpdir(), 'ecms-transcode-worker-'));
const api = new FakeApi();
let lines: string[] = [];

beforeAll(async () => {
  await api.start();
});
afterAll(async () => {
  await api.stop();
  rmSync(tmp, { recursive: true, force: true });
});
beforeEach(() => {
  api.reset();
  api.config = { ...api.config, paused: false, api: { ...api.config.api, p95Ms: 20 } };
  lines = [];
  rmSync(join(tmp, 'pause'), { force: true });
  rmSync(join(tmp, 'drain'), { force: true });
});

function worker(): Worker {
  const env = readEnv({ ECMS_API_URL: api.url, WORKER_ID: 'tick1', WORKER_TOKEN: TOKEN, TRANSCODE_WORK_DIR: tmp, TRANSCODE_RUN_DIR: tmp, TRANSCODE_FLAG_DIR: tmp, TRANSCODE_MIN_FREE_DISK_GB: '1', TRANSCODE_PAUSE_UNITS: '' });
  return new Worker({
    env, log: makeLogger((l) => lines.push(l)), ffmpegVersion: '6.1.1', cgroupDir: null, configEveryMs: 60_000, claimEveryMs: 0,
    readings: async (_p, _f, now) => ({ load1: 0.1, cpuSome10: 0, memSome10: 0, memAvailBytes: 4 * 1024 ** 3, freeDiskBytes: 50 * 1024 ** 3, ...(await readFlags({ procRoot: '/proc', cgroupRoot: '/sys/fs/cgroup', workDir: tmp, flagDir: tmp, pauseUnits: [], quotaCores: 1 }, now)) }),
  });
}

/** One tick, then the config answer it asked for lands. */
async function tick(w: Worker, now: number): Promise<void> {
  await w.tick(now);
  await new Promise((r) => setTimeout(r, 60));
}
const claims = () => api.calls.filter((c) => c.path === '/api/worker/v1/claim').length;
const state = () => JSON.parse(readFileSync(join(tmp, 'state.json'), 'utf8')) as Record<string, unknown>;

describe('the worker loop', () => {
  it('the API\'s p95: one slow reading never pauses; two in a row do', async () => {
    const w = worker();
    let t = 1_000_000;
    await tick(w, t);
    for (const [p95, paused] of [[450, false], [30, false], [500, false], [520, true]] as const) {
      api.config = { ...api.config, api: { ...api.config.api, p95Ms: p95 } };
      await tick(w, (t += 60_000));
      await tick(w, (t += 1000));
      expect(w.decision!.reasons.includes('api'), `p95 ${p95}`).toBe(paused);
    }
    expect(state()).toMatchObject({ state: 'paused', pauseReason: 'api', job: null });
  });

  it('the console\'s pause and the drain flag: no claim; clear again → it claims', async () => {
    const w = worker();
    let t = 2_000_000;
    api.config = { ...api.config, paused: true };
    await tick(w, t);
    await tick(w, (t += 1000));
    expect(claims()).toBe(0);
    expect(state()).toMatchObject({ state: 'paused', pauseReason: 'console' });
    api.config = { ...api.config, paused: false };
    writeFileSync(join(tmp, 'drain'), '');
    await tick(w, (t += 60_000));
    await tick(w, (t += 1000));
    expect(claims()).toBe(0);
    expect(state()).toMatchObject({ state: 'idle', draining: true });
    rmSync(join(tmp, 'drain'));
    await tick(w, (t += 1000));
    expect(claims()).toBe(1);
    expect(state()).toMatchObject({ state: 'idle', draining: false });
  });

  it('a stale pause flag (older than 60 min) is ignored and logged once; a fresh one pauses', async () => {
    const w = worker();
    let t = Date.now();
    writeFileSync(join(tmp, 'pause'), '');
    const old = (t - 61 * 60_000) / 1000;
    utimesSync(join(tmp, 'pause'), old, old);
    await tick(w, t);
    await tick(w, (t += 1000));
    expect(w.decision!.reasons).toEqual([]);
    expect(lines.filter((l) => l.includes('older than its maximum age'))).toHaveLength(1);
    writeFileSync(join(tmp, 'pause'), '');
    await tick(w, (t += 1000));
    expect(w.decision!.reasons).toEqual(['deploy']);
    expect(state()).toMatchObject({ state: 'paused', pauseReason: 'deploy' });
  });

  it('a protocol mismatch (426) idles the worker: no claim for 10 minutes, one log line', async () => {
    const w = worker();
    const real = api.config;
    // the fake answers 426 to another major: make the worker look like one by answering 426 itself
    const handler = api.server.listeners('request')[0] as (...a: unknown[]) => void;
    api.server.removeAllListeners('request');
    api.server.on('request', (req: { url?: string }, res: { writeHead: (s: number, h: Record<string, string>) => { end: (b: string) => void } }) => {
      if (req.url?.startsWith('/api/worker/')) return void res.writeHead(426, { 'content-type': 'application/json' }).end('{"code":"worker_protocol"}');
      handler(req, res);
    });
    try {
      let t = 3_000_000;
      await tick(w, t);
      await tick(w, (t += 1000));
      await tick(w, (t += 60_000));
      expect(lines.filter((l) => l.includes('another worker protocol'))).toHaveLength(1);
      expect(claims()).toBe(0);
    } finally {
      api.server.removeAllListeners('request');
      api.server.on('request', handler);
      api.config = real;
    }
  });
});
