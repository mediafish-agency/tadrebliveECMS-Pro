#!/usr/bin/env node
// Stage the desktop installers for https://<any ECMS host>/downloads/ (Caddy serves /srv/ecms/downloads there):
// ASCII-safe file names, SHA256SUMS, the manifest.json the «تطبيق الكمبيوتر» page (/download) reads and, with
// --updater, the latest.json the app's auto-update reads (0.2.0, docs/PHASE8-APPS-PLAN.md §5.2).
// Usually run through scripts/publish-desktop.sh, which then uploads the staged folder.
//
// Usage: node scripts/desktop-manifest.mjs <srcDir> <outDir> [--manifest-only] [--published-at <ISO>]
//                                          [--updater [--base-url <https origin>] [--notes <text>] [--rollout <1-100>]]
//   srcDir           Tauri bundles («ECMS Pro_0.2.0_x64-setup.exe» …), optionally their SHA256SUMS (checked), the
//                    updater signatures («….sig»: read, never published) and macOS's «ECMS Pro.app.tar.gz» (renamed
//                    ecms-pro-<version>-<arch>.app.tar.gz, the version and arch taken from the .dmg of the same build)
//   outDir           staging folder: renamed files + SHA256SUMS + manifest.json (+ latest.json) (stale ecms-pro-* files
//                    and a stale latest.json removed)
//   --manifest-only  write only <outDir>/manifest.json (e.g. into apps/web/public/downloads/ for a local preview)
//   --updater        also write latest.json (tauri-plugin-updater's static format), every signature read from its .sig;
//                    its URLs are absolute: --base-url (default https://ecms.tadreb.live) + /downloads/<name>;
//                    --rollout N (below 100) adds `rollout: N`: only that share of installed apps takes the version, each
//                    PC deciding by its own install id (apps/desktop/src-tauri/src/update.rs in_rollout)
//        node scripts/desktop-manifest.mjs --stamp < manifest.json
//   prints «<version> <publishedAt>» of a manifest (exit 1 when stdin is not one); publish-desktop.sh compares the
//   live manifest with the staged one this way after the upload.
//        node scripts/desktop-manifest.mjs --stamp-latest < latest.json
//   the same for latest.json: «<version> <pub_date>».
// The manifest shape is parsed by apps/web/src/app/features/download/desktop-manifest.ts (keep them in sync); it lists
// installers only (the .app.tar.gz is an updater artifact, listed in SHA256SUMS and latest.json).
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { copyFile, link, mkdir, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SLUG = 'ecms-pro';
export const URL_PREFIX = '/downloads/';
/** latest.json's URLs are absolute (the updater fetches them as they are). */
export const DEFAULT_BASE_URL = 'https://ecms.tadreb.live';
export const LATEST = 'latest.json';
export const OS_ORDER = ['windows', 'macos', 'linux'];
export const KIND_ORDER = ['exe', 'msi', 'dmg', 'deb', 'appimage'];
const KIND_OS = { exe: 'windows', msi: 'windows', dmg: 'macos', deb: 'linux', appimage: 'linux' };
const ASCII_SAFE = /^[A-Za-z0-9._-]+$/;

/**
 * Tauri bundle names: `<productName>_<version>_<arch>[_<lang>][-setup].<ext>`, e.g. «ECMS Pro_0.1.0_x64_en-US.msi».
 * The product name may contain spaces and underscores; the version is semver (pre-release allowed, no «_»).
 */
const TAURI_NAME =
  /^(?<product>.+)_(?<version>\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)_(?<arch>[A-Za-z0-9]+)(?:_(?<lang>[a-z]{2,3}-[A-Za-z]{2,4}))?(?<setup>-setup)?\.(?<ext>exe|msi|dmg|deb|appimage)$/i;

/** macOS's updater bundle: «ECMS Pro.app.tar.gz» (no version in its name). */
const APP_TAR = /^(?<product>.+)\.app\.tar\.gz$/i;

/**
 * @typedef {'windows'|'macos'|'linux'} DesktopOs
 * @typedef {'exe'|'msi'|'dmg'|'deb'|'appimage'} InstallerKind
 * @typedef {{ os: DesktopOs, kind: InstallerKind, arch: string, version: string, source: string, name: string }} Installer
 * @typedef {{ os: DesktopOs, kind: InstallerKind, arch: string, name: string, url: string, bytes: number, sha256: string, signed?: true }} ManifestFile
 * @typedef {{ version: string, publishedAt: string, files: ManifestFile[] }} Manifest
 */

/**
 * «ECMS Pro_0.1.0_x64-setup.exe» → {os:'windows', kind:'exe', arch:'x64', version:'0.1.0', name:'ecms-pro-0.1.0-x64-setup.exe'}.
 * Null for anything that is not an installer bundle (SHA256SUMS, .sig, notes…).
 * @param {string} fileName
 * @returns {Installer | null}
 */
export function classifyInstaller(fileName) {
  const m = TAURI_NAME.exec(fileName);
  if (!m?.groups) return null;
  const { version, setup } = m.groups;
  const ext = m.groups.ext.toLowerCase();
  const kind = /** @type {InstallerKind} */ (ext);
  const arch = m.groups.arch.toLowerCase();
  const published = {
    exe: `${SLUG}-${version}-${arch}${setup ? '-setup' : ''}.exe`,
    msi: `${SLUG}-${version}-${arch}.msi`,
    dmg: `${SLUG}-${version}-${arch}.dmg`,
    deb: `${SLUG}-${version}-${arch}.deb`,
    appimage: `${SLUG}-${version}-${arch}.AppImage`,
  }[kind];
  if (!ASCII_SAFE.test(published)) return null;
  return { os: /** @type {DesktopOs} */ (KIND_OS[kind]), kind, arch, version, source: fileName, name: published };
}

/** @param {string} name */
export const publishedUrl = (name) => URL_PREFIX + encodeURIComponent(name);

/**
 * «ECMS Pro.app.tar.gz» + the .dmg of the same build → {name:'ecms-pro-0.2.0-universal.app.tar.gz', …}; null for any
 * other name. Throws when the folder holds no .dmg (no version to give it) or .dmg files of different versions.
 * @param {string} fileName
 * @param {Installer[]} installers the folder's classified installers
 */
export function classifyAppTar(fileName, installers) {
  if (!APP_TAR.test(fileName)) return null;
  const dmgs = installers.filter((i) => i.kind === 'dmg');
  const versions = [...new Set(dmgs.map((d) => d.version))];
  if (versions.length !== 1) throw new Error(`${fileName}: needs exactly one .dmg version beside it (found ${versions.join(', ') || 'none'})`);
  const archs = [...new Set(dmgs.map((d) => d.arch))];
  if (archs.length !== 1) throw new Error(`${fileName}: the .dmg files are of different architectures (${archs.join(', ')})`);
  const name = `${SLUG}-${versions[0]}-${archs[0]}.app.tar.gz`;
  if (!ASCII_SAFE.test(name)) return null;
  return { os: 'macos', kind: 'app', arch: archs[0], version: versions[0], source: fileName, name };
}

/** The updater's architecture names (tauri-plugin-updater `{os}-{arch}`) of a bundle's arch. */
export function updaterArchs(arch) {
  const a = arch.toLowerCase();
  if (a === 'universal') return ['aarch64', 'x86_64'];
  if (a === 'x64' || a === 'amd64' || a === 'x86_64') return ['x86_64'];
  if (a === 'arm64' || a === 'aarch64') return ['aarch64'];
  if (a === 'x86' || a === 'i386' || a === 'i686') return ['i686'];
  return [];
}

/**
 * latest.json (tauri-plugin-updater's static format). Keys: `{os}-{arch}` (the default an app falls back to) and
 * `{os}-{arch}-{installer}` (looked up first): windows → the NSIS setup (`-nsis`) and the MSI (`-msi`, which update.rs
 * pins for an MSI install), darwin → the .app.tar.gz (`-app`), linux → the AppImage (`-appimage`) and the .deb (`-deb`,
 * which update.rs pins for a .deb install; the plugin installs it with pkexec / dpkg -i). A .deb without a signature is
 * left out: .deb users then update from the download page.
 * @param {Array<{kind: string, arch: string, version: string, name: string, signature?: string}>} artifacts
 * @param {{ baseUrl?: string, notes?: string, pubDate: string }} opts
 */
export function buildLatest(artifacts, opts) {
  const base = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  if (!/^https?:\/\/[^/\s]+$/.test(base)) throw new Error(`bad --base-url ${opts.baseUrl}`);
  const versions = [...new Set(artifacts.map((a) => a.version))];
  if (versions.length !== 1) throw new Error(`updater artifacts of different versions: ${versions.join(', ') || 'none'}`);
  const platforms = {};
  const add = (key, a) => {
    if (platforms[key]) throw new Error(`two updater artifacts for ${key}: ${platforms[key].url} and ${a.name}`);
    platforms[key] = { signature: a.signature, url: base + publishedUrl(a.name) };
  };
  // [bundle kind, os, installer suffix, also the plain {os}-{arch} key]
  const KEYS = { exe: ['windows', 'nsis', true], msi: ['windows', 'msi', false], app: ['darwin', 'app', true], appimage: ['linux', 'appimage', true], deb: ['linux', 'deb', false] };
  for (const a of [...artifacts].sort((x, y) => Object.keys(KEYS).indexOf(x.kind) - Object.keys(KEYS).indexOf(y.kind))) {
    const k = KEYS[a.kind];
    if (!k) continue; // the .dmg is not an updater artifact
    if (!a.signature) {
      if (a.kind === 'deb') continue;
      throw new Error(`${a.name}: no updater signature (${a.kind} needs its .sig: build with TAURI_SIGNING_PRIVATE_KEY)`);
    }
    const archs = updaterArchs(a.arch);
    if (!archs.length) throw new Error(`${a.name}: unknown architecture ${a.arch}`);
    for (const arch of archs) {
      add(`${k[0]}-${arch}-${k[1]}`, a);
      if (k[2]) add(`${k[0]}-${arch}`, a);
    }
  }
  if (!Object.keys(platforms).length) throw new Error('no updater artifacts (signed installers) found');
  const notes = opts.notes ?? `ECMS Pro ${versions[0]}`;
  const rollout = opts.rollout ?? 100;
  if (!Number.isInteger(rollout) || rollout < 1 || rollout > 100) throw new Error(`--rollout must be 1 to 100, not ${opts.rollout}`);
  return {
    version: versions[0], notes, pub_date: opts.pubDate,
    ...(rollout < 100 ? { rollout } : {}),
    platforms: Object.fromEntries(Object.entries(platforms).sort(([a], [b]) => a.localeCompare(b))),
  };
}

/**
 * «0.2.0 2026-10-21T19:12:00.000Z» for a latest.json text, or null when it is not one.
 * @param {string} text
 */
export function latestStamp(text) {
  let m;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof m !== 'object' || m === null || Array.isArray(m)) return null;
  const { version, pub_date: pubDate, platforms } = m;
  if (typeof version !== 'string' || !version || /\s/.test(version)) return null;
  if (typeof pubDate !== 'string' || !pubDate || /\s/.test(pubDate)) return null;
  if (typeof platforms !== 'object' || platforms === null || Array.isArray(platforms)) return null;
  return `${version} ${pubDate}`;
}

