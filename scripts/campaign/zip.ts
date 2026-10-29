/**
 * Packs the rendered kit for the owner (docs/CAMPAIGNS.md §1): `.tmp/campaign/ECMS-Pro-campaign-kit-<date>.zip`, one
 * folder per platform holding the files that platform takes (a file used by two platforms is in both folders), the
 * copy CSVs next to them, the plan's tables, this kit's manifest, docs/CAMPAIGNS.md, a README.txt and (Phase 11) the
 * music's licence record (`music/LICENSES.md`, `music/tracks.json`, the licence snapshot). Only files of the expected
 * list (docs/campaigns/creatives.csv) whose spec check passed are packed, and only videos whose bed is a licensed track
 * whose download matches the record's sha256 (never the DEV-ONLY placeholder); anything else fails the run.
 *
 * A small ZIP writer (no dependency): PNG / MP4 stored (already compressed), text deflated, UTF-8 names, CRC-32 from
 * node:zlib, one fixed timestamp (the kit's date) so the archive's bytes depend only on its contents.
 *
 *   npx tsx scripts/campaign/zip.ts [--date YYYY-MM-DD] [--concept <name>[,<name>…]] [--name <archive name>]
 *
 * `--concept <name>` (2026-10-29): one concept added to a released kit — `ECMS-Pro-campaign-kit-<name>-<date>.zip` holds
 * only that concept's files (by platform), with the same copy CSVs, CAMPAIGNS.md, manifest and music licence record.
 * Several names (`--concept accounting,camera,start`) make one add-on archive of them all; `--name` sets the archive's
 * name (its file and top folder, e.g. `ECMS-Pro-campaign-kit-2026-10-29b`) instead of the one built from the names.
 */
