/**
 * Renders the campaign kit (docs/CAMPAIGNS.md §9, docs/PHASE7-PLAN.md §F) from the real showcase media
 * (docs/SHOWCASE.md: `.tmp/showcase/shots/<view>/*.png`, `.tmp/showcase/clips/*.mp4`):
 *
 *  - statics: every concept × language × format of kit.ts, a PNG through Google Chrome (HarfBuzz shaping, Rubik from
 *    the repo), checked in the page — the on-image text share (≤ 20%), the headline on ≤ 2 lines, no overflow, the
 *    copy off the pictures, every text inside its safe zone, Rubik loaded;
 *  - videos: the storyboards of kit.ts on the compose stage, stepped frame by frame in virtual time (1/30 s) and each
 *    frame grabbed over CDP (`Page.captureScreenshot`), then ffmpeg → H.264 High, 30 fps, yuv420p BT.709, faststart,
 *    with its music bed (Phase 11, the owner's choice of 2026-10-24: music.ts mixes each concept's slice of its licensed
 *    track to −14 LUFS once per length; the encode maps it as the second input and copies it): exactly ONE AAC track,
 *    48 kHz stereo, measured again in the file (±1 LU, ≤ −1.5 dBTP). Stepping makes every frame exact: a live
 *    `Page.startScreencast` drops and repeats frames while a page decodes pictures under load;
 *  - the logo assets (Google's business logo 1:1 and 4:1);
 *  - `manifest.csv` / `manifest.json`: every file with its dimensions, duration, fps, codec, audio (codec, measured
 *    LUFS and true peak, the track), size, text share, the platforms it is for and the result of its spec check. Any
 *    failed check → exit 1.
 *
 *   npx tsx scripts/campaign/render.ts [--statics] [--videos] [--only <substring>] [--workers 4] [--guides]
 *
 * Output: `.tmp/campaign/kit/{images,videos,logos}/…` (never committed), work files in `.tmp/campaign/work/`.
 */
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, resolve, sep } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import {
  COMMON, CONCEPTS, CUTS, FPS, KIT, LANGS, ROOT, SAFE, STATIC_FORMATS, VIDEO_FORMATS, WORK, X264,
  conceptOf, cutFor, showcaseDirs, showcaseFile, staticName, videoConcepts, videoName,
  type Concept, type ConceptId, type Cut, type Lang, type Platform, type StaticFormat, type VideoFormat,
} from './kit.js';
import { TARGETS, adBed, loudnessProblems, makeBed, measure, type Bed } from './music.js';

/* ------------------------------------------------------------------------------------------------ args */

const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(n);
const opt = (n: string, d: string) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1]! : d; };
const ONLY = opt('--only', '');
const WORKERS = Number(opt('--workers', '4'));
const GUIDES = flag('--guides');
const doStatics = flag('--statics') || !flag('--videos');
const doVideos = flag('--videos') || !flag('--statics');
const pick = (name: string) => !ONLY || name.includes(ONLY);

const SHOWCASE_DIRS = showcaseDirs();
const shown = (rel: string) => showcaseFile(rel, SHOWCASE_DIRS);
const CLIP_FRAMES = resolve(WORK, 'clips');
/** The bed is already AAC 48 kHz stereo at −14 LUFS (music.ts): copied into the MP4. */
const AUDIO = ['-c:a', 'copy'];
const SAMPLE_DIR = resolve(WORK, 'samples');
const BED_DIR = resolve(WORK, 'beds');

export interface ManifestRow {
  file: string;            // path inside the kit
  kind: 'image' | 'video' | 'logo';
  concept: string;
  lang: Lang | '';
  format: string;
  ratio: string;
  width: number;
  height: number;
  seconds: number | '';
  fps: number | '';
  codec: string;
  /** Phase 11: `aac` (one track, 48 kHz stereo) on every video; '' for a picture */
  audio: 'aac' | '';
  /** the video's measured integrated loudness (LUFS) and true peak (dBTP) */
  lufs: number | '';
  truePeak: number | '';
  /** the music bed: «title — artist (library #id, role)» from its offset, or «PLACEHOLDER …» (dev only: never packed) */
  music: string;
  bytes: number;
  maxBytes: number;
  textRatio: number | '';
  platforms: Platform[];
  use: string;
  landing: string;
  checks: string;          // 'ok' or the problems
}

