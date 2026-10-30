#!/usr/bin/env node
// The desktop app's version lives in three files that must agree (docs/PHASE8-APPS-PLAN.md §5.1 item 7):
// apps/desktop/package.json, apps/desktop/src-tauri/Cargo.toml ([package]) and apps/desktop/src-tauri/tauri.conf.json
// (+ the app's own entry in src-tauri/Cargo.lock, so a `--locked` build never rewrites it).
//
// Usage:
//   node scripts/desktop-version.mjs                 print the version (exit 1 when the files disagree)
//   node scripts/desktop-version.mjs <x.y.z>         write <x.y.z> into the three files (+ Cargo.lock)
//   node scripts/desktop-version.mjs --check [<tag>] exit 1 unless the files agree, and agree with <tag>
//                                                   (`desktop-v0.2.0`, `refs/tags/desktop-v0.2.0` or `0.2.0`) when given
//        add --release: also exit 1 while tauri.conf.json's updater public key is the placeholder, or an updater
//        endpoint is not https (a tagged build is a release: .github/workflows/desktop.yml)
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DESKTOP = 'apps/desktop';
export const FILES = {
  packageJson: `${DESKTOP}/package.json`,
  cargoToml: `${DESKTOP}/src-tauri/Cargo.toml`,
  tauriConf: `${DESKTOP}/src-tauri/tauri.conf.json`,
  cargoLock: `${DESKTOP}/src-tauri/Cargo.lock`,
};
/** The crate's name in Cargo.toml / Cargo.lock. */
export const CRATE = 'ecms-pro';
/** update.rs PUBKEY_PLACEHOLDER: the committed value until the owner's updater key exists. */
export const PUBKEY_PLACEHOLDER = 'UPDATER_PUBLIC_KEY_NOT_SET';
/** x.y.z with an optional pre-release (no build metadata: Tauri's bundles carry the version in their file names). */
export const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

