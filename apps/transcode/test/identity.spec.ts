/**
 * Security review #8 (the worker's identity), the pure parts: the token from standard input (`withToken`: never both
 * ways, never empty, the environment object untouched) and the stray sweep after each child (only in the unit's own
 * cgroup, never the worker itself). The process-level proof — the token in no environment, the worker's memory closed
 * to ffmpeg — is job.spec.ts's «the process» block; the unit and the deploy script's checks are deploy.spec.ts's.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { EnvError, readEnv, withToken } from '../src/config.js';
import { WORKER_UNIT, sweepStrays } from '../src/proc.js';

const TOKEN = 'A'.repeat(21) + 'b'.repeat(22);
const base = { ECMS_API_URL: 'https://admin.ecms.tadreb.live', WORKER_ID: 'vps1' };
const tmp = mkdtempSync(join(tmpdir(), 'ecms-transcode-identity-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('the token from standard input (withToken)', () => {
  it('TRANSCODE_TOKEN_STDIN=1: the token comes from standard input, trimmed; the environment object is not changed', () => {
    const env: Record<string, string | undefined> = { ...base, TRANSCODE_TOKEN_STDIN: '1' };
    let reads = 0;
    const e = readEnv(withToken(env, () => (reads++, `${TOKEN}\n`)));
    expect(e.token).toBe(TOKEN);
    expect(reads).toBe(1);
    expect(env['WORKER_TOKEN']).toBeUndefined();
  });

  it('without the switch the environment is used as it is (development, the specs); standard input never read', () => {
    const e = readEnv(withToken({ ...base, WORKER_TOKEN: TOKEN }, () => { throw new Error('read'); }));
    expect(e.token).toBe(TOKEN);
  });

  it('refused, never naming the value: both ways at once, an empty standard input, a malformed token', () => {
    expect(() => withToken({ ...base, TRANSCODE_TOKEN_STDIN: '1', WORKER_TOKEN: TOKEN }, () => TOKEN)).toThrow(EnvError);
    expect(() => withToken({ ...base, TRANSCODE_TOKEN_STDIN: '1', WORKER_TOKEN: TOKEN }, () => TOKEN)).toThrow(/must not be in the environment/);
    expect(() => withToken({ ...base, TRANSCODE_TOKEN_STDIN: '1' }, () => ' \n')).toThrow(/holds no token/);
    try {
      readEnv(withToken({ ...base, TRANSCODE_TOKEN_STDIN: '1' }, () => 'not-a-token'));
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toContain('WORKER_TOKEN must be 32 random bytes');
      expect((e as Error).message).not.toContain('not-a-token');
    }
  });
});

describe('the stray sweep (sweepStrays)', () => {
  const sleeper = () => {
    const c = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' });
    c.unref();
    return c;
  };
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const until = async (f: () => boolean, ms = 5000) => {
    const end = Date.now() + ms;
    while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  };

  it('in the unit\'s own cgroup: every other process killed, never the worker itself', async () => {
    const cg = join(tmp, 'system.slice', WORKER_UNIT);
    mkdirSync(cg, { recursive: true });
    const a = sleeper();
    const b = sleeper();
    writeFileSync(join(cg, 'cgroup.procs'), `${process.pid}\n${a.pid}\n${b.pid}\n`);
    expect(await sweepStrays(cg)).toBe(2);
    await until(() => !alive(a.pid!) && !alive(b.pid!));
    expect(alive(a.pid!)).toBe(false);
    expect(alive(b.pid!)).toBe(false);
    expect(alive(process.pid)).toBe(true);
  });

  it('anywhere else (a shell, a spec, the bench\'s unit) or without a cgroup: nothing is touched', async () => {
    const c = sleeper();
    for (const name of ['ecms-transcode-bench.service', 'session-3.scope', 'ecms-transcode.service.d']) {
      const cg = join(tmp, name);
      mkdirSync(cg, { recursive: true });
      writeFileSync(join(cg, 'cgroup.procs'), `${c.pid}\n`);
      expect(await sweepStrays(cg), name).toBe(0);
    }
    expect(await sweepStrays(null)).toBe(0);
    expect(alive(c.pid!)).toBe(true);
    process.kill(c.pid!, 'SIGKILL');
  });
});