import { closeSync, existsSync, openSync, readFileSync, renameSync, statSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { csvFiles, parseCsv } from './docs.js';
import { BUDGET, MONTH, WA_SALES } from './copy.js';
import { CONCEPTS, KIT, OUT, ROOT, SAFE } from './kit.js';
import { MUSIC_SRC, musicProblems, musicRecord } from './music.js';
import { PACK, PRICE } from './prices.js';

export interface Entry { name: string; data: Buffer; compress: boolean }

/** Cairo's date (the kit's name and every entry's timestamp). */
export function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function dosTime(date: string): { time: number; day: number } {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return { time: 12 << 11, day: ((y - 1980) << 9) | (m << 5) | d };
}

export function writeZip(path: string, entries: Entry[], date: string): { bytes: number; files: number } {
  const tmp = `${path}.part`;
  const fd = openSync(tmp, 'w');
  const { time, day } = dosTime(date);
  const central: Buffer[] = [];
  let offset = 0;
  const put = (b: Buffer) => { writeSync(fd, b); offset += b.length; };
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data);
    const body = e.compress ? deflateRawSync(e.data, { level: 9 }) : e.data;
    const method = e.compress ? 8 : 0;
    if (body.length >= 0xffffffff || offset >= 0xffffffff) throw new Error('the kit outgrew a plain ZIP (4 GB)');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);            // version needed
    local.writeUInt16LE(0x0800, 6);        // UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const at = offset;
    put(local); put(name); put(body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(0x0314, 4);            // made by: unix, 2.0
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(method, 10);
    c.writeUInt16LE(time, 12);
    c.writeUInt16LE(day, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(e.data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE((0o100644 << 16) >>> 0, 38); // -rw-r--r--
    c.writeUInt32LE(at, 42);
    central.push(Buffer.concat([c, name]));
  }
  const cdStart = offset;
  for (const c of central) put(c);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(offset - cdStart, 12);
  end.writeUInt32LE(cdStart, 16);
  put(end);
  closeSync(fd);
  renameSync(tmp, path);
  return { bytes: statSync(path).size, files: entries.length };
}

/* ------------------------------------------------------------------------------------------------ the kit's layout */

const COPY_FOR: Record<string, string[]> = {
  meta: ['meta-ads.csv'],
  google: ['google-rsa.csv', 'google-assets.csv', 'google-keywords.csv', 'google-negatives.csv'],
  tiktok: ['tiktok-ads.csv'],
  plan: ['utm-urls.csv', 'budget-plan.csv', 'audiences.csv', 'creatives.csv'],
};

/** The music's licence record, packed with the kit and the tour (`music/…`). */
export function musicEntries(root: string): Entry[] {
  const rec = musicRecord();
  const files = ['LICENSES.md', 'tracks.json', rec.licence.snapshot, ...rec.tracks.map((t) => t.snapshot)];
  return [...new Set(files)].map((f) => ({ name: `${root}/music/${f}`, data: readFileSync(resolve(MUSIC_SRC, f)), compress: true }));
}

function readme(date: string, counts: Record<string, Record<string, number>>, total: number): string {
  const line = (p: string) => Object.entries(counts[p] ?? {}).map(([k, n]) => `${n} ${k}`).join(', ');
  const rec = musicRecord();
  const concepts = CONCEPTS.map((c) => `${c.name} (${c.title})`).join(';\n  ');
  return `ECMS Pro — campaign kit ${date}
=====================================

Everything here is built from real screenshots and clips of ECMS Pro, on fictitious data («مركز النور التعليمي»,
phones 0100000xxxx). The plan, the copy and the launch checklist: CAMPAIGNS.md (in this folder) — read §10 before the
first ad: no ad should run before the tracking is set up and consent v2 is published.

Folders
-------
meta/     Facebook and Instagram (${line('meta')})
          images: 1080x1350 (feed 4:5, the default), 1080x1080 (feed 1:1), 1080x1920 (Stories / Reels 9:16),
          1200x628 (right column). Videos: 1080x1080 15 s (feed), 1080x1920 15 s / 30 s (Reels, Stories),
          1920x1080 30 s (in-stream). One ad = one concept, with placement asset customization.
          meta-ads.csv: primary text, headline, description, CTA button, the assets and the final URL of every ad.
google/   Google Ads (${line('google')})
          images 1200x628 and 1200x1200 and logos 1200x1200 / 1200x300: Search image and logo assets.
          videos: 1920x1080 30 s for YouTube / Demand Gen later (upload them to YouTube first; YouTube Shorts and
          Demand Gen can reuse the 9:16 and 1:1 files of meta/videos).
          google-rsa.csv (15 headlines ≤ 30, 4 descriptions ≤ 90 per ad group, counted), google-assets.csv,
          google-keywords.csv (Google Ads Editor format in the editor_format column), google-negatives.csv.
tiktok/   TikTok (${line('tiktok')})
          videos 1080x1920 15 s and 30 s; images 1080x1920. tiktok-ads.csv: ad text ≤ 100, CTA, final URL.
plan/     utm-urls.csv (the ready URL of every ad), budget-plan.csv (under ${BUDGET.ceiling.toLocaleString('en-US')} EGP a month),
          audiences.csv, creatives.csv (every creative and where it goes).
manifest.csv  every file with its size, duration, fps, codec, audio (measured LUFS and true peak, the music track),
          bytes, the on-image text share and its spec check.
music/    the music's licence record: LICENSES.md (read it before uploading), tracks.json, the licence text as of
          ${rec.licence.retrieved} (licences/). Keep it: it is the proof against a copyright claim.

File names
----------
<concept>_<ar|en>_<width>x<height>.png            e.g. whatsapp_ar_1080x1350.png
<concept>_<ar|en>_<width>x<height>_<15|30>s.mp4   e.g. fees_ar_1080x1920_15s.mp4
Every concept has images in both languages and four videos in Arabic AND English. The concepts:
  ${concepts}.

Specs (checked for every file, see manifest.csv)
------------------------------------------------
- Images: PNG at the exact size; overlay text under 20% of the picture; under 5 MB (Google) / 30 MB (Meta).
- Videos: H.264 High, 30 fps, exactly 15 or 30 s, faststart, ONE AAC track (48 kHz stereo): licensed background music
  (the owner's choice of 2026-10-24; ${rec.library.name}, ${rec.licence.name}, no credit needed) at -14 LUFS, true peak
  at most -1.5 dBTP; the captions are burnt in, so the message holds with the sound off. 9:16 texts stay inside the
  Reels / Stories / TikTok safe zone (top ${SAFE.tall.top} px, bottom ${SAFE.tall.bottom} px, left ${SAFE.tall.left} px, right ${SAFE.tall.right} px
  free of text).
- TikTok: upload the videos as they are, with their own music; never add music from TikTok's library to an ad.

Names and links
---------------
Campaigns: p7_<objective>_<audience>_<yyyymm> (this kit: ${MONTH}); ads: the utm_content of plan/utm-urls.csv.
Landing pages: https://ecms.tadreb.live/p/whatsapp-messages, /p/attendance-reception, /p/fees-receipts,
/p/center-website, /p/learning-video, /p/books, /p/accounting, /, /pricing, and the feature pages (/features/portal,
/features/marks, /features/roles, /features/whatsapp-chat, /features/groups-schedules, /features/reception,
/features/dashboard). Sales WhatsApp: ${WA_SALES.display}.

Claims: only what the product does (14-day trial without payment details; «الباقة الأساسية» ${PRICE.basic.month} EGP a month or
${PRICE.basic.year} EGP a year and «باقة التعلّم» ${PRICE.learning.month} EGP a month or ${PRICE.learning.year} a year, VAT included; extra learning
storage ${PACK.size.en} for ${PRICE.pack.month} EGP a month; WhatsApp from the center's own number with ticks; ...). Protected video only in the
owner's approved words (encrypted videos that do not play outside the student's account; one device at a time and a limit
on devices; a moving watermark that reveals who leaked the video): never DRM, never "cannot be recorded". No
testimonials, no customer counts, no rankings, no invented numbers. Every Arabic text is Egyptian MSA.

${total} files.
`;
}

function main(): void {
  const di = process.argv.indexOf('--date');
  const date = di >= 0 ? process.argv[di + 1]! : today();
  const ci = process.argv.indexOf('--concept');
  const concepts = ci >= 0 ? process.argv[ci + 1]!.split(',').filter(Boolean) : [];
  for (const n of concepts) if (!CONCEPTS.some((c) => c.name === n)) throw new Error(`--concept ${n}: no such concept`);
  const concept = concepts.length ? concepts.join('-') : null;
  const ni = process.argv.indexOf('--name');
  const name = ni >= 0 ? process.argv[ni + 1]! : null;
  if (name != null && !/^[A-Za-z0-9._-]+$/.test(name)) throw new Error(`--name ${name}: letters, digits, «.», «_» and «-» only`);
  const manifestPath = resolve(KIT, 'manifest.json');
  if (!existsSync(manifestPath)) throw new Error('no manifest: run scripts/campaign/render.ts first');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { file: string; checks: string; platforms: string[]; kind: string; audio: string; music: string }[];
  const byFile = new Map(manifest.map((m) => [m.file, m]));
  const expected = parseCsv(csvFiles().get('creatives.csv')!).slice(1).filter((r) => !concepts.length || concepts.includes(r[2]!)).map((r) => r[0]!);
  const missing = expected.filter((f) => byFile.get(f)?.checks !== 'ok' || !existsSync(resolve(KIT, f)));
  if (missing.length) throw new Error(`not packing a kit with missing or failing files:\n  ${missing.join('\n  ')}`);
  // Phase 11: only licensed music — every video's bed a downloaded track with the record's sha256, never the placeholder
  const unlicensed = expected.filter((f) => byFile.get(f)!.kind === 'video' && (byFile.get(f)!.audio !== 'aac' || !byFile.get(f)!.music || byFile.get(f)!.music.startsWith('PLACEHOLDER')));
  const music = musicProblems(true);
  if (unlicensed.length || music.length) throw new Error(`not packing a kit without its licensed music:\n  ${[...music, ...unlicensed.map((f) => `${f}: ${byFile.get(f)!.music || 'no music'}`)].join('\n  ')}`);

  const root = name ?? (concept ? `ECMS-Pro-campaign-kit-${concept}-${date}` : `ECMS-Pro-campaign-kit-${date}`);
  const entries: Entry[] = [];
  const counts: Record<string, Record<string, number>> = {};
  for (const f of expected) {
    const m = byFile.get(f)!;
    const data = readFileSync(resolve(KIT, f));
    const base = f.split('/').pop()!;
    const sub = m.kind === 'logo' ? 'logos' : m.kind === 'video' ? 'videos' : 'images';
    for (const p of m.platforms) {
      entries.push({ name: `${root}/${p}/${sub}/${base}`, data, compress: false });
      counts[p] ??= {};
      counts[p][sub] = (counts[p][sub] ?? 0) + 1;
    }
  }
  const csv = csvFiles();
  for (const [folder, names] of Object.entries(COPY_FOR)) for (const n of names) entries.push({ name: `${root}/${folder}/${n}`, data: Buffer.from(csv.get(n)!, 'utf8'), compress: true });
  const manifestCsv = readFileSync(resolve(KIT, 'manifest.csv'), 'utf8');
  const keepRow = (line: string, i: number) => i === 0 || !concept || expected.some((f) => line.startsWith(`${f},`) || line.startsWith(`"${f}"`));
  entries.push({ name: `${root}/manifest.csv`, data: Buffer.from(manifestCsv.split('\n').filter((x, i) => !x || keepRow(x, i)).join('\n'), 'utf8'), compress: true });
  entries.push({ name: `${root}/CAMPAIGNS.md`, data: readFileSync(resolve(ROOT, 'docs/CAMPAIGNS.md')), compress: true });
  entries.push(...musicEntries(root));
  const total = entries.length + 1;
  // the section of CAMPAIGNS.md that holds each add-on concept's Meta ads (§13.5 books, §13.6 the three of 2026-10-29)
  const section = (n: string) => (n === 'books' ? '§13.5' : ['accounting', 'camera', 'start'].includes(n) ? '§13.6' : '§4.1');
  const intro = concepts.length === 1
    ? `This archive adds ONE concept to the released kit: ${CONCEPTS.find((c) => c.name === concept)!.title} (${concept}_*), in Arabic and English, every format.\nIts Meta ads, copy and links: CAMPAIGNS.md ${section(concept!)}.\n\n`
    : concepts.length
      ? `This archive adds ${concepts.length} concepts to the released kit, in Arabic and English, every format:\n${concepts.map((n) => `  ${n}_* — ${CONCEPTS.find((c) => c.name === n)!.title} (its Meta ads, copy and links: CAMPAIGNS.md ${section(n)})`).join('\n')}\n\n`
      : '';
  entries.unshift({ name: `${root}/README.txt`, data: Buffer.from(intro + readme(date, counts, total), 'utf8'), compress: true });
  entries.sort((a, b) => (a.name.endsWith('README.txt') ? -1 : b.name.endsWith('README.txt') ? 1 : a.name.localeCompare(b.name)));

  const out = resolve(OUT, `${root}.zip`);
  const { bytes, files } = writeZip(out, entries, date);
  console.log(`${out.replace(`${ROOT}/`, '')}: ${files} files, ${(bytes / 1024 / 1024).toFixed(1)} MB`);
  for (const [p, c] of Object.entries(counts)) console.log(`  ${p}: ${Object.entries(c).map(([k, n]) => `${n} ${k}`).join(', ')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(ROOT, 'scripts/campaign/zip.ts')) main();
