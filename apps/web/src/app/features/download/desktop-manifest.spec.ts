import { describe, expect, it } from 'vitest';
import { isDesktopShell } from '../../core/context/desktop-shell';
import {
  KIND_EXT,
  KIND_ORDER,
  alternativeFile,
  ctaKey,
  detectOs,
  fileKeys,
  groupByOs,
  parseManifest,
  primaryFile,
  shortSha,
  sizeParts,
  type DesktopManifest,
} from './desktop-manifest';

const SHA = (c: string) => c.repeat(64);
const file = (kind: string, patch: Record<string, unknown> = {}) => ({
  os: { exe: 'windows', msi: 'windows', dmg: 'macos', deb: 'linux', appimage: 'linux' }[kind],
  kind,
  name: `ecms-pro-0.1.0.${kind}`,
  url: `/downloads/ecms-pro-0.1.0.${kind}`,
  bytes: 1000,
  sha256: SHA('a'),
  ...patch,
});
const manifest = (files: unknown[], patch: Record<string, unknown> = {}) => ({ version: '0.1.0', publishedAt: '2026-10-04T19:12:00Z', files, ...patch });

describe('parseManifest', () => {
  it('accepts the publish script shape and orders installers exe, msi, dmg, deb, appimage', () => {
    const m = parseManifest(manifest([file('appimage'), file('dmg'), file('exe'), file('deb'), file('msi')]));
    expect(m?.version).toBe('0.1.0');
    expect(m?.publishedAt).toBe('2026-10-04T19:12:00Z');
    expect(m?.files.map((f) => f.kind)).toEqual(['exe', 'msi', 'dmg', 'deb', 'appimage']);
  });

  it('is null for anything that is not a usable manifest (404 page, HTML fallback, empty list)', () => {
    expect(parseManifest(null)).toBeNull();
    expect(parseManifest('<!doctype html>')).toBeNull();
    expect(parseManifest([])).toBeNull();
    expect(parseManifest(manifest([]))).toBeNull();
    expect(parseManifest(manifest([file('exe')], { version: '' }))).toBeNull();
    expect(parseManifest(manifest([file('exe')], { version: '<script>' }))).toBeNull();
  });

  it('drops broken entries instead of failing the whole page', () => {
    const m = parseManifest(
      manifest([
        file('exe'),
        file('rpm'), // unknown kind
        file('dmg', { os: 'windows' }), // contradicting OS
        file('deb', { sha256: 'xyz' }),
        file('msi', { bytes: -1 }),
        file('appimage', { url: 'javascript:alert(1)' }),
        'nonsense',
      ]),
    );
    expect(m?.files.map((f) => f.kind)).toEqual(['exe']);
  });

  it('only lets same-origin /downloads/ paths or https URLs become links', () => {
    const urls = ['/downloads/a.exe', '/downloads/../api/x.exe', 'http://evil.example/a.exe', 'https://cdn.example/a.exe', '//evil.example/a.exe'];
    const m = parseManifest(manifest(urls.map((url, i) => file('exe', { url, name: `f${i}` }))));
    expect(m?.files.map((f) => f.url)).toEqual(['/downloads/a.exe', 'https://cdn.example/a.exe']);
  });

  it('normalizes the hash, keeps a valid arch and tolerates a missing os / bad date', () => {
    const m = parseManifest(manifest([file('exe', { sha256: SHA('B'), arch: 'x64', os: undefined })], { publishedAt: 'yesterday' }));
    expect(m?.files[0]).toMatchObject({ os: 'windows', sha256: SHA('b'), arch: 'x64' });
    expect(m?.publishedAt).toBeNull();
  });

  it('drops entries whose name is not ASCII-safe (the publish script never writes one)', () => {
    const names = ['ecms-pro-0.1.0-x64-setup.exe', 'ECMS Pro_0.1.0_x64-setup.exe', '../../etc/passwd', 'a/b.exe', 'برنامج.exe', ' x.exe', 'x.exe\n', '', 'ok_1.2-3.AppImage'];
    const m = parseManifest(manifest(names.map((name, i) => file('exe', { name, url: `/downloads/f${i}.exe` }))));
    expect(m?.files.map((f) => f.name)).toEqual(['ecms-pro-0.1.0-x64-setup.exe', 'ok_1.2-3.AppImage']);
    expect(parseManifest(manifest([file('exe', { name: 42 })]))).toBeNull();
  });

  it('dedupes entries pointing at the same URL', () => {
    const m = parseManifest(manifest([file('exe'), file('exe')]));
    expect(m?.files).toHaveLength(1);
  });
});

