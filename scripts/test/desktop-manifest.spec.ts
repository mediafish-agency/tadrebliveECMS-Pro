import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// the publish script is plain ESM (JSDoc-typed); the web parser is the other side of the manifest contract
import {
  buildLatest, buildManifest, classifyAppTar, classifyInstaller, latestStamp, parseSha256Sums, peHasSignature, publishedUrl, releaseStamp, sha256SumsText, updaterArchs,
} from '../desktop-manifest.mjs';
import { parseManifest } from '../../apps/web/src/app/features/download/desktop-manifest';

const ROOT = resolve(__dirname, '../..');
const PUBLISH = join(ROOT, 'scripts/publish-desktop.sh');
const MANIFEST = join(ROOT, 'scripts/desktop-manifest.mjs');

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

/** A minimal PE32 header whose Security directory has this size. */
function pe(securitySize: number): Buffer {
  const b = Buffer.alloc(1024);
  b.write('MZ', 0, 'latin1');
  b.writeUInt32LE(0x80, 0x3c);
  b.write('PE\0\0', 0x80, 'latin1');
  b.writeUInt16LE(0x10b, 0x80 + 24);
  b.writeUInt32LE(securitySize, 0x80 + 24 + 96 + 4 * 8 + 4);
  return b;
}

describe('peHasSignature (the download page warns only about what really has no signature)', () => {
  it('reads the Security directory', () => {
    expect(peHasSignature(pe(0))).toBe(false);
    expect(peHasSignature(pe(4096))).toBe(true);
  });

  it('is false for anything that is not a PE', () => {
    expect(peHasSignature(Buffer.from('exe'))).toBe(false);
    expect(peHasSignature(Buffer.alloc(1024))).toBe(false);
    const truncated = pe(4096).subarray(0, 0x90);
    expect(peHasSignature(truncated)).toBe(false);
  });
});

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