/**
 * The manifest for a set of hashed installers: one version, OS/kind order, one entry per published name.
 * @param {Array<Installer & { bytes: number, sha256: string }>} installers
 * @param {{ publishedAt?: string }} [opts]
 * @returns {Manifest}
 */
export function buildManifest(installers, opts = {}) {
  if (!installers.length) throw new Error('no installers found');
  const versions = [...new Set(installers.map((i) => i.version))];
  if (versions.length !== 1) throw new Error(`installers of different versions: ${versions.join(', ')}`);
  const names = new Set();
  for (const i of installers) {
    if (names.has(i.name)) throw new Error(`two installers would be published as ${i.name}`);
    names.add(i.name);
    if (!/^[0-9a-f]{64}$/.test(i.sha256)) throw new Error(`bad sha256 for ${i.source}`);
    if (!Number.isSafeInteger(i.bytes) || i.bytes <= 0) throw new Error(`bad size for ${i.source}`);
  }
  const files = [...installers]
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.name.localeCompare(b.name))
    .map((i) => ({ os: i.os, kind: i.kind, arch: i.arch, name: i.name, url: publishedUrl(i.name), bytes: i.bytes, sha256: i.sha256, ...(i.signed ? { signed: true } : {}) }));
  return { version: versions[0], publishedAt: opts.publishedAt ?? new Date().toISOString(), files };
}

