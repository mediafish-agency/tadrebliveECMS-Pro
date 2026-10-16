/**
 * scripts/ops/media-setup.sh (Phase 5, docs/OPS.md §12.4), rehearsed on this machine: a temp directory is the VPS
 * (api.env, rclone.conf with the backups' remotes, caddy.env with the Cloudflare token, the systemd drop-in directory, a
 * release with dist/cli/media-check.js and a config/env.js that knows MEDIA_S3_PREFIX) and stand-ins replace what would
 * reach a server (ssh runs the remote part here, sudo / chown / systemctl / rclone are logged, `node` stands in for
 * media-check — its own spec is apps/api/test/storage/media-cli.spec.ts). The answers come on standard input
 * (`--from-stdin`: region, bucket, folder, CDN hostname, key, secret — one per line); the interactive mode once through
 * a pseudo-terminal (script(1)).
 * Covered: the keys written (MEDIA_STORAGE untouched), backups of every file it changes, the [media] remote replaced and
 * the backups' remotes kept, caddy.env's two values with its other lines kept, the drop-in + daemon-reload (Caddy not
 * reloaded), the probes run as ecms with api.env; the secret only ever on stdin — never in an argument, the output or
 * caddy.env; refusals (bad answers before any connection, the backups' key or bucket, a release without media-check,
 * failed probes); a second run replaces what the first wrote. A folder (MEDIA_S3_PREFIX): MEDIA_CDN_BASE and
 * ECMS_MEDIA_CDN carry it, ECMS_MEDIA_ORIGIN stays the bare origin, a release without it refused. The shared bucket
 * (--shared-backup-bucket): the backups' bucket with a folder accepted (their key reused: rclone.conf unchanged; or
 * another key as [media]); without a folder, with the crypt root `ecms`, a folder around it or a crypt-shaped name,
 * another bucket or region, the backups' key with another secret: refused, nothing changed.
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
const BACKUP_SECRET = 'YmFja3Vwc2VjcmV0K29mL3RoZS9iYWNrdXBzL2tleTA=';
const CDN = 'https://ecms-media.fra1.cdn.digitaloceanspaces.com';
const SHARED_ORIGIN = 'https://ecms-backups.fra1.cdn.digitaloceanspaces.com';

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
const RCLONE = `[spaces]\ntype = s3\nprovider = DigitalOcean\naccess_key_id = ${BACKUP_KEY}\nsecret_access_key = ${BACKUP_SECRET}\nendpoint = fra1.digitaloceanspaces.com\nacl = private\n\n`
  + '[ecms-offsite]\ntype = crypt\nremote = spaces:ecms-backups/ecms\npassword = x\n\n[media]\ntype = s3\naccess_key_id = OLDMEDIAKEY\n';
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
  for (const d of ['etc/ecms', 'etc/caddy', 'etc/systemd/caddy.service.d', 'release/api/dist/cli', 'release/api/dist/config']) mkdirSync(p(d), { recursive: true });
  writeFileSync(p('etc/ecms/api.env'), API_ENV);
  writeFileSync(p('etc/ecms/rclone.conf'), RCLONE);
  writeFileSync(p('etc/caddy/caddy.env'), CADDY_ENV);
  writeFileSync(p('release/api/dist/cli/media-check.js'), '// the release\'s');
  writeFileSync(p('release/api/dist/config/env.js'), 'MEDIA_S3_PREFIX: optionalText.refine(…)');
  for (const f of ['ssh', 'sudo', 'chown', 'systemctl', 'rclone', 'node']) rmSync(join(dir, `${f}.log`), { force: true });
});

const ENV = () => ({
  PATH: `${bin}:${process.env['PATH']}`, HOME: dir, FAKE: dir, DEPLOY_HOST: 'root@vps.invalid',
  API_ENV: p('etc/ecms/api.env'), RCLONE_CONF: p('etc/ecms/rclone.conf'), CADDY_ENV_FILE: p('etc/caddy/caddy.env'),
  CADDY_DROPIN_DIR: p('etc/systemd/caddy.service.d'), RELEASE_DIR: p('release'),
});

/** The six answers on standard input (`--from-stdin`), one per line: region, bucket, folder, CDN hostname, key, secret. */
function run(answers: string[], env: Record<string, string> = {}, args: string[] = []) {
  const r = spawnSync('bash', [SCRIPT, '--from-stdin', ...args], { input: answers.map((a) => `${a}\n`).join(''), encoding: 'utf8', env: { ...ENV(), ...env } });
  return { ...r, out: `${r.stdout}${r.stderr}` };
}
const shared = (answers: string[], env: Record<string, string> = {}) => run(answers, env, ['--shared-backup-bucket']);
const GOOD = ['fra1', 'ecms-media', '', '', KEY, SECRET];
const SHARED_GOOD = ['fra1', 'ecms-backups', 'ecms/media', '', BACKUP_KEY, BACKUP_SECRET];
const backups = (sub: string, base: string) => readdirSync(p(sub)).filter((f) => f.startsWith(`${base}.bak-`));
const nothingChanged = () => {
  expect(read('etc/ecms/api.env')).toBe(API_ENV);
  expect(read('etc/ecms/rclone.conf')).toBe(RCLONE);
  expect(read('etc/caddy/caddy.env')).toBe(CADDY_ENV);
  expect(backups('etc/ecms', 'api.env')).toEqual([]);
  expect(log('systemctl')).toBe('');
  expect(log('node')).toBe('');
};
/** the secrets travel on stdin only: never in an argument, the output, caddy.env, the drop-in or a stand-in's log */
const secretsNowhere = (r: { out: string }, secrets: string[], keys: string[]) => {
  for (const where of [r.out, log('ssh'), log('sudo'), log('chown'), log('systemctl'), log('rclone'), log('node'), read('etc/caddy/caddy.env'), read('etc/systemd/caddy.service.d/ecms-media.conf')]) {
    for (const s of secrets) expect(where).not.toContain(s);
  }
  for (const k of keys) expect(log('ssh')).not.toContain(k);
  expect(log('ssh')).toContain('bash -c');
};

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
    expect(env).not.toMatch(/^MEDIA_S3_PREFIX=/m);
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
    expect(log('rclone').trim()).toBe('lsf media:ecms-media --max-depth 1');
    expect(r.stdout).toContain('✓ the media bucket and its CDN answer as they must');
    expect(r.stdout).toContain('bash scripts/deploy-caddy.sh --dry-run && bash scripts/deploy-caddy.sh');
    expect(r.stdout).toContain('MEDIA_REMOTE=media:ecms-media in /etc/ecms/backup.env');
  });

  it('the secret travels on stdin only: never in an argument, the output, caddy.env or a log', () => {
    const r = run(GOOD);
    expect(r.status, r.out).toBe(0);
    secretsNowhere(r, [SECRET], [KEY]);
  });

  it('a folder in a bucket of its own: MEDIA_S3_PREFIX, MEDIA_CDN_BASE and ECMS_MEDIA_CDN with its path, ECMS_MEDIA_ORIGIN bare', () => {
    const r = run(['fra1', 'ecms-media', 'media', '', KEY, SECRET]);
    expect(r.status, r.out).toBe(0);
    const env = read('etc/ecms/api.env');
    expect(env).toContain(`MEDIA_S3_BUCKET=ecms-media\nMEDIA_S3_PREFIX=media\nMEDIA_S3_KEY=${KEY}\nMEDIA_S3_SECRET=${SECRET}\nMEDIA_CDN_BASE=${CDN}/media\n`);
    expect(read('etc/caddy/caddy.env')).toBe(`CF_API_TOKEN=cf-token-value\nECMS_MEDIA_ORIGIN=${CDN}\nECMS_MEDIA_CDN=${CDN}/media\n`);
    expect(log('rclone').trim()).toBe('lsf media:ecms-media/media --max-depth 1');
    expect(r.stdout).toContain('MEDIA_REMOTE=media:ecms-media/media in /etc/ecms/backup.env');
    expect(r.stdout).toContain(`a /files/ file missing on disk goes to ${CDN}/media/files/… (302)`);
    // a second run without the folder takes it out again
    expect(run(GOOD).status).toBe(0);
    expect(read('etc/ecms/api.env')).not.toMatch(/^MEDIA_S3_PREFIX=/m);
    expect(read('etc/ecms/api.env').match(/^# media bucket \+ CDN/gm)).toHaveLength(1);
    expect(read('etc/caddy/caddy.env')).toBe(`CF_API_TOKEN=cf-token-value\nECMS_MEDIA_ORIGIN=${CDN}\nECMS_MEDIA_CDN=${CDN}\n`);
  });

  it('a second run replaces what the first wrote (one set of keys, one [media] remote, one pair in caddy.env)', () => {
    expect(run(GOOD).status).toBe(0);
    const other = 'DO00OTHERMEDIAKEY000';
    const r = run(['fra1', 'ecms-media', '', 'media.cdn.example.com', other, SECRET]);
    expect(r.status, r.out).toBe(0);
    const env = read('etc/ecms/api.env');
    expect(env.match(/^MEDIA_S3_KEY=/gm)).toHaveLength(1);
    expect(env).toContain(`MEDIA_S3_KEY=${other}`);
    expect(env).toContain('MEDIA_CDN_BASE=https://media.cdn.example.com');
    expect(read('etc/ecms/rclone.conf').match(/^\[media\]$/gm)).toHaveLength(1);
    expect(read('etc/ecms/rclone.conf')).not.toContain(KEY);
    expect(read('etc/caddy/caddy.env')).toBe('CF_API_TOKEN=cf-token-value\nECMS_MEDIA_ORIGIN=https://media.cdn.example.com\nECMS_MEDIA_CDN=https://media.cdn.example.com\n');
  });

  it('a pasted value with spaces or a carriage return around it is trimmed (a folder\'s slashes around it too)', () => {
    const r = run([' fra1 ', 'ecms-media\r', ' /media/ ', ' https://ecms-media.fra1.cdn.digitaloceanspaces.com/ ', ` ${KEY}`, `${SECRET}\r`]);
    expect(r.status, r.out).toBe(0);
    expect(read('etc/ecms/api.env')).toContain(`MEDIA_S3_PREFIX=media\nMEDIA_S3_KEY=${KEY}\nMEDIA_S3_SECRET=${SECRET}\nMEDIA_CDN_BASE=${CDN}/media\n`);
    expect(read('etc/caddy/caddy.env')).toContain(`ECMS_MEDIA_ORIGIN=${CDN}\n`);
  });

  it('the last line may lack its newline; a missing line is a missing answer', () => {
    const r = spawnSync('bash', [SCRIPT, '--from-stdin'], { input: GOOD.join('\n'), encoding: 'utf8', env: ENV() });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(read('etc/ecms/api.env')).toContain(`MEDIA_S3_SECRET=${SECRET}\n`);
    const short = spawnSync('bash', [SCRIPT, '--from-stdin'], { input: GOOD.slice(0, 5).map((a) => `${a}\n`).join(''), encoding: 'utf8', env: ENV() });
    expect(short.status).toBe(1);
    expect(short.stderr).toContain('the secret: letters, digits');
  });

  it('refuses a bad answer before any connection', () => {
    for (const answers of [
      ['FRA1', 'ecms-media', '', '', KEY, SECRET], ['fra1', 'Ecms_Media', '', '', KEY, SECRET], ['fra1', 'ecms.media', '', '', KEY, SECRET],
      ['fra1', 'ecms-media', '', 'cdn.example.com/x', KEY, SECRET], ['fra1', 'ecms-media', '', 'cdn.example.com" respond 200', KEY, SECRET], ['fra1', 'ecms-media', '', 'localhost', KEY, SECRET],
      ['fra1', 'ecms-media', '', '', 'a key with spaces', SECRET], ['fra1', 'ecms-media', '', '', KEY, ''], ['fra1', 'ecms-media', '', '', KEY, 'sec"ret;rm -rf /x00000'], ['fra1', 'ecms-media', '', '', KEY, KEY],
      // the folder: lowercase segments joined by single slashes, at most 100 characters, never files/ or private/ itself
      ...['ecms//media', 'ecms/../media', 'ecms/./media', '..', 'Ecms/Media', 'ecms media', 'ecms/me"dia', 'ecms/{media}', 'ecms/$HOME', 'ecms\\media', 'a'.repeat(101), 'ecms/media/files', 'private', 'files']
        .map((bad) => ['fra1', 'ecms-media', bad, '', KEY, SECRET]),
    ]) {
      const r = run(answers);
      expect(r.status, answers.join(' | ')).toBe(1);
      expect(log('ssh'), answers.join(' | ')).toBe('');
    }
    expect(read('etc/ecms/api.env')).toBe(API_ENV);
  });

  it('refuses the backups\' key or bucket, and a release without media-check: nothing changed', () => {
    const key = run(['fra1', 'ecms-media', '', '', BACKUP_KEY, SECRET]);
    expect(key.status).toBe(1);
    expect(key.out).toContain("this is the backups' key");
    expect(key.out).toContain('--shared-backup-bucket');
    nothingChanged();
    const bucket = run(['fra1', 'ecms-backups', 'ecms/media', '', KEY, SECRET]);
    expect(bucket.status).toBe(1);
    expect(bucket.out).toContain("ecms-backups is the backups' bucket");
    nothingChanged();
    rmSync(p('release/api/dist/cli/media-check.js'));
    const old = run(GOOD);
    expect(old.status).toBe(1);
    expect(old.out).toContain('deploy the release with Spaces support (S1) first');
    nothingChanged();
  });

  it('a folder while the live release does not know MEDIA_S3_PREFIX: refused (its API would refuse the base\'s path), nothing changed', () => {
    writeFileSync(p('release/api/dist/config/env.js'), '// a release before the prefix');
    const r = run(['fra1', 'ecms-media', 'media', '', KEY, SECRET]);
    expect(r.status).toBe(1);
    expect(r.out).toContain('the live release does not know MEDIA_S3_PREFIX');
    nothingChanged();
    expect(run(GOOD).status).toBe(0); // without a folder the release of before is fine
  });

  it('failed probes: exit 1 with what to do; the keys stay (MEDIA_STORAGE is still local: nothing is live)', () => {
    const r = run(GOOD, { FAKE_CHECK_EXIT: '1' });
    expect(r.status).toBe(1);
    expect(r.out).toContain('✗ the probes failed');
    expect(r.out).toContain('is the CDN ON for ecms-media?');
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

  it('the modes: answers from a pipe need --from-stdin; an unknown option is a usage error', () => {
    const piped = spawnSync('bash', [SCRIPT], { input: GOOD.map((a) => `${a}\n`).join(''), encoding: 'utf8', env: ENV() });
    expect(piped.status).toBe(1);
    expect(piped.stderr).toContain('or give the six lines with --from-stdin');
    const bad = spawnSync('bash', [SCRIPT, '--from-stdin', '--bogus'], { input: '', encoding: 'utf8', env: ENV() });
    expect(bad.status).toBe(2);
    expect(bad.stdout).toContain('usage:');
    expect(log('ssh')).toBe('');
  });
});

describe('scripts/ops/media-setup.sh --shared-backup-bucket (the media in a folder of the backups\' bucket)', () => {
  it('the backups\' bucket, a folder, their own key: accepted — rclone.conf unchanged (their [spaces] reads the folder), the CDN with the folder', () => {
    const r = shared(SHARED_GOOD);
    expect(r.status, r.out).toBe(0);
    const env = read('etc/ecms/api.env');
    expect(env).toContain('MEDIA_S3_ENDPOINT=https://fra1.digitaloceanspaces.com\nMEDIA_S3_REGION=fra1\nMEDIA_S3_BUCKET=ecms-backups\nMEDIA_S3_PREFIX=ecms/media\n'
      + `MEDIA_S3_KEY=${BACKUP_KEY}\nMEDIA_S3_SECRET=${BACKUP_SECRET}\nMEDIA_CDN_BASE=${SHARED_ORIGIN}/ecms/media\n`);
    expect(env).not.toMatch(/^MEDIA_STORAGE=/m);
    expect(read('etc/ecms/rclone.conf')).toBe(RCLONE);
    expect(backups('etc/ecms', 'rclone.conf')).toEqual([]);
    expect(read('etc/caddy/caddy.env')).toBe(`CF_API_TOKEN=cf-token-value\nECMS_MEDIA_ORIGIN=${SHARED_ORIGIN}\nECMS_MEDIA_CDN=${SHARED_ORIGIN}/ecms/media\n`);
    expect(log('systemctl').trim()).toBe('daemon-reload');
    expect(log('node').trim()).toBe(`${p('release/api')} | --env-file=${p('etc/ecms/api.env')} dist/cli/media-check.js`);
    // the nightly copy's remote reads the folder only, never the bucket's root (the backups)
    expect(log('rclone').trim()).toBe('lsf spaces:ecms-backups/ecms/media --max-depth 1');
    expect(r.stdout).toContain("the media in ecms/media/ only, beside the encrypted ecms/… (the API's key can reach the backups' objects: accepted)");
    expect(r.stdout).toContain('rclone.conf unchanged: the backups\' [spaces] remote (this key) reads ecms-backups/ecms/media');
    expect(r.stdout).toContain('MEDIA_REMOTE=spaces:ecms-backups/ecms/media in /etc/ecms/backup.env');
    expect(r.stdout).toContain(`a /files/ file missing on disk goes to ${SHARED_ORIGIN}/ecms/media/files/… (302)`);
    secretsNowhere(r, [BACKUP_SECRET], [BACKUP_KEY]);
  });

  it('another key of that bucket: written as [media] (the backups\' remotes kept); a folder beside the crypt root too', () => {
    const r = shared(['fra1', 'ecms-backups', 'ecms/media', '', KEY, SECRET]);
    expect(r.status, r.out).toBe(0);
    const rc = read('etc/ecms/rclone.conf');
    expect(rc.startsWith(RCLONE.slice(0, RCLONE.indexOf('[media]')).trimEnd())).toBe(true);
    expect(rc).toContain(`[media]\ntype = s3\nprovider = DigitalOcean\nenv_auth = false\naccess_key_id = ${KEY}\nsecret_access_key = ${SECRET}\n`);
    expect(log('rclone').trim()).toBe('lsf media:ecms-backups/ecms/media --max-depth 1');
    expect(r.stdout).toContain('MEDIA_REMOTE=media:ecms-backups/ecms/media in /etc/ecms/backup.env');
    secretsNowhere(r, [SECRET, BACKUP_SECRET], [KEY]);
    const beside = shared(['fra1', 'ecms-backups', 'media', '', BACKUP_KEY, BACKUP_SECRET]);
    expect(beside.status, beside.out).toBe(0);
    expect(read('etc/ecms/api.env')).toContain(`MEDIA_S3_PREFIX=media\n`);
  });

  it('refused without a folder (before any connection)', () => {
    for (const prefix of ['', ' ', '/']) {
      const r = shared(['fra1', 'ecms-backups', prefix, '', BACKUP_KEY, BACKUP_SECRET]);
      expect(r.status).toBe(1);
      expect(r.out).toContain('--shared-backup-bucket needs a folder for the media (e.g. ecms/media)');
      expect(log('ssh')).toBe('');
    }
    nothingChanged();
  });

  it('refused, nothing changed: the crypt root itself (ecms), a folder around it, a crypt-shaped name, another bucket or region, the backups\' key with another secret, no crypt remote', () => {
    const cases: [string[], string, string?][] = [
      [['fra1', 'ecms-backups', 'ecms', '', BACKUP_KEY, BACKUP_SECRET], "the folder ecms is (or holds) the backups' encrypted remote (ecms-backups/ecms): use a folder beside or inside it, e.g. ecms/media"],
      [['fra1', 'ecms-backups', 'ecms/5lidke5fnjn7vn9g3461urss1c', '', BACKUP_KEY, BACKUP_SECRET], "the folder's part '5lidke5fnjn7vn9g3461urss1c' could be one of the backups' encrypted names"],
      [['fra1', 'ecms-backups', 'ecms/abcdefghijklmnopqrstuv/media', '', BACKUP_KEY, BACKUP_SECRET], 'could be one of the backups\' encrypted names'],
      [['fra1', 'ecms-media', 'ecms/media', '', KEY, SECRET], "the backups' bucket is ecms-backups ([ecms-offsite]"],
      [['fra1', 'ecms-backups', 'ecms/media', '', BACKUP_KEY, SECRET], "this is the backups' key ([spaces]"],
      [['ams3', 'ecms-backups', 'ecms/media', '', BACKUP_KEY, BACKUP_SECRET], "the backups' bucket is reached at fra1.digitaloceanspaces.com ([spaces]), not in region ams3"],
    ];
    for (const [answers, why] of cases) {
      const r = shared(answers);
      expect(r.status, answers.join(' | ')).toBe(1);
      expect(r.out, answers.join(' | ')).toContain(why);
      expect(r.out).toContain('nothing changed');
      nothingChanged();
    }
    // the crypt root deeper than the folder: the folder holds it
    const deeper = RCLONE.replace('remote = spaces:ecms-backups/ecms', 'remote = spaces:ecms-backups/ecms/offsite');
    writeFileSync(p('etc/ecms/rclone.conf'), deeper);
    const around = shared(SHARED_GOOD.map((a, i) => (i === 2 ? 'ecms' : a)));
    expect(around.status).toBe(1);
    expect(around.out).toContain("the folder ecms is (or holds) the backups' encrypted remote (ecms-backups/ecms/offsite)");
    expect(read('etc/ecms/rclone.conf')).toBe(deeper);
    // no crypt remote at all: nothing to share
    writeFileSync(p('etc/ecms/rclone.conf'), '[spaces]\ntype = s3\n');
    const none = shared(SHARED_GOOD);
    expect(none.status).toBe(1);
    expect(none.out).toContain('has no [ecms-offsite] crypt remote');
    expect(read('etc/ecms/api.env')).toBe(API_ENV);
  });
});

// the interactive mode (no --from-stdin) through a pseudo-terminal: the same six questions, the folder among them
const SCRIPT_BIN = spawnSync('bash', ['-c', 'command -v script'], { encoding: 'utf8' }).stdout.trim();
describe.skipIf(!SCRIPT_BIN || process.platform !== 'linux')('scripts/ops/media-setup.sh, interactive (a terminal)', () => {
  it('asks for the folder too; the secret is read hidden; the same result as --from-stdin', () => {
    const answers = ['fra1', 'ecms-backups', 'ecms/media', '', BACKUP_KEY, BACKUP_SECRET];
    const r = spawnSync(SCRIPT_BIN, ['-q', '-e', '-c', `bash ${SCRIPT} --shared-backup-bucket`, '/dev/null'], {
      input: answers.map((a) => `${a}\n`).join(''), encoding: 'utf8', env: ENV(), timeout: 20_000,
    });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain('Folder for the media in that bucket (MEDIA_S3_PREFIX, e.g. ecms/media): ');
    expect(r.stdout).toContain('CDN hostname [ecms-backups.fra1.cdn.digitaloceanspaces.com]: ');
    expect(r.stdout).toContain('Secret (hidden): ');
    expect(read('etc/ecms/api.env')).toContain(`MEDIA_S3_PREFIX=ecms/media\nMEDIA_S3_KEY=${BACKUP_KEY}\nMEDIA_S3_SECRET=${BACKUP_SECRET}\nMEDIA_CDN_BASE=${SHARED_ORIGIN}/ecms/media\n`);
    expect(log('ssh')).not.toContain(BACKUP_SECRET);
  });
});
