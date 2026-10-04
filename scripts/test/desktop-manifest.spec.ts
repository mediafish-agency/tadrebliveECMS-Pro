import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// the publish script is plain ESM (JSDoc-typed); the web parser is the other side of the manifest contract
import { buildManifest, classifyInstaller, parseSha256Sums, publishedUrl, releaseStamp, sha256SumsText } from '../desktop-manifest.mjs';
import { parseManifest } from '../../apps/web/src/app/features/download/desktop-manifest';

const ROOT = resolve(__dirname, '../..');
const PUBLISH = join(ROOT, 'scripts/publish-desktop.sh');

/** The bundles collected in dist-desktop/ for 0.1.0 (Tauri names, with spaces). */
const BUNDLES = [
  'ECMS Pro_0.1.0_x64-setup.exe',
  'ECMS Pro_0.1.0_x64_en-US.msi',
  'ECMS Pro_0.1.0_universal.dmg',
  'ECMS Pro_0.1.0_amd64.deb',
  'ECMS Pro_0.1.0_amd64.AppImage',
];
const hashed = (names: string[]) =>
  names.map((n, i) => ({ ...classifyInstaller(n), bytes: 1000 * (i + 1), sha256: String(i).repeat(64) }));

describe('classifyInstaller', () => {
  it('maps every Tauri bundle to an ASCII-safe published name', () => {
    expect(BUNDLES.map((n) => classifyInstaller(n)?.name)).toEqual([
      'ecms-pro-0.1.0-x64-setup.exe',
      'ecms-pro-0.1.0-x64.msi',
      'ecms-pro-0.1.0-universal.dmg',
      'ecms-pro-0.1.0-amd64.deb',
      'ecms-pro-0.1.0-amd64.AppImage',
    ]);
    expect(BUNDLES.map((n) => [classifyInstaller(n)?.os, classifyInstaller(n)?.kind])).toEqual([
      ['windows', 'exe'], ['windows', 'msi'], ['macos', 'dmg'], ['linux', 'deb'], ['linux', 'appimage'],
    ]);
  });

  it('keeps pre-release versions and other architectures', () => {
    expect(classifyInstaller('ECMS Pro_0.2.0-beta.1_aarch64.dmg')).toMatchObject({ version: '0.2.0-beta.1', arch: 'aarch64', name: 'ecms-pro-0.2.0-beta.1-aarch64.dmg' });
    expect(classifyInstaller('ECMS Pro_1.0.0_x64_ar-EG.msi')?.name).toBe('ecms-pro-1.0.0-x64.msi');
  });

  it('ignores files that are not installer bundles', () => {
    for (const n of ['SHA256SUMS', 'ECMS Pro_0.1.0_x64-setup.exe.sig', 'notes.txt', 'ECMS Pro_x64.msi', 'ECMS Pro_0.1.0_x64.rpm']) {
      expect(classifyInstaller(n), n).toBeNull();
    }
  });
});

describe('buildManifest', () => {
  it('builds the manifest the /download page reads (round trip through the web parser)', () => {
    const manifest = buildManifest(hashed([...BUNDLES].reverse()), { publishedAt: '2026-10-04T19:12:00.000Z' });
    expect(manifest.version).toBe('0.1.0');
    expect(manifest.files.map((f: { kind: string }) => f.kind)).toEqual(['exe', 'msi', 'dmg', 'deb', 'appimage']);
    expect(manifest.files[0]).toEqual({
      os: 'windows', kind: 'exe', arch: 'x64', name: 'ecms-pro-0.1.0-x64-setup.exe',
      url: '/downloads/ecms-pro-0.1.0-x64-setup.exe', bytes: 5000, sha256: '4'.repeat(64),
    });
    const parsed = parseManifest(JSON.parse(JSON.stringify(manifest)));
    expect(parsed).toEqual(manifest);
  });

  it('refuses mixed versions, name clashes and empty folders', () => {
    expect(() => buildManifest(hashed(['ECMS Pro_0.1.0_x64-setup.exe', 'ECMS Pro_0.2.0_universal.dmg']))).toThrow(/different versions/);
    expect(() => buildManifest(hashed(['ECMS Pro_0.1.0_x64_en-US.msi', 'ECMS Pro_0.1.0_x64_ar-EG.msi']))).toThrow(/published as/);
    expect(() => buildManifest([])).toThrow(/no installers/);
  });

  it('URL-encodes published names', () => {
    expect(publishedUrl('ecms-pro-0.1.0-x64-setup.exe')).toBe('/downloads/ecms-pro-0.1.0-x64-setup.exe');
    expect(publishedUrl('a b+c.exe')).toBe('/downloads/a%20b%2Bc.exe');
  });
});