/**
 * Does this PE file (a Windows .exe) carry an Authenticode signature? The PE header's Security directory is not empty. It says
 * the signature is THERE, not that it is valid: esign.ps1 checks validity and the timestamp when it signs.
 * @param {Uint8Array} head the first bytes of the file (at least 1 KB)
 */
export function peHasSignature(head) {
  const b = Buffer.from(head);
  if (b.length < 64 || b.toString('latin1', 0, 2) !== 'MZ') return false;
  const pe = b.readUInt32LE(0x3c);
  if (pe + 24 + 2 > b.length || b.toString('latin1', pe, pe + 4) !== 'PE\0\0') return false;
  const opt = pe + 24;
  const magic = b.readUInt16LE(opt);
  const dirs = magic === 0x20b ? opt + 112 : magic === 0x10b ? opt + 96 : -1;
  if (dirs < 0 || dirs + 40 > b.length) return false;
  // data directory 4 = Security: { file offset, size }
  return b.readUInt32LE(dirs + 4 * 8 + 4) > 0;
}

async function isSignedPe(path) {
  const fh = await open(path, 'r');
  try {
    const { buffer, bytesRead } = await fh.read(Buffer.alloc(4096), 0, 4096, 0);
    return peHasSignature(buffer.subarray(0, bytesRead));
  } finally {
    await fh.close();
  }
}

