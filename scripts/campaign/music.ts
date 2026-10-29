/**
 * The kit's music (Phase 11, docs/PHASE11-PLAN.md «K»; docs/CAMPAIGNS.md §3.1). The owner's choice of 2026-10-24: the
 * videos carry background music from a free-licence library (commercial use, no credit), with a licence record beside
 * the kit — it replaced the silent videos of docs/PHASE7-PLAN.md:23.
 *
 *  - `music/tracks.json`: the record — the library, the licence (name, URL, the dated snapshot of its text in
 *    `music/licences/`), and per track its title, artist, pages, file URL, download date, sha256, size, length, role
 *    (`tour`, `ads-a`, `ads-b`, `ads-c`) and the start offsets the ads use. `music/LICENSES.md` is written from it
 *    (docs.ts), and both go into the kit's zip and the tour's.
 *  - The audio itself never goes in git: `fetch` downloads each file into `.tmp/music/` and checks its sha256; a render
 *    refuses a file whose sha256 differs. `MUSIC_PLACEHOLDER=1` (dev only, e.g. offline) mixes a synthesized pad instead,
 *    marked «placeholder» in the manifest — zip.ts and tour.ts refuse to pack it.
 *  - The mix (`makeBed`): the track's slice from its offset, 48 kHz stereo, a 0.5 s fade in and a 1.5 s fade out ending
 *    with the video (over its end card), then a TWO-PASS loudnorm — measured first, then applied with the measured
 *    values (linear when the track allows it) — to −14 LUFS integrated for the ads and the tour's master, −16 LUFS for
 *    the site's tour; a limiter at 4× the sample rate and ffmpeg's «fast» AAC coder (160k, 128k for the site) keep the
 *    ENCODED true peak ≤ −1.5 dBTP (the ceiling and a make-up gain searched against the measured file); then measured
 *    again (ebur128) and refused outside ±1 LU or above −1.5 dBTP.
 *  - Each concept plays one of the three ad tracks from its own offset (AD_BEDS), so the ads never all open on the
 *    same bar.
 *
 *   npx tsx scripts/campaign/music.ts fetch | check | measure <file>
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { ROOT, type ConceptId } from './kit.js';

export const MUSIC_SRC = resolve(ROOT, 'scripts/campaign/music');
export const MUSIC_DIR = resolve(ROOT, '.tmp/music');

export type Role = 'tour' | 'ads-a' | 'ads-b' | 'ads-c';
export type AdRole = Exclude<Role, 'tour'>;
export const ROLES: Role[] = ['tour', 'ads-a', 'ads-b', 'ads-c'];

export interface Track {
  role: Role;
  id: number;
  title: string;
  artist: string;
  tags: string;
  /** the library page that lists it (Mixkit has no page per track) and its download dialog */
  page: string;
  downloadPage: string;
  /** the file the library serves (what `fetch` downloads) */
  file: string;
  licence: string;
  licenceUrl: string;
  /** the licence's text as it was on the download date (relative to music/) */
  snapshot: string;
  downloaded: string;
  sha256: string;
  bytes: number;
  seconds: number;
  bpm: number | null;
  instrumental: string;
  /** the seconds a bed may start from (the ads: one per concept of AD_BEDS; the tour: its start) */
  offsets: number[];
  contentId: string;
}

export interface MusicRecord {
  decision: string;
  library: { name: string; operator: string; site: string; why: string };
  licence: { name: string; url: string; terms: string; snapshot: string; retrieved: string; allows: string; forbids: string; claims: string };
  tracks: Track[];
}

export function musicRecord(): MusicRecord {
  return JSON.parse(readFileSync(resolve(MUSIC_SRC, 'tracks.json'), 'utf8')) as MusicRecord;
}

export function trackOf(role: Role, rec = musicRecord()): Track {
  const t = rec.tracks.find((x) => x.role === role);
  if (!t) throw new Error(`music/tracks.json has no ${role} track`);
  return t;
}