/* ------------------------------------------------------------------------------------------------ the static server */

const MOUNTS: [string, string][] = [
  ['/compose/', resolve(ROOT, 'scripts/campaign/compose')],
  ['/fontsource/', resolve(ROOT, 'node_modules/@fontsource-variable/rubik')],
  ['/clips/', CLIP_FRAMES],
];
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };

export function serve(): Promise<{ server: Server; origin: string }> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]!);
    // the showcase's pictures: this run's first, then the base generation's (showcaseFile)
    if (path.startsWith('/shots/')) {
      const rel = path.slice(1);
      const file = /^shots\/[a-z-]+\/[A-Za-z0-9.-]+\.png$/.test(rel) ? shown(rel) : null;
      if (!file) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=3600' });
      createReadStream(file).pipe(res);
      return;
    }
    const mount = MOUNTS.find(([p]) => path.startsWith(p));
    if (!mount) { res.writeHead(404).end(); return; }
    const file = resolve(mount[1], path.slice(mount[0].length));
    if (!file.startsWith(mount[1] + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'max-age=3600' });
    createReadStream(file).pipe(res);
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })));
}

/* ------------------------------------------------------------------------------------------------ inputs */

function checkInputs(): void {
  const missing: string[] = [];
  const need = (rel: string) => { if (!shown(rel)) missing.push(rel); };
  // the statics in both languages; a storyboard's pictures in the languages it is for — 2026-10-29: of the concepts
  // this run renders only (`--only accounting` needs no other concept's pictures)
  const rendered = (c: Concept) => LANGS.some((l) => STATIC_FORMATS.some((f) => pick(staticName(c, l, f))) || VIDEO_FORMATS.some((f) => pick(videoName(c, l, f))));
  const pics = [
    ...CONCEPTS.filter(rendered).flatMap((c) => [c.main, c.second].map((pic) => ({ pic, langs: LANGS }))),
    ...CUTS.filter((c) => rendered(conceptOf(c.concept))).flatMap((c) => c.scenes.flatMap((s) => (s.kind === 'pic' ? [{ pic: s.pic, langs: c.langs }] : []))),
  ];
  for (const { pic: p, langs } of pics) {
    if (p.src.startsWith('clip:')) need(`clips/${p.src.slice(5)}.mp4`);
    else for (const l of langs) need(`shots/${l}-${p.view}/${(l === 'en' && p.en?.src) || p.src}.png`);
  }
  if (missing.length) throw new Error(`missing showcase media:\n  ${[...new Set(missing)].join('\n  ')}`);
}

/** The named clips as 30 fps JPEG frames under work/clips/<name>/ (kept while the clip is unchanged); the frame counts. */
export function clipFrames(list: Iterable<string>): Record<string, number> {
  const names = new Set(list);
  const counts: Record<string, number> = {};
  for (const name of names) {
    const src = shown(`clips/${name}.mp4`)!;
    const dir = resolve(CLIP_FRAMES, name);
    const stamp = resolve(dir, '.stamp');
    const want = `${statSync(src).size}:${statSync(src).mtimeMs}`;
    if (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== want) {
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-vf', `fps=${FPS}`, '-q:v', '2', resolve(dir, '%05d.jpg')]);
      writeFileSync(stamp, want);
    }
    counts[name] = readdirSync(dir).filter((f) => f.endsWith('.jpg')).length;
  }
  return counts;
}

/* ------------------------------------------------------------------------------------------------ file checks */

