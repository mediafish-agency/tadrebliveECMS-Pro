/**
 * scripts/ops/media-setup.sh (Phase 5, docs/OPS.md §12.4), rehearsed on this machine: a temp directory is the VPS
 * (api.env, rclone.conf with the backups' remotes, caddy.env with the Cloudflare token, the systemd drop-in directory, a
 * release with dist/cli/media-check.js) and stand-ins replace what would reach a server (ssh runs the remote part here,
 * sudo / chown / systemctl / rclone are logged, `node` stands in for media-check — its own spec is
 * apps/api/test/storage/media-cli.spec.ts). The answers come from a pipe (MEDIA_SETUP_NONINTERACTIVE=1).
 * Covered: the keys written (MEDIA_STORAGE untouched), backups of every file it changes, the [media] remote replaced and
 * the backups' remotes kept, caddy.env's two values with its other lines kept, the drop-in + daemon-reload (Caddy not
 * reloaded), the probes run as ecms with api.env; the secret only ever on stdin — never in an argument, the output or
 * caddy.env; refusals (bad answers before any connection, the backups' key or bucket, a release without media-check,
 * failed probes); a second run replaces what the first wrote.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SCRIPT = join(ROOT, 'scripts/ops/media-setup.sh');
const KEY = 'DO00MEDIAKEY4TEST000';
const SECRET = 'Zm9vYmFyU2VjcmV0K2Zvci90aGUvbWVkaWEva2V5MDA=';
const BACKUP_KEY = 'DO00BACKUPKEY0000000';
const CDN = 'https://ecms-media.fra1.cdn.digitaloceanspaces.com';

function script(path: string, body: string): void {
  writeFileSync(path, `#!/usr/bin/env bash\n${body}`);
  chmodSync(path, 0o755);
}

let dir = '';
let bin = '';
let vps = '';
const p = (rel: string) => join(vps, rel);
const read = (rel: string) => (existsSync(p(rel)) ? readFileSync(p(rel), 'utf8') : '');
const log = (name: string) => (existsSync(join(dir, `${name}.log`)) ? readFileSync(join(dir, `${name}.log`), 'utf8') : '');

const API_ENV = 'NODE_ENV=production\nFILES_DIR=/var/lib/ecms/files\nMEDIA_S3_KEY=OLDKEY\nMEDIA_CDN_BASE=https://old.example\n';
const RCLONE = `[spaces]\ntype = s3\nprovider = DigitalOcean\naccess_key_id = ${BACKUP_KEY}\nsecret_access_key = backupsecret\n\n[ecms-offsite]\ntype = crypt\nremote = spaces:ecms-backups/ecms\npassword = x\n\n[media]\ntype = s3\naccess_key_id = OLDMEDIAKEY\n`;
const CADDY_ENV = 'CF_API_TOKEN=cf-token-value\nECMS_MEDIA_ORIGIN=https://old.example\n';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecms-media-setup-'));
  bin = join(dir, 'bin');
  mkdirSync(bin);
  // ssh: logged (its arguments must never hold a secret), the options and the host dropped, the command run here
  script(join(bin, 'ssh'), 'printf "%s\\n" "$*" >> "$FAKE/ssh.log"\nwhile [[ $1 == -* ]]; do shift 2; done\nshift\nexec bash -c "$*"\n');
  script(join(bin, 'sudo'), 'printf "%s\\n" "$*" >> "$FAKE/sudo.log"\nwhile [[ $1 == -* ]]; do shift 2; done\nexec "$@"\n');
  script(join(bin, 'chown'), 'printf "%s\\n" "$*" >> "$FAKE/chown.log"\n');
  script(join(bin, 'systemctl'), 'printf "%s\\n" "$*" >> "$FAKE/systemctl.log"\n');
  script(join(bin, 'rclone'), 'printf "%s\\n" "$*" >> "$FAKE/rclone.log"\n');
  // media-check: where it runs, with which env file (and what that file holds), then the probes' verdict
  script(join(bin, 'node'), `printf "%s | %s\\n" "$PWD" "$*" >> "$FAKE/node.log"
envf=\${1#--env-file=}
grep -q '^MEDIA_S3_SECRET=' "$envf" && grep -q '^MEDIA_CDN_BASE=' "$envf" || { echo "env file without the keys"; exit 3; }
echo "✓ the key writes a public object"
exit \${FAKE_CHECK_EXIT:-0}
`);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

beforeEach(() => {
  vps = join(dir, `vps-${Math.random().toString(36).slice(2)}`);
  for (const d of ['etc/ecms', 'etc/caddy', 'etc/systemd/caddy.service.d', 'release/api/dist/cli']) mkdirSync(p(d), { recursive: true });
  writeFileSync(p('etc/ecms/api.env'), API_ENV);
  writeFileSync(p('etc/ecms/rclone.conf'), RCLONE);
  writeFileSync(p('etc/caddy/caddy.env'), CADDY_ENV);
  writeFileSync(p('release/api/dist/cli/media-check.js'), '// the release\'s');
  for (const f of ['ssh', 'sudo', 'chown', 'systemctl', 'rclone', 'node']) rmSync(join(dir, `${f}.log`), { force: true });
});

function run(answers: string[], env: Record<string, string> = {}) {
  const r = spawnSync('bash', [SCRIPT], {
    input: answers.map((a) => `${a}\n`).join(''), encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env['PATH']}`, HOME: dir, FAKE: dir, MEDIA_SETUP_NONINTERACTIVE: '1', DEPLOY_HOST: 'root@vps.invalid',
      API_ENV: p('etc/ecms/api.env'), RCLONE_CONF: p('etc/ecms/rclone.conf'), CADDY_ENV_FILE: p('etc/caddy/caddy.env'),
      CADDY_DROPIN_DIR: p('etc/systemd/caddy.service.d'), RELEASE_DIR: p('release'), ...env,
    },
  });
  return { ...r, out: `${r.stdout}${r.stderr}` };
}
const GOOD = ['fra1', 'ecms-media', '', KEY, SECRET];
const backups = (sub: string, base: string) => readdirSync(p(sub)).filter((f) => f.startsWith(`${base}.bak-`));

describe('scripts/ops/media-setup.sh, rehearsed', () => {
  it('writes the keys, the [media] remote and caddy.env, loads it in Caddy\'s unit, runs the probes as ecms; MEDIA_STORAGE untouched', () => {
    const r = run(GOOD);
    expect(r.status, r.out).toBe(0);
    const env = read('etc/ecms/api.env');
    expect(env).toContain('NODE_ENV=production\nFILES_DIR=/var/lib/ecms/files\n');
    for (const line of ['MEDIA_S3_ENDPOINT=https://fra1.digitaloceanspaces.com', 'MEDIA_S3_REGION=fra1', 'MEDIA_S3_BUCKET=ecms-media', `MEDIA_S3_KEY=${KEY}`, `MEDIA_S3_SECRET=${SECRET}`, `MEDIA_CDN_BASE=${CDN}`]) {
      expect(env.split('\n').filter((l) => l === line), line).toHaveLength(1);
    }
    expect(env).not.toContain('OLDKEY');
    expect(env).not.toContain('old.example');
    expect(env).not.toMatch(/^MEDIA_STORAGE=/m);
    expect(backups('etc/ecms', 'api.env').map((f) => readFileSync(p(`etc/ecms/${f}`), 'utf8'))).toEqual([API_ENV]);

    const rc = read('etc/ecms/rclone.conf');
    expect(rc.startsWith(RCLONE.slice(0, RCLONE.indexOf('[media]')).trimEnd())).toBe(true); // the backups' remotes as they were
    expect(rc).not.toContain('OLDMEDIAKEY');
    expect(rc).toContain(`[media]\ntype = s3\nprovider = DigitalOcean\nenv_auth = false\naccess_key_id = ${KEY}\nsecret_access_key = ${SECRET}\nendpoint = fra1.digitaloceanspaces.com\n`);
    expect(rc.match(/^\[media\]$/gm)).toHaveLength(1);
    expect(backups('etc/ecms', 'rclone.conf')).toHaveLength(1);

    expect(read('etc/caddy/caddy.env')).toBe(`CF_API_TOKEN=cf-token-value\nECMS_MEDIA_ORIGIN=${CDN}\nECMS_MEDIA_CDN=${CDN}\n`);
    expect(backups('etc/caddy', 'caddy.env')).toHaveLength(1);
    expect(read('etc/systemd/caddy.service.d/ecms-media.conf')).toBe(`[Service]\nEnvironmentFile=-${p('etc/caddy/caddy.env')}\n`);
    expect(log('systemctl').trim().split('\n')).toEqual(['daemon-reload']); // Caddy is not reloaded here: deploy-caddy.sh does it

    expect(log('sudo').trim()).toBe(`-u ecms node --env-file=${p('etc/ecms/api.env')} dist/cli/media-check.js`);
    expect(log('node').trim()).toBe(`${p('release/api')} | --env-file=${p('etc/ecms/api.env')} dist/cli/media-check.js`);
    expect(log('rclone')).toContain('lsf media:ecms-media --max-depth 1');
    expect(r.stdout).toContain('✓ the media bucket and its CDN answer as they must');
    expect(r.stdout).toContain('bash scripts/deploy-caddy.sh --dry-run && bash scripts/deploy-caddy.sh');
    expect(r.stdout).toContain('MEDIA_REMOTE=media:ecms-media');
  });

  it('the secret travels on stdin only: never in an argument, the output, caddy.env or a log', () => {
    const r = run(GOOD);
    expect(r.status, r.out).toBe(0);
    for (const where of [r.out, log('ssh'), log('sudo'), log('chown'), log('systemctl'), log('rclone'), log('node'), read('etc/caddy/caddy.env'), read('etc/systemd/caddy.service.d/ecms-media.conf')]) {
      expect(where).not.toContain(SECRET);
    }
    expect(log('ssh')).not.toContain(KEY);
    expect(log('ssh')).toContain('bash -c');
  });

  it('a second run replaces what the first wrote (one set of keys, one [media] remote, one pair in caddy.env)', () => {
    expect(run(GOOD).status).toBe(0);
    const other = 'DO00OTHERMEDIAKEY000';
    const r = run(['fra1', 'ecms-media', 'media.cdn.example.com', other, SECRET]);
    expect(r.status, r.out).toBe(0);
    const env = read('etc/ecms/api.env');
    expect(env.match(/^MEDIA_S3_KEY=/gm)).toHaveLength(1);
    expect(env).toContain(`MEDIA_S3_KEY=${other}`);
    expect(env).toContain('MEDIA_CDN_BASE=https://media.cdn.example.com');
    expect(read('etc/ecms/rclone.conf').match(/^\[media\]$/gm)).toHaveLength(1);
    expect(read('etc/ecms/rclone.conf')).not.toContain(KEY);
    expect(read('etc/caddy/caddy.env')).toBe('CF_API_TOKEN=cf-token-value\nECMS_MEDIA_ORIGIN=https://media.cdn.example.com\nECMS_MEDIA_CDN=https://media.cdn.example.com\n');
  });

  it('a pasted value with spaces or a carriage return around it is trimmed', () => {
    const r = run([' fra1 ', 'ecms-media\r', ' https://ecms-media.fra1.cdn.digitaloceanspaces.com/ ', ` ${KEY}`, `${SECRET}\r`]);
    expect(r.status, r.out).toBe(0);
    expect(read('etc/ecms/api.env')).toContain(`MEDIA_S3_KEY=${KEY}\nMEDIA_S3_SECRET=${SECRET}\nMEDIA_CDN_BASE=${CDN}\n`);
    expect(read('etc/caddy/caddy.env')).toContain(`ECMS_MEDIA_ORIGIN=${CDN}\n`);
  });

  it('refuses a bad answer before any connection', () => {
    for (const answers of [
      ['FRA1', 'ecms-media', '', KEY, SECRET], ['fra1', 'Ecms_Media', '', KEY, SECRET], ['fra1', 'ecms.media', '', KEY, SECRET],
      ['fra1', 'ecms-media', 'cdn.example.com/x', KEY, SECRET], ['fra1', 'ecms-media', 'cdn.example.com" respond 200', KEY, SECRET], ['fra1', 'ecms-media', 'localhost', KEY, SECRET],
      ['fra1', 'ecms-media', '', 'a key with spaces', SECRET], ['fra1', 'ecms-media', '', KEY, ''], ['fra1', 'ecms-media', '', KEY, 'sec"ret;rm -rf /x00000'], ['fra1', 'ecms-media', '', KEY, KEY],
    ]) {
      const r = run(answers);
      expect(r.status, answers.join(' | ')).toBe(1);
      expect(log('ssh'), answers.join(' | ')).toBe('');
    }
    expect(read('etc/ecms/api.env')).toBe(API_ENV);
  });

  it('refuses the backups\' key or bucket, and a release without media-check: nothing changed', () => {
    const nothingChanged = () => {
      expect(read('etc/ecms/api.env')).toBe(API_ENV);
      expect(read('etc/ecms/rclone.conf')).toBe(RCLONE);
      expect(read('etc/caddy/caddy.env')).toBe(CADDY_ENV);
      expect(backups('etc/ecms', 'api.env')).toEqual([]);
      expect(log('systemctl')).toBe('');
    };
    const key = run(['fra1', 'ecms-media', '', BACKUP_KEY, SECRET]);
    expect(key.status).toBe(1);
    expect(key.out).toContain("this is the backups' key");
    nothingChanged();
    const bucket = run(['fra1', 'ecms-backups', '', KEY, SECRET]);
    expect(bucket.status).toBe(1);
    expect(bucket.out).toContain("ecms-backups is the backups' bucket");
    nothingChanged();
    rmSync(p('release/api/dist/cli/media-check.js'));
    const old = run(GOOD);
    expect(old.status).toBe(1);
    expect(old.out).toContain('deploy the release with Spaces support (S1) first');
    nothingChanged();
  });

  it('failed probes: exit 1 with what to do; the keys stay (MEDIA_STORAGE is still local: nothing is live)', () => {
    const r = run(GOOD, { FAKE_CHECK_EXIT: '1' });
    expect(r.status).toBe(1);
    expect(r.out).toContain('✗ the probes failed');
    expect(read('etc/ecms/api.env')).toContain(`MEDIA_S3_KEY=${KEY}`);
    expect(r.out).not.toContain('Next (docs/OPS.md');
  });

  it('without an rclone.conf or a caddy.env yet: both created (root-owned, group ecms / caddy, 0640)', () => {
    rmSync(p('etc/ecms/rclone.conf'));
    rmSync(p('etc/caddy/caddy.env'));
    const r = run(GOOD);
    expect(r.status, r.out).toBe(0);
    expect(read('etc/ecms/rclone.conf')).toContain(`[media]\ntype = s3`);
    expect(read('etc/caddy/caddy.env')).toBe(`ECMS_MEDIA_ORIGIN=${CDN}\nECMS_MEDIA_CDN=${CDN}\n`);
    expect(log('chown')).toContain(`root:ecms ${p('etc/ecms/rclone.conf')}.new`);
    expect(log('chown')).toContain(`root:caddy ${p('etc/caddy/caddy.env')}.new`);
  });
});