export const trackFile = (t: Track): string => resolve(MUSIC_DIR, `${t.role}-${t.id}.mp3`);
const sha256 = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');

/** Which ad track each concept plays, and from which of its offsets (each concept its own start). */
export const AD_BEDS: Record<ConceptId, { role: AdRole; slot: number }> = {
  wa: { role: 'ads-a', slot: 0 }, fees: { role: 'ads-a', slot: 1 }, marks: { role: 'ads-a', slot: 2 }, team: { role: 'ads-a', slot: 3 },
  attend: { role: 'ads-b', slot: 0 }, site: { role: 'ads-b', slot: 1 }, chat: { role: 'ads-b', slot: 2 }, groups: { role: 'ads-b', slot: 3 },
  // 2026-10-29: «الكتب والمذكرات»
  books: { role: 'ads-b', slot: 4 },
  portal: { role: 'ads-c', slot: 0 }, trial: { role: 'ads-c', slot: 1 }, learn: { role: 'ads-c', slot: 2 }, allinone: { role: 'ads-c', slot: 3 },
  // 2026-10-29: «الحسابات», «مسح بالكاميرا», «ابدأ مركزك خطوة بخطوة» — each track's next offset
  accounting: { role: 'ads-a', slot: 4 }, camera: { role: 'ads-c', slot: 4 }, start: { role: 'ads-b', slot: 5 },
};

export function adBed(c: ConceptId, rec = musicRecord()): { track: Track; offset: number } {
  const b = AD_BEDS[c];
  const track = trackOf(b.role, rec);
  const offset = track.offsets[b.slot];
  if (offset == null) throw new Error(`music: ${b.role} has no offset #${b.slot} for ${c}`);
  return { track, offset };
}

/** The loudness targets (EBU R128 integrated, LUFS) and AAC bit rates; every encoded file is checked to ±1 LU, ≤ −1.5 dBTP. */
export const TARGETS = {
  ads: { lufs: -14, kbps: 160 },
  tour: { lufs: -14, kbps: 160 },
  site: { lufs: -16, kbps: 128 },
} as const;
export type Target = (typeof TARGETS)[keyof typeof TARGETS];
export const LUFS_TOLERANCE = 1;
export const MAX_TRUE_PEAK = -1.5;
/** loudnorm's ceiling: below the checked true peak, since the AAC encoder overshoots a little */
const LIMIT_TP = -2;
const FADE_IN = 0.5;
const FADE_OUT = 1.5;
/** a new value here re-mixes every cached bed */
const MIX_VERSION = 5;

/* ------------------------------------------------------------------------------------------------ the sources */

export interface Source { file: string; placeholder: boolean; label: string; sha256: string; seconds: number }

/**
 * A role's audio: the downloaded track when its sha256 is the record's; else, with MUSIC_PLACEHOLDER=1 only, a
 * synthesized DEV-ONLY pad; else an error that says how to get it.
 */
export function sourceOf(role: Role, rec = musicRecord()): Source {
  const t = trackOf(role, rec);
  const f = trackFile(t);
  if (existsSync(f)) {
    const got = sha256(f);
    if (got !== t.sha256) throw new Error(`music: ${relative(ROOT, f)} has sha256 ${got}, the record says ${t.sha256} — fetch it again (npx tsx scripts/campaign/music.ts fetch)`);
    return { file: f, placeholder: false, label: `${t.title} — ${t.artist} (Mixkit #${t.id}, ${t.role})`, sha256: t.sha256, seconds: t.seconds };
  }
  if (process.env.MUSIC_PLACEHOLDER === '1') return placeholder(role);
  throw new Error(`music: ${role} «${t.title}» is not in ${relative(ROOT, MUSIC_DIR)}/ — run: npx tsx scripts/campaign/music.ts fetch (or MUSIC_PLACEHOLDER=1 for a DEV-ONLY bed the zip refuses)`);
}