describe('SHA256SUMS', () => {
  it('parses sha256sum output (text and binary mode, names with spaces)', () => {
    const sums = parseSha256Sums(`${'A'.repeat(64)}  ECMS Pro_0.1.0_amd64.deb\n${'b'.repeat(64)} *ECMS Pro_0.1.0_x64-setup.exe\r\njunk\n`);
    expect(sums.get('ECMS Pro_0.1.0_amd64.deb')).toBe('a'.repeat(64));
    expect(sums.get('ECMS Pro_0.1.0_x64-setup.exe')).toBe('b'.repeat(64));
    expect(sums.size).toBe(2);
  });

  it('writes the published names, checkable with `sha256sum -c`', () => {
    const manifest = buildManifest(hashed(BUNDLES.slice(0, 2)), { publishedAt: '2026-10-04T00:00:00Z' });
    expect(sha256SumsText(manifest)).toBe(`${'0'.repeat(64)}  ecms-pro-0.1.0-x64-setup.exe\n${'1'.repeat(64)}  ecms-pro-0.1.0-x64.msi\n`);
  });
});

describe('releaseStamp', () => {
  it('names the release a manifest announces', () => {
    const manifest = buildManifest(hashed(BUNDLES.slice(0, 1)), { publishedAt: '2026-10-04T19:12:00.000Z' });
    expect(releaseStamp(JSON.stringify(manifest))).toBe('0.1.0 2026-10-04T19:12:00.000Z');
  });

  it('is null for anything that is not a manifest', () => {
    for (const text of ['', '<!doctype html><html></html>', '{"version":"0.1.0"', 'null', '[]', '{"version":"0.1.0"}', '{"version":"","publishedAt":"x"}', '{"version":"0 1","publishedAt":"x"}']) {
      expect(releaseStamp(text), text).toBeNull();
    }
  });
});

