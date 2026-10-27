/**
 * Release 0 operations files (docs/OPS.md): deploy/api.env.example, deploy/ecms-backup.sh, scripts/dev/odoo-ecms.sh
 * and the release markers of scripts/release.sh. The shell scripts run for real with stand-ins on PATH for the
 * programs that would reach a server (psql, pg_dump, rclone) or a real Odoo (odoo-bin); with an rclone binary
 * (RCLONE_BIN, the pinned one in .tmp/rclone-bin/ or `rclone` on PATH) the off-site copy also runs against a local
 * `crypt` remote.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENV_KEYS } from '../../apps/api/src/config/env';

const ROOT = resolve(__dirname, '../..');
const BACKUP = join(ROOT, 'deploy/ecms-backup.sh');
const ODOO = join(ROOT, 'scripts/dev/odoo-ecms.sh');

function script(path: string, body: string): void {
  writeFileSync(path, `#!/usr/bin/env bash\n${body}`);
  chmodSync(path, 0o755);
}

describe('deploy/api.env.example', () => {
  const example = readFileSync(join(ROOT, 'deploy/api.env.example'), 'utf8');
  /** `KEY=` lines, set or commented out (`# KEY=`: optional, its default applies) */
  const listed = new Set([...example.matchAll(/^(?:# )?([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]!));

  it('lists every key config/env.ts reads, and ECMS_VERSION (auth/boot.controller.ts)', () => {
    expect(ENV_KEYS.length).toBeGreaterThan(20);
    for (const key of [...ENV_KEYS, 'ECMS_VERSION']) expect(listed.has(key), `${key}: add it to deploy/api.env.example (as \`# ${key}=\` when optional)`).toBe(true);
    for (const key of listed) expect([...ENV_KEYS, 'ECMS_VERSION'] as string[], `${key} is not read by the API`).toContain(key);
  });

  it('holds placeholders, never a secret value', () => {
    expect(example).toMatch(/^DB_PASSWORD=<secret>$/m);
    expect(example).toMatch(/^JWT_SECRET=<64 hex>$/m);
    expect(example).toMatch(/^ECMS_SECRET_KEY=<base64 of 32 bytes>$/m);
    expect(example).toMatch(/^# ECMS_SECRET_KEYS_OLD=</m);
    // the tests-only LMS timings stay commented out: never in production
    expect(example).toMatch(/^# LMS_OFF_GRACE_SEC=/m);
    expect(example).toMatch(/^# LMS_SWEEP_MS=/m);
  });
});

describe('scripts/release.sh: release markers in VERSION', () => {
  it('writes the commit on line 1 and markers= with admin-base-capable', () => {
    const release = readFileSync(join(ROOT, 'scripts/release.sh'), 'utf8');
    expect(release).toMatch(/^MARKERS=\((?:.* )?admin-base-capable(?: .*)?\)$/m);
    expect(release).toContain('{ git rev-parse --short HEAD; echo "markers=${MARKERS[*]}"; } > .deploy/VERSION');
    // what later tooling greps for
    const version = 'ac28ce9\nmarkers=admin-base-capable\n';
    expect(/^markers=(.* )?admin-base-capable( |$)/m.test(version)).toBe(true);
    expect(/^markers=(.* )?admin-base-capable( |$)/m.test('ac28ce9\n')).toBe(false);
  });
});

describe('deploy/ecms-backup.sh', () => {
  let dir = '';
  let bin = '';
  const DAY = new Date().toISOString().slice(0, 10);

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ecms-backup-'));
    bin = join(dir, 'bin');
    mkdirSync(bin);
    // psql: the tenant list (FAKE_LIST_FAIL=1: that query fails), the "does it still exist" check; every query is logged
    script(join(bin, 'psql'), `sql=\${@: -1}
tr '\\n' ' ' <<< "$sql" >> "$FAKE_LOG/psql.sql"; echo >> "$FAKE_LOG/psql.sql"
case "$sql" in
  *to_regclass*) echo t ;;
  *"from tenants"*) [ "$FAKE_LIST_FAIL" = 1 ] && { echo 'ERROR: canceling statement due to statement timeout' >&2; exit 1; }; printf '%s\\n' $FAKE_TENANTS ;;
  *"datname = '"*) db=\${sql#*datname = \\'}; db=\${db%%\\'*}; [[ " $FAKE_GONE " == *" $db "* ]] && echo f || echo t ;;
esac
`);
    // mountpoint: FAKE_MOUNTED=1 says yes
    script(join(bin, 'mountpoint'), '[ "$FAKE_MOUNTED" = 1 ]\n');
    // pg_dump: fails for FAKE_FAIL, else writes a small dump
    script(join(bin, 'pg_dump'), `while [ $# -gt 0 ]; do case $1 in -d) conn=$2; shift ;; -f) out=$2; shift ;; esac; shift; done
db=\${conn##*dbname=}
[[ " $FAKE_FAIL " == *" $db "* ]] && { echo "pg_dump: error: connection to $db failed" >&2; exit 1; }
echo "dump of $db" > "$out"
`);
    // rclone: logged; `listremotes --long` says ecms-offsite is of type FAKE_REMOTE_TYPE (crypt); `lsf --dirs-only` lists
    // FAKE_LSF_<daily|monthly|changed> (space-separated names)
    script(join(bin, 'rclone'), `echo "$*" >> "$FAKE_LOG/rclone.log"
args=" $* "
if [[ $args == *" listremotes --long "* ]]; then
  printf '%-14s %-6s\\n' plain: local ecms-offsite: "\${FAKE_REMOTE_TYPE:-crypt}"
elif [[ $args == *" lsf --dirs-only "* ]]; then
  case "$args" in
    *db/daily*) printf '%s/\\n' $FAKE_LSF_daily ;;
    *db/monthly*) printf '%s/\\n' $FAKE_LSF_monthly ;;
    *files/changed*) printf '%s/\\n' $FAKE_LSF_changed ;;
  esac
fi
exit 0
`);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function run(env: Record<string, string>, opts: { withRclone?: boolean } = {}) {
    const run = mkdtempSync(join(dir, 'run-'));
    mkdirSync(join(run, 'backups'));
    const path = opts.withRclone === false ? `${bin}-norclone:${process.env['PATH']}` : `${bin}:${process.env['PATH']}`;
    if (opts.withRclone === false && !existsSync(`${bin}-norclone`)) {
      mkdirSync(`${bin}-norclone`);
      for (const f of ['psql', 'pg_dump']) writeFileSync(join(`${bin}-norclone`, f), readFileSync(join(bin, f)), { mode: 0o755 });
    }
    const r = spawnSync('bash', [BACKUP], {
      encoding: 'utf8',
      env: {
        PATH: path, HOME: run, FAKE_LOG: run, BACKUP_ROOT: join(run, 'backups'), DB_HOST: 'db.invalid', PGPASSFILE: '/dev/null',
        FAKE_TENANTS: '', FAKE_FAIL: '', FAKE_GONE: '', FAKE_LIST_FAIL: '', FAKE_MOUNTED: '', FAKE_LSF_daily: '', FAKE_LSF_monthly: '', FAKE_LSF_changed: '',
        ...env,
      },
    });
    const read = (f: string) => (existsSync(join(run, f)) ? readFileSync(join(run, f), 'utf8') : '');
    const dumps = existsSync(join(run, 'backups', DAY)) ? readdirSync(join(run, 'backups', DAY)).sort() : [];
    return { ...r, run, dumps, sql: read('psql.sql'), rclone: read('rclone.log').trim().split('\n').filter(Boolean) };
  }

  it('lists every center but the archived ones and those being reset, and only when its database exists', () => {
    const r = run({ FAKE_TENANTS: 'ecms_t_a ecms_t_b' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const list = r.sql.split('\n').find((q) => q.includes('from tenants'))!;
    expect(list.replace(/\s+/g, ' ').trim()).toBe(
      "select db_name from tenants where status not in ('archived', 'resetting') and exists (select 1 from pg_database where datname = tenants.db_name) order by 1",
    );
    expect(r.dumps).toEqual(['ecms_platform.dump', 'ecms_t_a.dump', 'ecms_t_b.dump']);
  });

  it('a center whose dump fails: a WARN, the others are still dumped, exit 1', () => {
    const r = run({ FAKE_TENANTS: 'ecms_t_a ecms_t_bad ecms_t_c', FAKE_FAIL: 'ecms_t_bad' });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('[ecms-backup] WARN: pg_dump failed for ecms_t_bad; continuing');
    expect(r.dumps).toEqual(['ecms_platform.dump', 'ecms_t_a.dump', 'ecms_t_c.dump']);
    expect(r.dumps.some((f) => f.endsWith('.tmp'))).toBe(false);
  });

  it('a center dropped since the list (a failed one cleaned up): skipped with a WARN, not a failure', () => {
    const r = run({ FAKE_TENANTS: 'ecms_t_a ecms_t_gone', FAKE_FAIL: 'ecms_t_gone', FAKE_GONE: 'ecms_t_gone' });
    expect(r.status, r.stdout).toBe(0);
    expect(r.stdout).toContain('[ecms-backup] WARN: ecms_t_gone no longer exists; skipped');
    expect(r.dumps).toEqual(['ecms_platform.dump', 'ecms_t_a.dump']);
  });

  it('the list of centers cannot be read: the platform DB is still dumped, and the run fails (no center was backed up)', () => {
    const r = run({ FAKE_TENANTS: 'ecms_t_a', FAKE_LIST_FAIL: '1' });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('[ecms-backup] WARN: could not list tenants; backing up platform DB only');
    expect(r.dumps).toEqual(['ecms_platform.dump']);
  });

  it('the platform DB failing is a failure; a suspicious name is never dumped', () => {
    const r = run({ FAKE_TENANTS: "ecms_t_a ecms_t_x;drop", FAKE_FAIL: 'ecms_platform' });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('[ecms-backup] FAILED ecms_platform');
    expect(r.stdout).toContain('skipping suspicious db name: ecms_t_x;drop');
    expect(r.dumps).toEqual(['ecms_t_a.dump']);
  });

  it('keeps the local retention: dated directories older than RETENTION_DAYS go', () => {
    const r0 = mkdtempSync(join(dir, 'keep-'));
    const old = join(r0, '2020-01-01');
    const recent = join(r0, '2099-01-01');
    for (const d of [old, recent]) mkdirSync(d);
    const t = new Date('2020-01-01T00:00:00Z');
    utimesSync(old, t, t);
    const r = run({ BACKUP_ROOT: r0 });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`[ecms-backup] pruned ${old}`);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(recent)).toBe(true);
  });

  it('off-site: nothing without OFFSITE_REMOTE (rclone never runs)', () => {
    const r = run({ FAKE_TENANTS: 'ecms_t_a' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('[ecms-backup] offsite: OFFSITE_REMOTE not set; skipped');
    expect(r.rclone).toEqual([]);
  });

  it('off-site: OFFSITE_REMOTE set but no rclone → a WARN and exit 1 (a misconfiguration must show)', () => {
    const r = run({ OFFSITE_REMOTE: 'ecms-offsite:' }, { withRclone: false });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('WARN: offsite: OFFSITE_REMOTE is set but rclone is not installed; skipped');
  });

  it('off-site: a remote that is not `crypt` gets nothing (the dumps would leave the box in clear), exit 1', () => {
    const files = mkdtempSync(join(dir, 'files-'));
    writeFileSync(join(files, 'a.png'), 'x');
    for (const [remote, type] of [['ecms-offsite:', 's3'], ['spaces:bucket/ecms', 'crypt']] as const) {
      const r = run({ OFFSITE_REMOTE: remote, FAKE_REMOTE_TYPE: type, FILES_DIR: files });
      expect(r.status, remote).toBe(1);
      const name = remote.split(':')[0]!;
      expect(r.stdout).toContain(`WARN: offsite: '${name}' is not an rclone crypt remote (type '${name === 'ecms-offsite' ? 's3' : 'none'}'); nothing copied`);
      expect(r.rclone.map((c) => c.replace('--transfers 2 --checkers 4 --log-level NOTICE ', ''))).toEqual(['listremotes --long']);
      expect(r.dumps).toContain('ecms_platform.dump'); // the local dumps are made all the same
    }
  });

  it('off-site files: never mirrored from an unmounted volume (FILES_VOLUME=1) or a directory without a file', () => {
    const files = mkdtempSync(join(dir, 'files-'));
    mkdirSync(join(files, 'logos'));
    const empty = run({ OFFSITE_REMOTE: 'ecms-offsite:', FILES_DIR: files });
    expect(empty.status, empty.stdout).toBe(0);
    expect(empty.stdout).toContain(`[ecms-backup] offsite: ${files} holds no file; files skipped (the copy is kept as it is)`);
    expect(empty.rclone.some((c) => c.includes(' sync '))).toBe(false);
    writeFileSync(join(files, 'logos/a.png'), 'x');
    const unmounted = run({ OFFSITE_REMOTE: 'ecms-offsite:', FILES_DIR: files, FILES_VOLUME: '1' });
    expect(unmounted.status).toBe(1);
    expect(unmounted.stdout).toContain(`WARN: offsite: ${files} should be a mounted volume (FILES_VOLUME=1) and is not; files skipped`);
    expect(unmounted.rclone.some((c) => c.includes(' sync '))).toBe(false);
    expect(unmounted.stdout).toContain('[ecms-backup] offsite ok db/daily/'); // the dumps still go
    const mounted = run({ OFFSITE_REMOTE: 'ecms-offsite:', FILES_DIR: files, FILES_VOLUME: '1', FAKE_MOUNTED: '1' });
    expect(mounted.status, mounted.stdout).toBe(0);
    expect(mounted.stdout).toContain('[ecms-backup] offsite ok files');
  });

  it('off-site: tonight to db/daily, the month\'s first night to db/monthly, files mirrored with their history, pruned', () => {
    const files = mkdtempSync(join(dir, 'files-'));
    writeFileSync(join(files, 'a.png'), 'x');
    const daily = Array.from({ length: 32 }, (_, i) => `2026-08-${String(i + 1).padStart(2, '0')}`).slice(0, 31).concat('2026-09-01');
    const monthly = Array.from({ length: 13 }, (_, i) => `${2025 + Math.floor((i + 8) / 12)}-${String(((i + 8) % 12) + 1).padStart(2, '0')}`);
    const r = run({
      OFFSITE_REMOTE: 'ecms-offsite:backups/', FILES_DIR: files,
      FAKE_LSF_daily: daily.join(' '), FAKE_LSF_monthly: monthly.join(' '), FAKE_LSF_changed: '2026-09-01 2026-09-02',
    });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const dest = join(r.run, 'backups', DAY);
    const calls = r.rclone.map((c) => c.replace('--transfers 2 --checkers 4 --log-level NOTICE ', ''));
    expect(calls).toContain(`copy ${dest} ecms-offsite:backups/db/daily/${DAY}`);
    expect(calls).toContain(`lsf ecms-offsite:backups/db/monthly/${DAY.slice(0, 7)}`);
    expect(calls).toContain(`copy ${dest} ecms-offsite:backups/db/monthly/${DAY.slice(0, 7)}`);
    expect(calls).toContain(`sync ${files} ecms-offsite:backups/files/current --backup-dir ecms-offsite:backups/files/changed/${DAY} --max-delete 1000`);
    // 32 dailies → the 2 oldest go; 13 monthlies → the oldest goes; 2 history days are kept
    expect(calls.filter((c) => c.startsWith('purge '))).toEqual([
      'purge ecms-offsite:backups/db/daily/2026-08-01', 'purge ecms-offsite:backups/db/daily/2026-08-02', `purge ecms-offsite:backups/db/monthly/${monthly[0]}`,
    ]);
    expect(r.stdout).toContain('[ecms-backup] offsite ok files');
  });

  it('off-site: a keep count that is not a positive number prunes nothing', () => {
    const r = run({ OFFSITE_REMOTE: 'ecms-offsite:', OFFSITE_DAILY_KEEP: '0', FAKE_LSF_daily: '2026-08-01 2026-08-02' });
    expect(r.stdout).toContain("WARN: offsite: keep count '0' is not a positive number; nothing pruned");
    expect(r.rclone.some((c) => c.includes('purge'))).toBe(false);
  });
});

function findRclone(): string | null {
  for (const c of [process.env['RCLONE_BIN'], join(ROOT, '.tmp/rclone-bin/rclone')]) if (c && existsSync(c)) return c;
  const which = spawnSync('bash', ['-c', 'command -v rclone'], { encoding: 'utf8' });
  return which.status === 0 ? which.stdout.trim() : null;
}
const RCLONE = findRclone();

describe.skipIf(!RCLONE)('deploy/ecms-backup.sh off-site copy with a real rclone (local crypt remote)', () => {
  it('encrypted copies, monthly once, the history of a deleted file, and a dump that comes back intact', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecms-offsite-'));
    try {
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      script(join(bin, 'psql'), 'case "${@: -1}" in *to_regclass*) echo t ;; *"from tenants"*) echo ecms_t_a ;; esac\n');
      script(join(bin, 'pg_dump'), 'while [ $# -gt 0 ]; do case $1 in -f) out=$2; shift ;; esac; shift; done\necho "PGDMP dump body" > "$out"\n');
      script(join(bin, 'rclone'), `exec '${RCLONE}' "$@"\n`);
      const remote = join(dir, 'remote');
      const files = join(dir, 'files');
      mkdirSync(join(files, 'logos'), { recursive: true });
      writeFileSync(join(files, 'logos/a.png'), 'logo-1');
      writeFileSync(join(files, 'b.pdf'), 'pdf');
      const obscured = spawnSync(RCLONE!, ['obscure', 'test-only'], { encoding: 'utf8' }).stdout.trim();
      writeFileSync(join(dir, 'rclone.conf'), `[plain]\ntype = local\n\n[ecms-offsite]\ntype = crypt\nremote = plain:${remote}\npassword = ${obscured}\n`);
      const env = {
        PATH: `${bin}:${process.env['PATH']}`, HOME: dir, BACKUP_ROOT: join(dir, 'backups'), PGPASSFILE: '/dev/null', DB_HOST: 'db.invalid',
        OFFSITE_REMOTE: 'ecms-offsite:', FILES_DIR: files, RCLONE_CONFIG: join(dir, 'rclone.conf'),
      };
      const backup = (extra: Record<string, string> = {}) => spawnSync('bash', [BACKUP], { encoding: 'utf8', env: { ...env, ...extra } });
      const ls = (p: string) => spawnSync(RCLONE!, ['lsf', '-R', `ecms-offsite:${p}`], { encoding: 'utf8', env }).stdout.trim().split('\n').filter(Boolean).sort();
      const day = new Date().toISOString().slice(0, 10);

      const first = backup();
      expect(first.status, first.stdout + first.stderr).toBe(0);
      expect(first.stdout).toContain(`offsite ok db/monthly/${day.slice(0, 7)}`);
      expect(ls(`db/daily/${day}`)).toEqual(['ecms_platform.dump', 'ecms_t_a.dump']);
      expect(ls('files/current')).toEqual(['b.pdf', 'logos/', 'logos/a.png']);
      // nothing readable on the remote itself: names and contents are encrypted
      const raw = spawnSync('grep', ['-rl', 'PGDMP', remote], { encoding: 'utf8' }).stdout;
      expect(raw).toBe('');
      expect(spawnSync('find', [remote, '-name', '*.dump'], { encoding: 'utf8' }).stdout).toBe('');

      rmSync(join(files, 'b.pdf'));
      writeFileSync(join(files, 'logos/a.png'), 'logo-2');
      const second = backup();
      expect(second.status, second.stdout + second.stderr).toBe(0);
      expect(second.stdout).not.toContain('offsite ok db/monthly'); // the month has its copy already
      expect(ls('files/current')).toEqual(['logos/', 'logos/a.png']);
      expect(ls(`files/changed/${day}`)).toEqual(['b.pdf', 'logos/', 'logos/a.png']);
      const old = spawnSync(RCLONE!, ['cat', `ecms-offsite:files/changed/${day}/logos/a.png`], { encoding: 'utf8', env }).stdout;
      expect(old).toBe('logo-1');
      // the restore drill's first step: the dump comes back byte for byte
      const back = spawnSync(RCLONE!, ['cat', `ecms-offsite:db/daily/${day}/ecms_t_a.dump`], { env }).stdout;
      const local = readFileSync(join(dir, 'backups', day, 'ecms_t_a.dump'));
      expect(createHash('sha256').update(back).digest('hex')).toBe(createHash('sha256').update(local).digest('hex'));

      // the plain (unencrypted) remote is refused: nothing written there
      const plain = backup({ OFFSITE_REMOTE: `plain:${join(dir, 'clear')}` });
      expect(plain.status).toBe(1);
      expect(plain.stdout).toContain("WARN: offsite: 'plain' is not an rclone crypt remote (type 'local'); nothing copied");
      expect(existsSync(join(dir, 'clear'))).toBe(false);

      // more deletions in one night than OFFSITE_MAX_DELETE: the sync stops, the run fails, the mirror keeps the rest
      for (const f of ['c1', 'c2', 'c3']) writeFileSync(join(files, f), f);
      expect(backup().status).toBe(0);
      for (const f of ['c1', 'c2', 'c3']) rmSync(join(files, f));
      const mass = backup({ OFFSITE_MAX_DELETE: '1' });
      expect(mass.status).toBe(1);
      expect(mass.stdout).toContain('WARN: offsite: syncing');
      expect(ls('files/current').filter((f) => f.startsWith('c')).length).toBeGreaterThanOrEqual(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('scripts/dev/odoo-ecms.sh', () => {
  let dir = '';
  let home = '';
  let stale = '';
  let conf = '';
  const SECRET = 'S3cr3t-never-printed';

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ecms-odoo-'));
    home = join(dir, 'odoo19');
    stale = join(dir, 'odoo19-old'); // the conf's root, which does not exist
    for (const d of ['odoo/addons', 'odoo/odoo/addons', 'extra/a', 'extra/b', 'extra/commented']) mkdirSync(join(home, d), { recursive: true });
    // odoo-bin stand-in: prints what it was given
    writeFileSync(join(home, 'odoo/odoo-bin'), '#!/usr/bin/env python3\nimport json, os, sys\nprint(json.dumps({"argv": sys.argv[1:], "cwd": os.getcwd()}))\n');
    conf = join(home, 'odoo/odoo-server.conf');
    writeFileSync(conf, [
      '[options]',
      `addons_path =   ${stale}/odoo/addons,`,
      `                ${stale}/odoo/odoo/addons,`,
      `                ${home}/extra/a,`,
      `#                 ${home}/extra/commented,`,
      `                ${home}/missing,`,
      `                ${stale}/extra/b,`,
      `                ${home}/extra/a`,
      `admin_passwd = ${SECRET}`,
      'http_port = 8018',
      '',
    ].join('\n'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const odoo = (...args: string[]) =>
    spawnSync('bash', [ODOO, ...args], { encoding: 'utf8', env: { ...process.env, ODOO_HOME: home, ODOO_CONF: conf, ODOO_STALE_ROOT: stale } });
  const ran = (r: ReturnType<typeof odoo>) => JSON.parse(r.stdout) as { argv: string[]; cwd: string };

  it('builds the addons path from the conf: the stale root moved, core first, commented and missing dirs dropped', () => {
    const r = odoo('--print-addons-path');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim().split('\n')).toEqual([
      join(home, 'odoo/addons'), join(home, 'odoo/odoo/addons'), join(home, 'extra/a'), join(home, 'extra/b'),
    ]);
  });

  it('runs odoo-bin with the conf, that path and --http-port=8017, passing every argument through', () => {
    const before = createHash('sha256').update(readFileSync(conf)).digest('hex');
    const r = odoo('-d', 'finance199', '-i', 'mf_ecms_billing_api,payment_demo', '--test-enable', '--stop-after-init');
    expect(r.status, r.stderr).toBe(0);
    const { argv, cwd } = ran(r);
    expect(cwd).toBe(join(home, 'odoo'));
    expect(argv).toEqual([
      '-c', conf, `--addons-path=${[join(home, 'odoo/addons'), join(home, 'odoo/odoo/addons'), join(home, 'extra/a'), join(home, 'extra/b')].join(',')}`,
      '--http-port=8017', '--db-filter=^finance199$', '-d', 'finance199', '-i', 'mf_ecms_billing_api,payment_demo', '--test-enable', '--stop-after-init',
    ]);
    // the conf is never edited, its secrets never printed
    expect(createHash('sha256').update(readFileSync(conf)).digest('hex')).toBe(before);
    expect(r.stdout + r.stderr).not.toContain(SECRET);
  });

  it('pins --db-filter to the -d database (the conf\'s filter is finance199: a test run elsewhere would be served by it); the caller\'s filter wins', () => {
    const filters = (...args: string[]) => ran(odoo(...args)).argv.filter((a) => a.startsWith('--db-filter'));
    expect(filters('-d', 'ecms_o2_dev', '--stop-after-init')).toEqual(['--db-filter=^ecms_o2_dev$']);
    expect(filters('--database=ecms_x', '--stop-after-init')).toEqual(['--db-filter=^ecms_x$']);
    expect(filters('--database', 'ecms_y')).toEqual(['--db-filter=^ecms_y$']);
    expect(filters('-decms_z')).toEqual(['--db-filter=^ecms_z$']);
    expect(filters('-d', 'ecms_x', '--db-filter=^mine$')).toEqual(['--db-filter=^mine$']);
    expect(filters('--stop-after-init')).toEqual([]); // no -d: the conf's own filter
  });

  it('the caller\'s port replaces the default; 8018 (the developer\'s server) is refused', () => {
    expect(ran(odoo('--http-port=8020', '-d', 'x')).argv.filter((a) => a.startsWith('--http-port'))).toEqual(['--http-port=8020']);
    expect(ran(odoo('-p', '8021')).argv).not.toContain('--http-port=8017');
    for (const args of [['--http-port=8018'], ['--http-port', '8018'], ['-p', '8018']]) {
      const r = odoo(...args);
      expect(r.status, args.join(' ')).toBe(2);
      expect(r.stderr).toContain('8018');
      expect(r.stdout).toBe(''); // odoo-bin never ran
    }
  });

  it('-s / --save (Odoo would rewrite the conf) are refused; odoo-bin never runs', () => {
    for (const flag of ['-s', '--save']) {
      const r = odoo('-d', 'x', flag, '--stop-after-init');
      expect(r.status, flag).toBe(2);
      expect(r.stderr).toContain(`${flag} would rewrite`);
      expect(r.stdout).toBe('');
    }
  });

  it('is executable in a fresh checkout (git mode 100755), as docs/OPS.md calls it', () => {
    const mode = spawnSync('git', ['-c', 'safe.directory=*', 'ls-files', '-s', 'scripts/dev/odoo-ecms.sh', 'scripts/deploy-caddy.sh'], { cwd: ROOT, encoding: 'utf8' }).stdout;
    expect(mode.trim().split('\n').map((l) => l.split(' ')[0])).toEqual(['100755', '100755']);
  });

  it('a conf it cannot parse: an error that never quotes the file', () => {
    const bad = join(dir, 'bad.conf');
    writeFileSync(bad, `admin_passwd = ${SECRET}\n[options]\naddons_path = /x\n`);
    const r = spawnSync('bash', [ODOO, '--print-addons-path'], { encoding: 'utf8', env: { ...process.env, ODOO_HOME: home, ODOO_CONF: bad } });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('cannot parse addons_path');
    expect(r.stdout + r.stderr).not.toContain(SECRET);
  });
});