/** A soft synthesized pad (an A-minor chord, slow tremolo, low-passed): DEV ONLY, never packed. */
function placeholder(role: Role): Source {
  const f = resolve(MUSIC_DIR, 'placeholder', `${role}.wav`);
  if (!existsSync(f)) {
    mkdirSync(dirname(f), { recursive: true });
    const base = { tour: 220, 'ads-a': 196, 'ads-b': 233.08, 'ads-c': 174.61 }[role];
    const expr = [1, 1.2, 1.5, 2].map((k, i) => `${(0.18 - i * 0.03).toFixed(2)}*sin(2*PI*${(base * k).toFixed(2)}*t)`).join('+');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=${expr}|${expr}:s=48000:d=300`, '-af', 'tremolo=f=0.25:d=0.35,lowpass=f=1400', f]);
  }
  return { file: f, placeholder: true, label: `PLACEHOLDER (dev only, synthesized) for ${role}`, sha256: sha256(f), seconds: 300 };
}

/** Downloads every track that is missing (or differs) into .tmp/music/ and checks its sha256. */
export async function fetchTracks(rec = musicRecord()): Promise<void> {
  mkdirSync(MUSIC_DIR, { recursive: true });
  for (const t of rec.tracks) {
    const f = trackFile(t);
    if (existsSync(f) && sha256(f) === t.sha256) { console.log(`ok   ${relative(ROOT, f)} (${t.title} — ${t.artist})`); continue; }
    const res = await fetch(t.file, { headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) ECMS-Pro campaign kit' }, redirect: 'follow' });
    if (!res.ok) throw new Error(`music: ${t.file} answered ${res.status} — download it by hand from ${t.downloadPage} into ${relative(ROOT, f)}`);
    const body = Buffer.from(await res.arrayBuffer());
    const got = createHash('sha256').update(body).digest('hex');
    if (got !== t.sha256) throw new Error(`music: ${t.file} has sha256 ${got}, the record says ${t.sha256}: the library changed the file — listen to it, check the licence again and update tracks.json`);
    writeFileSync(`${f}.part`, body);
    renameSync(`${f}.part`, f);
    console.log(`got  ${relative(ROOT, f)} (${t.title} — ${t.artist}, ${(body.length / 1024 / 1024).toFixed(1)} MB, sha256 ok)`);
  }
}

/* ------------------------------------------------------------------------------------------------ loudness */

export interface Loudness { i: number; tp: number; lra: number }

/** EBU R128 of a file's (first) audio track: integrated loudness, true peak (dBTP), loudness range. */
export function measure(file: string): Loudness {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const out = r.stderr ?? '';
  const summary = out.slice(out.lastIndexOf('Summary:'));
  const num = (re: RegExp) => { const m = re.exec(summary); if (!m) throw new Error(`ebur128: no ${re} in the summary of ${file}`); return Number(m[1]); };
  return { i: num(/I:\s+(-?[\d.]+) LUFS/), tp: num(/Peak:\s+(-?[\d.]+|-inf) dBFS/), lra: num(/LRA:\s+(-?[\d.]+) LU/) };
}

/** Problems of a measured loudness against its target. */
export function loudnessProblems(l: Loudness, target: Target): string[] {
  const p: string[] = [];
  if (!Number.isFinite(l.i) || Math.abs(l.i - target.lufs) > LUFS_TOLERANCE) p.push(`loudness ${l.i} LUFS, want ${target.lufs} ± ${LUFS_TOLERANCE}`);
  if (!Number.isFinite(l.tp) || l.tp > MAX_TRUE_PEAK) p.push(`true peak ${l.tp} dBTP > ${MAX_TRUE_PEAK}`);
  return p;
}

/* ------------------------------------------------------------------------------------------------ the beds */

export interface Bed {
  file: string;
  role: Role;
  offset: number;
  seconds: number;
  lufs: number;
  truePeak: number;
  /** the track (title — artist (library #id, role)) or «PLACEHOLDER …» */
  label: string;
  placeholder: boolean;
  problems: string[];
}

/**
 * The AAC bed of one video: the track's slice [offset, offset + seconds], faded, loudness-normalized in two passes,
 * encoded once (the video encodes copy it). Cached beside `out` by what made it.
 */
export function makeBed(o: { role: Role; offset: number; seconds: number; target: Target; out: string }, rec = musicRecord()): Bed {
  const src = sourceOf(o.role, rec);
  const key = JSON.stringify({ v: MIX_VERSION, sha: src.sha256, offset: o.offset, seconds: o.seconds, target: o.target });
  const stampPath = `${o.out}.json`;
  if (existsSync(o.out) && existsSync(stampPath)) {
    const old = JSON.parse(readFileSync(stampPath, 'utf8')) as Bed & { key: string };
    if (old.key === key) return { ...old, file: o.out };
  }
  if (o.offset + o.seconds > src.seconds + 0.01) throw new Error(`music: ${o.role} lasts ${src.seconds} s, a bed of ${o.seconds} s from ${o.offset} s runs past its end`);
  mkdirSync(dirname(o.out), { recursive: true });
  const chain = [
    'aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo',
    `afade=t=in:st=0:d=${FADE_IN}`, `afade=t=out:st=${(o.seconds - FADE_OUT).toFixed(3)}:d=${FADE_OUT}`,
  ].join(',');
  const lra = 20;
  const input = ['-ss', String(o.offset), '-t', String(o.seconds), '-i', src.file];
  const tmp = `${o.out}.part.m4a`;
  // pass 1: measure the faded slice
  const r1 = spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...input, '-af', `${chain},loudnorm=I=${o.target.lufs}:TP=${LIMIT_TP}:LRA=${lra}:print_format=json`, '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const json = (r1.stderr ?? '').slice((r1.stderr ?? '').lastIndexOf('{'));
  const m = JSON.parse(json.slice(0, json.indexOf('}') + 1)) as Record<string, string>;
  // pass 2: apply with the measured values (linear when the slice allows it). Lossy coding lifts the decoded true peak
  // above what loudnorm left (ffmpeg's default «twoloop» AAC coder by up to 5 dB on some bass-heavy slices; its «fast»
  // coder, used here, by well under 1 dB), so a limiter at 4× the sample rate holds the peaks under a ceiling.
  const norm = `loudnorm=I=${o.target.lufs}:TP=${LIMIT_TP}:LRA=${lra}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
  // then a search, measured in the encoded bed: for each limiter ceiling from −2.5 dB down, a make-up gain before the
  // limiter brings the integrated loudness to the target (two refinements); the first mix within ±0.5 LU whose true
  // peak stays under the limit is kept
  let l: Loudness = { i: NaN, tp: NaN, lra: NaN };
  search: for (const ceiling of [-2.5, -3.5, -4.5, -5.5, -7, -9]) {
    let gain = 0;
    for (let k = 0; k < 3; k++) {
      const limiter = `volume=${gain.toFixed(2)}dB,aresample=192000,alimiter=limit=${(10 ** (ceiling / 20)).toFixed(4)}:attack=1:release=60:level=disabled:latency=1,aresample=48000`;
      execFileSync('ffmpeg', ['-v', 'error', '-y', ...input, '-af', `${chain},${norm},${limiter}`, '-c:a', 'aac', '-aac_coder', 'fast', '-b:a', `${o.target.kbps}k`, '-ar', '48000', '-ac', '2', '-t', String(o.seconds), '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', tmp]);
      l = measure(tmp);
      if (l.tp > MAX_TRUE_PEAK - 0.1) continue search;
      if (Math.abs(l.i - o.target.lufs) <= 0.5) break search;
      gain = Math.max(-6, Math.min(8, gain + (o.target.lufs - l.i)));
    }
  }
  renameSync(tmp, o.out);
  const bed: Bed = { file: o.out, role: o.role, offset: o.offset, seconds: o.seconds, lufs: l.i, truePeak: l.tp, label: src.label, placeholder: src.placeholder, problems: loudnessProblems(l, o.target) };
  writeFileSync(stampPath, `${JSON.stringify({ ...bed, key }, null, 1)}\n`);
  return bed;
}

/* ------------------------------------------------------------------------------------------------ the record's checks */

/** tracks.json complete and consistent; with `files`, every track downloaded with its sha256. */
export function musicProblems(files = false, rec = musicRecord()): string[] {
  const p: string[] = [];
  const roles = rec.tracks.map((t) => t.role).sort();
  if (roles.join() !== [...ROLES].sort().join()) p.push(`music/tracks.json: roles ${roles.join(', ')}, want ${ROLES.join(', ')}`);
  if (!existsSync(resolve(MUSIC_SRC, rec.licence.snapshot))) p.push(`music/${rec.licence.snapshot} (the licence snapshot) is missing`);
  for (const t of rec.tracks) {
    const w = `music/tracks.json ${t.role}`;
    for (const k of ['title', 'artist', 'page', 'downloadPage', 'file', 'licence', 'licenceUrl', 'snapshot', 'downloaded', 'contentId', 'instrumental'] as const) if (!t[k]) p.push(`${w}: no ${k}`);
    for (const k of ['page', 'downloadPage', 'file', 'licenceUrl'] as const) if (t[k] && !t[k].startsWith('https://')) p.push(`${w}: ${k} is not an https URL`);
    if (!/^[0-9a-f]{64}$/.test(t.sha256)) p.push(`${w}: sha256 is not 64 hex digits`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.downloaded)) p.push(`${w}: downloaded is not a date`);
    if (!existsSync(resolve(MUSIC_SRC, t.snapshot))) p.push(`${w}: its licence snapshot music/${t.snapshot} is missing`);
    if (!(t.seconds > 0) || !(t.bytes > 0)) p.push(`${w}: no length / size`);
    if (t.role === 'tour') {
      if (t.seconds < 190) p.push(`${w}: ${t.seconds} s is shorter than the tour (190 s at most)`);
    } else {
      const n = Object.values(AD_BEDS).filter((b) => b.role === t.role).length;
      if (t.offsets.length < n) p.push(`${w}: ${t.offsets.length} offsets for ${n} concepts`);
      if (new Set(t.offsets).size !== t.offsets.length) p.push(`${w}: two concepts start on the same offset`);
      for (const o of t.offsets) if (o + 30 > t.seconds) p.push(`${w}: a 30 s bed from ${o} s runs past the track's end (${t.seconds} s)`);
    }
    if (files) {
      const f = trackFile(t);
      if (!existsSync(f)) p.push(`${relative(ROOT, f)} is missing (npx tsx scripts/campaign/music.ts fetch)`);
      else if (sha256(f) !== t.sha256) p.push(`${relative(ROOT, f)}: sha256 differs from the record`);
    }
  }
  return p;
}

