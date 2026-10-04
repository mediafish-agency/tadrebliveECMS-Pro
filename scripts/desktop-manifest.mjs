#!/usr/bin/env node
// Stage the desktop installers for https://<any ECMS host>/downloads/ (Caddy serves /srv/ecms/downloads there):
// ASCII-safe file names, SHA256SUMS and the manifest.json the «تطبيق الكمبيوتر» page (/download) reads.
// Usually run through scripts/publish-desktop.sh, which then uploads the staged folder.
//
// Usage: node scripts/desktop-manifest.mjs <srcDir> <outDir> [--manifest-only] [--published-at <ISO>]
//   srcDir           Tauri bundles («ECMS Pro_0.1.0_x64-setup.exe» …) and optionally their SHA256SUMS (checked)
//   outDir           staging folder: renamed installers + SHA256SUMS + manifest.json (stale ecms-pro-* files removed)
//   --manifest-only  write only <outDir>/manifest.json (e.g. into apps/web/public/downloads/ for a local preview)
//        node scripts/desktop-manifest.mjs --stamp < manifest.json
//   prints «<version> <publishedAt>» of a manifest (exit 1 when stdin is not one); publish-desktop.sh compares the
//   live manifest with the staged one this way after the upload.
// The manifest shape is parsed by apps/web/src/app/features/download/desktop-manifest.ts (keep them in sync).
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { copyFile, link, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SLUG = 'ecms-pro';
export const URL_PREFIX = '/downloads/';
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

/**
 * @typedef {'windows'|'macos'|'linux'} DesktopOs
 * @typedef {'exe'|'msi'|'dmg'|'deb'|'appimage'} InstallerKind
 * @typedef {{ os: DesktopOs, kind: InstallerKind, arch: string, version: string, source: string, name: string }} Installer
 * @typedef {{ os: DesktopOs, kind: InstallerKind, arch: string, name: string, url: string, bytes: number, sha256: string }} ManifestFile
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
    .map((i) => ({ os: i.os, kind: i.kind, arch: i.arch, name: i.name, url: publishedUrl(i.name), bytes: i.bytes, sha256: i.sha256 }));
  return { version: versions[0], publishedAt: opts.publishedAt ?? new Date().toISOString(), files };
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

/** @param {Manifest} manifest */
export const sha256SumsText = (manifest) => manifest.files.map((f) => `${f.sha256}  ${f.name}`).join('\n') + '\n';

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

/** `--stamp`: stdin (a manifest) → its release stamp on stdout, exit 1 when it is not a manifest. */
async function stamp() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  const s = releaseStamp(text);
  if (!s) throw new Error('stdin is not a desktop manifest');
  console.log(s);
}

async function main(argv) {
  if (argv[0] === '--stamp' && argv.length === 1) return stamp();
  const args = [];
  const opt = { manifestOnly: false, publishedAt: undefined };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--manifest-only') opt.manifestOnly = true;
    else if (argv[i] === '--published-at') opt.publishedAt = argv[++i];
    else if (argv[i].startsWith('--')) throw new Error(`unknown option ${argv[i]}`);
    else args.push(argv[i]);
  }
  if (args.length !== 2) throw new Error('usage: desktop-manifest.mjs <srcDir> <outDir> [--manifest-only] [--published-at <ISO>]');
  const [src, out] = args.map((p) => resolve(p));
  if (src === out) throw new Error('outDir must differ from srcDir');
  if (opt.publishedAt !== undefined && Number.isNaN(Date.parse(opt.publishedAt))) throw new Error(`bad --published-at ${opt.publishedAt}`);

  const sumsPath = join(src, 'SHA256SUMS');
  const expected = existsSync(sumsPath) ? parseSha256Sums(await readFile(sumsPath, 'utf8')) : new Map();
  const installers = [];
  for (const entry of (await readdir(src, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile()) continue;
    const info = classifyInstaller(entry.name);
    if (!info) {
      if (entry.name !== 'SHA256SUMS') console.warn(`  skip  ${entry.name} (not an installer bundle)`);
      continue;
    }
    const path = join(src, entry.name);
    const [{ size }, sha256] = await Promise.all([stat(path), hashFile(path)]);
    const want = expected.get(entry.name);
    if (want && want !== sha256) throw new Error(`${entry.name}: SHA-256 ${sha256} does not match SHA256SUMS (${want})`);
    if (!want && expected.size) console.warn(`  warn  ${entry.name} is not listed in SHA256SUMS`);
    installers.push({ ...info, bytes: size, sha256, path });
  }
  const manifest = buildManifest(installers, { publishedAt: opt.publishedAt });

  await mkdir(out, { recursive: true });
  if (!opt.manifestOnly) {
    // the staging folder mirrors /srv/ecms/downloads: drop installers of older versions we staged before
    for (const name of await readdir(out)) {
      if (name.startsWith(`${SLUG}-`) && !manifest.files.some((f) => f.name === name)) await rm(join(out, name), { force: true });
    }
    for (const i of installers) await place(i.path, join(out, i.name));
    await writeFile(join(out, 'SHA256SUMS'), sha256SumsText(manifest));
  }
  await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  console.log(`ECMS Pro ${manifest.version} → ${out}${opt.manifestOnly ? ' (manifest only)' : ''}`);
  for (const f of manifest.files) {
    const from = installers.find((i) => i.name === f.name)?.source ?? '';
    console.log(`  ${f.os.padEnd(7)} ${f.kind.padEnd(8)} ${human(f.bytes).padStart(9)}  ${f.name.padEnd(34)} ← ${basename(from)}`);
  }
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`desktop-manifest: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