function pngSize(file: string): { w: number; h: number } {
  const b = readFileSync(file);
  if (b.toString('ascii', 1, 4) !== 'PNG') throw new Error(`${file} is not a PNG`);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

export interface Probe {
  width: number; height: number; codec: string; profile: string; level: number; pix: string; fps: string; seconds: number; faststart: boolean;
  /** the number of audio tracks, and the first one's codec, sample rate and channels */
  audio: number; audioCodec: string; audioHz: number; audioChannels: number;
}

export function probe(file: string): Probe {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]).toString()) as {
    streams: { codec_type: string; codec_name: string; profile?: string; level?: number; pix_fmt?: string; width?: number; height?: number; r_frame_rate?: string; sample_rate?: string; channels?: number }[];
    format: { duration: string };
  };
  const v = j.streams.find((s) => s.codec_type === 'video')!;
  const a = j.streams.filter((s) => s.codec_type === 'audio');
  // faststart: the moov atom comes before mdat
  const head = readFileSync(file).subarray(0, 1 << 20);
  const moov = head.indexOf('moov');
  const mdat = head.indexOf('mdat');
  return {
    width: v.width!, height: v.height!, codec: v.codec_name, profile: v.profile ?? '', level: v.level ?? 0, pix: v.pix_fmt ?? '', fps: v.r_frame_rate ?? '',
    seconds: Number(j.format.duration), faststart: moov >= 0 && (mdat < 0 || moov < mdat),
    audio: a.length, audioCodec: a[0]?.codec_name ?? '', audioHz: Number(a[0]?.sample_rate ?? 0), audioChannels: a[0]?.channels ?? 0,
  };
}

/** Exactly one AAC track, 48 kHz stereo (Phase 11: every video carries its music bed). */
export function audioTrackProblems(p: Probe): string[] {
  if (p.audio !== 1) return [`${p.audio} audio tracks, want exactly one`];
  const out: string[] = [];
  if (p.audioCodec !== 'aac') out.push(`audio codec ${p.audioCodec}, want aac`);
  if (p.audioHz !== 48000) out.push(`audio at ${p.audioHz} Hz, want 48000`);
  if (p.audioChannels !== 2) out.push(`${p.audioChannels} audio channels, want stereo`);
  return out;
}

/* ------------------------------------------------------------------------------------------------ statics */

async function renderStatics(browser: Browser, origin: string, rows: ManifestRow[]): Promise<number> {
  let failed = 0;
  const jobs: { c: Concept; lang: Lang; f: StaticFormat }[] = [];
  for (const c of CONCEPTS) for (const lang of LANGS) for (const f of STATIC_FORMATS) if (pick(staticName(c, lang, f))) jobs.push({ c, lang, f });
  const queue = [...jobs];
  const one = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { c, lang, f } = job;
      const page = await browser.newPage({ viewport: { width: f.w, height: f.h }, deviceScaleFactor: 1 });
      try {
        await page.goto(`${origin}/compose/static.html`);
        const safe = f.layout === 'story' ? SAFE.story : { top: 20, bottom: 20, left: 20, right: 20 };
        const spec = { format: f, lang, concept: c, common: COMMON, safe, maxLines: 2, devicesInside: true };
        await page.evaluate(async (s) => { await (window as unknown as KitWindow).KIT.renderStatic(s); }, spec);
        const res = await page.evaluate((s) => (window as unknown as KitWindow).KIT.check(s), spec);
        if (GUIDES && f.layout === 'story') await page.evaluate((s) => (window as unknown as KitWindow).KIT.guides(s), SAFE.story);
        const rel = `images/${c.name}/${staticName(c, lang, f)}`;
        const out = resolve(KIT, rel);
        mkdirSync(resolve(out, '..'), { recursive: true });
        await page.screenshot({ path: out, type: 'png', animations: 'disabled' });
        const size = pngSize(out);
        const bytes = statSync(out).size;
        const problems = [...res.problems];
        if (size.w !== f.w || size.h !== f.h) problems.push(`size ${size.w}×${size.h}, want ${f.w}×${f.h}`);
        if (bytes > f.maxBytes) problems.push(`${bytes} bytes > ${f.maxBytes}`);
        if (res.textRatio > f.maxText) problems.push(`text ${(res.textRatio * 100).toFixed(1)}% > ${f.maxText * 100}%`);
        if (problems.length) failed++;
        rows.push({
          file: rel, kind: 'image', concept: c.name, lang, format: f.id, ratio: f.ratio, width: size.w, height: size.h, seconds: '', fps: '', codec: 'png', audio: '', lufs: '', truePeak: '', music: '',
          bytes, maxBytes: f.maxBytes, textRatio: Number(res.textRatio.toFixed(4)), platforms: f.platforms, use: f.use, landing: c.landing, checks: problems.length ? problems.join(' | ') : 'ok',
        });
        console.log(`${problems.length ? 'FAIL' : 'ok  '} ${rel} text ${(res.textRatio * 100).toFixed(1)}%${problems.length ? `\n     ${problems.join('\n     ')}` : ''}`);
      } finally {
        await page.close();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, WORKERS) }, one));
  return failed;
}

