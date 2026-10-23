/**
 * The worker's deployment (docs/OPS.md §16): deploy/systemd/ecms-transcode.service (the plan's §5.7 values pinned,
 * `systemd-analyze verify` clean) and scripts/deploy-transcode.sh rehearsed on a temp "VPS" (stand-ins for ssh, rsync,
 * sudo, chown, systemctl and journalctl; the release a stub that writes state.json like the worker): the dry run, the
 * first deploy before the unit exists, a deploy that drains the worker and restarts it, a busy worker (wait, then give
 * up leaving the old release running), an unhealthy release rolled back, --rollback, the pre-flight refusals, 3 releases
 * kept — and the drain flag gone after every one of them. Security review #8: the env file root:root 0600 without the
 * token, the token file root:root 0600 handed over on standard input, kernel.yama.ptrace_scope ≥ 1, the flags in a
 * root-owned directory (never the worker's own), state.json read as the worker, the unit's IP denylist.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const unit = readFileSync(join(ROOT, 'deploy/systemd/ecms-transcode.service'), 'utf8');
const values = (key: string) => [...unit.matchAll(new RegExp(`^${key}=(.*)$`, 'gm'))].map((m) => m[1]!);

describe('deploy/systemd/ecms-transcode.service', () => {
  it('the limits for the 2 GB box (owner, 2026-10-22; S4): one core, 550M / 700M with no swap, the lowest priorities, killed first', () => {
    expect(values('CPUQuota')).toEqual(['100%']);
    expect(values('MemoryHigh')).toEqual(['550M']);
    expect(values('MemoryMax')).toEqual(['700M']);
    expect(values('MemorySwapMax')).toEqual(['0']);
    expect(values('Nice')).toEqual(['19']);
    expect(values('CPUSchedulingPolicy')).toEqual(['batch']);
    expect(values('IOSchedulingClass')).toEqual(['idle']);
    expect(values('CPUWeight')).toEqual(['10']);
    expect(values('IOWeight')).toEqual(['10']);
    expect(values('OOMScoreAdjust')).toEqual(['900']);
    expect(values('TasksMax')).toEqual(['64']);
    expect(values('LimitCORE')).toEqual(['0']); // the content keys live in its memory
  });

  it('runs the release as its own user, 128 MB of heap, the work directory emptied before every start and after every stop', () => {
    expect(values('User')).toEqual(['ecms-transcode']);
    expect(values('Group')).toEqual(['ecms-transcode']);
    expect(values('ExecStart')).toEqual(['/usr/bin/node --max-old-space-size=128 dist/main.js']);
    expect(values('WorkingDirectory')).toEqual(['/srv/ecms-transcode/current']);
    expect(values('EnvironmentFile')).toEqual(['/etc/ecms/transcode.env']);
    expect(values('ExecStartPre')).toEqual([
      '+/usr/bin/install -d -o root -g root -m 0755 /run/ecms-transcode-flags',
      '/usr/bin/install -d -m 0700 /var/lib/ecms-transcode/work', '/usr/bin/find /var/lib/ecms-transcode/work -mindepth 1 -delete',
    ]);
    expect(values('ExecStopPost')).toEqual(['-/usr/bin/find /var/lib/ecms-transcode/work -mindepth 1 -delete']);
    expect(values('KillMode')).toEqual(['mixed']);
    expect(values('TimeoutStopSec')).toEqual(['30']);
    expect(values('Restart')).toEqual(['on-failure']);
    expect(values('RuntimeDirectory')).toEqual(['ecms-transcode']);
    expect(values('RuntimeDirectoryPreserve')).toEqual(['yes']);
    expect(values('ConditionPathExists')).toEqual(['/srv/ecms-transcode/current/dist/main.js']);
  });

  it('the token never in an environment: the root-only token file as standard input, the env file without it (security review #8a, #8c)', () => {
    expect(values('StandardInput')).toEqual(['file:/etc/ecms/transcode.token']);
    expect(values('Environment')).toEqual(['TRANSCODE_TOKEN_STDIN=1']);
    expect(values('StandardOutput')).toEqual(['journal']);
    expect(values('StandardError')).toEqual(['journal']);
    expect(unit).not.toMatch(/^Environment=.*WORKER_TOKEN/m);
    expect(unit).not.toMatch(/^(LoadCredential|SetCredential|PassEnvironment)=/m); // a credential file would be readable by ffmpeg (same user)
  });

  it('IP: never localhost (the API, ecms-site, Caddy\'s admin), link-local (the droplet\'s metadata), the VPC or a private range; the resolver stub only (security review #8d)', () => {
    expect(values('IPAddressDeny')).toEqual(['localhost link-local multicast 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 fc00::/7']);
    expect(values('IPAddressAllow')).toEqual(['127.0.0.53/32 127.0.0.54/32']);
  });

  it('confined: no privileges, read-only system, its own directories only, IP and UNIX sockets only, the system-service syscalls', () => {
    for (const [k, v] of [['NoNewPrivileges', 'true'], ['ProtectSystem', 'strict'], ['ProtectHome', 'true'], ['PrivateTmp', 'true'], ['PrivateDevices', 'true'],
      ['CapabilityBoundingSet', ''], ['ReadWritePaths', '/var/lib/ecms-transcode'], ['RestrictAddressFamilies', 'AF_INET AF_INET6 AF_UNIX'],
      ['SystemCallFilter', '@system-service'], ['SystemCallErrorNumber', 'EPERM'], ['RestrictNamespaces', 'true'], ['ProtectProc', 'invisible'],
      ['ProtectControlGroups', 'true'], ['UMask', '0077']] as const) expect(values(k), k).toEqual([v]);
    // root's flags are not in the worker's own runtime directory
    expect(values('RuntimeDirectory')).toEqual(['ecms-transcode']);
    expect(values('ReadWritePaths')).not.toContain('/run/ecms-transcode-flags');
  });

  it.skipIf(spawnSync('systemd-analyze', ['--version']).status !== 0)('systemd-analyze verify: clean', () => {
    const r = spawnSync('systemd-analyze', ['verify', join(ROOT, 'deploy/systemd/ecms-transcode.service')], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr.trim()).toBe('');
  });
});

function script(path: string, body: string): void {
  writeFileSync(path, `#!/usr/bin/env bash\n${body}`);
  chmodSync(path, 0o755);
}

const ME = userInfo().username;
const GROUP = spawnSync('id', ['-gn'], { encoding: 'utf8' }).stdout.trim();

describe.skipIf(GROUP !== ME)('scripts/deploy-transcode.sh, rehearsed on a temp "VPS"', { timeout: 60_000 }, () => {
  let dir = '';
  let vps = '';
  let run = '';
  let flags = '';
  let env = '';
  let token = '';
  let yama = '';
  let bin = '';

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ecms-deploy-transcode-'));
    vps = join(dir, 'srv');
    run = join(dir, 'run');
    flags = join(dir, 'flags');
    bin = join(dir, 'bin');
    env = join(dir, 'transcode.env');
    token = join(dir, 'transcode.token');
    yama = join(dir, 'ptrace_scope');
    for (const d of [vps, run, bin, join(dir, 'work')]) mkdirSync(d, { recursive: true });
    mkdirSync(flags, { mode: 0o755 });
    chmodSync(flags, 0o755);
    script(join(bin, 'ssh'), 'while [[ $1 == -* ]]; do shift 2; done\nshift\nexec bash -c "$*"\n');
    script(join(bin, 'rsync'), 'src=${@: -2:1}; dst=${@: -1}; dst=${dst#*:}; mkdir -p "$dst" && cp -a "$src/." "$dst/"\n');
    script(join(bin, 'sudo'), 'while [[ $1 == -* ]]; do shift 2; done\nexec "$@"\n');
    script(join(bin, 'chown'), 'exit 0\n');
    script(join(bin, 'journalctl'), 'echo "(journal: $*)"\n');
    script(join(bin, 'ffmpeg'), 'echo "ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers"\n');
    script(join(bin, 'ffprobe'), 'echo "ffprobe version 6.1.1-3ubuntu5"\n');
    // systemctl: the unit is a process started from <vps>/current (FAKE/unit = installed)
    script(join(bin, 'systemctl'), `echo "$*" >> "$FAKE/systemctl.log"
[[ $1 == show ]] && { [ -f "$FAKE/pid" ] && kill -0 "$(cat "$FAKE/pid")" 2>/dev/null && cat "$FAKE/pid" || echo 0; exit 0; }
quiet=0; [[ $2 == --quiet ]] && { quiet=1; set -- "$1" "$3"; }
case $1 in
  cat) [ -f "$FAKE/unit" ] ;;
  is-active) [ -f "$FAKE/pid" ] && kill -0 "$(cat "$FAKE/pid")" 2>/dev/null && { [ $quiet = 1 ] || echo active; exit 0; }; [ $quiet = 1 ] || echo inactive; exit 3 ;;
  restart)
    if [ -f "$FAKE/pid" ]; then p=$(cat "$FAKE/pid"); kill "$p" 2>/dev/null; while kill -0 "$p" 2>/dev/null; do sleep 0.05; done; rm -f "$FAKE/pid"; fi
    cd "$FAKE/srv/current" || exit 1
    FAKE_RUN="$FAKE/run" FAKE_FLAGS="$FAKE/flags" node dist/main.js </dev/null >>"$FAKE/worker.out" 2>&1 &
    echo $! > "$FAKE/pid" ;;
  *) exit 1 ;;
esac
`);
  });

  afterAll(() => {
    if (existsSync(join(dir, 'pid'))) try { process.kill(Number(readFileSync(join(dir, 'pid'), 'utf8'))); } catch { /* gone */ }
    rmSync(dir, { recursive: true, force: true });
  });

  const writeEnv = (mode = 0o600, extra = '') => {
    writeFileSync(env, `ECMS_API_URL=https://admin.ecms.tadreb.live\nWORKER_ID=vps1\nFFMPEG_BIN=${join(bin, 'ffmpeg')}\nFFPROBE_BIN=${join(bin, 'ffprobe')}\n${extra}`);
    chmodSync(env, mode);
  };
  const writeToken = (mode = 0o600, text = `${'x'.repeat(43)}\n`) => {
    writeFileSync(token, text);
    chmodSync(token, mode);
  };

  beforeEach(() => {
    writeEnv();
    writeToken();
    writeFileSync(yama, '1\n');
    chmodSync(flags, 0o755);
    rmSync(join(dir, 'systemctl.log'), { force: true });
    rmSync(join(dir, 'busy'), { force: true });
  });

  /** A release as the build stages it: dist/main.js (a stub worker: state.json with its pid; FAKE/busy = on job 7), package.json, VERSION. */
  function src(o: { broken?: boolean; tag?: string } = {}): string {
    const s = mkdtempSync(join(dir, 'src-'));
    mkdirSync(join(s, 'dist'));
    writeFileSync(join(s, 'dist/main.js'), `import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
if (process.argv[2] === '--version') { console.log('1.0.0'); process.exit(0); }
${o.broken ? "console.error('boom'); process.exit(1);" : ''}
const run = process.env.FAKE_RUN;
appendFileSync(run + '/../starts.log', '${o.tag ?? 'x'} drain=' + (existsSync(process.env.FAKE_FLAGS + '/drain') ? 1 : 0) + '\\n');
// FAKE/busy: on job 7 (until the epoch ms it holds, when it holds one)
const busy = () => { try { const until = Number(readFileSync(run + '/../busy', 'utf8') || Infinity); return Date.now() < until; } catch { return false; } };
const tick = () => writeFileSync(run + '/state.json', JSON.stringify({ v: 1, pid: process.pid, version: '1.0.0', state: 'idle', job: busy() ? 7 : null }));
tick();
setInterval(tick, 100);
process.on('SIGTERM', () => process.exit(0));
`);
    writeFileSync(join(s, 'package.json'), '{"type":"module"}');
    writeFileSync(join(s, 'VERSION'), `${o.tag ?? 'x'}\nworker=1.0.0\n`);
    return s;
  }

  let lastSecond = '';
  async function deploy(args: string[], extra: Record<string, string> = {}): Promise<{ status: number | null; out: string }> {
    while (new Date().toISOString().slice(0, 19) === lastSecond) await new Promise((r) => setTimeout(r, 50));
    const r = spawnSync('bash', [join(ROOT, 'scripts/deploy-transcode.sh'), ...args], {
      cwd: ROOT, encoding: 'utf8',
      env: {
        ...process.env, PATH: `${bin}:${process.env['PATH']}`, FAKE: dir, DEPLOY_HOST: 'test', TRANSCODE_HOME: vps, TRANSCODE_RUN: run, TRANSCODE_ENV: env,
        TRANSCODE_FLAGS: flags, TRANSCODE_TOKEN: token, PTRACE_SCOPE_FILE: yama, ENV_GROUP: GROUP,
        TRANSCODE_USER: ME, ENV_OWNER: ME, TRANSCODE_WORK: join(dir, 'work'), NODE_BIN: process.execPath, HEALTH_WAIT: '8', IDLE_WAIT: '2', POLL: '1', ...extra,
      },
    });
    lastSecond = new Date().toISOString().slice(0, 19);
    return { status: r.status, out: r.stdout + r.stderr };
  }
  const releases = () => (existsSync(join(vps, 'releases')) ? readdirSync(join(vps, 'releases')).filter((f) => /^\d{14}$/.test(f)).sort() : []);
  const current = () => (existsSync(join(vps, 'current')) ? realpathSync(join(vps, 'current')) : null);
  const newest = () => join(vps, 'releases', releases().at(-1)!);
  const drained = () => existsSync(join(flags, 'drain'));
  const statePid = () => JSON.parse(readFileSync(join(run, 'state.json'), 'utf8')).pid as number;

  it('--dry-run: the pre-flight and the plan, nothing uploaded or switched', async () => {
    const r = await deploy(['--skip-build', '--dry-run'], { DEPLOY_SRC: src() });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain(`node ${process.version}`);
    expect(r.out).toContain('ffmpeg 6.1.1-3ubuntu5');
    expect(r.out).toContain(`${env} ${ME}:${ME} 600`);
    expect(r.out).toContain(`${token} ${ME}:${ME} 600`);
    expect(r.out).toContain('kernel.yama.ptrace_scope 1');
    expect(r.out).toContain(`flag directory ${flags} ${ME}:${ME} 755`);
    expect(r.out).toContain('unit ecms-transcode: not installed');
    expect(r.out).toContain('(dry run) would upload');
    expect(r.out).toContain('✓ dry run: nothing changed');
    expect(r.out).not.toContain('x'.repeat(43)); // the token never
    expect(releases()).toEqual([]);
    expect(current()).toBeNull();
  });

  it('the build (no --skip-build): apps/transcode compiled and staged — dist/, an ESM package.json, VERSION with the worker\'s version', async () => {
    const stage = join(dir, 'stage');
    const r = await deploy(['--dry-run'], { DEPLOY_SRC: stage });
    expect(r.status, r.out).toBe(0);
    expect(existsSync(join(stage, 'dist/main.js'))).toBe(true);
    expect(JSON.parse(readFileSync(join(stage, 'package.json'), 'utf8'))).toMatchObject({ private: true, type: 'module' });
    expect(readFileSync(join(stage, 'VERSION'), 'utf8')).toMatch(/^\d{14} \S+\nworker=1\.0\.0\n$/);
    expect(readdirSync(join(stage, 'dist')).filter((f) => f.endsWith('.spec.js'))).toEqual([]);
    expect(releases()).toEqual([]);
  });

  it('pre-flight refusals before anything is uploaded: the env file\'s mode, no ffmpeg, another node', async () => {
    writeEnv(0o644);
    let r = await deploy(['--skip-build'], { DEPLOY_SRC: src() });
    expect(r.status).toBe(1);
    expect(r.out).toContain(`REFUSED: ${env} is ${ME}:${ME} 644: it must be ${ME}:${ME} 600 (systemd reads it as root)`);
    // the old layout (root:ecms-transcode 0640, readable by the worker's user and so by ffmpeg) is refused too
    writeEnv(0o640);
    r = await deploy(['--skip-build'], { DEPLOY_SRC: src() });
    expect(r.out).toContain(`REFUSED: ${env} is ${ME}:${ME} 640: it must be ${ME}:${ME} 600`);
    writeEnv(0o600, `FFMPEG_BIN=${join(dir, 'none')}\n`);
    r = await deploy(['--skip-build'], { DEPLOY_SRC: src() });
    expect(r.out).toContain('REFUSED: ffmpeg ≥ 6 is needed');
    writeEnv();
    const old = join(bin, 'node20');
    script(old, 'echo v20.11.0\n');
    r = await deploy(['--skip-build'], { DEPLOY_SRC: src(), NODE_BIN: old });
    expect(r.out).toContain('REFUSED: node 22 is needed');
    expect(releases()).toEqual([]);
  });

  it('pre-flight refusals of security review #8: the token in the env file, the token file\'s mode or shape, ptrace_scope 0, the flag directory', async () => {
    const refused = async (why: string, extra: Record<string, string> = {}) => {
      const r = await deploy(['--skip-build'], { DEPLOY_SRC: src(), ...extra });
      expect(r.status, r.out).toBe(1);
      expect(r.out).toContain(why);
      expect(r.out).not.toContain('x'.repeat(43)); // never a value
    };
    writeEnv(0o600, `WORKER_TOKEN=${'x'.repeat(43)}\n`);
    await refused(`REFUSED: ${env} sets WORKER_TOKEN: the token belongs in ${token} only`);
    writeEnv(0o600, `export WORKER_TOKEN=${'x'.repeat(43)}\n`);
    await refused(`${env} sets WORKER_TOKEN`);
    writeEnv();
    writeToken(0o640);
    await refused(`REFUSED: ${token} is ${ME}:${ME} 640: it must be ${ME}:${ME} 600`);
    writeToken(0o600, 'short\n');
    await refused(`REFUSED: ${token} must hold one line: the 43-character token`);
    writeToken(0o600, `${'x'.repeat(43)}\n${'y'.repeat(43)}\n`);
    await refused('must hold one line');
    rmSync(token);
    await refused(`REFUSED: no ${token}`);
    writeToken();
    writeFileSync(yama, '0\n');
    await refused('REFUSED: kernel.yama.ptrace_scope is 0: 1 or more is needed');
    writeFileSync(yama, '1\n');
    chmodSync(flags, 0o777);
    await refused(`REFUSED: ${flags} is ${ME}:${ME} 777: it must be a directory ${ME}:${ME} 755`);
    chmodSync(flags, 0o755);
    expect(releases()).toEqual([]);
  });

  it('state.json is read as the worker\'s user (sudo -u), never by root through what the worker may have put there', () => {
    const sh = readFileSync(join(ROOT, 'scripts/deploy-transcode.sh'), 'utf8');
    const reads = sh.split('\n').filter((l) => l.includes('state.json') && !l.trimStart().startsWith('#'));
    expect(reads.length).toBeGreaterThan(0);
    for (const l of reads) expect(l, l).toMatch(/sudo -u "\$USER_" cat "\$RUN\/state\.json"|^\s*(\[|until|while)?.*echo/);
    // the flags: only in the root-owned directory, never the worker's runtime directory
    expect(sh).not.toMatch(/(touch|rm -f) "\$RUN\//);
  });

  it('the first deploy, before the unit is installed: uploaded and switched, the unit left to be installed', async () => {
    const r = await deploy(['--skip-build'], { DEPLOY_SRC: src({ tag: 'first' }) });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('the unit is not installed');
    expect(current()).toBe(newest());
    expect(JSON.parse(readFileSync(join(current()!, 'package.json'), 'utf8')).type).toBe('module');
    expect(readFileSync(join(dir, 'systemctl.log'), 'utf8')).not.toContain('restart');
  });

  it('with the unit: the drain flag while it restarts, the new process checked by its pid, the flag gone after', async () => {
    writeFileSync(join(dir, 'unit'), '');
    const r = await deploy(['--skip-build'], { DEPLOY_SRC: src({ tag: 'second' }) });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toMatch(/ecms-transcode runs \S+ \(pid \d+\)/);
    expect(current()).toBe(newest());
    expect(statePid()).toBe(Number(readFileSync(join(dir, 'pid'), 'utf8')));
    expect(readFileSync(join(dir, 'starts.log'), 'utf8').trim().split('\n').at(-1)).toBe('second drain=1');
    expect(drained()).toBe(false);
  });

  it('a busy worker: waits for its job; still busy at IDLE_WAIT → nothing switched, the new release removed, the drain gone', async () => {
    const live = current();
    const count = releases().length;
    writeFileSync(join(dir, 'busy'), '');
    await new Promise((r) => setTimeout(r, 300));
    const r = await deploy(['--skip-build'], { DEPLOY_SRC: src({ tag: 'busy' }) });
    expect(r.status).toBe(1);
    expect(r.out).toContain('waiting for job 7 to finish');
    expect(r.out).toContain('still on job 7');
    expect(current()).toBe(live);
    expect(releases()).toHaveLength(count);
    expect(drained()).toBe(false);
    // the job ends during the wait: the deploy goes on
    writeFileSync(join(dir, 'busy'), String(Date.now() + 2500));
    const ok = await deploy(['--skip-build'], { DEPLOY_SRC: src({ tag: 'after' }), IDLE_WAIT: '20' });
    expect(ok.status, ok.out).toBe(0);
    expect(ok.out).toContain('waiting for job 7 to finish');
    expect(current()).toBe(newest());
    expect(drained()).toBe(false);
  });

  it('an unhealthy release: back to the previous one (restarted and checked), the failed one removed', async () => {
    const live = current();
    const r = await deploy(['--skip-build'], { DEPLOY_SRC: src({ broken: true, tag: 'broken' }) });
    expect(r.status).toBe(1);
    // the stub fails its own start (--version passes): the restart's check fails
    expect(r.out).toMatch(/ecms-transcode UNHEALTHY on \S+/);
    expect(r.out).toContain(`→ back to ${live}`);
    expect(r.out).toContain(`rolled back: ${live}`);
    expect(current()).toBe(live);
    expect(releases().map((x) => join(vps, 'releases', x))).not.toContain(r.out.match(/FAILED on (\S+)/)?.[1]);
    expect(drained()).toBe(false);
  });

  it('--rollback: the release before the live one, drained, restarted and checked; --dry-run changes nothing', async () => {
    const live = current()!;
    const before = releases().map((x) => join(vps, 'releases', x)).filter((x) => x < live).at(-1)!;
    const dry = await deploy(['--rollback', '--dry-run']);
    expect(dry.status, dry.out).toBe(0);
    expect(dry.out).toContain('(dry run) would: drop');
    expect(current()).toBe(live);
    const r = await deploy(['--rollback']);
    expect(r.status, r.out).toBe(0);
    expect(current()).toBe(before);
    expect(drained()).toBe(false);
    const fwd = await deploy(['--rollback', live.split('/').pop()!]);
    expect(fwd.status, fwd.out).toBe(0);
    expect(current()).toBe(live);
  });

  it('keeps 3 releases: the live one, the one before it, the newest other', async () => {
    for (const ts of ['20190101000001', '20190101000002']) {
      mkdirSync(join(vps, 'releases', ts, 'dist'), { recursive: true });
      writeFileSync(join(vps, 'releases', ts, 'dist/main.js'), '');
    }
    const r = await deploy(['--skip-build'], { DEPLOY_SRC: src({ tag: 'last' }) });
    expect(r.status, r.out).toBe(0);
    expect(releases()).toHaveLength(3);
    expect(releases()).toContain(current()!.split('/').pop());
  });
});
