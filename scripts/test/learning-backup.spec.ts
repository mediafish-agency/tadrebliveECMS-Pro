/**
 * deploy/ecms-backup.sh's copy of the learning files on the disk (Phase 9 «التعلّم» without its bucket, learn-store.ts:
 * `<private media root>/learning/<key>`, the root PRIVATE_MEDIA_DIR, else DATA_DIR/private-media; docs/OPS.md §6.2,
 * §15.2): run for real with stand-ins on PATH for psql / pg_dump / rclone (as ops.spec.ts and media-backup.spec.ts do).
 * Covered: no folder, or no file in it (empty directories, an upload in progress only), is the normal state — `learning:
 * none`, exit 0, nothing synced; files there → `rclone sync` into the encrypted remote's learning/current with the
 * night's changes in learning/changed/<day> (kept OFFSITE_DAILY_KEEP nights, as files/), uploads in progress left out
 * (`.mpu/<upload id>/`, `<name>.<hex>.tmp`), the OFFSITE_MAX_DELETE guard; a folder that lists no file while
 * learning/current holds a copy is never followed (the copy kept, exit 0); a relative root is refused.
 * With a real rclone (RCLONE_BIN, the pinned one in .tmp/rclone-bin/ or `rclone` on PATH) and a local crypt remote:
 * the mirror encrypted and without the uploads in progress, a deleted PDF kept in learning/changed/<day>, a mass delete
 * stopped, a lost folder never followed, and OPS.md's restore (`rclone copy` back) byte for byte.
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
const PFX = '--transfers 2 --checkers 4 --log-level NOTICE ';
const UPLOAD = '0b8f3c2e-5d1a-4c7e-9f00-1a2b3c4d5e6f';
const PDF = `doc/t7/12/${'3f2a9c1e-7b4d-4e8a-9c0d-112233445566'}.pdf`;
const SRC = `src/t7/13/${'9a8b7c6d-5e4f-4a3b-8c2d-665544332211'}`;

function script(path: string, body: string): void {
  writeFileSync(path, `#!/usr/bin/env bash\n${body}`);
  chmodSync(path, 0o755);
}

function put(root: string, rel: string, text: string): void {
  mkdirSync(join(root, rel, '..'), { recursive: true });
  writeFileSync(join(root, rel), text);
}

/** an upload in progress, as LocalLearnStore leaves it: a multipart upload's parts, a PUT's temp file */
function inProgress(learning: string): void {
  put(learning, `.mpu/${UPLOAD}/meta.json`, JSON.stringify({ key: 'doc/t7/14/x.pdf', contentType: 'application/pdf' }));
  put(learning, `.mpu/${UPLOAD}/1`, 'part one');
  put(learning, 'doc/t7/15/y.pdf.a1b2c3d4e5f6.tmp', 'half a PUT');
}