describe('publish-desktop.sh', () => {
  it('is executable in git', () => {
    const entry = execFileSync('git', ['ls-files', '-s', 'scripts/publish-desktop.sh'], { cwd: ROOT, encoding: 'utf8' });
    expect(entry).toMatch(/^100755 /);
  });

  /**
   * `--yes` against stand-ins for rsync and curl. The rsync stand-in logs its arguments and uploads nothing, unless
   * $REAL_RSYNC is set: then it runs the real rsync with «nobody@publish.invalid:<path>» as a local <path> (no ssh).
   * The curl stand-in answers $FAKE_LIVE, or fails when it is unset.
   */
  describe.skipIf(process.platform === 'win32')('after the upload', () => {
    const PUBLISHED_AT = '2026-10-04T19:12:00.000Z';
    const REAL_RSYNC = spawnSync('sh', ['-c', 'command -v rsync'], { encoding: 'utf8' }).stdout.trim();
    let dir: string;
    let src: string;
    let stage: string;
    let bin: string;

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'ecms-publish-'));
      src = join(dir, 'src');
      stage = join(dir, 'stage');
      bin = join(dir, 'bin');
      for (const d of [src, bin]) mkdirSync(d);
      writeFileSync(join(src, 'ECMS Pro_0.1.0_x64-setup.exe'), 'exe');
      writeFileSync(join(src, 'ECMS Pro_0.1.0_amd64.AppImage'), 'appimage');
      writeFileSync(
        join(bin, 'rsync'),
        [
          '#!/bin/sh',
          'echo "rsync $*" >>"$FAKE_LOG"',
          '[ -n "$REAL_RSYNC" ] || exit 0',
          // something lands in the staging folder after the script checked it (the filters must keep it off the server)
          'if [ -n "$FAKE_LATE" ] && [ ! -e "$FAKE_LATE/leak.txt" ]; then echo secret >"$FAKE_LATE/leak.txt"; mkdir -p "$FAKE_LATE/ecms-pro-dir"; echo x >"$FAKE_LATE/ecms-pro-dir/inner"; fi',
          'for a do',
          '  shift',
          '  case $a in --rsync-path=*) ;; nobody@publish.invalid:*) set -- "$@" "${a#nobody@publish.invalid:}" ;; *) set -- "$@" "$a" ;; esac',
          'done',
          'exec "$REAL_RSYNC" "$@"',
          '',
        ].join('\n'),
      );
      writeFileSync(join(bin, 'curl'), '#!/bin/sh\n[ -n "$FAKE_LIVE" ] || { echo "curl: (22) 404" >&2; exit 22; }\ncat "$FAKE_LIVE"\n');
      chmodSync(join(bin, 'rsync'), 0o755);
      chmodSync(join(bin, 'curl'), 0o755);
    });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    const run = (args: string[], env: Record<string, string>) =>
      spawnSync('bash', [PUBLISH, src, ...args], {
        cwd: ROOT,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${bin}:${process.env['PATH']}`,
          STAGE_DIR: stage,
          DEPLOY_HOST: 'nobody@publish.invalid',
          PUBLIC_URL: 'https://publish.invalid',
          FAKE_LOG: join(dir, 'rsync.log'),
          REAL_RSYNC: '',
          FAKE_LIVE: '',
          FAKE_LATE: '',
          ...env,
        },
      });
    const publish = (live: string | null) => {
      let liveFile = '';
      if (live !== null) {
        liveFile = join(dir, 'live.json');
        writeFileSync(liveFile, live);
      }
      return run(['--yes', '--published-at', PUBLISHED_AT], { FAKE_LIVE: liveFile });
    };
    const staged = () => readFileSync(join(stage, 'manifest.json'), 'utf8');

    it('succeeds when the live manifest is the one just staged', () => {
      publish(null); // stage once, so the «live» copy below is byte-identical
      const run = publish(staged());
      expect(run.stderr).not.toMatch(/announces/);
      expect(run.status).toBe(0);
      expect(run.stdout).toContain(`✓ published 0.1.0 ${PUBLISHED_AT}`);
      expect(readFileSync(join(dir, 'rsync.log'), 'utf8')).toContain('nobody@publish.invalid:/srv/ecms/downloads/manifest.json');
    });

    it('fails when the live manifest is an older release, a page that is not a manifest, or missing', () => {
      const older = JSON.stringify({ ...JSON.parse(staged()), publishedAt: '2026-09-01T00:00:00.000Z' });
      const otherVersion = JSON.stringify({ ...JSON.parse(staged()), version: '0.0.9' });
      for (const [live, got] of [
        [older, '0.1.0 2026-09-01T00:00:00.000Z'],
        [otherVersion, `0.0.9 ${PUBLISHED_AT}`],
        ['<!doctype html><title>ECMS Pro</title> "version"', '(no manifest)'],
        [null, '(no manifest)'],
      ] as const) {
        const run = publish(live);
        expect(run.status, String(live)).toBe(1);
        expect(run.stderr).toContain(`announces «${got}», not «0.1.0 ${PUBLISHED_AT}»`);
      }
    });

    it('refuses a staging folder that holds anything but ecms-pro-* files, SHA256SUMS and manifest.json', () => {
      const foreign: Array<[string, (path: string) => void]> = [
        ['notes.txt', (p) => writeFileSync(p, 'x')],
        ['.env', (p) => writeFileSync(p, 'SECRET=1')],
        ['ecms-pro-old', (p) => mkdirSync(p)], // a folder, even with an allowed name
        ['ecms-pro-link.exe', (p) => symlinkSync(join(dir, 'live.json'), p)],
      ];
      for (const [name, make] of foreign) {
        const folder = mkdtempSync(join(dir, 'stage-'));
        writeFileSync(join(folder, 'SHA256SUMS'), '');
        make(join(folder, name));
        writeFileSync(join(dir, 'rsync.log'), '');
        for (const mode of [['--yes'], ['--dry-run']]) {
          const r = run(mode, { STAGE_DIR: folder });
          expect(r.status, `${name} ${mode}`).toBe(1);
          expect(r.stderr).toContain(`refusing STAGE_DIR ${folder}`);
          expect(r.stderr).toContain(`  ${name}\n`);
        }
        // nothing staged, nothing uploaded, nothing removed
        expect(readdirSync(folder).sort(), name).toEqual(['SHA256SUMS', name].sort());
        expect(readFileSync(join(dir, 'rsync.log'), 'utf8')).toBe('');
      }
    });

    it.skipIf(!REAL_RSYNC)('uploads only the published names and prunes only older installers (real rsync)', () => {
      const folder = join(dir, 'stage-real');
      const remote = join(dir, 'remote');
      mkdirSync(remote);
      writeFileSync(join(remote, 'ecms-pro-0.0.9-x64-setup.exe'), 'older'); // the previous release: pruned
      writeFileSync(join(remote, 'robots.txt'), 'kept'); // not ours: left alone
      const live = join(remote, 'manifest.json'); // the stand-in curl serves what was just uploaded
      const r = run(['--yes', '--published-at', PUBLISHED_AT], { STAGE_DIR: folder, DOWNLOADS_DIR: remote, REAL_RSYNC, FAKE_LIVE: live, FAKE_LATE: folder });
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(existsSync(join(folder, 'leak.txt'))).toBe(true); // the late arrival really was in the staging folder
      expect(readdirSync(remote).sort()).toEqual(['SHA256SUMS', 'ecms-pro-0.1.0-amd64.AppImage', 'ecms-pro-0.1.0-x64-setup.exe', 'manifest.json', 'robots.txt']);
      expect(readFileSync(join(remote, 'ecms-pro-0.1.0-x64-setup.exe'), 'utf8')).toBe('exe');
      expect(JSON.parse(readFileSync(live, 'utf8'))).toMatchObject({ version: '0.1.0', publishedAt: PUBLISHED_AT });
    });
  });
});