describe('the staged rollout in latest.json', () => {
  const art = [{ kind: 'exe', arch: 'x64', version: '0.3.0', name: 'ecms-pro-0.3.0-x64-setup.exe', signature: 'SIG' }];
  it('is absent at 100% and written below it', () => {
    expect(buildLatest(art, { pubDate: 'x' })).not.toHaveProperty('rollout');
    expect(buildLatest(art, { pubDate: 'x', rollout: 100 })).not.toHaveProperty('rollout');
    expect(buildLatest(art, { pubDate: 'x', rollout: 25 })).toMatchObject({ rollout: 25 });
  });
  it('refuses a nonsense share', () => {
    for (const rollout of [0, 101, 1.5, Number.NaN]) expect(() => buildLatest(art, { pubDate: 'x', rollout })).toThrow(/--rollout/);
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

/** What CI collects for 0.2.0 (desktop.yml): the installers, their updater signatures and macOS's updater bundle. */
const BUNDLES_020 = [
  'ECMS Pro_0.2.0_x64-setup.exe', 'ECMS Pro_0.2.0_x64-setup.exe.sig',
  'ECMS Pro_0.2.0_x64_en-US.msi', 'ECMS Pro_0.2.0_x64_en-US.msi.sig',
  'ECMS Pro_0.2.0_universal.dmg', 'ECMS Pro.app.tar.gz', 'ECMS Pro.app.tar.gz.sig',
  'ECMS Pro_0.2.0_amd64.deb', 'ECMS Pro_0.2.0_amd64.deb.sig',
  'ECMS Pro_0.2.0_amd64.AppImage', 'ECMS Pro_0.2.0_amd64.AppImage.sig',
];
const SIG = (name: string) => `sig-of-${name.replace(/[^A-Za-z0-9]/g, '')}`;
const PUB = '2026-10-21T19:12:00.000Z';
/** classified 0.2.0 artifacts with fake signatures, as main() hands them to buildLatest */
function artifacts020(withSig: (name: string) => boolean = () => true) {
  const installers = BUNDLES_020.map((n) => classifyInstaller(n)).filter((i): i is NonNullable<typeof i> => !!i);
  const tar = classifyAppTar('ECMS Pro.app.tar.gz', installers)!;
  return [...installers, tar].map((a) => ({ ...a, signature: withSig(a.source) ? SIG(a.source) : undefined }));
}

describe('the updater artifacts (0.2.0)', () => {
  it('names macOS\'s updater bundle after the .dmg of the same build', () => {
    const dmg = [classifyInstaller('ECMS Pro_0.2.0_universal.dmg')!];
    expect(classifyAppTar('ECMS Pro.app.tar.gz', dmg)).toMatchObject({ os: 'macos', kind: 'app', arch: 'universal', version: '0.2.0', name: 'ecms-pro-0.2.0-universal.app.tar.gz' });
    expect(classifyAppTar('notes.txt', dmg)).toBeNull();
    expect(() => classifyAppTar('ECMS Pro.app.tar.gz', [])).toThrow(/exactly one \.dmg version/);
    expect(() => classifyAppTar('ECMS Pro.app.tar.gz', [...dmg, classifyInstaller('ECMS Pro_0.2.1_universal.dmg')!])).toThrow(/exactly one/);
    // a .sig is never an installer
    expect(classifyInstaller('ECMS Pro_0.2.0_amd64.AppImage.sig')).toBeNull();
  });

  it('maps bundle architectures to the updater\'s', () => {
    expect(updaterArchs('universal')).toEqual(['aarch64', 'x86_64']);
    expect(updaterArchs('x64')).toEqual(['x86_64']);
    expect(updaterArchs('amd64')).toEqual(['x86_64']);
    expect(updaterArchs('aarch64')).toEqual(['aarch64']);
    expect(updaterArchs('sparc')).toEqual([]);
  });

  it('writes latest.json with the default and per-installer keys, absolute URLs and each .sig', () => {
    const latest = buildLatest(artifacts020(), { pubDate: PUB });
    expect(latest.version).toBe('0.2.0');
    expect(latest.notes).toBe('ECMS Pro 0.2.0');
    expect(latest.pub_date).toBe(PUB);
    const url = (name: string) => `https://ecms.tadreb.live/downloads/${name}`;
    const exe = { signature: SIG('ECMS Pro_0.2.0_x64-setup.exe'), url: url('ecms-pro-0.2.0-x64-setup.exe') };
    const app = { signature: SIG('ECMS Pro.app.tar.gz'), url: url('ecms-pro-0.2.0-universal.app.tar.gz') };
    const appimage = { signature: SIG('ECMS Pro_0.2.0_amd64.AppImage'), url: url('ecms-pro-0.2.0-amd64.AppImage') };
    expect(latest.platforms).toEqual({
      'darwin-aarch64': app, 'darwin-aarch64-app': app, 'darwin-x86_64': app, 'darwin-x86_64-app': app,
      'linux-x86_64': appimage, 'linux-x86_64-appimage': appimage,
      'linux-x86_64-deb': { signature: SIG('ECMS Pro_0.2.0_amd64.deb'), url: url('ecms-pro-0.2.0-amd64.deb') },
      'windows-x86_64': exe, 'windows-x86_64-nsis': exe,
      'windows-x86_64-msi': { signature: SIG('ECMS Pro_0.2.0_x64_en-US.msi'), url: url('ecms-pro-0.2.0-x64.msi') },
    });
    // the plan's four default keys are there: Windows → the NSIS setup, both Macs → the universal bundle, Linux → AppImage
    expect(Object.keys(latest.platforms)).toEqual(expect.arrayContaining(['windows-x86_64', 'darwin-aarch64', 'darwin-x86_64', 'linux-x86_64']));
    expect(latestStamp(JSON.stringify(latest))).toBe(`0.2.0 ${PUB}`);
  });

  it('leaves an unsigned .deb out (its users update from the download page) but refuses any other unsigned artifact', () => {
    const latest = buildLatest(artifacts020((n) => !n.endsWith('.deb')), { pubDate: PUB, baseUrl: 'http://127.0.0.1:4651/', notes: 'x' });
    expect(latest.platforms['linux-x86_64-deb']).toBeUndefined();
    expect(latest.platforms['linux-x86_64']!.url).toBe('http://127.0.0.1:4651/downloads/ecms-pro-0.2.0-amd64.AppImage');
    expect(latest.notes).toBe('x');
    for (const unsigned of ['ECMS Pro_0.2.0_x64-setup.exe', 'ECMS Pro_0.2.0_x64_en-US.msi', 'ECMS Pro.app.tar.gz', 'ECMS Pro_0.2.0_amd64.AppImage']) {
      expect(() => buildLatest(artifacts020((n) => n !== unsigned), { pubDate: PUB }), unsigned).toThrow(/no updater signature/);
    }
    expect(() => buildLatest([], { pubDate: PUB })).toThrow(/different versions: none/);
    expect(() => buildLatest(artifacts020(), { pubDate: PUB, baseUrl: 'ftp://x' })).toThrow(/bad --base-url/);
  });

  it('latestStamp is null for anything that is not a latest.json', () => {
    for (const text of ['', '<!doctype html>', '{"version":"0.2.0","pub_date":"x"}', '{"version":"0.2.0","platforms":{}}', 'null', '[]', '{"version":"0 2","pub_date":"x","platforms":{}}']) {
      expect(latestStamp(text), text).toBeNull();
    }
    // a manifest.json is not a latest.json, nor the reverse
    expect(latestStamp('{"version":"0.2.0","publishedAt":"x","files":[]}')).toBeNull();
    expect(releaseStamp('{"version":"0.2.0","pub_date":"x","platforms":{}}')).toBeNull();
  });

  it('lists the updater bundle in SHA256SUMS after the installers', () => {
    const manifest = buildManifest(hashed(BUNDLES.slice(0, 1)), { publishedAt: PUB });
    expect(sha256SumsText(manifest, [{ name: 'ecms-pro-0.1.0-universal.app.tar.gz', sha256: 'f'.repeat(64) }])).toBe(
      `${'0'.repeat(64)}  ecms-pro-0.1.0-x64-setup.exe\n${'f'.repeat(64)}  ecms-pro-0.1.0-universal.app.tar.gz\n`,
    );
  });

  describe('the command', () => {
    let dir: string;
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'ecms-manifest-'));
      mkdirSync(join(dir, 'src'));
      for (const n of BUNDLES_020) writeFileSync(join(dir, 'src', n), n.endsWith('.sig') ? `${SIG(n.slice(0, -4))}\n` : `bytes of ${n}`);
    });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    const run = (args: string[]) => spawnSync(process.execPath, [MANIFEST, ...args], { encoding: 'utf8' });

    it('stages the renamed files, never a .sig, and latest.json with --updater', () => {
      const out = join(dir, 'out');
      const r = run([join(dir, 'src'), out, '--updater', '--published-at', PUB, '--base-url', 'https://ecms.tadreb.live']);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(readdirSync(out).sort()).toEqual([
        'SHA256SUMS', 'ecms-pro-0.2.0-amd64.AppImage', 'ecms-pro-0.2.0-amd64.deb', 'ecms-pro-0.2.0-universal.app.tar.gz', 'ecms-pro-0.2.0-universal.dmg',
        'ecms-pro-0.2.0-x64-setup.exe', 'ecms-pro-0.2.0-x64.msi', 'latest.json', 'manifest.json',
      ]);
      const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
      // the download page's manifest lists the installers only (the web parser round-trips it)
      expect(manifest.files.map((f: { kind: string }) => f.kind)).toEqual(['exe', 'msi', 'dmg', 'deb', 'appimage']);
      expect(parseManifest(manifest)).toEqual(manifest);
      const latest = JSON.parse(readFileSync(join(out, 'latest.json'), 'utf8'));
      expect(latest).toEqual(buildLatest(artifacts020(), { pubDate: PUB }));
      expect(readFileSync(join(out, 'SHA256SUMS'), 'utf8')).toContain('  ecms-pro-0.2.0-universal.app.tar.gz\n');
      // a run without --updater removes the stale latest.json (an unsigned release must not announce old files)
      expect(run([join(dir, 'src'), out, '--published-at', PUB]).status).toBe(0);
      expect(existsSync(join(out, 'latest.json'))).toBe(false);
    });

    it('refuses a .sig without its file and an updater option without --updater', () => {
      const src = join(dir, 'orphan');
      mkdirSync(src);
      writeFileSync(join(src, 'ECMS Pro_0.2.0_amd64.AppImage'), 'x');
      writeFileSync(join(src, 'ECMS Pro_0.2.0_x64-setup.exe.sig'), 'x');
      const r = run([src, join(dir, 'out-orphan'), '--updater']);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/ECMS Pro_0\.2\.0_x64-setup\.exe\.sig: no ECMS Pro_0\.2\.0_x64-setup\.exe beside it/);
      expect(run([join(dir, 'src'), join(dir, 'out-x'), '--notes', 'x']).stderr).toMatch(/need --updater/);
      expect(run([join(dir, 'src'), join(dir, 'out-x'), '--manifest-only', '--updater']).stderr).toMatch(/exclude each other/);
    });

    it('prints a latest.json\'s stamp', () => {
      const r = spawnSync(process.execPath, [MANIFEST, '--stamp-latest'], { input: readFileSync(join(dir, 'out', 'manifest.json')), encoding: 'utf8' });
      expect(r.status).toBe(1);
      const latest = JSON.stringify(buildLatest(artifacts020(), { pubDate: PUB }));
      const ok = spawnSync(process.execPath, [MANIFEST, '--stamp-latest'], { input: latest, encoding: 'utf8' });
      expect(ok.stdout.trim()).toBe(`0.2.0 ${PUB}`);
    });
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
  it('has no default folder: it must be told which version to publish, and never below 0.2', () => {
    const script = readFileSync(PUBLISH, 'utf8');
    expect(script).not.toContain('/mnt/D/tadrebliveECMS-Pro/dist-desktop');
    const none = spawnSync('bash', [PUBLISH, '--dry-run'], { encoding: 'utf8' });
    expect(none.status).toBe(2);
    expect(none.stderr).toContain('there is no default on purpose');
  });

  it.skipIf(process.platform === 'win32')('--rollout and --notes both reach latest.json, in either order', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecms-publish-flags-'));
    try {
      const src = join(dir, 'src');
      mkdirSync(src);
      for (const n of BUNDLES_020) writeFileSync(join(src, n), n.endsWith('.sig') ? `${SIG(n.slice(0, -4))}\n` : `bytes of ${n}`);
      for (const flags of [['--rollout', '10', '--notes', 'تجربة'], ['--notes', 'تجربة', '--rollout', '10']]) {
        const stage = join(dir, `stage-${flags[0]!.slice(2)}`);
        const r = spawnSync('bash', [PUBLISH, src, '--dry-run', ...flags], { encoding: 'utf8', env: { ...process.env, STAGE_DIR: stage } });
        expect(r.status, r.stderr).toBe(0);
        expect(JSON.parse(readFileSync(join(stage, 'latest.json'), 'utf8'))).toMatchObject({ rollout: 10, notes: 'تجربة' });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === 'win32')('refuses a version below 0.2, in a dry run too', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ecms-publish-old-'));
    try {
      const src = join(dir, 'src');
      mkdirSync(src);
      writeFileSync(join(src, 'ECMS Pro_0.1.0_x64-setup.exe'), 'exe');
      const r = spawnSync('bash', [PUBLISH, src, '--dry-run'], { encoding: 'utf8', env: { ...process.env, STAGE_DIR: join(dir, 'stage') } });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('refusing to publish 0.1.0');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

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
      writeFileSync(join(src, 'ECMS Pro_0.3.0_x64-setup.exe'), 'exe');
      writeFileSync(join(src, 'ECMS Pro_0.3.0_amd64.AppImage'), 'appimage');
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
      // FAKE_LIVE_DIR: each URL answers the file of its last path segment from that folder (the live /downloads/)
      writeFileSync(
        join(bin, 'curl'),
        [
          '#!/bin/sh',
          'for a do url=$a; done',
          'if [ -n "$FAKE_LIVE_DIR" ]; then f="$FAKE_LIVE_DIR/${url##*/}"; [ -f "$f" ] || { echo "curl: (22) 404" >&2; exit 22; }; exec cat "$f"; fi',
          '[ -n "$FAKE_LIVE" ] || { echo "curl: (22) 404" >&2; exit 22; }',
          'cat "$FAKE_LIVE"',
          '',
        ].join('\n'),
      );
      chmodSync(join(bin, 'rsync'), 0o755);
      chmodSync(join(bin, 'curl'), 0o755);
    });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    const run = (args: string[], env: Record<string, string>, from = src) =>
      spawnSync('bash', [PUBLISH, from, ...args], {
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
          FAKE_LIVE_DIR: '',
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
      expect(run.stdout).toContain(`✓ published 0.3.0 ${PUBLISHED_AT}`);
      expect(readFileSync(join(dir, 'rsync.log'), 'utf8')).toContain('nobody@publish.invalid:/srv/ecms/downloads/manifest.json');
    });

    it('fails when the live manifest is an older release, a page that is not a manifest, or missing', () => {
      const older = JSON.stringify({ ...JSON.parse(staged()), publishedAt: '2026-09-01T00:00:00.000Z' });
      const otherVersion = JSON.stringify({ ...JSON.parse(staged()), version: '0.2.9' });
      for (const [live, got] of [
        [older, '0.3.0 2026-09-01T00:00:00.000Z'],
        [otherVersion, `0.2.9 ${PUBLISHED_AT}`],
        ['<!doctype html><title>ECMS Pro</title> "version"', '(no manifest)'],
        [null, '(no manifest)'],
      ] as const) {
        const run = publish(live);
        expect(run.status, String(live)).toBe(1);
        expect(run.stderr).toContain(`announces «${got}», not «0.3.0 ${PUBLISHED_AT}»`);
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

    it.skipIf(!REAL_RSYNC)('uploads only the published names and prunes older installers but the version live before (real rsync)', () => {
      const folder = join(dir, 'stage-real');
      const remote = join(dir, 'remote');
      mkdirSync(remote);
      writeFileSync(join(remote, 'ecms-pro-0.2.9-x64-setup.exe'), 'previous'); // live before this upload: kept
      writeFileSync(join(remote, 'manifest.json'), JSON.stringify({ version: '0.2.9', publishedAt: '2026-09-01T00:00:00.000Z', files: [] }));
      writeFileSync(join(remote, 'ecms-pro-0.2.8-x64-setup.exe'), 'older'); // older than that: pruned
      writeFileSync(join(remote, 'robots.txt'), 'kept'); // not ours: left alone
      const live = join(remote, 'manifest.json'); // the stand-in curl serves what is in the remote folder
      const r = run(['--yes', '--published-at', PUBLISHED_AT], { STAGE_DIR: folder, DOWNLOADS_DIR: remote, REAL_RSYNC, FAKE_LIVE: live, FAKE_LATE: folder });
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('→ 4/4 prune older versions (keeping 0.2.9)');
      expect(existsSync(join(folder, 'leak.txt'))).toBe(true); // the late arrival really was in the staging folder
      expect(readdirSync(remote).sort()).toEqual([
        'SHA256SUMS', 'ecms-pro-0.2.9-x64-setup.exe', 'ecms-pro-0.3.0-amd64.AppImage', 'ecms-pro-0.3.0-x64-setup.exe', 'manifest.json', 'robots.txt',
      ]);
      expect(readFileSync(join(remote, 'ecms-pro-0.3.0-x64-setup.exe'), 'utf8')).toBe('exe');
      expect(JSON.parse(readFileSync(live, 'utf8'))).toMatchObject({ version: '0.3.0', publishedAt: PUBLISHED_AT });
    });

    it.skipIf(!REAL_RSYNC)('a signed release: latest.json goes up after the files and before manifest.json, and both are checked live (real rsync)', () => {
      const signed = join(dir, 'src-signed');
      mkdirSync(signed);
      for (const n of BUNDLES_020) writeFileSync(join(signed, n), n.endsWith('.sig') ? SIG(n.slice(0, -4)) : `bytes of ${n}`);
      const folder = join(dir, 'stage-signed');
      const remote = join(dir, 'remote-signed');
      mkdirSync(remote);
      // nothing was live before (no manifest): nothing is pruned
      writeFileSync(join(remote, 'ecms-pro-0.3.0-x64-setup.exe'), 'unknown age');
      writeFileSync(join(dir, 'rsync.log'), '');
      const r = run(['--yes', '--published-at', PUB, '--notes', 'تحديث تجريبي'], { STAGE_DIR: folder, DOWNLOADS_DIR: remote, REAL_RSYNC, FAKE_LIVE_DIR: remote }, signed);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('(with latest.json)');
      expect(r.stdout).toContain('→ 4/4 prune skipped');
      expect(r.stdout).toContain(`✓ latest.json: 0.2.0 ${PUB}`);
      expect(r.stdout).toContain(`✓ published 0.2.0 ${PUB}`);
      const latest = JSON.parse(readFileSync(join(remote, 'latest.json'), 'utf8'));
      expect(latest.notes).toBe('تحديث تجريبي');
      expect(latest.platforms['windows-x86_64'].url).toBe('https://publish.invalid/downloads/ecms-pro-0.2.0-x64-setup.exe');
      expect(readdirSync(remote).filter((n) => n.endsWith('.sig'))).toEqual([]);
      expect(readdirSync(remote)).toContain('ecms-pro-0.3.0-x64-setup.exe');
      // the order of the uploads
      const calls = readFileSync(join(dir, 'rsync.log'), 'utf8').trim().split('\n');
      expect(calls).toHaveLength(3);
      expect(calls[0]).toContain('--exclude=/latest.json');
      expect(calls[1]).toMatch(/latest\.json \S+:\S+\/latest\.json$/);
      expect(calls[2]).toMatch(/manifest\.json \S+:\S+\/manifest\.json$/);
    });
  });
});