let dir = '';
let bin = '';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'ecms-lbk-'));
  bin = join(dir, 'bin');
  mkdirSync(bin);
  script(join(bin, 'psql'), 'case "${@: -1}" in *to_regclass*) echo t ;; *"from tenants"*) ;; esac\n');
  script(join(bin, 'pg_dump'), 'while [ $# -gt 0 ]; do case $1 in -f) out=$2; shift ;; esac; shift; done\necho dump > "$out"\n');
  script(join(bin, 'mountpoint'), 'exit 1\n');
  // rclone: logged; ecms-offsite is a crypt remote; `lsf -R --files-only …learning/current` lists FAKE_LEARN_COPY (the
  // copy already on the remote); `lsf --dirs-only …learning/changed` the nights FAKE_LSF_changed; FAKE_LEARN_SYNC_FAIL=1
  // fails the learning sync (rclone's --max-delete stop)
  script(join(bin, 'rclone'), `echo "$*" >> "$FAKE_LOG/rclone.log"
args=" $* "
if [[ $args == *" listremotes --long "* ]]; then
  printf '%-14s %-6s\\n' ecms-offsite: crypt
elif [[ $args == *" lsf -R --files-only "*learning/current* ]]; then
  [ -n "$FAKE_LEARN_COPY" ] && printf '%s\\n' $FAKE_LEARN_COPY
elif [[ $args == *" lsf --dirs-only "*learning/changed* ]]; then
  [ -n "$FAKE_LSF_changed" ] && printf '%s/\\n' $FAKE_LSF_changed
elif [[ $args == *" sync "*" ecms-offsite:learning/current "* ]]; then
  [ "$FAKE_LEARN_SYNC_FAIL" = 1 ] && { echo 'ERROR : Local file system: --max-delete threshold reached' >&2; exit 7; }
fi
exit 0
`);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** a run with OFFSITE_REMOTE set; the private media root is `<run>/private` unless the env says otherwise */
function run(env: Record<string, string> = {}, setup?: (learning: string) => void) {
  const r0 = mkdtempSync(join(dir, 'run-'));
  mkdirSync(join(r0, 'backups'));
  const learning = join(env['PRIVATE_MEDIA_DIR'] ?? join(r0, 'private'), 'learning');
  setup?.(learning);
  const r = spawnSync('bash', [BACKUP], {
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env['PATH']}`, HOME: r0, FAKE_LOG: r0, BACKUP_ROOT: join(r0, 'backups'), DB_HOST: 'db.invalid', PGPASSFILE: '/dev/null',
      FILES_DIR: join(r0, 'no-files'), OFFSITE_REMOTE: 'ecms-offsite:', PRIVATE_MEDIA_DIR: join(r0, 'private'), DATA_DIR: join(r0, 'data'),
      FAKE_LEARN_COPY: '', FAKE_LSF_changed: '', FAKE_LEARN_SYNC_FAIL: '', ...env,
    },
  });
  const log = existsSync(join(r0, 'rclone.log')) ? readFileSync(join(r0, 'rclone.log'), 'utf8').trim().split('\n').filter(Boolean) : [];
  const calls = log.map((l) => l.replace(PFX, ''));
  return { ...r, out: `${r.stdout}${r.stderr}`, calls, learning, syncs: calls.filter((c) => c.includes(' ecms-offsite:learning/current ') && c.startsWith('sync ')), root: r0 };
}

const NIGHTS = Array.from({ length: 32 }, (_, i) => new Date(Date.now() - (i + 1) * 86_400_000).toISOString().slice(0, 10));

describe('deploy/ecms-backup.sh: the learning files on the disk (Phase 9, <private media root>/learning)', () => {
  it('no learning folder, or no file in it: `learning: none`, exit 0, nothing synced (the normal state)', () => {
    const cases: [string, ((learning: string) => void) | undefined][] = [
      ['no folder', undefined],
      ['an empty folder', (l) => mkdirSync(l, { recursive: true })],
      ['empty directories only (a PDF deleted)', (l) => mkdirSync(join(l, 'doc/t7/12'), { recursive: true })],
      ['an upload in progress only', inProgress],
    ];
    for (const [what, setup] of cases) {
      const r = run({}, setup);
      expect(r.status, `${what}\n${r.out}`).toBe(0);
      expect(r.out, what).toContain(`[ecms-backup] offsite: learning: none (${r.learning} holds no file); skipped`);
      expect(r.out, what).not.toContain('WARN');
      expect(r.syncs, what).toEqual([]);
      // the remote was asked whether it holds a copy (it holds none): never written to
      expect(r.calls.filter((c) => c.includes('learning/')), what).toEqual(['lsf -R --files-only ecms-offsite:learning/current']);
      expect(r.out, what).toContain('[ecms-backup] offsite ok db/daily/'); // the rest of the night as before
    }
  });

  it('the folder is <PRIVATE_MEDIA_DIR>/learning, else <DATA_DIR>/private-media/learning (as the API: learn-store.ts)', () => {
    const data = mkdtempSync(join(dir, 'data-'));
    put(join(data, 'private-media/learning'), PDF, '%PDF-1.7');
    const byData = run({ PRIVATE_MEDIA_DIR: '', DATA_DIR: data });
    expect(byData.status, byData.out).toBe(0);
    expect(byData.syncs.map((c) => c.split(' ')[1])).toEqual([join(data, 'private-media/learning')]);
    const priv = mkdtempSync(join(dir, 'priv-'));
    put(join(priv, 'learning'), PDF, '%PDF-1.7');
    const byPriv = run({ PRIVATE_MEDIA_DIR: `${priv}/`, DATA_DIR: data });
    expect(byPriv.syncs.map((c) => c.split(' ')[1])).toEqual([join(priv, 'learning')]);
    // a relative root (the API would resolve it against its own working directory): refused, never guessed
    const rel = run({ PRIVATE_MEDIA_DIR: 'var/private' });
    expect(rel.status).toBe(1);
    expect(rel.out).toContain('[ecms-backup] WARN: offsite: learning: var/private/learning is not an absolute path (DATA_DIR, PRIVATE_MEDIA_DIR); learning skipped');
    expect(rel.calls.filter((c) => c.includes('learning/'))).toEqual([]);
  });

  it('files there: mirrored into learning/current with the night\'s changes, uploads in progress left out, pruned like files/', () => {
    const r = run({ FAKE_LSF_changed: NIGHTS.join(' ') }, (l) => {
      put(l, PDF, '%PDF-1.7');
      put(l, SRC, 'video source');
      inProgress(l);
    });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('[ecms-backup] offsite ok learning');
    expect(r.syncs).toEqual([
      `sync ${r.learning} ecms-offsite:learning/current --exclude /.mpu/** --exclude *.tmp --backup-dir ecms-offsite:learning/changed/${DAY} --max-delete 1000`,
    ]);
    // 32 nights listed, the newest 30 kept (OFFSITE_DAILY_KEEP, the files' count), after the sync
    const purged = r.calls.filter((c) => c.startsWith('purge ecms-offsite:learning/changed/'));
    expect(purged).toEqual([`purge ecms-offsite:learning/changed/${NIGHTS[31]}`, `purge ecms-offsite:learning/changed/${NIGHTS[30]}`]);
    expect(r.calls.indexOf(r.syncs[0]!)).toBeLessThan(r.calls.indexOf(purged[0]!));
    expect(r.out).toContain(`[ecms-backup] offsite pruned ecms-offsite:learning/changed/${NIGHTS[31]}`);
    // the same keep count as the rest: OFFSITE_DAILY_KEEP=31 prunes one night
    const keep = run({ FAKE_LSF_changed: NIGHTS.join(' '), OFFSITE_DAILY_KEEP: '31' }, (l) => put(l, PDF, '%PDF'));
    expect(keep.calls.filter((c) => c.startsWith('purge ecms-offsite:learning/changed/'))).toEqual([`purge ecms-offsite:learning/changed/${NIGHTS[31]}`]);
  });

  it('the delete guard: at most OFFSITE_MAX_DELETE files a night leave learning/current; more stops the sync (WARN, exit 1, nothing pruned)', () => {
    const ok = run({ OFFSITE_MAX_DELETE: '250' }, (l) => put(l, PDF, '%PDF'));
    expect(ok.status, ok.out).toBe(0);
    expect(ok.syncs[0]).toMatch(/ --max-delete 250$/);
    const stopped = run({ OFFSITE_MAX_DELETE: '250', FAKE_LEARN_SYNC_FAIL: '1', FAKE_LSF_changed: NIGHTS.join(' ') }, (l) => put(l, PDF, '%PDF'));
    expect(stopped.status, stopped.out).toBe(1);
    expect(stopped.out).toContain(`[ecms-backup] WARN: offsite: syncing ${stopped.learning} failed (more than OFFSITE_MAX_DELETE=250 deletions stop it)`);
    expect(stopped.calls.some((c) => c.includes('learning/changed') && !c.startsWith('sync '))).toBe(false);
    expect(stopped.out).toContain('[ecms-backup] offsite ok db/daily/'); // the dumps still go
  });

  it('a folder that lists no file while learning/current holds a copy is never followed: the copy kept, exit 0', () => {
    const cases: [string, ((learning: string) => void) | undefined][] = [
      ['the folder gone', undefined],
      ['empty directories only', (l) => mkdirSync(join(l, 'doc/t7/12'), { recursive: true })],
      ['an upload in progress only (never an empty source)', inProgress],
    ];
    for (const [what, setup] of cases) {
      const r = run({ FAKE_LEARN_COPY: PDF }, setup);
      expect(r.status, `${what}\n${r.out}`).toBe(0);
      expect(r.out, what).toContain(`[ecms-backup] offsite: learning: ${r.learning} holds no file; learning skipped, learning/current keeps its copy (nothing deleted)`);
      expect(r.out, what).not.toContain('WARN');
      expect(r.out, what).not.toContain('learning: none');
      expect(r.calls.filter((c) => c.includes('learning/')), what).toEqual(['lsf -R --files-only ecms-offsite:learning/current']);
      expect(r.out, what).toContain('[ecms-backup] offsite ok db/daily/');
    }
  });

  it('without OFFSITE_REMOTE: nothing about learning (rclone never runs)', () => {
    const r = run({ OFFSITE_REMOTE: '' }, (l) => put(l, PDF, '%PDF'));
    expect(r.status, r.out).toBe(0);
    expect(r.calls).toEqual([]);
    expect(r.out).not.toContain('learning');
  });
});

function findRclone(): string | null {
  for (const c of [process.env['RCLONE_BIN'], join(ROOT, '.tmp/rclone-bin/rclone')]) if (c && existsSync(c)) return c;
  const which = spawnSync('bash', ['-c', 'command -v rclone'], { encoding: 'utf8' });
  return which.status === 0 ? which.stdout.trim() : null;
}
const RCLONE = findRclone();

/** path → sha256 of every file below `root` */
function tree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const abs = join(d, name);
      if (statSync(abs).isDirectory()) walk(abs);
      else out[relative(root, abs)] = createHash('sha256').update(readFileSync(abs)).digest('hex');
    }
  };
  if (existsSync(root)) walk(root);
  return out;
}

