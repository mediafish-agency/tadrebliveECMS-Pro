import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// plain ESM (JSDoc-typed), the desktop's version bump and CI check (docs/PHASE8-APPS-PLAN.md §5.1 item 7)
import { FILES, PUBKEY_PLACEHOLDER, readVersions, releaseProblems, tagVersion, versionProblems, writeVersion } from '../desktop-version.mjs';

const ROOT = resolve(__dirname, '../..');
const SCRIPT = join(ROOT, 'scripts/desktop-version.mjs');

describe('the committed desktop version', () => {
  it('is the same in the three files and the crate\'s Cargo.lock entry', () => {
    const v = readVersions(ROOT);
    expect(versionProblems(v)).toEqual([]);
    expect(v.tauriConf).toBe('0.2.0');
  });

  it('agrees with update.rs about the placeholder key, which a release build refuses', () => {
    expect(readFileSync(join(ROOT, 'apps/desktop/src-tauri/src/update.rs'), 'utf8')).toContain(`pub const PUBKEY_PLACEHOLDER: &str = "${PUBKEY_PLACEHOLDER}";`);
    const conf = JSON.parse(readFileSync(join(ROOT, FILES.tauriConf), 'utf8'));
    // until the owner's updater key exists (owner item 5): the committed key is the placeholder, so no build updates
    expect(conf.plugins.updater.pubkey).toBe(PUBKEY_PLACEHOLDER);
    expect(conf.plugins.updater.endpoints).toEqual(['https://ecms.tadreb.live/downloads/latest.json']);
    expect(conf.plugins.updater.windows).toEqual({ installMode: 'passive' });
    // every signature names its version (the CLI writes `version:<x.y.z>` in the trusted comment): an old, validly
    // signed artifact announced under a newer version is refused (no downgrade through a crafted latest.json)
    expect(conf.plugins.updater.requireSignedVersion).toBe(true);
    expect(conf.bundle.createUpdaterArtifacts).toBe(true);
    expect(releaseProblems(ROOT)).toEqual([`${FILES.tauriConf}: plugins.updater.pubkey is not set (the owner's updater key, §5.2)`]);
  });
});

describe('tagVersion', () => {
  it('reads the desktop tags', () => {
    expect(tagVersion('desktop-v0.2.0')).toBe('0.2.0');
    expect(tagVersion('refs/tags/desktop-v0.2.1')).toBe('0.2.1');
    expect(tagVersion('0.3.0-beta.1')).toBe('0.3.0-beta.1');
    for (const bad of ['', 'desktop-v', 'desktop-v0.2', 'mobile-v1.0.0', 'refs/heads/main', 'desktop-v01.2.3', 'desktop-v0.2.0+build']) {
      expect(tagVersion(bad), bad).toBeNull();
    }
  });
});

describe('on a copy of the files', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'ecms-desktop-version-'));
    for (const f of Object.values(FILES)) {
      mkdirSync(join(root, dirname(f)), { recursive: true });
      cpSync(join(ROOT, f), join(root, f));
    }
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const cli = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, DESKTOP_VERSION_ROOT: root } });

  it('writes a version into the four places and nowhere else', () => {
    const before = Object.fromEntries(Object.values(FILES).map((f) => [f, readFileSync(join(root, f), 'utf8')]));
    writeVersion(root, '0.2.1');
    expect(readVersions(root)).toEqual({ packageJson: '0.2.1', cargoToml: '0.2.1', tauriConf: '0.2.1', cargoLock: '0.2.1' });
    for (const f of Object.values(FILES)) {
      const after = readFileSync(join(root, f), 'utf8');
      // exactly one line changed per file
      const changed = after.split('\n').filter((l, i) => l !== before[f]!.split('\n')[i]);
      expect(changed, f).toHaveLength(1);
      expect(changed[0], f).toContain('0.2.1');
    }
    // the dependencies' versions in Cargo.toml / Cargo.lock are untouched
    expect(readFileSync(join(root, FILES.cargoToml), 'utf8')).toContain('tauri-plugin-updater = { version = "=2.13.2"');
    expect(() => writeVersion(root, '1.0')).toThrow(/not x\.y\.z/);
  });

  it('reads a Windows checkout the same (CRLF line ends: core.autocrlf on the runners)', () => {
    const want = readVersions(root);
    for (const f of Object.values(FILES)) writeFileSync(join(root, f), readFileSync(join(root, f), 'utf8').replace(/\n/g, '\r\n'));
    expect(readVersions(root)).toEqual(want);
  });

  it('--check passes on agreement and fails on any difference, or against another tag', () => {
    expect(cli('--check').status).toBe(0);
    expect(cli('--check', 'desktop-v0.2.0').stdout).toContain('desktop version 0.2.0 = tag desktop-v0.2.0');
    const other = cli('--check', 'refs/tags/desktop-v0.2.1');
    expect(other.status).toBe(1);
    expect(other.stderr).toContain('the files say 0.2.0, the tag says 0.2.1');
    expect(cli('--check', 'v-nonsense').stderr).toContain('is not a desktop version tag');
    // one file bumped alone
    const pkg = join(root, FILES.packageJson);
    writeFileSync(pkg, readFileSync(pkg, 'utf8').replace('"version": "0.2.0"', '"version": "0.2.1"'));
    const split = cli('--check');
    expect(split.status).toBe(1);
    expect(split.stderr).toContain('the files disagree');
    expect(cli().status).toBe(1);
  });

  it('--release refuses the placeholder key, a plain-http endpoint and the insecure flag', () => {
    expect(cli('--check', 'desktop-v0.2.0', '--release').stderr).toContain('plugins.updater.pubkey is not set');
    const conf = join(root, FILES.tauriConf);
    const set = (updater: object) => {
      const c = JSON.parse(readFileSync(conf, 'utf8'));
      c.plugins.updater = { ...c.plugins.updater, ...updater };
      writeFileSync(conf, JSON.stringify(c, null, 2));
    };
    set({ pubkey: 'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEFCQ0QK' });
    const ok = cli('--check', 'desktop-v0.2.0', '--release');
    expect(ok.stderr).toBe('');
    expect(ok.status).toBe(0);
    set({ endpoints: ['http://127.0.0.1:4651/downloads/latest.json'], dangerousInsecureTransportProtocol: true });
    const bad = cli('--check', 'desktop-v0.2.0', '--release');
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('is not https');
    expect(bad.stderr).toContain('dangerousInsecureTransportProtocol is on');
  });

  it('prints the version, and bumps it from the command line', () => {
    expect(cli().stdout.trim()).toBe('0.2.0');
    expect(cli('0.3.0').status).toBe(0);
    expect(cli().stdout.trim()).toBe('0.3.0');
    expect(cli('--bogus').status).toBe(1);
  });
});