async function renderLogos(browser: Browser, origin: string, rows: ManifestRow[]): Promise<number> {
  let failed = 0;
  for (const f of [{ w: 1200, h: 1200, id: '1200x1200', ratio: '1x1' }, { w: 1200, h: 300, id: '1200x300', ratio: '4x1' }]) {
    const name = `ecms-pro_logo_${f.id}.png`;
    if (!pick(name)) continue;
    const page = await browser.newPage({ viewport: { width: f.w, height: f.h }, deviceScaleFactor: 1 });
    await page.goto(`${origin}/compose/static.html`);
    await page.evaluate(async (s) => { await (window as unknown as KitWindow).KIT.renderLogo(s); }, { format: f });
    const rel = `logos/${name}`;
    const out = resolve(KIT, rel);
    mkdirSync(resolve(out, '..'), { recursive: true });
    await page.screenshot({ path: out, type: 'png' });
    await page.close();
    const size = pngSize(out);
    const bytes = statSync(out).size;
    const ok = size.w === f.w && size.h === f.h && bytes <= 5 * 1024 * 1024;
    if (!ok) failed++;
    rows.push({ file: rel, kind: 'logo', concept: 'logo', lang: '', format: f.id, ratio: f.ratio, width: size.w, height: size.h, seconds: '', fps: '', codec: 'png', audio: '', lufs: '', truePeak: '', music: '', bytes, maxBytes: 5 * 1024 * 1024, textRatio: '', platforms: ['google'], use: f.ratio === '1x1' ? 'Google business logo (1:1)' : 'Google business logo (4:1)', landing: '', checks: ok ? 'ok' : 'size' });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${rel}`);
  }
  return failed;
}

/* ------------------------------------------------------------------------------------------------ videos */

export interface KitWindow {
  KIT: {
    renderStatic(s: unknown): Promise<void>;
    renderLogo(s: unknown): Promise<void>;
    check(s: unknown): { textRatio: number; problems: string[] };
    guides(s: unknown): void;
    setupVideo(s: unknown): Promise<{ total: number }>;
    seek(t: number): Promise<void>;
  };
}

async function renderVideo(browser: Browser, origin: string, c: Concept, lang: Lang, f: VideoFormat, cut: Cut, clipFrames: Record<string, number>, bed: Bed): Promise<ManifestRow> {
  const name = videoName(c, lang, f);
  const frameDir = resolve(WORK, 'vframes', name.replace(/\.mp4$/, ''));
  rmSync(frameDir, { recursive: true, force: true });
  mkdirSync(frameDir, { recursive: true });
  const page: Page = await browser.newPage({ viewport: { width: f.w, height: f.h }, deviceScaleFactor: 1 });
  const problems: string[] = [];
  try {
    await page.goto(`${origin}/compose/video.html`);
    const spec = { format: f, lang, theme: c.theme, scenes: cut.scenes, common: COMMON, clipFrames };
    const { total } = await page.evaluate(async (s) => (window as unknown as KitWindow).KIT.setupVideo(s), spec);
    if (Math.abs(total - f.seconds) > 0.01) problems.push(`the storyboard lasts ${total} s, the format ${f.seconds} s`);
    const cdp = await page.context().newCDPSession(page);
    const n = Math.round(f.seconds * FPS);
    const safe = SAFE[f.stage];
    // checked (and kept for review): the middle and the end of every scene
    const sampleAt = new Set(cut.scenes.flatMap((s, i) => {
      const t0 = cut.scenes.slice(0, i).reduce((a, x) => a + x.dur, 0);
      return [t0 + s.dur / 2, t0 + s.dur - 0.4];
    }).map((t) => Math.round(t * FPS)));
    for (let i = 0; i < n; i++) {
      const t = i / FPS;
      await page.evaluate((tt) => (window as unknown as KitWindow).KIT.seek(tt), t);
      const shot = (await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 95, optimizeForSpeed: true })) as { data: string };
      writeFileSync(resolve(frameDir, `${String(i + 1).padStart(5, '0')}.jpg`), Buffer.from(shot.data, 'base64'));
      // the captions / titles stay in the safe zone (checked once each scene is fully in)
      if (sampleAt.has(i)) {
        const res = await page.evaluate((s) => (window as unknown as KitWindow).KIT.check(s), { lang, safe, maxLines: 3 });
        for (const p of res.problems) if (!problems.includes(p) && !p.includes('overlaps a device')) problems.push(`t=${t.toFixed(1)}s ${p}`);
        mkdirSync(resolve(SAMPLE_DIR, name.replace(/\.mp4$/, '')), { recursive: true });
        writeFileSync(resolve(SAMPLE_DIR, name.replace(/\.mp4$/, ''), `t${t.toFixed(1).padStart(4, '0')}.jpg`), Buffer.from(shot.data, 'base64'));
      }
    }
    await cdp.detach();
  } finally {
    await page.close();
  }
  const rel = `videos/${c.name}/${name}`;
  const out = resolve(KIT, rel);
  mkdirSync(resolve(out, '..'), { recursive: true });
  // the frames and the concept's music bed (music.ts, already mixed and encoded: copied), cut to the exact length
  execFileSync('ffmpeg', [
    '-y', '-v', 'error', '-framerate', String(FPS), '-i', resolve(frameDir, '%05d.jpg'), '-i', bed.file,
    '-map', '0:v:0', '-map', '1:a:0',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-r', String(FPS), ...X264, ...AUDIO, '-t', String(f.seconds),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', out,
  ]);
  rmSync(frameDir, { recursive: true, force: true });
  const p = probe(out);
  const bytes = statSync(out).size;
  const loud = measure(out);
  if (p.width !== f.w || p.height !== f.h) problems.push(`size ${p.width}×${p.height}`);
  if (p.codec !== 'h264' || p.profile !== 'High') problems.push(`codec ${p.codec} ${p.profile}`);
  if (p.pix !== 'yuv420p') problems.push(`pixel format ${p.pix}`);
  if (p.fps !== '30/1') problems.push(`fps ${p.fps}`);
  if (Math.abs(p.seconds - f.seconds) > 0.07) problems.push(`duration ${p.seconds} s`);
  if (p.seconds < f.minS || p.seconds > f.maxS) problems.push(`duration outside ${f.minS}–${f.maxS} s`);
  problems.push(...audioTrackProblems(p), ...loudnessProblems(loud, TARGETS.ads));
  if (bed.placeholder && process.env.MUSIC_PLACEHOLDER !== '1') problems.push('a placeholder music bed');
  if (!p.faststart) problems.push('moov after mdat (no faststart)');
  if (bytes > f.maxBytes) problems.push(`${bytes} bytes > ${f.maxBytes}`);
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${rel} ${p.seconds.toFixed(2)} s ${(bytes / 1024 / 1024).toFixed(2)} MB ${loud.i} LUFS ${loud.tp} dBTP${problems.length ? `\n     ${problems.join('\n     ')}` : ''}`);
  return {
    file: rel, kind: 'video', concept: c.name, lang, format: f.id, ratio: f.ratio, width: p.width, height: p.height, seconds: Number(p.seconds.toFixed(3)), fps: FPS, codec: `h264 ${p.profile} ${p.pix}`,
    audio: p.audioCodec === 'aac' ? 'aac' : '', lufs: loud.i, truePeak: loud.tp, music: `${bed.label} from ${bed.offset} s`,
    bytes, maxBytes: f.maxBytes, textRatio: '', platforms: f.platforms, use: f.use, landing: c.landing, checks: problems.length ? problems.join(' | ') : 'ok',
  };
}