describe.skipIf(!RCLONE)('deploy/ecms-backup.sh: the learning files with a real rclone (local crypt remote)', () => {
  it('encrypted, without the uploads in progress; a deleted PDF kept a night; a mass delete stopped; a lost folder never followed; restored byte for byte', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecms-lbk-real-'));
    try {
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      script(join(bin, 'psql'), 'case "${@: -1}" in *to_regclass*) echo t ;; *"from tenants"*) ;; esac\n');
      script(join(bin, 'pg_dump'), 'while [ $# -gt 0 ]; do case $1 in -f) out=$2; shift ;; esac; shift; done\necho "PGDMP dump body" > "$out"\n');
      script(join(bin, 'rclone'), `exec '${RCLONE}' "$@"\n`);
      const remote = join(dir, 'remote');
      const data = join(dir, 'data');
      const learning = join(data, 'private-media/learning');
      put(learning, PDF, '%PDF-1.7 lesson one');
      put(learning, SRC, 'a video source');
      inProgress(learning);
      const obscured = spawnSync(RCLONE!, ['obscure', 'test-only'], { encoding: 'utf8' }).stdout.trim();
      writeFileSync(join(dir, 'rclone.conf'), `[plain]\ntype = local\n\n[ecms-offsite]\ntype = crypt\nremote = plain:${remote}\npassword = ${obscured}\n`);
      const env = {
        PATH: `${bin}:${process.env['PATH']}`, HOME: dir, BACKUP_ROOT: join(dir, 'backups'), PGPASSFILE: '/dev/null', DB_HOST: 'db.invalid',
        OFFSITE_REMOTE: 'ecms-offsite:', FILES_DIR: join(dir, 'no-files'), DATA_DIR: data, RCLONE_CONFIG: join(dir, 'rclone.conf'),
      };
      const backup = (extra: Record<string, string> = {}) => spawnSync('bash', [BACKUP], { encoding: 'utf8', env: { ...env, ...extra } });
      const rc = (...args: string[]) => spawnSync(RCLONE!, args, { encoding: 'utf8', env });
      const ls = (p: string) => rc('lsf', '-R', '--files-only', `ecms-offsite:${p}`).stdout.trim().split('\n').filter(Boolean).sort();

      const first = backup();
      expect(first.status, first.stdout + first.stderr).toBe(0);
      expect(first.stdout).toContain('[ecms-backup] offsite ok learning');
      expect(ls('learning/current')).toEqual([PDF, SRC].sort());
      expect(rc('cat', `ecms-offsite:learning/current/${PDF}`).stdout).toBe('%PDF-1.7 lesson one');
      // nothing readable on the remote itself
      expect(spawnSync('grep', ['-rl', 'lesson one', remote], { encoding: 'utf8' }).stdout).toBe('');
      expect(spawnSync('find', [remote, '-name', '*.pdf'], { encoding: 'utf8' }).stdout).toBe('');

      // a night later: the PDF deleted, its upload finished meanwhile (the parts gone, the key there)
      rmSync(join(learning, PDF));
      rmSync(join(learning, '.mpu'), { recursive: true });
      put(learning, 'doc/t7/14/x.pdf', '%PDF-1.7 lesson two');
      const second = backup();
      expect(second.status, second.stdout + second.stderr).toBe(0);
      expect(ls('learning/current')).toEqual(['doc/t7/14/x.pdf', SRC].sort());
      expect(rc('cat', `ecms-offsite:learning/changed/${DAY}/${PDF}`).stdout).toBe('%PDF-1.7 lesson one');

      // OPS.md §6.2's restore: rclone copy back — byte for byte what the box holds (the in-progress PUT aside)
      const restored = join(dir, 'restored');
      expect(rc('copy', 'ecms-offsite:learning/current', restored).status).toBe(0);
      const live = tree(learning);
      delete live['doc/t7/15/y.pdf.a1b2c3d4e5f6.tmp'];
      expect(tree(restored)).toEqual(live);

      // more deletions in one night than OFFSITE_MAX_DELETE: the sync stops, the run fails, the copy keeps the rest
      for (const n of ['c1', 'c2', 'c3']) put(learning, `doc/t7/16/${n}.pdf`, n);
      expect(backup().status).toBe(0);
      for (const n of ['c1', 'c2', 'c3']) rmSync(join(learning, `doc/t7/16/${n}.pdf`));
      const mass = backup({ OFFSITE_MAX_DELETE: '1' });
      expect(mass.status).toBe(1);
      expect(mass.stdout).toContain(`[ecms-backup] WARN: offsite: syncing ${learning} failed (more than OFFSITE_MAX_DELETE=1 deletions stop it)`);
      expect(ls('learning/current').filter((f) => f.startsWith('doc/t7/16/')).length).toBeGreaterThanOrEqual(2);

      // the folder lost (only an upload in progress left): never followed, the copy as it was
      const before = ls('learning/current');
      rmSync(learning, { recursive: true });
      inProgress(learning);
      const lost = backup();
      expect(lost.status).toBe(0);
      expect(lost.stdout).toContain(`[ecms-backup] offsite: learning: ${learning} holds no file; learning skipped, learning/current keeps its copy (nothing deleted)`);
      expect(ls('learning/current')).toEqual(before);

      // a fresh remote and no folder yet (the pilot before its first upload): `learning: none`, nothing written for it
      rmSync(learning, { recursive: true });
      writeFileSync(join(dir, 'fresh.conf'), `[plain]\ntype = local\n\n[ecms-offsite]\ntype = crypt\nremote = plain:${join(dir, 'fresh')}\npassword = ${obscured}\n`);
      const none = backup({ RCLONE_CONFIG: join(dir, 'fresh.conf') });
      expect(none.status, none.stdout + none.stderr).toBe(0);
      expect(none.stdout).toContain(`[ecms-backup] offsite: learning: none (${learning} holds no file); skipped`);
      const top = spawnSync(RCLONE!, ['--config', join(dir, 'fresh.conf'), 'lsf', 'ecms-offsite:'], { encoding: 'utf8' }).stdout.trim().split('\n').sort();
      expect(top).toEqual(['db/']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
