/**
 * Desktop downloads: the shape of `/downloads/manifest.json` (written by scripts/publish-desktop.sh) and the pure logic
 * of the «تطبيق الكمبيوتر» page — manifest validation, OS detection and the installer each OS gets by default.
 * No Angular imports: unit-tested in desktop-manifest.spec.ts and round-tripped against the publish script.
 */

export type DesktopOs = 'windows' | 'macos' | 'linux';
export type InstallerKind = 'exe' | 'msi' | 'dmg' | 'deb' | 'appimage';
/** What the visitor's device looks like: a desktop OS, a phone/tablet, or something we can't tell. */
export type DetectedOs = DesktopOs | 'mobile' | 'unknown';

export interface DesktopFile {
  os: DesktopOs;
  kind: InstallerKind;
  /** published file name, e.g. `ecms-pro-0.1.0-x64-setup.exe` */
  name: string;
  /** `/downloads/<urlencoded name>` (same origin) or an absolute https URL */
  url: string;
  bytes: number;
  /** lowercase hex */
  sha256: string;
  /** CPU architecture from the bundle name (`x64`, `universal`, `amd64`…); informational */
  arch?: string;
  /** the file carries a code signature (scripts/desktop-manifest.mjs reads it from the file itself); else Windows warns */
  signed?: boolean;
}

export interface DesktopManifest {
  version: string;
  /** ISO timestamp, or null when missing/invalid */
  publishedAt: string | null;
  files: DesktopFile[];
}