/** music/LICENSES.md: the human record, written from tracks.json by docs.ts (and packed with the kit and the tour). */
export function licensesMd(rec = musicRecord()): string {
  const roleUse: Record<Role, string> = {
    tour: 'the ~3-minute tour (docs/design/copy/tour.md): the 1080p master and the site\'s copy',
    'ads-a': `the ad videos of ${Object.entries(AD_BEDS).filter(([, b]) => b.role === 'ads-a').map(([c]) => c).join(', ')}`,
    'ads-b': `the ad videos of ${Object.entries(AD_BEDS).filter(([, b]) => b.role === 'ads-b').map(([c]) => c).join(', ')}`,
    'ads-c': `the ad videos of ${Object.entries(AD_BEDS).filter(([, b]) => b.role === 'ads-c').map(([c]) => c).join(', ')}`,
  };
  const rows = rec.tracks.map((t) => `| ${t.role} | «${t.title}» | ${t.artist} | ${roleUse[t.role]} | ${t.offsets.join(', ')} | ${Math.floor(t.seconds / 60)}:${String(Math.round(t.seconds % 60)).padStart(2, '0')} | \`${t.sha256}\` |`);
  const details = rec.tracks.map((t) => [
    `### ${t.role}: «${t.title}» — ${t.artist}`,
    '',
    `- Library: ${rec.library.name} #${t.id} (${t.tags})`,
    `- Listed on: ${t.page} · download dialog: ${t.downloadPage}`,
    `- File: ${t.file} — downloaded ${t.downloaded}, ${t.bytes} bytes, sha256 \`${t.sha256}\``,
    `- Licence: ${t.licence} (${t.licenceUrl}); its text as of ${rec.licence.retrieved}: \`licences/${t.snapshot.replace(/^licences\//, '')}\``,
    `- Instrumental: ${t.instrumental}${t.bpm ? `; ${t.bpm} BPM` : ''}`,
    `- Content ID: ${t.contentId}`,
  ].join('\n'));
  return `# The campaign music: the licence record

<!-- Written by scripts/campaign/docs.ts from scripts/campaign/music/tracks.json: edit the JSON, never this file. -->

${rec.decision}

**Library:** ${rec.library.name} (${rec.library.site}), operated by ${rec.library.operator}. ${rec.library.why}

**Licence:** ${rec.licence.name} — ${rec.licence.url} (and the Mixkit User Terms, ${rec.licence.terms}). The text as it
was on ${rec.licence.retrieved}: \`${rec.licence.snapshot}\` (keep it with the files: it is the proof against a claim).

- **Allows:** ${rec.licence.allows}.
- **Forbids:** ${rec.licence.forbids}.
- **A claim:** ${rec.licence.claims}

**TikTok:** upload the videos with their own music (this licensed track); do not add a track from TikTok's library to
an ad.

| Role | Track | Artist | Used by | Offsets (s) | Length | sha256 |
|---|---|---|---|---|---|---|
${rows.join('\n')}

${details.join('\n\n')}

**The mix:** each video's slice of its track, 48 kHz stereo, a ${FADE_IN} s fade in and a ${FADE_OUT} s fade out ending
with the video, two-pass loudnorm to ${TARGETS.ads.lufs} LUFS (the ads and the tour's 1080p master; AAC
${TARGETS.ads.kbps} kb/s) or ${TARGETS.site.lufs} LUFS (the site's tour; AAC ${TARGETS.site.kbps} kb/s), true peak ≤
${MAX_TRUE_PEAK} dBTP, measured again after encoding (the kit's manifest.csv: \`lufs\`, \`truePeak\`, \`music\`).
`;
}

/* ------------------------------------------------------------------------------------------------ main */

async function main(): Promise<void> {
  const cmd = process.argv[2];
  if (cmd === 'fetch') {
    await fetchTracks();
    const p = musicProblems(true);
    if (p.length) { console.error(p.join('\n')); process.exit(1); }
    return;
  }
  if (cmd === 'check') {
    const p = musicProblems(true);
    if (p.length) { console.error(`${p.length} problem(s):\n  ${p.join('\n  ')}`); process.exit(1); }
    console.log(`music: ${musicRecord().tracks.length} tracks, each downloaded with its sha256`);
    return;
  }
  if (cmd === 'measure' && process.argv[3]) { console.log(measure(process.argv[3])); return; }
  console.error('usage: npx tsx scripts/campaign/music.ts fetch | check | measure <file>');
  process.exit(2);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(ROOT, 'scripts/campaign/music.ts')) {
  main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