/** The audio of the kit's videos: one bed per concept and length (music.ts AD_BEDS), shared by every format and language. */
function bedsFor(jobs: { c: Concept; f: VideoFormat }[]): Map<string, Bed> {
  const beds = new Map<string, Bed>();
  for (const { c, f } of jobs) {
    const k = `${c.id}_${f.seconds}`;
    if (beds.has(k)) continue;
    const { track, offset } = adBed(c.id as ConceptId);
    const bed = makeBed({ role: track.role, offset, seconds: f.seconds, target: TARGETS.ads, out: resolve(BED_DIR, `${c.name}_${f.seconds}s.m4a`) });
    if (bed.problems.length) throw new Error(`music bed ${k}: ${bed.problems.join('; ')}`);
    console.log(`bed  ${c.name} ${f.seconds} s: ${bed.label} from ${offset} s, ${bed.lufs} LUFS, ${bed.truePeak} dBTP`);
    beds.set(k, bed);
  }
  return beds;
}

async function renderVideos(browser: Browser, origin: string, rows: ManifestRow[]): Promise<number> {
  const jobs: { c: Concept; lang: Lang; f: VideoFormat; cut: Cut }[] = [];
  for (const lang of LANGS) {
    for (const id of videoConcepts(lang)) {
      const c = conceptOf(id);
      for (const f of VIDEO_FORMATS) {
        const cut = cutFor(id, f.seconds, lang);
        if (!cut) throw new Error(`no ${f.seconds} s storyboard for ${id} (${lang})`);
        if (pick(videoName(c, lang, f))) jobs.push({ c, lang, f, cut });
      }
    }
  }
  // only the clips the picked videos use become frames (2026-10-29: an --only run of a shots-only concept extracts none)
  const frames = clipFrames(jobs.flatMap((j) => j.cut.scenes.flatMap((sc) => (sc.kind === 'pic' && sc.pic.src.startsWith('clip:') ? [sc.pic.src.slice(5)] : []))));
  const beds = bedsFor(jobs);
  let failed = 0;
  const queue = [...jobs];
  await Promise.all(Array.from({ length: Math.max(1, WORKERS) }, async () => {
    for (let j = queue.shift(); j; j = queue.shift()) {
      const row = await renderVideo(browser, origin, j.c, j.lang, j.f, j.cut, frames, beds.get(`${j.c.id}_${j.f.seconds}`)!);
      if (row.checks !== 'ok') failed++;
      rows.push(row);
    }
  }));
  return failed;
}