const CARGO_PACKAGE_VERSION = /^(\[package\][^[]*?^version\s*=\s*")([^"]*)(")/m;
const LOCK_VERSION = new RegExp(`^(\\[\\[package\\]\\]\\nname = "${CRATE}"\\nversion = ")([^"]*)(")`, 'm');
/** the top-level "version" of tauri.conf.json (two-space indent, before any nested object can hold one) */
const CONF_VERSION = /^(  "version":\s*")([^"]*)(")/m;

/** `desktop-v0.2.0` | `refs/tags/desktop-v0.2.0` | `v0.2.0` | `0.2.0` → `0.2.0`; null when it is not a version tag. */
export function tagVersion(tag) {
  const m = /^(?:refs\/tags\/)?(?:desktop-)?v?(.+)$/.exec(String(tag ?? '').trim());
  return m && SEMVER.test(m[1]) ? m[1] : null;
}

/** The version each file holds (null where it cannot be read). */
export function readVersions(root) {
  // a Windows checkout has CRLF line ends (core.autocrlf on the runners); the patterns read LF
  const read = (f) => readFileSync(join(root, f), 'utf8').replace(/\r\n/g, '\n');
  let pkg = null;
  try {
    pkg = JSON.parse(read(FILES.packageJson)).version ?? null;
  } catch {
    pkg = null;
  }
  return {
    packageJson: pkg,
    cargoToml: CARGO_PACKAGE_VERSION.exec(read(FILES.cargoToml))?.[2] ?? null,
    tauriConf: CONF_VERSION.exec(read(FILES.tauriConf))?.[2] ?? null,
    cargoLock: LOCK_VERSION.exec(read(FILES.cargoLock))?.[2] ?? null,
  };
}

/**
 * Problems with the versions (empty = fine): the files disagree, a version is not semver, or it differs from `want`.
 * @param {Record<string, string | null>} versions
 * @param {string | null} [want]
 */
export function versionProblems(versions, want = null) {
  const out = [];
  for (const [file, v] of Object.entries(versions)) {
    if (!v) out.push(`${FILES[file]}: no version found`);
    else if (!SEMVER.test(v)) out.push(`${FILES[file]}: «${v}» is not x.y.z`);
  }
  const distinct = [...new Set(Object.values(versions).filter(Boolean))];
  if (distinct.length > 1) out.push(`the files disagree: ${Object.entries(versions).map(([f, v]) => `${FILES[f]}=${v}`).join(', ')}`);
  if (want && distinct.length === 1 && distinct[0] !== want) out.push(`the files say ${distinct[0]}, the tag says ${want}`);
  return out;
}

/** Release-only problems: the updater public key still the placeholder, an endpoint that is not https. */
export function releaseProblems(root) {
  const conf = JSON.parse(readFileSync(join(root, FILES.tauriConf), 'utf8'));
  const updater = conf?.plugins?.updater ?? {};
  const out = [];
  const pubkey = typeof updater.pubkey === 'string' ? updater.pubkey.trim() : '';
  if (!pubkey || pubkey === PUBKEY_PLACEHOLDER) out.push(`${FILES.tauriConf}: plugins.updater.pubkey is not set (the owner's updater key, §5.2)`);
  const endpoints = Array.isArray(updater.endpoints) ? updater.endpoints : [];
  if (!endpoints.length) out.push(`${FILES.tauriConf}: plugins.updater.endpoints is empty`);
  for (const e of endpoints) if (!/^https:\/\//.test(String(e))) out.push(`${FILES.tauriConf}: updater endpoint ${e} is not https`);
  if (updater.dangerousInsecureTransportProtocol) out.push(`${FILES.tauriConf}: plugins.updater.dangerousInsecureTransportProtocol is on`);
  if (updater.requireSignedVersion !== true) out.push(`${FILES.tauriConf}: plugins.updater.requireSignedVersion is off`);
  return out;
}

/** Write `version` into the three files (+ Cargo.lock), keeping everything else byte for byte. */
export function writeVersion(root, version) {
  if (!SEMVER.test(version)) throw new Error(`«${version}» is not x.y.z`);
  const edit = (file, re) => {
    const path = join(root, file);
    const text = readFileSync(path, 'utf8');
    if (!re.test(text)) throw new Error(`${file}: no version to replace`);
    writeFileSync(path, text.replace(re, `$1${version}$3`));
  };
  edit(FILES.packageJson, /^(  "version":\s*")([^"]*)(")/m);
  edit(FILES.cargoToml, CARGO_PACKAGE_VERSION);
  edit(FILES.tauriConf, CONF_VERSION);
  edit(FILES.cargoLock, LOCK_VERSION);
}

function main(argv) {
  const root = resolve(process.env.DESKTOP_VERSION_ROOT ?? join(import.meta.dirname, '..'));
  const release = argv.includes('--release');
  const args = argv.filter((a) => a !== '--release');
  if (args[0] === '--check') {
    if (args.length > 2) throw new Error('usage: desktop-version.mjs --check [<tag>] [--release]');
    let want = null;
    if (args[1] !== undefined) {
      want = tagVersion(args[1]);
      if (!want) throw new Error(`«${args[1]}» is not a desktop version tag (desktop-v<x.y.z>)`);
    }
    const problems = [...versionProblems(readVersions(root), want), ...(release ? releaseProblems(root) : [])];
    if (problems.length) {
      for (const p of problems) console.error(`desktop-version: ${p}`);
      process.exit(1);
    }
    console.log(`desktop version ${readVersions(root).tauriConf}${want ? ` = tag ${args[1]}` : ''}${release ? ' (release checks passed)' : ''}`);
    return;
  }
  if (args.length === 0) {
    const versions = readVersions(root);
    const problems = versionProblems(versions);
    if (problems.length) {
      for (const p of problems) console.error(`desktop-version: ${p}`);
      process.exit(1);
    }
    console.log(versions.tauriConf);
    return;
  }
  if (args.length !== 1 || args[0].startsWith('-')) throw new Error('usage: desktop-version.mjs [<x.y.z> | --check [<tag>] [--release]]');
  writeVersion(root, args[0]);
  console.log(`desktop version → ${args[0]} (${Object.values(FILES).join(', ')})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`desktop-version: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
}