export const MANIFEST_URL = '/downloads/manifest.json';
export const OS_ORDER: readonly DesktopOs[] = ['windows', 'macos', 'linux'];
export const KIND_ORDER: readonly InstallerKind[] = ['exe', 'msi', 'dmg', 'deb', 'appimage'];
export const KIND_OS: Readonly<Record<InstallerKind, DesktopOs>> = { exe: 'windows', msi: 'windows', dmg: 'macos', deb: 'linux', appimage: 'linux' };
/** The file extension of each kind, as the published names spell it (screen-reader labels: «تحميل ويندوز .exe – 2.4 ميجا»). */
export const KIND_EXT: Readonly<Record<InstallerKind, string>> = { exe: '.exe', msi: '.msi', dmg: '.dmg', deb: '.deb', appimage: '.AppImage' };
/** The installer each OS gets on the big button, in order of preference. */
const PREFERRED: Readonly<Record<DesktopOs, readonly InstallerKind[]>> = {
  windows: ['exe', 'msi'],
  macos: ['dmg'],
  linux: ['deb', 'appimage'],
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const SHA256 = /^[0-9a-f]{64}$/i;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$/;
/** Published file names are ASCII-safe (the same rule as scripts/desktop-manifest.mjs); anything else is a broken entry. */
const FILE_NAME = /^[A-Za-z0-9._-]+$/;

/** Same-origin `/downloads/…` paths, or absolute https URLs (a CDN later). Nothing else may become an href. */
function safeUrl(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null;
  if (v.startsWith('/downloads/') && !v.includes('..') && !v.includes('\\') && !/\s/.test(v)) return v;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function parseFile(v: unknown): DesktopFile | null {
  if (!isRecord(v)) return null;
  const kind = typeof v['kind'] === 'string' ? (v['kind'].toLowerCase() as InstallerKind) : null;
  if (!kind || !KIND_ORDER.includes(kind)) return null;
  // the OS is implied by the kind; a contradicting entry is a broken manifest line, not a guess to make
  if (v['os'] !== undefined && v['os'] !== KIND_OS[kind]) return null;
  const name = typeof v['name'] === 'string' && FILE_NAME.test(v['name']) ? v['name'] : '';
  const url = safeUrl(v['url']);
  const bytes = v['bytes'];
  const sha = v['sha256'];
  if (!name || !url || typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes <= 0) return null;
  if (typeof sha !== 'string' || !SHA256.test(sha)) return null;
  const arch = typeof v['arch'] === 'string' && /^[0-9A-Za-z_-]{1,20}$/.test(v['arch']) ? v['arch'] : undefined;
  return { os: KIND_OS[kind], kind, name, url, bytes, sha256: sha.toLowerCase(), ...(arch ? { arch } : {}), ...(v['signed'] === true ? { signed: true } : {}) };
}

/**
 * Validates an untrusted manifest. Invalid entries are dropped; a manifest without a version or without a single
 * valid installer is null (the page then says «قريباً»). Files come back in KIND_ORDER, one per URL.
 */
export function parseManifest(raw: unknown): DesktopManifest | null {
  if (!isRecord(raw)) return null;
  const version = typeof raw['version'] === 'string' ? raw['version'].trim() : '';
  if (!VERSION.test(version)) return null;
  const at = raw['publishedAt'];
  const publishedAt = typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? at : null;
  const seen = new Set<string>();
  const files: DesktopFile[] = [];
  for (const entry of Array.isArray(raw['files']) ? raw['files'] : []) {
    const f = parseFile(entry);
    if (f && !seen.has(f.url)) {
      seen.add(f.url);
      files.push(f);
    }
  }
  if (!files.length) return null;
  files.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  return { version, publishedAt, files };
}

/** Any installer of this OS without a signature: the page then warns about the system's first-run prompt, truthfully. */
export function hasUnsigned(files: readonly DesktopFile[]): boolean {
  return files.some((f) => f.signed !== true);
}

/**
 * The name a center's copy of the Windows installer is saved under: the same file, named for the center, which ties the app
 * to it (apps/desktop/src-tauri/src/tag.rs; Caddy answers the same name on `<slug>.<base>`, and a custom domain relies on
 * this). Everywhere else, and for any other kind: '' (the plain `download` attribute, the published name).
 */
export function centerInstallerName(slug: string | null | undefined, kind: InstallerKind): string {
  return slug && kind === 'exe' ? `ECMS-Pro-Setup-${slug}.exe` : '';
}

/** The parts of `navigator` OS detection reads (`userAgentData` is Chromium-only). */
export interface NavigatorLike {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  userAgentData?: { platform?: string; mobile?: boolean } | null;
}

/**
 * The visitor's OS: Client Hints (`navigator.userAgentData.platform`) first, then the legacy `navigator.platform`, then
 * the user agent. Phones and tablets are 'mobile' (an iPad in desktop mode reports «MacIntel» with touch points);
 * ChromeOS is 'unknown' (it can't run these installers out of the box).
 */
export function detectOs(nav: NavigatorLike | null | undefined): DetectedOs {
  if (!nav) return 'unknown';
  const ua = nav.userAgent ?? '';
  if (nav.userAgentData?.mobile || /Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return 'mobile';
  const p = (nav.userAgentData?.platform || nav.platform || '').toLowerCase();
  if (p.startsWith('win')) return 'windows';
  if (p.startsWith('mac')) return (nav.maxTouchPoints ?? 0) > 1 ? 'mobile' : 'macos';
  if (/android|iphone|ipad|ipod|^ios/.test(p)) return 'mobile';
  if (/cros|chrome ?os/.test(p) || /\bCrOS\b/.test(ua)) return 'unknown';
  if (/linux|x11|bsd/.test(p)) return 'linux';
  if (/Windows NT|Win64|Win32/i.test(ua)) return 'windows';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'macos';
  if (/Linux|X11/i.test(ua)) return 'linux';
  return 'unknown';
}

export const isDesktopOs = (os: DetectedOs): os is DesktopOs => (OS_ORDER as readonly string[]).includes(os);

/** The installer for the big button: the preferred kind of the visitor's OS that the manifest has, else null. */
export function primaryFile(manifest: DesktopManifest | null, os: DetectedOs): DesktopFile | null {
  if (!manifest || !isDesktopOs(os)) return null;
  for (const kind of PREFERRED[os]) {
    const f = manifest.files.find((x) => x.kind === kind);
    if (f) return f;
  }
  return null;
}

/**
 * The label key (under `download.cta.`) of the big button: the OS, except on Linux, where a .deb only installs on
 * Ubuntu/Debian and the AppImage is the one for every distribution.
 */
export function ctaKey(file: DesktopFile): DesktopOs | 'deb' | 'appimage' {
  return file.kind === 'deb' || file.kind === 'appimage' ? file.kind : file.os;
}

/** The second choice under the big button: the AppImage (any Linux) when the button offers the Ubuntu/Debian .deb. */
export function alternativeFile(manifest: DesktopManifest | null, primary: DesktopFile | null): DesktopFile | null {
  if (!manifest || primary?.kind !== 'deb') return null;
  return manifest.files.find((f) => f.kind === 'appimage') ?? null;
}

export interface OsGroup {
  os: DesktopOs;
  files: DesktopFile[];
}

/** Installers grouped per OS (only OSes that have one); the visitor's OS first, the rest in OS_ORDER. */
export function groupByOs(manifest: DesktopManifest | null, first: DetectedOs = 'unknown'): OsGroup[] {
  if (!manifest) return [];
  const order = isDesktopOs(first) ? [first, ...OS_ORDER.filter((o) => o !== first)] : OS_ORDER;
  return order.map((os) => ({ os, files: manifest.files.filter((f) => f.os === os) })).filter((g) => g.files.length > 0);
}

/**
 * A key per installer, unique within the manifest (test ids): «<kind>-<arch>» (`dmg-aarch64` and `dmg-x64` side by
 * side), «<kind>» without an arch; a repeat gets «-2», «-3»… (a setup .exe and a plain .exe of one arch). By URL.
 */
export function fileKeys(files: readonly DesktopFile[]): ReadonlyMap<string, string> {
  const keys = new Map<string, string>();
  const used = new Set<string>();
  for (const f of files) {
    const base = f.arch ? `${f.kind}-${f.arch.toLowerCase()}` : f.kind;
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}-${n}`;
    used.add(key);
    keys.set(f.url, key);
  }
  return keys;
}

export type SizeUnit = 'KB' | 'MB' | 'GB';

/** 2563446 → {value: 2.4, unit: 'MB'} (binary units, as Windows Explorer shows them; one decimal below 100). */
export function sizeParts(bytes: number): { value: number; unit: SizeUnit } {
  const units: SizeUnit[] = ['KB', 'MB', 'GB'];
  let value = Math.max(0, bytes) / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  const rounded = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return { value: Math.max(rounded, 0.1), unit: units[i]! };
}

/** «6bd666e9…5fc960» — enough to compare by eye; the copy button gives the full hash. */
export function shortSha(sha: string): string {
  return sha.length > 20 ? `${sha.slice(0, 8)}…${sha.slice(-8)}` : sha;
}
