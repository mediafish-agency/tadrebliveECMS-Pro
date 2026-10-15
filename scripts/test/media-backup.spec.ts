/**
 * deploy/ecms-backup.sh's copy of the media bucket (Phase 5, MEDIA_REMOTE; docs/OPS.md §6.2): run for real with
 * stand-ins on PATH for psql / pg_dump / rclone (as scripts/test/ops.spec.ts does for the rest of the script).
 * Covered: nothing without MEDIA_REMOTE (the run of before); with it, `rclone sync media:<bucket>` into the encrypted
 * remote's media/current with the night's changes in media/changed/<day> (kept OFFSITE_DAILY_KEEP nights) and the
 * OFFSITE_MAX_DELETE guard; never from a bucket that lists nothing; refusals that fail the run: MEDIA_REMOTE without
 * OFFSITE_REMOTE, not `<remote>:<bucket>`, a remote that is not s3, a listing or a sync that fails.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const BACKUP = join(ROOT, 'deploy/ecms-backup.sh');
const DAY = new Date().toISOString().slice(0, 10);

function script(path: string, body: string): void {
  writeFileSync(path, `#!/usr/bin/env bash\n${body}`);
  chmodSync(path, 0o755);
}

let dir = '';
let bin = '';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecms-bk-'));
  bin = join(dir, 'bin');
  mkdirSync(bin);
  script(join(bin, 'psql'), 'sql=${@: -1}\ncase "$sql" in *to_regclass*) echo t ;; *"from tenants"*) ;; esac\n');
  script(join(bin, 'pg_dump'), 'while [ $# -gt 0 ]; do case $1 in -f) out=$2; shift ;; esac; shift; done\necho dump > "$out"\n');
  script(join(bin, 'mountpoint'), 'exit 1\n');
  // rclone: logged; the remotes' types; `lsf` of the media bucket answers FAKE_MEDIA_LSF (FAKE_MEDIA_LSF_FAIL=1: fails);
  // `lsf --dirs-only …media/changed` the nights FAKE_LSF_changed; FAKE_SYNC_FAIL=1 fails the media sync
  script(join(bin, 'rclone'), `echo "$*" >> "$FAKE_LOG/rclone.log"
args=" $* "
if [[ $args == *" listremotes --long "* ]]; then
  printf '%-14s %-6s\\n' ecms-offsite: crypt spaces: s3 media: "\${FAKE_MEDIA_TYPE:-s3}"
elif [[ $args == *" lsf --dirs-only "* ]]; then
  case "$args" in *media/changed*) printf '%s/\\n' $FAKE_LSF_changed ;; esac
elif [[ $args == *" lsf media:"* ]]; then
  [ "$FAKE_MEDIA_LSF_FAIL" = 1 ] && exit 1
  printf '%s' "$FAKE_MEDIA_LSF"
elif [[ $args == *" sync media:"* ]]; then
  [ "$FAKE_SYNC_FAIL" = 1 ] && exit 9
fi
exit 0
`);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(env: Record<string, string>) {
  const r0 = mkdtempSync(join(dir, 'run-'));
  mkdirSync(join(r0, 'backups'));
  const r = spawnSync('bash', [BACKUP], {
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env['PATH']}`, HOME: r0, FAKE_LOG: r0, BACKUP_ROOT: join(r0, 'backups'), DB_HOST: 'db.invalid', PGPASSFILE: '/dev/null',
      FILES_DIR: join(r0, 'no-files'), OFFSITE_REMOTE: 'ecms-offsite:', FAKE_MEDIA_LSF: 'files/\nprivate/\n', FAKE_LSF_changed: '', FAKE_MEDIA_LSF_FAIL: '', FAKE_SYNC_FAIL: '', ...env,
    },
  });
  const log = existsSync(join(r0, 'rclone.log')) ? readFileSync(join(r0, 'rclone.log'), 'utf8').trim().split('\n').filter(Boolean) : [];
  return { ...r, out: `${r.stdout}${r.stderr}`, rclone: log, media: log.filter((l) => /media[:/]/.test(l)) };
}

describe('deploy/ecms-backup.sh: the media bucket (MEDIA_REMOTE)', () => {
  it('without MEDIA_REMOTE: nothing about media (the run of before Phase 5)', () => {
    const r = run({});
    expect(r.status, r.out).toBe(0);
    expect(r.media).toEqual([]);
    expect(r.out).not.toContain('media');
  });

  it('mirrors media:<bucket> into the encrypted remote with the night\'s changes kept, the delete guard, and prunes old nights', () => {
    const nights = Array.from({ length: 32 }, (_, i) => new Date(Date.now() - (i + 1) * 86_400_000).toISOString().slice(0, 10)).join(' ');
    const r = run({ MEDIA_REMOTE: 'media:ecms-media', FAKE_LSF_changed: nights, OFFSITE_MAX_DELETE: '250' });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('offsite ok media');
    const sync = r.rclone.find((l) => l.includes(' sync media:'))!;
    expect(sync).toBe(`--transfers 2 --checkers 4 --log-level NOTICE sync media:ecms-media ecms-offsite:media/current --backup-dir ecms-offsite:media/changed/${DAY} --max-delete 250`);
    const purged = r.rclone.filter((l) => l.includes(' purge ecms-offsite:media/changed/'));
    expect(purged).toHaveLength(2); // 32 nights listed, the newest 30 kept
    expect(r.rclone.indexOf(sync)).toBeLessThan(r.rclone.indexOf(purged[0]!));
    // a trailing slash is the same remote
    expect(run({ MEDIA_REMOTE: 'media:ecms-media/' }).rclone.some((l) => l.includes(' sync media:ecms-media ecms-offsite:media/current'))).toBe(true);
  });

  it('a bucket that lists nothing: no sync (the copy is kept), no failure', () => {
    const r = run({ MEDIA_REMOTE: 'media:ecms-media', FAKE_MEDIA_LSF: '' });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('media:ecms-media holds no object; media skipped (the copy is kept as it is)');
    expect(r.rclone.some((l) => l.includes(' sync media:'))).toBe(false);
  });

  it('fails the run (WARN, exit 1) when the copy cannot be what it must be', () => {
    const cases: [Record<string, string>, string][] = [
      [{ MEDIA_REMOTE: 'media:ecms-media', OFFSITE_REMOTE: '' }, 'MEDIA_REMOTE is set but OFFSITE_REMOTE is not'],
      [{ MEDIA_REMOTE: 'ecms-media' }, "MEDIA_REMOTE='ecms-media' is not <remote>:<bucket>"],
      [{ MEDIA_REMOTE: 'media:ecms-media/files' }, 'is not <remote>:<bucket>'],
      [{ MEDIA_REMOTE: 'media:../x' }, 'is not <remote>:<bucket>'],
      [{ MEDIA_REMOTE: 'media:ecms-media', FAKE_MEDIA_TYPE: 'crypt' }, "'media' is not the media bucket's s3 remote (type 'crypt')"],
      [{ MEDIA_REMOTE: 'nosuch:ecms-media' }, "'nosuch' is not the media bucket's s3 remote (type 'none')"],
      [{ MEDIA_REMOTE: 'media:ecms-media', FAKE_MEDIA_LSF_FAIL: '1' }, 'cannot list media:ecms-media'],
      [{ MEDIA_REMOTE: 'media:ecms-media', FAKE_SYNC_FAIL: '1' }, 'syncing media:ecms-media failed (more than OFFSITE_MAX_DELETE=1000 deletions stop it)'],
    ];
    for (const [env, why] of cases) {
      const r = run(env);
      expect(r.status, `${JSON.stringify(env)}\n${r.out}`).toBe(1);
      expect(r.out, JSON.stringify(env)).toContain(`WARN: `);
      expect(r.out, JSON.stringify(env)).toContain(why);
      if (!env['FAKE_SYNC_FAIL']) expect(r.rclone.some((l) => l.includes(' sync media:')), JSON.stringify(env)).toBe(false);
    }
  });
});
