/**
 * deploy/ecms-backup.sh's copy of the media bucket (Phase 5, MEDIA_REMOTE; docs/OPS.md §6.2): run for real with
 * stand-ins on PATH for psql / pg_dump / rclone (as scripts/test/ops.spec.ts does for the rest of the script).
 * Covered: nothing without MEDIA_REMOTE (the run of before); with it, `rclone sync media:<bucket>` into the encrypted
 * remote's media/current with the night's changes in media/changed/<day> (kept OFFSITE_DAILY_KEEP nights) and the
 * OFFSITE_MAX_DELETE guard; never from a bucket that lists nothing; refusals that fail the run: MEDIA_REMOTE without
 * OFFSITE_REMOTE, not `<remote>:<bucket>[/<prefix>]`, a remote that is not s3, a listing or a sync that fails.
 * The shared bucket (media-setup.sh --shared-backup-bucket: the media in `ecms/media` of the backups' own bucket,
 * beside the crypt remote's encrypted `ecms/<names>`): the mirror reads that folder only — never the bucket's root, the
 * crypt root, a folder around it or a crypt-shaped name (no recursion of the backups into themselves) —, with the
 * media key's `[media]` remote or the backups' `[spaces]`; and no rclone call of a whole run ever names the crypt
 * remote's root: every one is below db/, files/, media/ or learning/ (the learning files on the disk, Phase 9; as are
 * the rclone lines of offsite-setup.sh and OPS.md).
 * With a real rclone (RCLONE_BIN, the pinned one in .tmp/rclone-bin/ or `rclone` on PATH), the shared layout itself:
 * a local stand-in for the bucket, the crypt remote over `<bucket>/ecms` exactly as offsite-setup.sh writes it, and the
 * plaintext `ecms/media/` beside its encrypted names — crypt's names are 26 base32 characters, so the plain `media`
 * never collides; the crypt skips it as undecryptable; the backups never touch it, and the mirror copies it alone.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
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
  // rclone: logged; the remotes' types; `config show ecms-offsite` the crypt's section (its target FAKE_CRYPT_TARGET,
  // FAKE_CONFIG_SHOW_FAIL=1: fails); `lsf` of the media (media: or spaces:) answers FAKE_MEDIA_LSF (FAKE_MEDIA_LSF_FAIL=1:
  // fails); `lsf --dirs-only …media/changed` the nights FAKE_LSF_changed, any other `--dirs-only` FAKE_LSF_DIRS;
  // FAKE_SYNC_FAIL=1 fails the media sync
  script(join(bin, 'rclone'), `echo "$*" >> "$FAKE_LOG/rclone.log"
args=" $* "
if [[ $args == *" listremotes --long "* ]]; then
  printf '%-14s %-6s\\n' ecms-offsite: crypt spaces: s3 media: "\${FAKE_MEDIA_TYPE:-s3}"
elif [[ $args == *" config show ecms-offsite "* ]]; then
  [ "$FAKE_CONFIG_SHOW_FAIL" = 1 ] && exit 1
  printf '[ecms-offsite]\\ntype = crypt\\nremote = %s\\npassword = obscured-secret-1\\npassword2 = obscured-secret-2\\n' "\${FAKE_CRYPT_TARGET:-spaces:ecms-backups/ecms}"
elif [[ $args == *" lsf --dirs-only "* ]]; then
  case "$args" in *media/changed*) printf '%s/\\n' $FAKE_LSF_changed ;; *) [ -n "$FAKE_LSF_DIRS" ] && printf '%s/\\n' $FAKE_LSF_DIRS ;; esac
elif [[ $args == *" lsf media:"* || $args == *" lsf spaces:"* ]]; then
  [ "$FAKE_MEDIA_LSF_FAIL" = 1 ] && exit 1
  printf '%s' "$FAKE_MEDIA_LSF"
elif [[ $args == *" sync media:"* || $args == *" sync spaces:"* ]]; then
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
      FILES_DIR: join(r0, 'no-files'), PRIVATE_MEDIA_DIR: join(r0, 'no-private'), OFFSITE_REMOTE: 'ecms-offsite:', FAKE_MEDIA_LSF: 'files/\nprivate/\n', FAKE_LSF_changed: '', FAKE_LSF_DIRS: '', FAKE_MEDIA_LSF_FAIL: '',
      FAKE_SYNC_FAIL: '', FAKE_CRYPT_TARGET: '', FAKE_CONFIG_SHOW_FAIL: '', ...env,
    },
  });
  const log = existsSync(join(r0, 'rclone.log')) ? readFileSync(join(r0, 'rclone.log'), 'utf8').trim().split('\n').filter(Boolean) : [];
  return { ...r, out: `${r.stdout}${r.stderr}`, rclone: log, media: log.filter((l) => /media[:/]/.test(l)), root: r0 };
}

/** Every `<remote>:<path>` an rclone call named (the remotes of rclone.conf; a local path has no colon). */
const remotePaths = (calls: string[]) => calls.flatMap((l) => l.split(' ').filter((t) => /^[A-Za-z0-9_-]+:/.test(t)));
/** the night's directories the fake lists (some older than the keep counts: the prunes run too) */
const NIGHTS = Array.from({ length: 34 }, (_, i) => new Date(Date.now() - (i + 1) * 86_400_000).toISOString().slice(0, 10)).join(' ');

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
      [{ MEDIA_REMOTE: 'media:ecms-media/files' }, 'is not <remote>:<bucket>[/<prefix>] (the prefix: MEDIA_S3_PREFIX)'],
      [{ MEDIA_REMOTE: 'media:ecms-media/ecms/media/private' }, 'is not <remote>:<bucket>[/<prefix>]'],
      [{ MEDIA_REMOTE: 'media:../x' }, 'is not <remote>:<bucket>'],
      [{ MEDIA_REMOTE: 'media:ecms-media/ecms/../x' }, 'is not <remote>:<bucket>'],
      [{ MEDIA_REMOTE: 'media:ecms-media//ecms' }, 'is not <remote>:<bucket>'],
      [{ MEDIA_REMOTE: 'media:ecms-media/Ecms/Media' }, 'is not <remote>:<bucket>'],
      [{ MEDIA_REMOTE: `media:ecms-media/${'a'.repeat(101)}` }, 'is not <remote>:<bucket>'],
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

  it('a folder of a bucket of its own: that folder only (media:<bucket>/<prefix>)', () => {
    const r = run({ MEDIA_REMOTE: 'media:ecms-media/some/prefix/' });
    expect(r.status, r.out).toBe(0);
    expect(r.rclone.filter((l) => / (lsf|sync) media:/.test(l)).map((l) => l.split(' ').filter((t) => t.startsWith('media:'))[0])).toEqual(['media:ecms-media/some/prefix', 'media:ecms-media/some/prefix']);
  });
});