/* ------------------------------------------------------------------------------------------------ the manifest */

const CSV_COLUMNS: (keyof ManifestRow)[] = ['file', 'kind', 'concept', 'lang', 'format', 'ratio', 'width', 'height', 'seconds', 'fps', 'codec', 'audio', 'lufs', 'truePeak', 'music', 'bytes', 'maxBytes', 'textRatio', 'platforms', 'use', 'landing', 'checks'];

export function csvCell(v: unknown): string {
  const s = Array.isArray(v) ? v.join(' ') : String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function writeManifest(rows: ManifestRow[]): void {
  const path = resolve(KIT, 'manifest.json');
  // a partial run (--only / --statics / --videos) updates its rows and keeps the others
  const old: ManifestRow[] = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as ManifestRow[]) : [];
  const byFile = new Map(old.filter((r) => existsSync(resolve(KIT, r.file))).map((r) => [r.file, r]));
  for (const r of rows) byFile.set(r.file, r);
  const all = [...byFile.values()].sort((a, b) => a.file.localeCompare(b.file));
  writeFileSync(path, `${JSON.stringify(all, null, 1)}\n`);
  writeFileSync(resolve(KIT, 'manifest.csv'), `${[CSV_COLUMNS.join(','), ...all.map((r) => CSV_COLUMNS.map((k) => csvCell(r[k])).join(','))].join('\n')}\n`);
  console.log(`manifest: ${all.length} files (${all.filter((r) => r.checks !== 'ok').length} failing) → ${join('.tmp/campaign/kit', 'manifest.csv')}`);
}

/* ------------------------------------------------------------------------------------------------ main */

async function main(): Promise<void> {
  checkInputs();
  mkdirSync(KIT, { recursive: true });
  const { server, origin } = await serve();
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--force-color-profile=srgb', '--hide-scrollbars', '--font-render-hinting=none'] });
  const rows: ManifestRow[] = [];
  let failed = 0;
  const t0 = Date.now();
  try {
    if (doStatics) {
      failed += await renderStatics(browser, origin, rows);
      failed += await renderLogos(browser, origin, rows);
    }
    if (doVideos) failed += await renderVideos(browser, origin, rows);
  } finally {
    await browser.close();
    server.close();
  }
  writeManifest(rows);
  console.log(`${rows.length} files in ${((Date.now() - t0) / 1000).toFixed(0)} s, ${failed} failing`);
  if (failed) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(ROOT, 'scripts/campaign/render.ts')) {
  main().catch((e: unknown) => { console.error(e); process.exit(1); });
}