/**
 * `sha256sum` output → Map(file name → hash). Accepts the binary-mode marker («*name»).
 * @param {string} text
 */
export function parseSha256Sums(text) {
  const sums = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line.trim());
    if (m) sums.set(m[2], m[1].toLowerCase());
  }
  return sums;
}

/**
 * «0.1.0 2026-10-04T19:12:00.000Z» for a manifest's JSON text: which release it announces. Null when the text is not a
 * manifest (an HTML fallback page, an empty 204 body, a truncated download…).
 * @param {string} text
 * @returns {string | null}
 */
export function releaseStamp(text) {
  let m;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof m !== 'object' || m === null || Array.isArray(m)) return null;
  const { version, publishedAt } = m;
  if (typeof version !== 'string' || !version || typeof publishedAt !== 'string' || !publishedAt) return null;
  if (/\s/.test(version) || /\s/.test(publishedAt)) return null;
  return `${version} ${publishedAt}`;
}

/**
 * SHA256SUMS of everything published but the JSON files: the installers, then the updater-only artifacts.
 * @param {Manifest} manifest
 * @param {Array<{ name: string, sha256: string }>} [extra] the .app.tar.gz
 */
export const sha256SumsText = (manifest, extra = []) =>
  [...manifest.files, ...extra].map((f) => `${f.sha256}  ${f.name}`).join('\n') + '\n';

/** @param {string} path @returns {Promise<string>} */
function hashFile(path) {
  return new Promise((ok, fail) => {
    const h = createHash('sha256');
    createReadStream(path)
      .on('error', fail)
      .on('data', (chunk) => h.update(chunk))
      .on('end', () => ok(h.digest('hex')));
  });
}

/** Hard link when the staging folder is on the same file system, a copy otherwise. */
async function place(src, dest) {
  await rm(dest, { force: true });
  try {
    await link(src, dest);
  } catch {
    await copyFile(src, dest);
  }
}