describe('deploy/ecms-backup.sh: the media in a folder of the backups\' own bucket (--shared-backup-bucket)', () => {
  it('mirrors <bucket>/ecms/media only — with the media key\'s [media] remote or the backups\' [spaces] — into media/current', () => {
    for (const remote of ['media', 'spaces']) {
      const r = run({ MEDIA_REMOTE: `${remote}:ecms-backups/ecms/media` });
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain('offsite ok media');
      expect(r.rclone).toContain(`--transfers 2 --checkers 4 --log-level NOTICE lsf ${remote}:ecms-backups/ecms/media --max-depth 1`);
      expect(r.rclone).toContain(`--transfers 2 --checkers 4 --log-level NOTICE sync ${remote}:ecms-backups/ecms/media ecms-offsite:media/current --backup-dir ecms-offsite:media/changed/${DAY} --max-delete 1000`);
      // the crypt's section was read for its target only: no password reaches the log
      expect(r.rclone).toContain('config show ecms-offsite');
      expect(r.out).not.toContain('obscured-secret');
    }
    // a folder beside the crypt root, and a crypt root deeper in the bucket than the media's folder
    expect(run({ MEDIA_REMOTE: 'media:ecms-backups/media' }).out).toContain('offsite ok media');
    expect(run({ MEDIA_REMOTE: 'media:ecms-backups/ecms/media', FAKE_CRYPT_TARGET: 'spaces:ecms-backups/backups/ecms' }).out).toContain('offsite ok media');
  });

  it('a whole run never names the crypt remote\'s root, nor the bucket\'s root or the crypt\'s folder through an s3 remote', () => {
    for (const media of ['media:ecms-backups/ecms/media', 'spaces:ecms-backups/ecms/media']) {
      const r0 = mkdtempSync(join(dir, 'files-'));
      mkdirSync(join(r0, 'p', 'ab'), { recursive: true });
      writeFileSync(join(r0, 'p', 'ab', 'x.webp'), 'x');
      // the learning files on the disk too (Phase 9): <private media root>/learning
      const priv = mkdtempSync(join(dir, 'private-'));
      mkdirSync(join(priv, 'learning', 'doc', 't7', '12'), { recursive: true });
      writeFileSync(join(priv, 'learning', 'doc', 't7', '12', 'a.pdf'), '%PDF');
      const r = run({ MEDIA_REMOTE: media, FILES_DIR: r0, PRIVATE_MEDIA_DIR: priv, FAKE_LSF_changed: NIGHTS, FAKE_LSF_DIRS: NIGHTS });
      expect(r.status, r.out).toBe(0);
      for (const ok of ['offsite ok db/daily/', 'offsite ok files', 'offsite ok learning', 'offsite ok media', 'offsite pruned ecms-offsite:db/daily/', 'offsite pruned ecms-offsite:files/changed/', 'offsite pruned ecms-offsite:learning/changed/', 'offsite pruned ecms-offsite:media/changed/']) {
        expect(r.out, ok).toContain(ok);
      }
      const paths = remotePaths(r.rclone);
      expect(paths.length).toBeGreaterThan(10);
      for (const p of paths) {
        if (p.startsWith('ecms-offsite:')) expect(p, p).toMatch(/^ecms-offsite:(db|files|media|learning)\/./);
        else expect(p, p).toBe(media);
      }
      // every purge is a dated night below db/, files/changed, learning/changed or media/changed
      for (const l of r.rclone.filter((x) => / purge /.test(x))) expect(l, l).toMatch(/ purge ecms-offsite:(db\/daily|db\/monthly|files\/changed|learning\/changed|media\/changed)\/20\d\d-\d\d(-\d\d)?$/);
    }
  });

  it('refuses (WARN, exit 1, nothing read) a MEDIA_REMOTE that would read the backups: the root, the crypt root or around it, a crypt-shaped name', () => {
    const cases: [Record<string, string>, string][] = [
      [{ MEDIA_REMOTE: 'media:ecms-backups' }, "MEDIA_REMOTE reads the root of ecms-backups, the backups' own bucket: name the media's folder (<remote>:ecms-backups/<prefix>)"],
      [{ MEDIA_REMOTE: 'spaces:ecms-backups/' }, 'MEDIA_REMOTE reads the root of ecms-backups'],
      [{ MEDIA_REMOTE: 'media:ecms-backups/ecms' }, "MEDIA_REMOTE's folder ecms-backups/ecms holds the backups' encrypted remote (ecms-backups/ecms)"],
      [{ MEDIA_REMOTE: 'spaces:ecms-backups/ecms/' }, 'holds the backups\' encrypted remote'],
      [{ MEDIA_REMOTE: 'media:ecms-backups/ecms', FAKE_CRYPT_TARGET: 'spaces:ecms-backups/ecms/offsite' }, "folder ecms-backups/ecms holds the backups' encrypted remote (ecms-backups/ecms/offsite)"],
      [{ MEDIA_REMOTE: 'media:ecms-backups/ecms/5lidke5fnjn7vn9g3461urss1c' }, "could be one of the backups' encrypted names ('5lidke5fnjn7vn9g3461urss1c')"],
      [{ MEDIA_REMOTE: 'media:ecms-backups/ecms/m17ln7atlqe7hbg1qm9nv2u9q0/media' }, 'could be one of the backups\' encrypted names'],
      [{ MEDIA_REMOTE: 'media:ecms-backups/abcdefghijklmnopqrstuv', FAKE_CRYPT_TARGET: 'spaces:ecms-backups' }, 'could be one of the backups\' encrypted names'],
      [{ MEDIA_REMOTE: 'media:ecms-backups/ecms/media', FAKE_CONFIG_SHOW_FAIL: '1' }, "cannot read where 'ecms-offsite' writes (rclone config show)"],
    ];
    for (const [env, why] of cases) {
      const r = run(env);
      expect(r.status, `${JSON.stringify(env)}\n${r.out}`).toBe(1);
      const line = r.out.split('\n').find((l) => l.includes('the backups would be copied into themselves; media skipped')) ?? '';
      expect(line, JSON.stringify(env)).toMatch(/^\[ecms-backup\] WARN: offsite: /);
      expect(line, JSON.stringify(env)).toContain(why);
      expect(r.rclone.filter((l) => / (lsf|sync|copy|purge) (media|spaces):/.test(l)), JSON.stringify(env)).toEqual([]);
    }
    // a short plain name below the crypt root is fine (crypt's names are 22+ characters): the owner's ecms/media
    expect(run({ MEDIA_REMOTE: 'media:ecms-backups/ecms/abcdefghijklmnopqrstu' }).status).toBe(0);
  });

  it('the rclone lines of offsite-setup.sh, ecms-backup.sh and OPS.md never name the crypt root alone', () => {
    for (const file of ['scripts/ops/offsite-setup.sh', 'deploy/ecms-backup.sh', 'docs/OPS.md']) {
      const lines = readFileSync(join(ROOT, file), 'utf8').split('\n').filter((l) => /\b(rclone|rcl)\s/.test(l) && l.includes('ecms-offsite:'));
      if (file !== 'deploy/ecms-backup.sh') expect(lines.length, file).toBeGreaterThan(1);
      for (const l of lines) for (const m of l.matchAll(/ecms-offsite:(\S*)/g)) expect(m[1], `${file}: ${l.trim()}`).toMatch(/^(db|files|media|learning)\//);
    }
    // the backup script itself names the remote's paths through \${R}: always followed by db/, files/, media/ or learning/
    const paths = [...readFileSync(BACKUP, 'utf8').matchAll(/\$\{R\}(\S*)/g)].map((m) => m[1]!);
    expect(paths.length).toBeGreaterThan(11);
    for (const p of paths) expect(p).toMatch(/^(db|files|media|learning)\//);
    expect(paths.filter((p) => p.startsWith('learning/')).map((p) => p.replace(/"$/, ''))).toEqual(['learning/current', 'learning/current', 'learning/changed/$DAY', 'learning/changed']);
  });
});

function findRclone(): string | null {
  for (const c of [process.env['RCLONE_BIN'], join(ROOT, '.tmp/rclone-bin/rclone')]) if (c && existsSync(c)) return c;
  const which = spawnSync('bash', ['-c', 'command -v rclone'], { encoding: 'utf8' });
  return which.status === 0 ? which.stdout.trim() : null;
}
const RCLONE = findRclone();

/** path → sha256 of every file below `root` (directories as `<path>/`). */
function tree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const abs = join(d, name);
      if (statSync(abs).isDirectory()) {
        out[`${relative(root, abs)}/`] = '';
        walk(abs);
      } else out[relative(root, abs)] = createHash('sha256').update(readFileSync(abs)).digest('hex');
    }
  };
  if (existsSync(root)) walk(root);
  return out;
}

describe.skipIf(!RCLONE)('the shared bucket with a real rclone: crypt over <bucket>/ecms, the plaintext ecms/media beside it', () => {
  it('never collides, is never touched by the backups, and is mirrored alone into media/current (with the night\'s changes)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecms-shared-bucket-'));
    try {
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      script(join(bin, 'psql'), 'case "${@: -1}" in *to_regclass*) echo t ;; *"from tenants"*) ;; esac\n');
      script(join(bin, 'pg_dump'), 'while [ $# -gt 0 ]; do case $1 in -f) out=$2; shift ;; esac; shift; done\necho "PGDMP dump body" > "$out"\n');
      // the bucket's stand-ins are local `alias` remotes; the script requires s3 ones, so listremotes calls them s3
      script(join(bin, 'rclone'), `if [ "$1" = listremotes ]; then '${RCLONE}' "$@" | sed -E 's/^((spaces|media):[[:space:]]+)alias/\\1s3/'; exit; fi\nexec '${RCLONE}' "$@"\n`);
      const space = join(dir, 'do'); // DigitalOcean Spaces: <bucket>/<key>
      const media = join(space, 'ecms-backups/ecms/media');
      const IMG = `files/p/ab/${'ab'.repeat(32)}-640.webp`;
      const NEW = `files/t7/cd/${'cd'.repeat(32)}-logo.png`;
      const VOICE = 'private/t7/wa/ab/m.ogg';
      const write = (rel: string, text: string) => {
        mkdirSync(join(media, rel, '..'), { recursive: true });
        writeFileSync(join(media, rel), text);
      };
      write(IMG, 'image one');
      write(VOICE, 'a voice note');
      const files = join(dir, 'files');
      mkdirSync(join(files, 'p'), { recursive: true });
      writeFileSync(join(files, 'p/x.webp'), 'on disk');
      const ob = (p: string) => spawnSync(RCLONE!, ['obscure', p], { encoding: 'utf8' }).stdout.trim();
      // the crypt remote exactly as scripts/ops/offsite-setup.sh writes it (over spaces:<bucket>/ecms)
      writeFileSync(join(dir, 'rclone.conf'), `[spaces]\ntype = alias\nremote = ${space}\n\n[media]\ntype = alias\nremote = ${space}\n\n`
        + `[ecms-offsite]\ntype = crypt\nremote = spaces:ecms-backups/ecms\nfilename_encryption = standard\ndirectory_name_encryption = true\npassword = ${ob('test-only-1')}\npassword2 = ${ob('test-only-2')}\n`);
      const env = {
        PATH: `${bin}:${process.env['PATH']}`, HOME: dir, BACKUP_ROOT: join(dir, 'backups'), PGPASSFILE: '/dev/null', DB_HOST: 'db.invalid',
        OFFSITE_REMOTE: 'ecms-offsite:', FILES_DIR: files, RCLONE_CONFIG: join(dir, 'rclone.conf'), MEDIA_REMOTE: 'media:ecms-backups/ecms/media',
      };
      const backup = (extra: Record<string, string> = {}) => spawnSync('bash', [BACKUP], { encoding: 'utf8', env: { ...env, ...extra } });
      const rc = (...args: string[]) => spawnSync(RCLONE!, args, { encoding: 'utf8', env });
      const ls = (p: string) => rc('lsf', '-R', '--files-only', `ecms-offsite:${p}`).stdout.trim().split('\n').filter(Boolean).sort();

      const before = tree(media);
      const first = backup();
      expect(first.status, first.stdout + first.stderr).toBe(0);
      expect(first.stdout).toContain('offsite ok media');
      // the plaintext folder: untouched; the bucket's root: only `ecms/`; the crypt root: `media` + crypt's own names
      expect(tree(media)).toEqual(before);
      expect(readdirSync(join(space, 'ecms-backups'))).toEqual(['ecms']);
      const top = readdirSync(join(space, 'ecms-backups/ecms')).sort();
      expect(top).toContain('media');
      const encrypted = top.filter((n) => n !== 'media');
      expect(encrypted.length).toBe(3); // db, files, media — encrypted
      for (const n of encrypted) expect(n).toMatch(/^[0-9a-v]{26}$/);
      // crypt's own name for `media` (its media/current, media/changed) is one of those, never the plaintext folder's
      const cryptMedia = rc('cryptdecode', '--reverse', 'ecms-offsite:', 'media').stdout.trim().split(/\s+/).at(-1)!;
      expect(cryptMedia).toMatch(/^[0-9a-v]{26}$/);
      expect(encrypted).toContain(cryptMedia);
      // through the crypt the plaintext folder is undecryptable: skipped, never one of its own
      const root = rc('lsf', 'ecms-offsite:');
      expect(root.stdout.trim().split('\n').sort()).toEqual(['db/', 'files/', 'media/']);
      expect(root.stderr).toContain('media: Skipping undecryptable dir name');
      // the mirror: exactly the folder's objects, decrypted back byte for byte
      expect(ls('media/current')).toEqual([IMG, VOICE].sort());
      expect(rc('cat', `ecms-offsite:media/current/${VOICE}`).stdout).toBe('a voice note');
      expect(ls('files/current')).toEqual(['p/x.webp']);

      // a night later: an image deleted and another uploaded in the folder — the mirror follows, the old one kept
      rmSync(join(media, IMG));
      write(NEW, 'a logo');
      const after = tree(media);
      const second = backup();
      expect(second.status, second.stdout + second.stderr).toBe(0);
      expect(tree(media)).toEqual(after);
      expect(ls('media/current')).toEqual([NEW, VOICE].sort());
      const day = new Date().toISOString().slice(0, 10);
      expect(rc('cat', `ecms-offsite:media/changed/${day}/${IMG}`).stdout).toBe('image one');
      expect(readdirSync(join(space, 'ecms-backups/ecms')).filter((n) => n !== 'media').every((n) => /^[0-9a-v]{26}$/.test(n))).toBe(true);

      // a MEDIA_REMOTE that would read the backups: refused, nothing anywhere changes (no recursion)
      const all = tree(space);
      for (const bad of ['media:ecms-backups', 'media:ecms-backups/ecms', 'spaces:ecms-backups/ecms/']) {
        const r = backup({ MEDIA_REMOTE: bad });
        expect(r.status, bad).toBe(1);
        expect(r.stdout, bad).toContain('the backups would be copied into themselves; media skipped');
      }
      const now = tree(space);
      // the refused runs still copied tonight's dumps and files (same night: same names); nothing else moved
      expect(Object.keys(now).sort()).toEqual(Object.keys(all).sort());
      const plain = Object.keys(all).filter((k) => k.startsWith('ecms-backups/ecms/media/'));
      expect(plain.length).toBeGreaterThan(5);
      for (const k of plain) expect(now[k], k).toBe(all[k]);
      // even a purge of the crypt root (which no backup command ever runs: it destroys every backup) skips the plain folder
      rc('purge', 'ecms-offsite:');
      expect(rc('lsf', '-R', '--files-only', 'ecms-offsite:').stdout.trim()).toBe('');
      expect(tree(media)).toEqual(after);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