describe('detectOs', () => {
  const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
  const SAFARI_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
  const FIREFOX_LINUX = 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0';
  const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

  it('prefers Client Hints, then navigator.platform, then the user agent', () => {
    expect(detectOs({ userAgentData: { platform: 'Windows', mobile: false }, platform: 'Linux x86_64', userAgent: FIREFOX_LINUX })).toBe('windows');
    expect(detectOs({ userAgentData: { platform: 'macOS', mobile: false } })).toBe('macos');
    expect(detectOs({ userAgentData: { platform: 'Linux', mobile: false } })).toBe('linux');
    expect(detectOs({ platform: 'Win32', userAgent: CHROME_WIN })).toBe('windows');
    expect(detectOs({ platform: 'MacIntel', userAgent: SAFARI_MAC, maxTouchPoints: 0 })).toBe('macos');
    expect(detectOs({ platform: 'Linux x86_64', userAgent: FIREFOX_LINUX })).toBe('linux');
    expect(detectOs({ userAgent: CHROME_WIN })).toBe('windows');
    expect(detectOs({ userAgent: SAFARI_MAC })).toBe('macos');
    expect(detectOs({ userAgent: FIREFOX_LINUX })).toBe('linux');
  });

  it('phones and tablets are mobile (Android reports a Linux platform; iPadOS pretends to be a Mac)', () => {
    expect(detectOs({ platform: 'Linux armv81', userAgent: CHROME_ANDROID })).toBe('mobile');
    expect(detectOs({ userAgentData: { platform: 'Android', mobile: true } })).toBe('mobile');
    expect(detectOs({ platform: 'iPhone', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148' })).toBe('mobile');
    expect(detectOs({ platform: 'MacIntel', userAgent: SAFARI_MAC, maxTouchPoints: 5 })).toBe('mobile');
  });

  it('ChromeOS and empty navigators are unknown', () => {
    expect(detectOs({ userAgentData: { platform: 'Chrome OS', mobile: false } })).toBe('unknown');
    expect(detectOs({ platform: 'Linux x86_64', userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/140.0.0.0' })).toBe('unknown');
    expect(detectOs({})).toBe('unknown');
    expect(detectOs(null)).toBe('unknown');
  });
});

describe('primaryFile / groupByOs', () => {
  const full = parseManifest(manifest([file('exe'), file('msi'), file('dmg'), file('deb'), file('appimage')])) as DesktopManifest;

  it('gives each OS its preferred installer', () => {
    expect(primaryFile(full, 'windows')?.kind).toBe('exe');
    expect(primaryFile(full, 'macos')?.kind).toBe('dmg');
    expect(primaryFile(full, 'linux')?.kind).toBe('deb');
    expect(primaryFile(full, 'mobile')).toBeNull();
    expect(primaryFile(full, 'unknown')).toBeNull();
    expect(primaryFile(null, 'windows')).toBeNull();
  });

  it('falls back to the next kind of the same OS, never to another OS', () => {
    const m = parseManifest(manifest([file('msi'), file('appimage')])) as DesktopManifest;
    expect(primaryFile(m, 'windows')?.kind).toBe('msi');
    expect(primaryFile(m, 'linux')?.kind).toBe('appimage');
    expect(primaryFile(m, 'macos')).toBeNull();
  });

  it('labels the Linux button by what the file installs on: Ubuntu/Debian for the .deb, any Linux for the AppImage', () => {
    expect(full.files.map((f) => [f.kind, ctaKey(f)])).toEqual([
      ['exe', 'windows'], ['msi', 'windows'], ['dmg', 'macos'], ['deb', 'deb'], ['appimage', 'appimage'],
    ]);
  });

  it('offers the AppImage under the .deb button, and nothing as a second choice elsewhere', () => {
    expect(alternativeFile(full, primaryFile(full, 'linux'))?.kind).toBe('appimage');
    expect(alternativeFile(full, primaryFile(full, 'windows'))).toBeNull();
    expect(alternativeFile(full, primaryFile(full, 'macos'))).toBeNull();
    expect(alternativeFile(full, null)).toBeNull();
    const debOnly = parseManifest(manifest([file('deb')])) as DesktopManifest;
    expect(alternativeFile(debOnly, primaryFile(debOnly, 'linux'))).toBeNull();
    const appImageOnly = parseManifest(manifest([file('appimage')])) as DesktopManifest;
    expect(alternativeFile(appImageOnly, primaryFile(appImageOnly, 'linux'))).toBeNull(); // it is the button itself
  });

  it('knows every kind’s file extension (the «كل النسخ» screen-reader labels)', () => {
    expect(KIND_ORDER.map((k) => KIND_EXT[k])).toEqual(['.exe', '.msi', '.dmg', '.deb', '.AppImage']);
  });

  it('lists the visitor’s OS first and skips OSes without installers', () => {
    expect(groupByOs(full, 'linux').map((g) => g.os)).toEqual(['linux', 'windows', 'macos']);
    expect(groupByOs(full, 'mobile').map((g) => g.os)).toEqual(['windows', 'macos', 'linux']);
    const m = parseManifest(manifest([file('dmg'), file('deb')])) as DesktopManifest;
    expect(groupByOs(m, 'windows').map((g) => [g.os, g.files.map((f) => f.kind)])).toEqual([['macos', ['dmg']], ['linux', ['deb']]]);
    expect(groupByOs(null)).toEqual([]);
  });
});

describe('fileKeys', () => {
  it('tells two installers of one kind apart by architecture', () => {
    const m = parseManifest(
      manifest([
        file('dmg', { arch: 'aarch64', name: 'ecms-pro-0.1.0-aarch64.dmg', url: '/downloads/ecms-pro-0.1.0-aarch64.dmg' }),
        file('dmg', { arch: 'x64', name: 'ecms-pro-0.1.0-x64.dmg', url: '/downloads/ecms-pro-0.1.0-x64.dmg' }),
        file('exe', { arch: 'x64' }),
      ]),
    ) as DesktopManifest;
    expect([...fileKeys(m.files).entries()]).toEqual([
      ['/downloads/ecms-pro-0.1.0.exe', 'exe-x64'],
      ['/downloads/ecms-pro-0.1.0-aarch64.dmg', 'dmg-aarch64'],
      ['/downloads/ecms-pro-0.1.0-x64.dmg', 'dmg-x64'],
    ]);
  });

  it('is just the kind without an arch, and stays unique when kind and arch repeat', () => {
    const m = parseManifest(
      manifest([
        file('exe', { arch: 'x64', name: 'ecms-pro-0.1.0-x64-setup.exe', url: '/downloads/ecms-pro-0.1.0-x64-setup.exe' }),
        file('exe', { arch: 'X64', name: 'ecms-pro-0.1.0-x64.exe', url: '/downloads/ecms-pro-0.1.0-x64.exe' }),
        file('deb'),
        file('deb', { url: 'https://cdn.example/ecms-pro-0.1.0.deb' }),
      ]),
    ) as DesktopManifest;
    expect([...fileKeys(m.files).values()]).toEqual(['exe-x64', 'exe-x64-2', 'deb', 'deb-2']);
    expect(fileKeys([]).size).toBe(0);
  });
});

describe('sizes and hashes', () => {
  it('formats the real installer sizes', () => {
    expect(sizeParts(2_563_446)).toEqual({ value: 2.4, unit: 'MB' }); // .exe
    expect(sizeParts(84_335_096)).toEqual({ value: 80.4, unit: 'MB' }); // .AppImage
    expect(sizeParts(512_000)).toEqual({ value: 500, unit: 'KB' });
    expect(sizeParts(3 * 1024 ** 3)).toEqual({ value: 3, unit: 'GB' });
    expect(sizeParts(10)).toEqual({ value: 0.1, unit: 'KB' });
  });

  it('shortens a SHA-256 for display', () => {
    const sha = '6bd666e99c081e881a1be15ecc548da683b4d4af52abe9525be7e63e5c3fc960';
    expect(shortSha(sha)).toBe('6bd666e9…5c3fc960');
    expect(shortSha('abc')).toBe('abc');
  });
});

describe('isDesktopShell', () => {
  it('detects the Tauri globals and the desktop user agents', () => {
    expect(isDesktopShell({ __TAURI_INTERNALS__: {}, navigator: { userAgent: 'Mozilla/5.0' } } as never)).toBe(true);
    expect(isDesktopShell({ __TAURI__: {}, navigator: {} } as never)).toBe(true);
    expect(isDesktopShell({ navigator: { userAgent: 'Mozilla/5.0 (X11; Linux) Tauri/2.0' } })).toBe(true);
    expect(isDesktopShell({ navigator: { userAgent: 'ECMS-Pro-Desktop/0.1.0' } })).toBe(true);
  });

  it('is false in a normal browser', () => {
    expect(isDesktopShell({ navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0' } })).toBe(false);
    expect(isDesktopShell(null)).toBe(false);
  });
});