function human(bytes) {
  return bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / 1024).toFixed(0)} KB`;
}

/** `--stamp` / `--stamp-latest`: stdin → its release stamp on stdout, exit 1 when it is not that kind of file. */
async function stamp(of, what) {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  const s = of(text);
  if (!s) throw new Error(`stdin is not ${what}`);
  console.log(s);
}

/** A .sig of the folder → the signed file's name (Tauri writes `<bundle>.sig` next to each updater artifact). */
const signedName = (sigName) => sigName.slice(0, -'.sig'.length);

async function main(argv) {
  if (argv[0] === '--stamp' && argv.length === 1) return stamp(releaseStamp, 'a desktop manifest');
  if (argv[0] === '--stamp-latest' && argv.length === 1) return stamp(latestStamp, 'an updater latest.json');
  const args = [];
  const opt = { manifestOnly: false, publishedAt: undefined, updater: false, baseUrl: undefined, notes: undefined };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--manifest-only') opt.manifestOnly = true;
    else if (argv[i] === '--published-at') opt.publishedAt = argv[++i];
    else if (argv[i] === '--updater') opt.updater = true;
    else if (argv[i] === '--base-url') opt.baseUrl = argv[++i];
    else if (argv[i] === '--notes') opt.notes = argv[++i];
    else if (argv[i] === '--rollout') opt.rollout = Number(argv[++i]);
    else if (argv[i].startsWith('--')) throw new Error(`unknown option ${argv[i]}`);
    else args.push(argv[i]);
  }
  if (args.length !== 2) {
    throw new Error('usage: desktop-manifest.mjs <srcDir> <outDir> [--manifest-only] [--published-at <ISO>] [--updater [--base-url <url>] [--notes <text>] [--rollout <1-100>]]');
  }
  const [src, out] = args.map((p) => resolve(p));
  if (src === out) throw new Error('outDir must differ from srcDir');
  if (opt.publishedAt !== undefined && Number.isNaN(Date.parse(opt.publishedAt))) throw new Error(`bad --published-at ${opt.publishedAt}`);
  if (opt.manifestOnly && opt.updater) throw new Error('--manifest-only and --updater exclude each other');
  if ((opt.baseUrl !== undefined || opt.notes !== undefined || opt.rollout !== undefined) && !opt.updater) throw new Error('--base-url, --notes and --rollout need --updater');

  const sumsPath = join(src, 'SHA256SUMS');
  const expected = existsSync(sumsPath) ? parseSha256Sums(await readFile(sumsPath, 'utf8')) : new Map();
  const entries = (await readdir(src, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name).sort((a, b) => a.localeCompare(b));
  const hashed = async (info) => {
    const path = join(src, info.source);
    const [{ size }, sha256] = await Promise.all([stat(path), hashFile(path)]);
    const want = expected.get(info.source);
    if (want && want !== sha256) throw new Error(`${info.source}: SHA-256 ${sha256} does not match SHA256SUMS (${want})`);
    if (!want && expected.size) console.warn(`  warn  ${info.source} is not listed in SHA256SUMS`);
    const signed = info.kind === 'exe' && (await isSignedPe(path));
    return { ...info, bytes: size, sha256, path, ...(signed ? { signed } : {}) };
  };
  const installers = [];
  for (const name of entries) {
    const info = classifyInstaller(name);
    if (info) installers.push(await hashed(info));
  }
  const updaterOnly = [];
  const signatures = new Map();
  for (const name of entries) {
    if (classifyInstaller(name) || name === 'SHA256SUMS') continue;
    if (name.endsWith('.sig')) {
      signatures.set(signedName(name), (await readFile(join(src, name), 'utf8')).trim());
      continue;
    }
    const tar = classifyAppTar(name, installers);
    if (tar) updaterOnly.push(await hashed(tar));
    else console.warn(`  skip  ${name} (not an installer bundle)`);
  }
  for (const signed of signatures.keys()) {
    if (![...installers, ...updaterOnly].some((a) => a.source === signed)) throw new Error(`${signed}.sig: no ${signed} beside it`);
  }
  const manifest = buildManifest(installers, { publishedAt: opt.publishedAt });
  if (updaterOnly.some((a) => a.version !== manifest.version)) throw new Error('the .app.tar.gz is not of the installers\' version');
  const latest = opt.updater
    ? buildLatest(
        [...installers, ...updaterOnly].map((a) => ({ ...a, signature: signatures.get(a.source) })),
        { baseUrl: opt.baseUrl, notes: opt.notes, rollout: opt.rollout, pubDate: manifest.publishedAt },
      )
    : null;

  await mkdir(out, { recursive: true });
  if (!opt.manifestOnly) {
    // the staging folder mirrors /srv/ecms/downloads: drop files of older versions we staged before
    const keep = new Set([...installers, ...updaterOnly].map((a) => a.name));
    for (const name of await readdir(out)) {
      if (name.startsWith(`${SLUG}-`) && !keep.has(name)) await rm(join(out, name), { force: true });
    }
    for (const a of [...installers, ...updaterOnly]) await place(a.path, join(out, a.name));
    await writeFile(join(out, 'SHA256SUMS'), sha256SumsText(manifest, updaterOnly));
    if (latest) await writeFile(join(out, LATEST), JSON.stringify(latest, null, 2) + '\n');
    else await rm(join(out, LATEST), { force: true });
  }
  await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  console.log(`ECMS Pro ${manifest.version} → ${out}${opt.manifestOnly ? ' (manifest only)' : ''}`);
  for (const f of [...manifest.files, ...updaterOnly]) {
    const from = [...installers, ...updaterOnly].find((i) => i.name === f.name)?.source ?? '';
    const kind = f.kind === 'app' ? 'updater' : f.kind;
    console.log(`  ${f.os.padEnd(7)} ${kind.padEnd(8)} ${human(f.bytes).padStart(9)}  ${f.name.padEnd(38)} ← ${basename(from)}`);
  }
  if (latest) {
    console.log(`  ${LATEST}: ${Object.keys(latest.platforms).join(', ')}`);
    for (const a of installers) if (a.kind === 'deb' && !signatures.has(a.source)) console.log(`  note  ${a.name} has no .sig: .deb users update from the download page`);
  }
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`desktop-manifest: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
